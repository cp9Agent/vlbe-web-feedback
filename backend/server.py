import time
import io
import gc
import tempfile
import threading
from pymongo.errors import DuplicateKeyError
import asyncio
import contextvars
import os
import logging
import uuid
import re
import html
import base64
import json
import unicodedata
import hashlib
from collections import Counter, defaultdict, deque
from contextlib import suppress
from pathlib import Path
from datetime import datetime, timezone, timedelta
from typing import Optional, Annotated, List

import httpx
import jwt
import requests
from dotenv import load_dotenv
from fastapi import FastAPI, APIRouter, HTTPException, Header, Query, UploadFile, File, Form, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response, StreamingResponse
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING, DESCENDING, IndexModel, ReturnDocument
from pydantic import BaseModel, EmailStr, Field
from pwdlib import PasswordHash
import integrations as ig
import hmac
from perf_runtime import BoundedTTLCache, MODE_CACHE_BYTES, PerfMiddleware, SelectiveGZipMiddleware, runtime as perf_runtime
from audit_safety import UploadTooLarge, read_upload_limited, SlidingWindowLimiter, wallet_admin_allowed, verified_apple_email, SustainedAlerts
from payment_atomic import credit_in_transaction, reverse_in_transaction, run_transaction, ReconciliationRequired

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')


def _env_int(name: str, default: int, low: int, high: int) -> int:
    try:
        return max(low, min(high, int(os.environ.get(name, str(default)))))
    except Exception:
        return default


# Bounded MongoDB connection pool (override with MONGO_MAX_POOL_SIZE / MONGO_MIN_POOL_SIZE if needed).
MONGO_POOL_MAX = _env_int("MONGO_MAX_POOL_SIZE", 50, 5, 200)
MONGO_POOL_MIN = _env_int("MONGO_MIN_POOL_SIZE", 2, 0, MONGO_POOL_MAX)
client = AsyncIOMotorClient(os.environ['MONGO_URL'], maxPoolSize=MONGO_POOL_MAX, minPoolSize=MONGO_POOL_MIN,
                            maxIdleTimeMS=300000, connectTimeoutMS=8000, serverSelectionTimeoutMS=8000)
db = client[os.environ['DB_NAME']]
JWT_SECRET = os.environ['JWT_SECRET']
JWT_ALG = "HS256"
JWT_DAYS = 7
# The live app runs on its own hosted database; the preview uses a local one.
IS_PROD = not any(h in os.environ['MONGO_URL'] for h in ("localhost", "127.0.0.1"))
DEMO_DOMAIN = "@buddystream.app"
pwd = PasswordHash.recommended()
_auth_hash_slots = asyncio.Semaphore(_env_int("AUTH_HASH_CONCURRENCY", 2, 1, 4))
logger = logging.getLogger("buddystream")
logging.getLogger("httpx").setLevel(logging.WARNING)  # httpx logs full request URLs, which can contain API keys
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')

# ---------------- Object storage ----------------
STORAGE_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
STORAGE_URL = STORAGE_BASE.rstrip("/") + "/objstore/api/v1/storage"
EMERGENT_KEY = os.environ.get("EMERGENT_LLM_KEY")
APP_NAME = "buddystream"
storage_key = None


def init_storage():
    global storage_key
    if storage_key:
        return storage_key
    resp = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": EMERGENT_KEY}, timeout=30)
    resp.raise_for_status()
    storage_key = resp.json()["storage_key"]
    return storage_key


def put_object(path: str, data: bytes, content_type: str) -> dict:
    global storage_key
    key = init_storage()
    resp = requests.put(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key, "Content-Type": content_type}, data=data, timeout=120)
    if resp.status_code == 503:
        storage_key = None
        key = init_storage()
        resp = requests.put(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key, "Content-Type": content_type}, data=data, timeout=120)
    resp.raise_for_status()
    return resp.json()


def get_object(path: str):
    key = init_storage()
    resp = requests.get(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key}, timeout=60)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")


def put_object_stream(path: str, fileobj, size: int, content_type: str) -> dict:
    """Upload a seekable file-like object without loading it into server memory."""
    global storage_key

    def send_attempt():
        key = init_storage()
        fileobj.seek(0)
        return requests.put(f"{STORAGE_URL}/objects/{path}",
                            headers={"X-Storage-Key": key, "Content-Type": content_type, "Content-Length": str(size)},
                            data=fileobj, timeout=300)

    resp = send_attempt()
    if resp.status_code == 503:
        storage_key = None
        resp.close()
        resp = send_attempt()
    try:
        resp.raise_for_status()
        return resp.json()
    finally:
        resp.close()


INDEXES: dict[str, list[IndexModel]] = {
    "users": [IndexModel([("email", ASCENDING)], name="email", unique=True),
              IndexModel([("user_id", ASCENDING)], name="user_id", unique=True),
              IndexModel([("apple_sub", ASCENDING)], name="apple_sub", unique=True, partialFilterExpression={"apple_sub": {"$type": "string"}}),
              IndexModel([("last_seen", DESCENDING)], name="last_seen")],
    "user_sessions": [IndexModel([("session_token", ASCENDING)], name="token", unique=True),
                      IndexModel([("expires_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "follows": [IndexModel([("follower_id", ASCENDING), ("following_id", ASCENDING)], name="pair", unique=True),
                IndexModel([("following_id", ASCENDING)], name="following")],
    "posts": [IndexModel([("post_id", ASCENDING)], name="post_id", unique=True),
              IndexModel([("created_at", DESCENDING)], name="created"),
              IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created"),
              IndexModel([("user_id", ASCENDING), ("idempotency_scope", ASCENDING), ("client_request_id", ASCENDING)], name="post_idempotency", unique=True,
                         partialFilterExpression={"client_request_id": {"$type": "string"}})],
    "glimpses": [IndexModel([("user_id", ASCENDING), ("client_request_id", ASCENDING)], name="glimpse_idempotency", unique=True,
                            partialFilterExpression={"client_request_id": {"$type": "string"}})],
    "comments": [IndexModel([("post_id", ASCENDING), ("created_at", ASCENDING)], name="post_created")],
    "messages": [IndexModel([("conv_id", ASCENDING), ("created_at", ASCENDING)], name="conv_created")],
    "streams": [IndexModel([("stream_id", ASCENDING)], name="stream_id", unique=True),
                IndexModel([("is_live", ASCENDING), ("viewers", DESCENDING)], name="live_viewers"),
                IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created")],
    "stream_chat": [IndexModel([("stream_id", ASCENDING), ("created_at", ASCENDING)], name="stream_created")],
    "stream_gifts": [IndexModel([("stream_id", ASCENDING), ("created_at", DESCENDING)], name="stream_created"),
                     IndexModel([("sender_id", ASCENDING), ("client_event_id", ASCENDING)], name="gift_dedupe", unique=True, partialFilterExpression={"client_event_id": {"$type": "string"}})],
    "stream_frames": [IndexModel([("stream_id", ASCENDING)], name="stream_id", unique=True)],
    "stripe_events": [IndexModel([("event_id", ASCENDING)], name="event_id", unique=True)],
    "gift_claims": [IndexModel([("sender_id", ASCENDING), ("eid", ASCENDING)], name="claim", unique=True),
                    IndexModel([("created_at", ASCENDING)], name="claim_ttl", expireAfterSeconds=86400)],
    "orders": [IndexModel([("order_id", ASCENDING)], name="order_id", unique=True),
               IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created")],
    "transactions": [IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created")],
    "payouts": [IndexModel([("user_id", ASCENDING), ("status", ASCENDING)], name="user_status")],
    "subscriptions": [IndexModel([("subscriber_id", ASCENDING), ("streamer_id", ASCENDING)], name="pair", unique=True),
                      IndexModel([("streamer_id", ASCENDING), ("expires_at", ASCENDING)], name="streamer_exp")],
    "files": [IndexModel([("storage_path", ASCENDING)], name="path", unique=True)],
    "contact_perms": [IndexModel([("owner_id", ASCENDING), ("other_id", ASCENDING), ("kind", ASCENDING)], name="pair_kind", unique=True)],
    "blocks": [IndexModel([("blocker_id", ASCENDING), ("blocked_id", ASCENDING)], name="pair", unique=True)],
    "calls": [IndexModel([("call_id", ASCENDING)], name="call_id", unique=True), IndexModel([("callee_id", ASCENDING), ("status", ASCENDING)], name="callee_status")],
    "oauth_states": [IndexModel([("expires_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "ui_translations": [IndexModel([("lang", ASCENDING), ("src", ASCENDING)], name="lang_src", unique=True)],
    "content_translations": [IndexModel([("key", ASCENDING)], name="key", unique=True), IndexModel([("created_at", ASCENDING)], name="created_at")],
    "gamer_profiles": [IndexModel([("user_id", ASCENDING)], name="user_id", unique=True), IndexModel([("games_key", ASCENDING)], name="games")],
    "gamer_swipes": [IndexModel([("from_id", ASCENDING), ("to_id", ASCENDING)], name="pair", unique=True), IndexModel([("to_id", ASCENDING), ("like", ASCENDING)], name="to_like")],
    "tribes": [IndexModel([("tag", ASCENDING)], name="tag", unique=True), IndexModel([("members", DESCENDING)], name="members")],
    "scheme_applies": [IndexModel([("owner_id", ASCENDING), ("fan_id", ASCENDING)], name="pair", unique=True)],
    "scheme_votes": [IndexModel([("month", ASCENDING), ("voter_id", ASCENDING)], name="month_voter", unique=True), IndexModel([("month", ASCENDING), ("owner_id", ASCENDING)], name="month_owner")],
    "scheme_winners": [IndexModel([("month", ASCENDING)], name="month", unique=True)],
    "reports": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status_time")],
    "xp_events": [IndexModel([("user_id", ASCENDING), ("action", ASCENDING), ("ref", ASCENDING)], name="once", unique=True),
                  IndexModel([("user_id", ASCENDING), ("day", ASCENDING)], name="user_day"), IndexModel([("week", ASCENDING)], name="week")],
    "tribe_trophies": [IndexModel([("week", ASCENDING), ("tag", ASCENDING)], name="week_tag", unique=True), IndexModel([("tag", ASCENDING), ("week", DESCENDING)], name="tag_week")],
    "tribe_events": [IndexModel([("event_id", ASCENDING)], name="event_id", unique=True), IndexModel([("tag", ASCENDING), ("starts_at", ASCENDING)], name="tag_time")],
    "tribe_messages": [IndexModel([("tag", ASCENDING), ("created_at", DESCENDING)], name="tag_time")],
    "tribe_members": [IndexModel([("tag", ASCENDING), ("user_id", ASCENDING)], name="pair", unique=True), IndexModel([("user_id", ASCENDING)], name="user")],
    "battles": [IndexModel([("battle_id", ASCENDING)], name="battle_id", unique=True), IndexModel([("stream_ids", ASCENDING), ("status", ASCENDING)], name="stream_status")],
    "studio_gifts": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "music_blocks": [IndexModel([("source", ASCENDING), ("ext_id", ASCENDING)], name="source_ext")],
    "user_sounds": [IndexModel([("sound_id", ASCENDING)], name="sound_id"),
                    IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created")],
    "game_champs": [IndexModel([("week", ASCENDING)], name="week", unique=True)],
    "follow_requests": [IndexModel([("from_id", ASCENDING), ("to_id", ASCENDING)], name="pair", unique=True), IndexModel([("to_id", ASCENDING), ("created_at", DESCENDING)], name="to_time")],
    "vision_market": [IndexModel([("filter_id", ASCENDING)], name="fid", unique=True), IndexModel([("removed", ASCENDING), ("uses", DESCENDING)], name="browse")],
    "live_alerts": [IndexModel([("user_id", ASCENDING), ("seen", ASCENDING), ("created_at", DESCENDING)], name="user_unseen"),
                   IndexModel([("host_id", ASCENDING), ("stream_id", ASCENDING), ("created_at", DESCENDING)], name="host_stream_time")],
    "perf_crashes": [IndexModel([("created_at", DESCENDING)], name="created"),
                     IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created")],
    "perf_samples": [IndexModel([("created_at", ASCENDING)], name="ttl", expireAfterSeconds=604800)],
    "perf_reports": [IndexModel([("platform", ASCENDING), ("build", ASCENDING), ("created_at", DESCENDING)], name="platform_build_time")],
    "gift_gen_tasks": [IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status_time")],
}


async def ensure_indexes():
    try:  # old auto-expiry index on the translation cache; removing it keeps the cached rows
        await db.content_translations.drop_index("ttl")
    except Exception:
        pass
    for col, models in INDEXES.items():
        for m in models:
            try:
                await db[col].create_indexes([m])
            except Exception as exc:
                logger.error("index %s: %s", col, exc)


app = FastAPI()


@app.get("/health", include_in_schema=False)
@app.head("/health", include_in_schema=False)
async def health():
    return {"status": "ok"}


api = APIRouter(prefix="/api")


def now():
    return datetime.now(timezone.utc)


# ---------------- Trust & safety ----------------
from emergentintegrations.llm.chat import LlmChat, UserMessage, ImageContent
import base64

SAFETY_MODEL = ("openai", "gpt-5.4-mini")
BAN_MSGS = {
    "solicitation": "Your account has been permanently blocked for violating VlBΞ's policy against prostitution and paid sexual services.",
    "hate": "Your account has been permanently blocked for spreading hate or racism.",
    "threat": "Your account has been permanently blocked for threatening to harm or kill someone.",
    "nudity": "Your account has been permanently banned for repeated nudity on camera.",
    "admin": "Your account has been permanently banned by VlBΞ for violating our community rules.",
    "fake_viewers": "Your account has been permanently banned for using fake viewers or bots. Tap Contact admin to appeal.",
    "age_fraud": "Your account has been permanently banned for pretending to be a different age. This has been reported to the authorities.",
}
BLOCK_MSG = BAN_MSGS["solicitation"]
SOLICIT_RE = re.compile(
    r"(escort|hooker|prostitut|sex\s*work|full\s*service|\bgfe\b|outcall|incall|happy\s*ending|pay(ing)?\s*(for|4)\s*(sex|s3x|it)|"
    r"(sex|s3x|smash|hook\s*up)\s*for\s*(money|cash|\$|pay)|\bpps\b|\bbbbj\b|\bqv\b|\bhh\b|\bhhr\b|hourly\s*rate|"
    r"(\$|usd)\s*\d+\s*(/|per|an?)\s*(hr|hour|night|session)|roses?\s*(for|per|=)\s*(an?\s*)?(hr|hour|night)|"
    r"sugar\s*(daddy|baby|arrangement)|donation\s*(for|required)|\bnsa\b.*\$|meet\s*(up)?\s*for\s*\$)", re.I)
HATE_RE = re.compile(
    r"(n[i1!]gg|ch[i1]nk|\bsp[i1]c|\bk[i1]ke|wetback|\bgook|raghead|towelhead|\bcoons?\b|beaner|white\s*power|heil|race\s*traitor|"
    r"go\s*back\s*to\s*(your|ur)\s*country|inferior\s*race|subhuman|\bapes?\b|monkeys?|"
    r"(blacks|whites|asians|mexicans|jews|muslims|arabs|latinos|indians|africans|immigrants)\s*(are|should|r)\b|"
    r"(hate|kill\s*all)\s*(blacks|whites|asians|mexicans|jews|muslims|arabs|latinos|indians|africans))", re.I)
THREAT_RE = re.compile(r"(kill|murder|shoot|stab|slit|strangle|behead|bomb|\bend\s*you|hunt\s*you|you('?re|\s*are)\s*dead|gonna\s*die|put\s*you\s*in\s*the\s*ground)", re.I)
STRONG_RE = re.compile(r"(prostitut|pay(ing)?\s*(for|4)\s*sex|sex\s*for\s*(money|cash|pay)|happy\s*ending|full\s*service)", re.I)


async def llm_ask(system: str, text: str, image_b64: Optional[str] = None) -> Optional[str]:
    try:
        chat = LlmChat(api_key=os.environ["EMERGENT_LLM_KEY"], session_id=new_id("mod"), system_message=system).with_model(*SAFETY_MODEL)
        msg = UserMessage(text=text, file_contents=[ImageContent(image_base64=image_b64)] if image_b64 else None)
        return str(await asyncio.wait_for(chat.send_message(msg), timeout=20)).strip().upper()
    except Exception as e:
        logger.error("safety llm failed: %s", e)
        return None


async def image_is_safe(path: str) -> bool:
    """Vision check for wallpapers: no nudity/sexual content, violence/gore, or racist/hate imagery."""
    try:
        data, _ = await run_in_threadpool(get_object, path)
    except Exception:
        return False
    out = await llm_ask("You review images for a social app with teens. Reply with exactly one word: SAFE or UNSAFE.\n"
                        "UNSAFE if the image contains nudity, sexual content, underwear/lingerie focus, violence, gore, weapons pointed at people, "
                        "racist or hate symbols/text (e.g. swastikas, KKK, slurs), or self-harm. Otherwise SAFE.",
                        "Is this wallpaper image safe?", base64.b64encode(data).decode())
    return bool(out) and out.startswith("SAFE")


async def ban_user(uid: str, reason: str, detail: dict):
    await db.users.update_one({"user_id": uid}, {"$set": {"suspended": True, "suspended_reason": reason, "suspended_at": now()}})
    await db.streams.update_many({"user_id": uid, "is_live": True}, {"$set": {"is_live": False, "ended_reason": "account_blocked", "ended_at": now()}})
    await db.user_sessions.delete_many({"user_id": uid})
    await db.moderation_events.insert_one({"user_id": uid, "type": reason, **detail, "created_at": now()})


async def check_text(user: dict, *texts: Optional[str], where: str = "", gaming: bool = False):
    """Permanently block accounts for solicitation of paid sex, hate/racism, or real threats to kill someone."""
    text = " \n ".join(t for t in texts if t)
    if not text:
        return
    hits = [n for n, rx in (("solicitation", SOLICIT_RE), ("hate", HATE_RE), ("threat", THREAT_RE)) if rx.search(text)]
    if not hits:
        return
    out = await llm_ask(
        "You are a trust & safety classifier for a social app. Reply with exactly one word: SOLICITATION, HATE, THREAT or NONE.\n"
        "SOLICITATION: offering, advertising, requesting or trying to buy prostitution, escort or any sex-for-money/gifts arrangement (incl. coded slang).\n"
        "HATE: hate speech, slurs or racism attacking people for their race, ethnicity, nationality or religion.\n"
        "THREAT: a genuine threat to murder or kill a real person.\n"
        "NONE: anything else, including innocent uses (police escort), quoting/condemning racism, and video-game talk "
        "(e.g. 'I'm gonna kill you next round', 'we murdered that boss').",
        f"{'Context: this was said while gaming / streaming a video game. ' if gaming else ''}Text: {text[:1500]}")
    reason = None
    if out is None:
        reason = "solicitation" if STRONG_RE.search(text) else None
    elif out.startswith("SOLICITATION"):
        reason = "solicitation"
    elif out.startswith("HATE"):
        reason = "hate"
    elif out.startswith("THREAT") and not gaming:
        reason = "threat"
    if not reason:
        return
    await ban_user(user["user_id"], reason, {"where": where, "text": text[:2000]})
    raise HTTPException(403, BAN_MSGS[reason])


_last_scan: dict = {}


async def nudity_strike(sid: str, uid: str):
    """First strike: 30s warning pause, then a 1-day ban and a final warning (applied by sweep_streams). Second strike: permanent ban."""
    u = await db.users.find_one({"user_id": uid}, {"_id": 0, "nudity_strikes": 1})
    if (u or {}).get("nudity_strikes", 0) >= 1:
        await ban_user(uid, "nudity", {"stream_id": sid, "strike": u["nudity_strikes"] + 1})
        return
    await db.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "nudity_warning", "paused_at": now(),
                                                              "warning_until": now() + timedelta(seconds=30)}})
    await drop_recent_replay(sid)
    await db.moderation_events.insert_one({"user_id": uid, "type": "nudity_warning", "stream_id": sid, "created_at": now()})


async def apply_nudity_bans():
    # includes streams the host ended/replaced during the warning so the ban can't be dodged
    async for s in db.streams.find({"paused_reason": "nudity_warning", "warning_until": {"$lte": now()}, "nudity_handled": {"$ne": True}}, {"_id": 0, "stream_id": 1, "user_id": 1}):
        uid = s["user_id"]
        await db.streams.update_one({"stream_id": s["stream_id"]}, {"$set": {"nudity_handled": True}})
        await db.users.update_one({"user_id": uid}, {"$set": {"nudity_strikes": 1, "banned_until": now() + timedelta(days=1), "pending_notice": "nudity_final_warning"}})
        await db.streams.update_many({"user_id": uid, "is_live": True}, {"$set": {"is_live": False, "ended_reason": "nudity_ban", "ended_at": now()}})
        await db.user_sessions.delete_many({"user_id": uid})


async def scan_frame(sid: str, data: bytes):
    """Vision safety scan: child on camera >30s pauses the live; nudity triggers the strike system."""
    out = await llm_ask(
        "You are a safety vision classifier for a live streaming app. Reply exactly in the form: MINOR=YES|NO; NUDITY=YES|NO",
        "MINOR: is a child or minor (appears under 18) visible? NUDITY: is there exposed genitals, buttocks or female nipples, or sexual activity?",
        base64.b64encode(data).decode())
    if out is None:
        return
    minor, nude = "MINOR=YES" in out.replace(" ", ""), "NUDITY=YES" in out.replace(" ", "")
    s = await db.streams.find_one({"stream_id": sid, "is_live": True}, {"_id": 0})
    if not s:
        return
    if nude and s.get("paused_reason") != "nudity_warning":
        await nudity_strike(sid, s["user_id"])
        return
    if not minor:
        await db.streams.update_one({"stream_id": sid}, {"$unset": {"minor_since": ""}})
        return
    since = s.get("minor_since")
    if since and since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    if not since:
        await db.streams.update_one({"stream_id": sid}, {"$set": {"minor_since": now()}})
    elif (now() - since).total_seconds() >= 30 and not s.get("paused_reason"):
        await db.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "minor_detected", "paused_at": now()},
                                                         "$unset": {"minor_since": ""}})
        await drop_recent_replay(sid)
        await db.moderation_events.insert_one({"user_id": s["user_id"], "type": "minor_on_camera", "stream_id": sid, "created_at": now()})


def account_block(user: dict):
    """Raise 403 for permanently blocked or temporarily banned accounts."""
    if user.get("suspended"):
        raise HTTPException(403, BAN_MSGS.get(user.get("suspended_reason"), BLOCK_MSG))
    until = user.get("banned_until")
    if until:
        until = until.replace(tzinfo=timezone.utc) if until.tzinfo is None else until
        if until > now():
            raise HTTPException(403, f"Your account is banned until {until.strftime('%b %d, %H:%M UTC')} for nudity on camera.")


def iso(dt):
    """Always send UTC with an explicit offset (Mongo hands back naive UTC), so phones in any timezone read it right."""
    if isinstance(dt, datetime):
        return (dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt).isoformat()
    return dt


def new_id(prefix):
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


ONLINE_WINDOW = timedelta(minutes=2)
PRESENCE = ("online", "away", "dnd", "busy", "chat", "invisible")
PRESENCE_PRIVACY = ("everyone", "followers", "friends", "nobody")
_viewer: contextvars.ContextVar = contextvars.ContextVar("viewer", default=None)


def _presence_visible(u: dict) -> bool:
    v = _viewer.get()
    if not v:
        return False
    me, following, followers = v
    if u["user_id"] == me:
        return True
    p = u.get("presence_privacy") or "everyone"
    if p == "nobody":
        return False
    if p == "followers":
        return u["user_id"] in following
    if p == "friends":
        return u["user_id"] in following and u["user_id"] in followers
    return True


def public_user(u: dict) -> dict:
    last = u.get("last_seen")
    if isinstance(last, datetime) and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    connected = bool(last and now() - last < ONLINE_WINDOW)
    v = _viewer.get()
    self_view = bool(v and v[0] == u["user_id"])
    visible = _presence_visible(u)
    st = u.get("status") or "online"
    until = u.get("away_until")
    away = u.get("away_message", "") if not until or _aware(until) > now() else ""
    if self_view:
        status = st if connected or st == "invisible" else "offline"
    elif not visible or st == "invisible" or not connected:
        status = "offline"
    else:
        status = st
    hide = not visible or (st == "invisible" and not self_view)
    return {
        "user_id": u["user_id"], "name": u.get("name", ""), "username": u.get("username", ""),
        "avatar": u.get("avatar"), "bio": u.get("bio", ""), "away_message": "" if not visible else away,
        "away_until": iso(until) if visible and away and until else None,
        "online": status not in ("offline", "invisible"), "status": status,
        "last_seen": None if hide else iso(last), **({"ghost": True} if u.get("ghost") else {}),
        "style": name_style(u),
        **({"presence_privacy": u.get("presence_privacy") or "everyone", "status_choice": st} if self_view else {}),
    }


NAME_KEYS = ("name_color", "handle_color", "name_font", "name_glow", "glow_color", "handle_glow")


def name_style(u: dict) -> Optional[dict]:
    """The name/@ look a user picked; shown everywhere unless they keep it to their own page.
    Also carries a weekly top-gifter medal (🥇🥈🥉) while it's valid."""
    st = u.get("style") or {}
    out = {k: st[k] for k in NAME_KEYS if st.get(k)} if st.get("everywhere") is not False else {}
    gb = u.get("gifter_badge") or {}
    until = gb.get("until")
    if until and (until.replace(tzinfo=timezone.utc) if until.tzinfo is None else until) > now():
        out["medal"] = {1: "🥇", 2: "🥈", 3: "🥉"}.get(gb.get("rank"), "")
        out["medal_host"] = gb.get("host_name", "")
    return out or None


# ---------------- Age groups (18+ and 13-17 never see each other) ----------------
from datetime import date as _date  # noqa: E402
MIN_AGE = 13
ADULT_AGE = 18


def age_on(bd: str, today: Optional[_date] = None) -> int:
    b = _date.fromisoformat(bd)
    t = today or now().date()
    return t.year - b.year - ((t.month, t.day) < (b.month, b.day))


def adult_cutoff() -> str:
    """Birthdates on or before this ISO date are 18+."""
    t = now().date()
    try:
        return t.replace(year=t.year - ADULT_AGE).isoformat()
    except ValueError:  # Feb 29
        return t.replace(year=t.year - ADULT_AGE, day=28).isoformat()


def is_minor(u: dict) -> bool:
    return bool(u.get("birthdate")) and u["birthdate"] > adult_cutoff()


def hidden_user_conditions(user: dict) -> list:
    """One shared predicate for feed exclusions and individual access checks."""
    bd = user.get("birthdate")
    cut = adult_cutoff()
    other = [{"birthdate": {"$in": [None, ""]}}, {"birthdate": {"$exists": False}}, {"ghost": True}]
    if IS_PROD:
        other.append({"email": {"$regex": "@buddystream\\.app$"}})  # demo accounts never show in the live app
    if bd:
        other.append({"birthdate": {"$gt": cut}} if bd <= cut else {"birthdate": {"$lte": cut}})
    else:
        other.append({"birthdate": {"$exists": True}})
    return other


async def hidden_for(user: dict) -> list:
    """User ids this viewer must never see."""
    if user.get("role") == "admin":
        return []
    return [u["user_id"] async for u in db.users.find({"$or": hidden_user_conditions(user), "user_id": {"$ne": user["user_id"]}}, {"user_id": 1})]


async def can_see(user: dict, uid: str) -> bool:
    if uid == user["user_id"] or user.get("role") == "admin":
        return True
    # user_id is uniquely indexed; only the target record needs evaluating.
    return not await db.users.find_one({"user_id": uid, "$or": hidden_user_conditions(user)}, {"_id": 1})


async def private_locked(viewer: dict, owner_id: str) -> bool:
    """Private account: only the owner, approved followers and admins see their posts, Glimpses and photos."""
    if owner_id == viewer["user_id"] or viewer.get("role") == "admin":
        return False
    o = await db.users.find_one({"user_id": owner_id}, {"_id": 0, "is_private": 1})
    if not (o or {}).get("is_private"):
        return False
    return not await db.follows.find_one({"follower_id": viewer["user_id"], "following_id": owner_id}, {"_id": 1})


async def locked_ids(viewer: dict) -> list:
    """Private accounts this viewer doesn't follow (their content stays out of every feed)."""
    if viewer.get("role") == "admin":
        return []
    priv = [u["user_id"] async for u in db.users.find({"is_private": True, "user_id": {"$ne": viewer["user_id"]}}, {"_id": 0, "user_id": 1})]
    if not priv:
        return []
    fol = set(await db.follows.distinct("following_id", {"follower_id": viewer["user_id"], "following_id": {"$in": priv}}))
    return [p for p in priv if p not in fol]


# ---------------- Auth ----------------
async def run_password_work(fn, *args):
    try:
        await asyncio.wait_for(_auth_hash_slots.acquire(), timeout=5)
    except asyncio.TimeoutError:
        raise HTTPException(503, "Authentication is busy. Please try again shortly.")
    try:
        return await run_in_threadpool(lambda: fn(*args))
    finally:
        _auth_hash_slots.release()


async def verify_password(password: str, stored_hash: str) -> bool:
    try:
        return await run_password_work(pwd.verify, password, stored_hash)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("Password verification failed: %s", type(exc).__name__)
        return False


def issue_token(user_id: str, tv: int = 0) -> str:
    return jwt.encode({"sub": user_id, "tv": tv, "exp": now() + timedelta(days=JWT_DAYS)}, JWT_SECRET, algorithm=JWT_ALG)


MEDIA_TOKEN_HOURS = 2


def issue_media_token(user_id: str, tv: int = 0) -> str:
    """Short-lived token that can ONLY open photos, videos, sounds and live frames (never call the API).
    Used in media links so the login session never appears in a URL."""
    return jwt.encode({"sub": user_id, "typ": "media", "tv": tv, "exp": now() + timedelta(hours=MEDIA_TOKEN_HOURS)}, JWT_SECRET, algorithm=JWT_ALG)


async def resolve_media_token(token: Optional[str], authorization: Optional[str] = None) -> Optional[dict]:
    if authorization and authorization.startswith("Bearer "):
        return await resolve_token(authorization[7:])
    if not token:
        return None
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG], options={"require": ["exp", "sub"]})
    except jwt.InvalidTokenError:
        return None
    if claims.get("typ") != "media":
        return None
    u = await db.users.find_one({"user_id": claims.get("sub")}, {"_id": 0})
    return u if u and not u.get("deleted_at") and not (IS_PROD and (u.get("email") or "").endswith(DEMO_DOMAIN)) and claims.get("tv", 0) == u.get("token_version", 0) else None


async def resolve_token(token: str) -> Optional[dict]:
    user_id, tv = None, None
    try:
        claims = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG], options={"require": ["exp", "sub"]})
        if claims.get("typ") == "media":  # media links can't be used as a login
            return None
        user_id, tv = claims.get("sub"), claims.get("tv", 0)
    except jwt.InvalidTokenError:
        sess = await db.user_sessions.find_one({"session_token": token}, {"_id": 0})
        if sess:
            exp = sess["expires_at"]
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp > now():
                user_id = sess["user_id"]
    if not user_id:
        return None
    u = await db.users.find_one({"user_id": user_id}, {"_id": 0})
    if not u or u.get("deleted_at") or (IS_PROD and (u.get("email") or "").endswith(DEMO_DOMAIN)):
        return None
    if tv is not None and tv != u.get("token_version", 0):  # signed out everywhere / account deleted
        return None
    return u


BANNED_OK = ("/api/appeal", "/api/me/ack-notice", "/api/me/export", "/api/me/signout-all")


def ban_message(user: dict) -> Optional[str]:
    try:
        account_block(user)
    except HTTPException as e:
        return e.detail
    return None


async def current_user(request: Request, authorization: Annotated[Optional[str], Header()] = None) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Not authenticated")
    user = await resolve_token(authorization[7:])
    if not user:
        raise HTTPException(401, "Invalid or expired token")
    # Banned accounts can sign in and look around, but can't use any features — only "Contact admin" to appeal.
    if request.method != "GET" and not (request.method == "DELETE" and request.url.path == "/api/me") and request.url.path not in BANNED_OK:
        msg = ban_message(user)
        if msg:
            raise HTTPException(403, f"{msg} Your account can only view VlBΞ. Tap Contact admin to appeal.")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"last_seen": now()}})
    # who is looking: lets public_user apply each person's status / away-message privacy (Everyone, Followers, Friends, Nobody)
    fl, fr = await asyncio.gather(db.follows.distinct("following_id", {"follower_id": user["user_id"]}),
                                  db.follows.distinct("follower_id", {"following_id": user["user_id"]}))
    _viewer.set((user["user_id"], set(fl), set(fr)))
    return user


PRIVACY_KEYS = {"ai": "AI tools", "voice": "Voice-to-text and read-aloud voices", "alerts": "Email summaries and text alerts"}


def shares(u: dict, key: str) -> bool:
    """Has this user allowed this optional feature to send their data to an outside service?"""
    p = u.get("privacy") or {}
    return not p.get("share_off") and p.get(key, True) is not False


def require_share(u: dict, key: str):
    if not shares(u, key):
        raise HTTPException(403, f"{PRIVACY_KEYS[key]} are off in your Privacy settings")


async def unique_username(base: str) -> str:
    base = re.sub(r"[^a-z0-9_]", "", base.lower())[:16] or "buddy"
    if "admin" in base or base == "arelmasin":
        base = "buddy"
    name, i = base, 1
    while await db.users.find_one({"username": name}):
        i += 1
        name = f"{base}{i}"
    return name


class RegisterIn(BaseModel):
    email: EmailStr
    password: str
    name: str
    birthdate: _date
    language: Optional[str] = None


def check_birthdate(bd: _date) -> str:
    if bd >= now().date() or bd.year < 1900:
        raise HTTPException(400, "Enter your real birthday")
    iso = bd.isoformat()
    if age_on(iso) < MIN_AGE:
        raise HTTPException(400, f"You must be at least {MIN_AGE} to use VlBΞ")
    return iso


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class SessionIn(BaseModel):
    session_id: str


@api.post("/auth/register")
async def register(body: RegisterIn):
    email = body.email.strip().lower()
    if len(body.password) < 6:
        raise HTTPException(400, "Password must be at least 6 characters")
    if not body.name.strip():
        raise HTTPException(400, "Name is required")
    if "admin" in body.name.casefold():
        raise HTTPException(400, "This name is reserved for VlBΞ staff")
    # Privileged accounts are provisioned by the operator, not public email registration.
    if email in {OWNER_EMAIL.lower(), os.environ.get("ADMIN_EMAIL", "").strip().lower()}:
        raise HTTPException(409, "Email is already registered")
    bd = check_birthdate(body.birthdate)
    if await db.users.find_one({"email": email}):
        raise HTTPException(409, "Email is already registered")
    user = {"user_id": new_id("user"), "email": email, "name": body.name.strip(), "birthdate": bd,
            "language": re.sub(r"[^\w\s()\-'.,]", "", body.language or "").strip()[:40] or "English (US)", "language_set": bool(body.language),
            "username": await unique_username(email.split("@")[0]), "password_hash": await run_password_work(pwd.hash, body.password),
            "avatar": None, "bio": "", "away_message": "", "last_seen": now(), "created_at": now(), "phone_required": True}
    try:
        await db.users.insert_one(user)
    except DuplicateKeyError:
        raise HTTPException(409, "Email is already registered")
    bg(ig.send_email(email, "Welcome to VlBΞ!", ig.email_shell(f"Hey {h(user['name'])}, you're in! 🎉",
        "<p>Follow friends, go live, send gifts and make your page your own. See you on VlBΞ!</p>")))
    return {"token": issue_token(user["user_id"]), "user": {**public_user(user), "email": email, "role": "user", "is_minor": is_minor(user),
            "needs_birthday": False, "needs_phone": ig.twilio_ready()}}


@api.post("/auth/login")
async def login(body: LoginIn):
    email = body.email.strip().lower()
    att = await db.login_attempts.find_one({"email": email}, {"_id": 0})
    if att and att.get("count", 0) >= 5:
        last = att["last"].replace(tzinfo=timezone.utc) if att["last"].tzinfo is None else att["last"]
        if now() - last < timedelta(minutes=15):
            raise HTTPException(429, "Too many failed attempts. For your security, try again in 15 minutes.")
        await db.login_attempts.delete_one({"email": email})
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if IS_PROD and email.endswith(DEMO_DOMAIN):
        user = None  # demo accounts only work in the preview
    if not user or user.get("deleted_at") or not user.get("password_hash") or not await verify_password(body.password, user["password_hash"]):
        await db.login_attempts.update_one({"email": email}, {"$inc": {"count": 1}, "$set": {"last": now()}}, upsert=True)
        raise HTTPException(401, "Incorrect email or password")
    await db.login_attempts.delete_one({"email": email})
    await apply_nudity_bans()
    user = await db.users.find_one({"email": email}, {"_id": 0})
    return {"token": issue_token(user["user_id"], user.get("token_version", 0)), "user": await me(user)}


@api.post("/auth/session")
async def google_session(body: SessionIn):
    async with httpx.AsyncClient(timeout=20) as hc:
        r = await hc.get("https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data", headers={"X-Session-ID": body.session_id})
    if r.status_code != 200:
        raise HTTPException(401, "Invalid session")
    data = r.json()
    email = data["email"].lower()
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if user and (user.get("deleted_at") or (IS_PROD and email.endswith(DEMO_DOMAIN))):
        raise HTTPException(401, "This account can't sign in")
    if not user:
        if email in {OWNER_EMAIL.lower(), os.environ.get("ADMIN_EMAIL", "").strip().lower()}:
            raise HTTPException(403, "Sign in to your existing staff account first")
        user = {"user_id": new_id("user"), "email": email, "name": data.get("name") or email.split("@")[0],
                "username": await unique_username(email.split("@")[0]), "avatar": data.get("picture"),
                "bio": "", "away_message": "", "last_seen": now(), "created_at": now(), "phone_required": True}
        await db.users.insert_one(dict(user))
        user.pop("_id", None)
        bg(ig.send_email(email, "Welcome to VlBΞ!", ig.email_shell(f"Hey {h(user['name'])}, you're in! 🎉",
            "<p>Follow friends, go live, send gifts and make your page your own. See you on VlBΞ!</p>")))
    if user.get("google_unlinked"):
        raise HTTPException(403, "Google sign-in is turned off for this account. Sign in another way and re-link it in Settings.")
    if not user.get("google_linked"):
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"google_linked": True}})
    token = data["session_token"]
    await db.user_sessions.update_one({"session_token": token}, {"$set": {
        "session_token": token, "user_id": user["user_id"], "expires_at": now() + timedelta(days=7), "created_at": now()}}, upsert=True)
    return {"token": token, "user": await me(await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}))}

_apple_jwks = jwt.PyJWKClient("https://appleid.apple.com/auth/keys", cache_keys=True)


class AppleIn(BaseModel):
    identity_token: str
    authorization_code: Optional[str] = None
    name: Optional[str] = None
    email: Optional[str] = None


def apple_client_secret() -> Optional[str]:
    """Signed client secret for Apple's token/revoke endpoints (needs APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY)."""
    team, kid = os.environ.get("APPLE_TEAM_ID"), os.environ.get("APPLE_KEY_ID")
    # accept the .p8 text pasted on one line, with or without the BEGIN/END lines
    body = re.sub(r"-----(BEGIN|END) PRIVATE KEY-----|\\n|\s", "", os.environ.get("APPLE_PRIVATE_KEY", ""))
    if not (team and kid and len(body) >= 100):
        return None
    key = "-----BEGIN PRIVATE KEY-----\n" + "\n".join(body[i:i + 64] for i in range(0, len(body), 64)) + "\n-----END PRIVATE KEY-----\n"
    t = int(time.time())
    return jwt.encode({"iss": team, "iat": t, "exp": t + 3600, "aud": "https://appleid.apple.com", "sub": APPLE_BUNDLE_ID}, key, algorithm="ES256", headers={"kid": kid})


APPLE_BUNDLE_ID = "com.emergent.socialglow.wfyyco"


async def apple_refresh_token(code: str) -> Optional[str]:
    secret = apple_client_secret()
    if not secret or not code:
        return None
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.post("https://appleid.apple.com/auth/token", data={"client_id": APPLE_BUNDLE_ID, "client_secret": secret, "code": code, "grant_type": "authorization_code"})
        return r.json().get("refresh_token") if r.status_code == 200 else None
    except Exception as e:
        logger.warning("apple code exchange failed: %s", type(e).__name__)
        return None


async def apple_revoke(refresh_token: str) -> bool:
    secret = apple_client_secret()
    if not secret:
        logger.warning("apple revoke skipped: Apple key not configured")
        return False
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.post("https://appleid.apple.com/auth/revoke", data={"client_id": APPLE_BUNDLE_ID, "client_secret": secret, "token": refresh_token, "token_type_hint": "refresh_token"})
        return r.status_code == 200
    except Exception as e:
        logger.warning("apple revoke failed: %s", type(e).__name__)
        return False


@api.post("/auth/apple")
async def apple_login(body: AppleIn):
    """Sign in with Apple (iPhone): verify Apple's identity token, then issue VlBΞ's own login token."""
    auds = [a.strip() for a in os.environ.get("APPLE_AUDIENCES", "").split(",") if a.strip()]
    try:
        key = (await asyncio.to_thread(_apple_jwks.get_signing_key_from_jwt, body.identity_token)).key
        claims = jwt.decode(body.identity_token, key, algorithms=["RS256"], audience=auds, issuer="https://appleid.apple.com")
    except Exception as e:
        logger.warning("apple sign-in rejected: %s", type(e).__name__)
        raise HTTPException(401, "Apple sign-in couldn't be verified")
    sub = claims["sub"]
    email = verified_apple_email(claims)
    user = await db.users.find_one({"apple_sub": sub}, {"_id": 0})
    if not user and email and claims.get("email_verified") in (True, "true"):
        user = await db.users.find_one({"email": email}, {"_id": 0})  # same person who signed up with email/Google
        if user:
            await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"apple_sub": sub}})
    if user and user.get("apple_unlinked"):
        raise HTTPException(403, "Apple sign-in is turned off for this account. Sign in another way and re-link it in Settings.")
    if user and (IS_PROD and (user.get("email") or "").endswith(DEMO_DOMAIN) or user.get("deleted_at")):
        raise HTTPException(401, "This account can't sign in")
    if not user:
        if email in {OWNER_EMAIL.lower(), os.environ.get("ADMIN_EMAIL", "").strip().lower()}:
            raise HTTPException(403, "Sign in to your existing staff account first")
        name = (body.name or "").strip()[:60] or (email.split("@")[0] if email else "VlBΞ friend")
        base = (email.split("@")[0] if email and "privaterelay" not in email else name.replace(" ", "").lower()) or "vibe"
        user = {"user_id": new_id("user"), "email": email or f"{sub[:16]}@apple.private", "apple_sub": sub, "name": name,
                "username": await unique_username(base), "avatar": None, "bio": "", "away_message": "", "last_seen": now(),
                "created_at": now(), "phone_required": True}
        await db.users.insert_one(dict(user))
        user.pop("_id", None)
    elif body.name and not user.get("name"):
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"name": body.name.strip()[:60]}})
    if body.authorization_code and (rt := await apple_refresh_token(body.authorization_code)):  # kept so deletion can revoke it
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"apple_refresh_token": rt}})
    return {"token": issue_token(user["user_id"], user.get("token_version", 0)), "user": await me(await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}))}




@api.post("/me/heartbeat")
async def presence_heartbeat(user=Depends(current_user)):
    """App open & connected: keeps you 'online' (current_user already stamps last_seen). Returns your presence so other devices stay in sync."""
    u = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    p = public_user(u)
    return {"status": p["status"], "status_choice": p.get("status_choice"), "away_message": p["away_message"], "away_until": p["away_until"], "presence_privacy": p.get("presence_privacy")}


@api.get("/auth/me")
async def me(user=Depends(current_user)):
    if user.get("email") == OWNER_EMAIL:
        user = await ensure_wallet(user["user_id"]) or user  # owner's free coins top up on sign-in
    return {**public_user(user), "email": user["email"], "banned": ban_message(user), "live_tutorial_done": bool(user.get("live_tutorial_done")),
            "discord_connected": bool(user.get("discord_webhook")), "notice": user.get("pending_notice"), "role": user.get("role", "user"),
            "needs_birthday": not user.get("birthdate") and user.get("role") != "admin", "is_minor": is_minor(user),
            "can_access_admin_wallet": wallet_admin_allowed(user, OWNER_EMAIL, os.environ.get("ADMIN_EMAIL")),
            "needs_phone": bool(user.get("phone_required")) and not user.get("phone_verified") and ig.twilio_ready(),
            "phone": user.get("phone"), "phone_verified": bool(user.get("phone_verified")), "wallpaper": user.get("wallpaper"),
            "email_digest": bool(user.get("email_digest")), "sms_alerts": bool(user.get("sms_alerts")),
            "shared_scheme": user.get("shared_scheme") or None, "shared_scheme_uses": user.get("shared_scheme_uses", 0),
            "safety_checkin_seen": bool(user.get("safety_checkin_seen")), "is_private": bool(user.get("is_private")),
            "logins": login_methods(user),
            "logins_off": [k for k in ("google", "apple") if user.get(f"{k}_unlinked")],
            **({"support_waiting": await support_waiting_count()} if user.get("role") == "admin" else {}),
            "gifted_schemes": [{"id": g["id"], "from_name": g.get("from_name", "")} for g in user.get("gifted_schemes") or []],
            "scheme_crown": crowned(user),
            "language": user.get("language") or "English (US)", "language_set": bool(user.get("language_set")),
            "privacy": {"share_off": bool((user.get("privacy") or {}).get("share_off")), **{k: shares({"privacy": {**(user.get("privacy") or {}), "share_off": False}}, k) for k in PRIVACY_KEYS}},
            **{k: user.get(k, d) for k, d in PREFS.items()}}


# owner controls (what others may leave on my posts) + viewer controls (what I see)
PREFS = {"tutorial": "", "comments_enabled": True, "photo_comments": True, "gif_comments": True, "voice_comments": True,
         "hide_gif_comments": False, "hide_photo_comments": False, "hide_voice_comments": False}


@api.post("/me/ack-notice")
async def ack_notice(user=Depends(current_user)):
    await db.users.update_one({"user_id": user["user_id"]}, {"$unset": {"pending_notice": ""}})
    return {"ok": True}


@api.delete("/me")
async def delete_account(user=Depends(current_user)):
    """Erase the account and all personal data. Payment records are anonymized (kept only for tax/fraud law)."""
    uid = user["user_id"]
    if user.get("apple_refresh_token"):  # Apple 5.1.1(v): revoke Sign in with Apple on deletion
        await apple_revoke(user["apple_refresh_token"])
    if user.get("game_ingress") and livekit_cfg():  # free the streamer's reusable game-stream link
        with suppress(Exception):
            from livekit import api as lk
            cfg = livekit_cfg()
            a = lk.LiveKitAPI(cfg[2].replace("wss://", "https://"), cfg[0], cfg[1])
            try:
                await a.ingress.delete_ingress(lk.DeleteIngressRequest(ingress_id=user["game_ingress"]["id"]))
            finally:
                await a.aclose()
    pids = [p["post_id"] async for p in db.posts.find({"user_id": uid}, {"post_id": 1})]
    sids = [s["stream_id"] async for s in db.streams.find({"user_id": uid}, {"stream_id": 1})]
    await db.comments.delete_many({"$or": [{"user_id": uid}, {"post_id": {"$in": pids}}]})
    await db.posts.delete_many({"user_id": uid})
    await db.posts.update_many({}, {"$pull": {"likes": uid}})
    await db.messages.delete_many({"$or": [{"sender_id": uid}, {"recipient_id": uid}]})
    await db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
    for col, f in (("stream_chat", {"$or": [{"user_id": uid}, {"stream_id": {"$in": sids}}]}), ("stream_gifts", {"$or": [{"sender_id": uid}, {"stream_id": {"$in": sids}}]}),
                   ("stream_frames", {"stream_id": {"$in": sids}}), ("streams", {"user_id": uid}), ("transactions", {"user_id": uid}),
                   ("payouts", {"user_id": uid}), ("user_sessions", {"user_id": uid}), ("moderation_events", {"user_id": uid}),
                   ("meta_connections", {"user_id": uid}), ("blocks", {"$or": [{"blocker_id": uid}, {"blocked_id": uid}]}),
                   ("gamer_profiles", {"user_id": uid}), ("scheme_votes", {"$or": [{"voter_id": uid}, {"owner_id": uid}]}), ("gamer_swipes", {"$or": [{"from_id": uid}, {"to_id": uid}]}), ("tribe_members", {"user_id": uid}), ("tribe_messages", {"user_id": uid}),
                   ("contact_perms", {"$or": [{"owner_id": uid}, {"other_id": uid}]}), ("calls", {"$or": [{"caller_id": uid}, {"callee_id": uid}]}),
                   ("subscriptions", {"$or": [{"subscriber_id": uid}, {"streamer_id": uid}]}), ("ai_buddy", {"user_id": uid}), ("age_reports", {"$or": [{"target_id": uid}, {"reporter_id": uid}]})):
        await db[col].delete_many(f)
    await db.files.update_many({"owner_id": uid}, {"$set": {"is_deleted": True, "owner_id": None}})
    await db.orders.update_many({"user_id": uid}, {"$set": {"user_id": None, "ip": None, "user_agent": None, "anonymized": True}})
    await db.user_sounds.update_many({"user_id": uid}, {"$set": {"is_deleted": True, "deleted_at": now()}})
    await db.users.delete_one({"user_id": uid})
    return {"deleted": True}


class ProfileIn(BaseModel):
    name: Optional[str] = None
    username: Optional[str] = None
    bio: Optional[str] = None
    away_message: Optional[str] = Field(None, max_length=150)
    away_hours: Optional[int] = None  # 1, 8, 24 or 0 = until I remove it
    status: Optional[str] = None
    presence_privacy: Optional[str] = None
    avatar: Optional[str] = None
    comments_enabled: Optional[bool] = None
    photo_comments: Optional[bool] = None
    gif_comments: Optional[bool] = None
    voice_comments: Optional[bool] = None
    hide_gif_comments: Optional[bool] = None
    hide_photo_comments: Optional[bool] = None
    hide_voice_comments: Optional[bool] = None
    # MySpace-style profile page
    headline: Optional[str] = None
    mood: Optional[str] = None
    about_me: Optional[str] = None
    want_to_meet: Optional[str] = None
    profile_theme: Optional[str] = None
    top_friends: Optional[list[str]] = None
    song: Optional[dict] = None  # {path, title, artist} or {} to remove
    banner: Optional[str] = None  # uploaded image path, "" to remove
    tutorial: Optional[str] = None  # done | skipped
    language: Optional[str] = None  # app language name, e.g. "Spanish"
    style: Optional[dict] = None  # name/@ colours, fonts, page background, card colours, section layout
    tts_voice: Optional[str] = None
    family_name: Optional[str] = None  # streamer's subscriber family, "" to remove
    is_private: Optional[bool] = None  # private account: only approved followers see posts, Glimpses and photos


PROFILE_THEMES = ("midnight", "bubblegum", "toxic", "sunset", "ocean", "glitter")
HEX_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")
NAME_FONTS = ("default", "graffiti", "bungee", "pacifico", "pixel", "bangers", "neon", "lobster")
PAGE_SECTIONS = ("song", "status", "about", "meet", "top8", "badges")
STYLE_COLORS = ("name_color", "handle_color", "glow_color", "bg_color", "bg_color2", "card_color", "border_color", "button_color", "text_color")


async def clean_style(s: dict, uid: str) -> dict:
    out: dict = {}
    for k in STYLE_COLORS:
        v = s.get(k)
        if v:
            if not isinstance(v, str) or not HEX_RE.match(v):
                raise HTTPException(400, f"Pick a valid color for {k.replace('_', ' ')}")
            out[k] = v.upper()
    if s.get("name_font") in NAME_FONTS and s["name_font"] != "default":
        out["name_font"] = s["name_font"]
    if s.get("name_glow"):
        out["name_glow"] = True
    if s.get("handle_glow"):
        out["handle_glow"] = True
    bg = s.get("bg_type") or "theme"
    if bg not in ("theme", "solid", "gradient", "photo"):
        raise HTTPException(400, "Unknown background type")
    out["bg_type"] = bg
    if bg == "photo":
        img = s.get("bg_image")
        rec = img and await db.files.find_one({"storage_path": img, "owner_id": uid}, {"_id": 0, "content_type": 1})
        if not rec or not (rec.get("content_type") or "image/").startswith("image/"):
            raise HTTPException(400, "Upload a background photo first")
        out["bg_image"] = img
    order = [x for x in dict.fromkeys(s.get("sections_order") or []) if x in PAGE_SECTIONS]
    out["sections_order"] = order + [x for x in PAGE_SECTIONS if x not in order]
    out["hidden_sections"] = [x for x in dict.fromkeys(s.get("hidden_sections") or []) if x in PAGE_SECTIONS]
    out["everywhere"] = s.get("everywhere", True) is not False
    return out


@api.patch("/me")
async def update_me(body: ProfileIn, user=Depends(current_user)):
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    if "family_name" in upd and is_minor(user):
        raise HTTPException(403, "This isn't available for users under 18.")
    if "family_name" in upd:
        upd["family_name"] = re.sub(r"\s+", " ", upd["family_name"]).strip()[:24]
    await check_text(user, upd.get("family_name"), upd.get("name"), upd.get("username"), upd.get("bio"), upd.get("away_message"), upd.get("headline"), upd.get("mood"),
                     upd.get("about_me"), upd.get("want_to_meet"), where="profile")
    for k, n in (("headline", 80), ("mood", 40), ("about_me", 1500), ("want_to_meet", 600)):
        if k in upd:
            upd[k] = upd[k].strip()[:n]
    if "status" in upd and upd["status"] not in PRESENCE:
        raise HTTPException(400, "Pick a status")
    if "presence_privacy" in upd and upd["presence_privacy"] not in PRESENCE_PRIVACY:
        raise HTTPException(400, "Pick who can see your status")
    if "away_message" in upd:
        upd["away_message"] = upd["away_message"].strip()[:150]
        hrs = upd.pop("away_hours", None)
        if hrs not in (None, 0, 1, 8, 24):
            raise HTTPException(400, "Pick 1, 8 or 24 hours, or until you remove it")
        upd["away_until"] = now() + timedelta(hours=hrs) if hrs and upd["away_message"] else None
    upd.pop("away_hours", None)
    if "avatar" in upd:  # only your own uploaded image; "" removes it (initial shows instead)
        if not upd["avatar"]:
            upd["avatar"] = None
        elif upd["avatar"] != user.get("avatar"):
            rec = await db.files.find_one({"storage_path": upd["avatar"], "owner_id": user["user_id"], "is_deleted": False}, {"_id": 0, "content_type": 1})
            if not rec or not re.fullmatch(r"image/(jpeg|jpg|png|webp|heic|heif|gif)", (rec.get("content_type") or "").lower()):
                raise HTTPException(400, "Upload a photo (JPG, PNG or WebP) first")
    if "language" in upd:
        upd["language"] = re.sub(r"[^\w\s()\-'.,]", "", upd["language"]).strip()[:40] or "English (US)"
        upd["language_set"] = True
    if "tutorial" in upd and upd["tutorial"] not in ("done", "skipped", "reset"):
        raise HTTPException(400, "Bad tutorial state")
    if upd.get("tutorial") == "reset":
        upd["tutorial"] = ""
    if "profile_theme" in upd and upd["profile_theme"] not in PROFILE_THEMES:
        raise HTTPException(400, "Unknown profile theme")
    if "style" in upd:
        upd["style"] = await clean_style(upd["style"], user["user_id"])
    if "tts_voice" in upd and upd["tts_voice"] not in VOICES:
        raise HTTPException(400, "Unknown voice")
    if "top_friends" in upd:
        ids = list(dict.fromkeys(upd["top_friends"]))[:8]
        fol = set(await following_ids(user["user_id"]))
        ok = {u["user_id"] async for u in db.users.find({"user_id": {"$in": [i for i in ids if i in fol]}, "ghost": {"$ne": True}}, {"user_id": 1})}
        upd["top_friends"] = [i for i in ids if i in ok and i != user["user_id"]]
    if "banner" in upd and upd["banner"]:
        rec = await db.files.find_one({"storage_path": upd["banner"], "owner_id": user["user_id"]}, {"_id": 0, "content_type": 1})
        if not rec or not (rec.get("content_type") or "image/").startswith("image/"):
            raise HTTPException(400, "Upload a banner image first")
    if "song" in upd:
        sg = upd["song"] or {}
        advanced_keys = ("start_sec", "end_sec", "volume", "original_volume", "fade_in", "fade_out", "loop", "beat_sync", "bpm", "label", "lyrics", "context")
        if isinstance(sg, dict) and (any(k in sg for k in advanced_keys) or sg.get("sound_id") or sg.get("builtin") or sg.get("source") in ("freesound", "builtin", "upload", "sound", "saved_sound", "library")):
            # Universal selection: clip range, fades, volumes, loop, beat sync, lyrics, licensing enforced here.
            try:
                upd["song"] = await normalize_music_selection(sg, "profile", user)
            except HTTPException as e:
                if e.status_code == 400 and "song" in str(e.detail).lower() and "library" in str(e.detail).lower():
                    raise HTTPException(400, "That song isn't available right now. Pick another one.")
                raise
        else:
            # Every theme-song path (including legacy deezer_id/path shapes) goes through the same 30s validator.
            if sg.get("deezer_id") and not sg.get("ext_id"):
                sg = {**sg, "source": "deezer", "ext_id": str(sg["deezer_id"])}
            elif sg.get("path") and not sg.get("source"):
                sg = {**sg, "source": "upload"}
            if not sg:
                upd["song"] = None
            else:
                upd["song"] = await normalize_music_selection(sg, "profile", user)
    if user.get("role") != "admin" and "name" in upd and upd["name"] != user.get("name") and "admin" in upd["name"].casefold():
        raise HTTPException(400, "This name is reserved for VlBΞ staff")
    if "username" in upd:
        un = upd["username"].strip().lstrip("@").lower()
        if user.get("role") != "admin" and un != user.get("username") and ("admin" in un or un == "arelmasin"):
            raise HTTPException(400, "This username is reserved for VlBΞ staff")
        if not re.fullmatch(r"[a-z0-9_.]{3,20}", un):
            raise HTTPException(400, "Username must be 3-20 letters, numbers, dots or underscores")
        if await db.users.find_one({"username": un, "user_id": {"$ne": user["user_id"]}}):
            raise HTTPException(409, "That @username is taken")
        upd["username"] = un
    if upd.get("is_private") is False and user.get("is_private"):  # going public: everyone waiting is let in
        reqs = [r["from_id"] async for r in db.follow_requests.find({"to_id": user["user_id"]}, {"_id": 0, "from_id": 1})]
        for rid in reqs:
            with suppress(DuplicateKeyError):
                await db.follows.insert_one({"follower_id": rid, "following_id": user["user_id"], "created_at": now()})
        await db.follow_requests.delete_many({"to_id": user["user_id"], "from_id": {"$in": reqs}})
    if upd:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": upd})
        old = user.get("avatar")
        if "avatar" in upd and old and old != upd["avatar"]:
            # old profile picture: no longer served (and not reused by any post or Glimpse)
            if not await db.posts.find_one({"$or": [{"image": old}, {"thumbnail": old}]}, {"_id": 1}) and not await db.glimpses.find_one({"media_path": old}, {"_id": 1}):
                await db.files.update_one({"storage_path": old, "owner_id": user["user_id"]}, {"$set": {"is_deleted": True, "deleted_at": now()}})
                _MEDIA_CACHE.pop(old, None)


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    email: EmailStr
    code: str
    password: str


@api.post("/auth/forgot")
async def forgot_password(body: ForgotIn):
    if not ig.email_ready():
        raise HTTPException(503, "Password reset by email isn't set up yet")
    u = await db.users.find_one({"email": body.email.strip().lower()}, {"_id": 0})
    if u and not u.get("ghost") and u.get("password_hash"):
        recent = await db.password_resets.count_documents({"user_id": u["user_id"], "created_at": {"$gte": now() - timedelta(hours=1)}})
        if recent < 5:
            code = f"{pysecrets.randbelow(1_000_000):06d}"
            await db.password_resets.insert_one({"user_id": u["user_id"], "code_hash": ig.code_hash(code), "attempts": 0, "used": False,
                                                 "expires_at": now() + timedelta(minutes=15), "created_at": now()})
            await ig.send_email(u["email"], "Your VlBΞ reset code", ig.email_shell("Reset your password",
                f"<p>Your code is:</p><p style='font-size:32px;font-weight:bold;letter-spacing:6px'>{code}</p><p>It expires in 15 minutes. If you didn't ask for this, ignore this email.</p>"))
    return {"ok": True}  # same answer whether or not the email exists


@api.post("/auth/reset")
async def reset_password(body: ResetIn):
    if len(body.password) < 6:
        raise HTTPException(400, "Password must be at least 6 characters")
    u = await db.users.find_one({"email": body.email.strip().lower()}, {"_id": 0, "user_id": 1})
    r = u and await db.password_resets.find_one({"user_id": u["user_id"], "used": False, "expires_at": {"$gt": now()}}, sort=[("created_at", -1)])
    if not r or r["attempts"] >= 5:
        raise HTTPException(400, "That code is wrong or expired. Ask for a new one.")
    if not hmac.compare_digest(r["code_hash"], ig.code_hash(body.code.strip())):
        await db.password_resets.update_one({"_id": r["_id"]}, {"$inc": {"attempts": 1}})
        raise HTTPException(400, "That code is wrong or expired. Ask for a new one.")
    new_hash = await run_password_work(pwd.hash, body.password)
    claim = await db.password_resets.update_one({"_id": r["_id"], "used": False, "attempts": {"$lt": 5}, "expires_at": {"$gt": now()}}, {"$set": {"used": True}})
    if not claim.modified_count:
        raise HTTPException(400, "That code is wrong or expired. Ask for a new one.")
    # new password signs out every other device (old login tokens stop working)
    await db.users.update_one({"user_id": u["user_id"]}, {"$set": {"password_hash": new_hash}, "$inc": {"token_version": 1}})
    await db.user_sessions.delete_many({"user_id": u["user_id"]})
    return {"ok": True}


class PhoneIn(BaseModel):
    phone: str
    code: Optional[str] = None


E164 = re.compile(r"^\+[1-9]\d{7,14}$")


@api.post("/me/phone/start")
async def phone_start(body: PhoneIn, user=Depends(current_user)):
    if not ig.twilio_ready():
        raise HTTPException(503, "Phone verification isn't set up yet")
    phone = re.sub(r"[\s()-]", "", body.phone)
    if not E164.match(phone):
        raise HTTPException(400, "Enter your number with country code, like +15551234567")
    if await db.users.find_one({"phone": phone, "phone_verified": True, "user_id": {"$ne": user["user_id"]}}, {"_id": 1}):
        raise HTTPException(409, "That number is already used by another account")
    ai_limit(f"sms:{user['user_id']}", 5)
    try:
        await ig.twilio_send_code(phone)
    except Exception as e:
        logger.warning("twilio send failed: %s", e)
        raise HTTPException(400, "Couldn't text that number. Check it and try again.")
    return {"sent": True}


@api.post("/me/phone/check")
async def phone_check(body: PhoneIn, user=Depends(current_user)):
    if not ig.twilio_ready():
        raise HTTPException(503, "Phone verification isn't set up yet")
    phone = re.sub(r"[\s()-]", "", body.phone)
    try:
        ok = E164.match(phone) and body.code and await ig.twilio_check_code(phone, body.code.strip())
    except Exception as e:
        logger.warning("twilio check failed: %s", e)
        ok = False
    if not ok:
        raise HTTPException(400, "That code didn't work. Try again.")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"phone": phone, "phone_verified": True}})
    return {"verified": True}


class NotifyPrefsIn(BaseModel):
    email_digest: Optional[bool] = None
    email_live_alerts: Optional[bool] = None
    sms_alerts: Optional[bool] = None


@api.put("/me/notify")
async def notify_prefs(body: NotifyPrefsIn, user=Depends(current_user)):
    upd = body.model_dump(exclude_none=True)
    if upd.get("sms_alerts") and not user.get("phone_verified"):
        raise HTTPException(400, "Verify your phone number first")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": upd})
    return {"ok": True, "email_ready": ig.email_ready(), "sms_ready": ig.sms_ready()}


@api.get("/me/notify")
async def notify_status(user=Depends(current_user)):
    return {"email_digest": bool(user.get("email_digest")), "email_live_alerts": bool(user.get("email_live_alerts")), "sms_alerts": bool(user.get("sms_alerts")), "phone": user.get("phone"),
            "phone_verified": bool(user.get("phone_verified")), "email_ready": ig.email_ready(), "sms_ready": ig.sms_ready(), "verify_ready": ig.twilio_ready()}


async def sms_live_alerts(host: dict, title: str):
    """Text followers who opted in when someone they follow goes live (max once per host per 6h, same age group only)."""
    if not ig.sms_ready() or host.get("ghost"):
        return
    fids = [f["follower_id"] async for f in db.follows.find({"following_id": host["user_id"]}, {"follower_id": 1})]
    hidden = set(await hidden_for(host))
    since = now() - timedelta(hours=6)
    async for u in db.users.find({"user_id": {"$in": fids}, "sms_alerts": True, "phone_verified": True, "suspended": {"$ne": True}}, {"_id": 0}).limit(200):
        if u["user_id"] in hidden or not shares(u, "alerts") or await db.sms_log.find_one({"user_id": u["user_id"], "host_id": host["user_id"], "created_at": {"$gte": since}}, {"_id": 1}):
            continue
        name = host.get("username") or host["name"]
        if await ig.send_sms(u["phone"], f"VlBΞ: @{name} is live now — {title[:60]}. Reply STOP to opt out."):
            await db.sms_log.insert_one({"user_id": u["user_id"], "host_id": host["user_id"], "created_at": now()})


async def digest_loop():
    """Weekly activity summary emails for members who turned them on."""
    while True:
        await asyncio.sleep(3600)
        if perf_runtime.current_mode() == "protect":
            logger.info("digest run deferred: memory protect mode is active")
            continue
        try:
            await send_digests()
        except Exception as e:
            logger.warning("digest run failed: %s", e)
        try:
            await award_weekly_gifters()
        except Exception as e:
            logger.warning("weekly gifter awards failed: %s", e)
        try:
            await send_safety_digest()
        except Exception as e:
            logger.warning("safety digest failed: %s", e)


async def safety_digest_data() -> dict:
    t = now()
    since = t - timedelta(days=7)
    reasons = {c["_id"]: c["n"] async for c in db.reports.aggregate([{"$match": {"created_at": {"$gte": since}}}, {"$group": {"_id": "$reason", "n": {"$sum": 1}}}])}
    closed = await db.reports.aggregate([{"$match": {"closed_at": {"$gte": since}, "status": {"$ne": "open"}}},
                                         {"$group": {"_id": {"t": {"$concat": ["$kind", ":", "$target_id"]}, "c": "$closed_at"}, "first": {"$min": "$created_at"}}},
                                         {"$group": {"_id": None, "n": {"$sum": 1}, "ms": {"$avg": {"$subtract": ["$_id.c", "$first"]}}}}]).to_list(1)
    overdue = await db.posts.count_documents({"auto_hidden": True, "review_requested": True, "review_requested_at": {"$lt": t - timedelta(hours=REVIEW_OVERDUE_HOURS)}})
    open_n = len(await db.reports.distinct("target_id", {"status": "open"}))
    return {"new": sum(reasons.values()), "reasons": sorted(((REPORT_REASONS.get(k, k), n) for k, n in reasons.items()), key=lambda x: -x[1]),
            "reviewed": closed[0]["n"] if closed else 0, "avg_hours": round((closed[0]["ms"] or 0) / 3600000, 1) if closed else 0,
            "overdue": overdue, "open": open_n, "claims": await db.coin_claims.count_documents({"status": "open"})}


async def send_safety_digest(force: bool = False) -> int:
    """Monday safety summary email to every admin (once per week)."""
    t = now()
    wk = f"{t.isocalendar()[0]}-W{t.isocalendar()[1]:02d}"
    if not ig.email_ready() or (not force and (t.weekday() != 0 or await db.safety_digests.find_one({"week": wk}))):
        return 0
    d = await safety_digest_data()
    rows = "".join(f"<li>{h(k)}: <b>{n}</b></li>" for k, n in d["reasons"][:6]) or "<li>No new reports 🎉</li>"
    body = (f"<p><b>{d['new']}</b> new reports this week · <b>{d['reviewed']}</b> reviewed · average time to act <b>{d['avg_hours']}h</b></p>"
            f"<ul>{rows}</ul><p>⏰ Overdue second looks: <b>{d['overdue']}</b><br>📋 Still open: <b>{d['open']}</b><br>🪙 Missing-coin claims: <b>{d['claims']}</b></p>"
            "<p>Open VlBΞ › Settings › Admin control › Reports to review.</p>")
    n = 0
    async for a in db.users.find({"role": "admin", "email": {"$regex": "@"}}, {"_id": 0, "email": 1}):
        if not a["email"].endswith(DEMO_DOMAIN) and await ig.send_email(a["email"], "VlBΞ weekly safety digest", ig.email_shell("Your weekly safety digest", body)):
            n += 1
    if not force:
        await db.safety_digests.update_one({"week": wk}, {"$setOnInsert": {"week": wk, "sent": n, "created_at": t}}, upsert=True)
    return n





async def send_digests():
    if ig.email_ready():
        cutoff = now() - timedelta(days=7)
        async for u in db.users.find({"email_digest": True, "suspended": {"$ne": True}, "$or": [{"last_digest_at": {"$lt": cutoff}}, {"last_digest_at": {"$exists": False}}]},
                                     {"_id": 0}).limit(200):
            uid = u["user_id"]
            pids = [p["post_id"] async for p in db.posts.find({"user_id": uid}, {"post_id": 1})]
            followers = await db.follows.count_documents({"following_id": uid, "created_at": {"$gte": cutoff}})
            comments = await db.comments.count_documents({"post_id": {"$in": pids}, "user_id": {"$ne": uid}, "created_at": {"$gte": cutoff}})
            lives = await db.streams.count_documents({"user_id": {"$in": [f["following_id"] async for f in db.follows.find({"follower_id": uid}, {"following_id": 1})]},
                                                      "created_at": {"$gte": cutoff}})
            await db.users.update_one({"user_id": uid}, {"$set": {"last_digest_at": now()}})
            if (followers or comments or lives) and shares(u, "alerts"):
                await ig.send_email(u.get("email"), "Your week on VlBΞ", ig.email_shell(f"Here's your week, {h(u['name'])}",
                    f"<ul><li><b>{followers}</b> new followers</li><li><b>{comments}</b> new comments on your posts</li>"
                    f"<li><b>{lives}</b> lives from people you follow</li></ul><p>Turn these emails off anytime in Settings.</p>"))


class WallpaperIn(BaseModel):
    path: Optional[str] = None  # None removes it


async def checked_wallpaper(path: Optional[str], uid: str) -> Optional[str]:
    if not path:
        return None
    rec = await db.files.find_one({"storage_path": path, "owner_id": uid}, {"_id": 0, "content_type": 1})
    if not rec or not (rec.get("content_type") or "image/").startswith("image/"):
        raise HTTPException(400, "Upload a photo first")
    if not await image_is_safe(path):
        raise HTTPException(400, "That picture can't be used. Wallpapers can't show nudity, violence or racism.")
    return path


@api.put("/me/wallpaper")
async def set_app_wallpaper(body: WallpaperIn, user=Depends(current_user)):
    wp = await checked_wallpaper(body.path, user["user_id"])
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"wallpaper": wp}})
    return {"wallpaper": wp}


@api.put("/streams/{sid}/wallpaper")
async def set_stream_wallpaper(sid: str, body: WallpaperIn, user=Depends(current_user)):
    st = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True}, {"_id": 1})
    if not st:
        raise HTTPException(404, "Live stream not found")
    wp = await checked_wallpaper(body.path, user["user_id"])
    await db.streams.update_one({"stream_id": sid}, {"$set": {"wallpaper": wp}})
    return {"wallpaper": wp}


class BirthdayIn(BaseModel):
    birthdate: _date


@api.post("/me/birthday")
async def set_birthday(body: BirthdayIn, user=Depends(current_user)):
    if user.get("birthdate"):
        raise HTTPException(409, "Your birthday is already set. Contact VlBΞ support to change it.")
    bd = check_birthdate(body.birthdate)
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"birthdate": bd}})
    return {"ok": True, "is_minor": bd > adult_cutoff()}


async def admin_only(user=Depends(current_user)):
    if user.get("role") != "admin":
        raise HTTPException(403, "Admins only")
    return user


async def adult_user(user=Depends(current_user)):
    if not user.get("birthdate") and user.get("role") != "admin":
        raise HTTPException(403, "Set your birthday before using this feature.")
    if is_minor(user):
        raise HTTPException(403, "This isn't available for users under 18.")
    return user


class AgeReportIn(BaseModel):
    note: str = ""


@api.post("/users/{uid}/report-age")
async def report_age(uid: str, body: AgeReportIn, user=Depends(current_user)):
    if uid == user["user_id"] or not await can_see(user, uid):
        raise HTTPException(404, "User not found")
    if await db.age_reports.find_one({"target_id": uid, "reporter_id": user["user_id"], "status": "open"}, {"_id": 1}):
        return {"ok": True, "already": True}
    await db.age_reports.insert_one({"id": new_id("agr"), "target_id": uid, "reporter_id": user["user_id"], "note": body.note.strip()[:500],
                                     "status": "open", "created_at": now()})
    return {"ok": True}


@api.get("/admin/age-reports")
async def age_reports(user=Depends(admin_only)):
    rs = await db.age_reports.find({}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    ids = list({r["target_id"] for r in rs} | {r["reporter_id"] for r in rs})
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids}}, {"_id": 0})}
    out = []
    for r in rs:
        t = us.get(r["target_id"]) or {}
        out.append({**r, "created_at": iso(r["created_at"]), "target": {"user_id": r["target_id"], "name": t.get("name"), "username": t.get("username"),
                    "email": t.get("email"), "birthdate": t.get("birthdate"), "suspended": bool(t.get("suspended"))},
                    "reporter": (us.get(r["reporter_id"]) or {}).get("username")})
    return out


@api.post("/admin/age-reports/{rid}/{action}")
async def age_report_action(rid: str, action: str, user=Depends(admin_only)):
    r = await db.age_reports.find_one({"id": rid}, {"_id": 0})
    if not r or action not in ("ban", "dismiss"):
        raise HTTPException(404, "Report not found")
    if action == "ban":
        await ban_user(r["target_id"], "age_fraud", {"by": user["user_id"], "report": rid})
        t = await db.users.find_one({"user_id": r["target_id"]}, {"_id": 0, "password_hash": 0}) or {}
        # Evidence record kept for the admin to file with the authorities (e.g. NCMEC CyberTipline / local police).
        await db.authority_reports.insert_one({"id": new_id("auth"), "report_id": rid, "user_id": r["target_id"], "email": t.get("email"),
                                               "username": t.get("username"), "birthdate": t.get("birthdate"), "reason": "Misrepresenting age",
                                               "status": "to_file", "created_at": now()})
    await db.age_reports.update_many({"target_id": r["target_id"], "status": "open"}, {"$set": {"status": "banned" if action == "ban" else "dismissed"}})
    return {"ok": True}


# ---------------- Files ----------------
async def bounded_upload(file: UploadFile, limit: int, message: str) -> bytes:
    try:
        return await read_upload_limited(file, limit)
    except UploadTooLarge:
        raise HTTPException(413, message)


@api.post("/upload")
async def upload(file: UploadFile = File(...), user=Depends(current_user)):
    ctype = (file.content_type or "image/jpeg").lower()
    # only media we display; SVG/HTML etc. could carry scripts when opened from our domain
    if not (re.fullmatch(r"image/(jpeg|jpg|png|webp|heic|heif|gif)", ctype) or ctype.startswith(("video/", "audio/")) or ctype == "application/pdf"):
        raise HTTPException(415, "That file type isn't supported. Use a photo, video or audio file.")
    ai_limit(f"upload:{user['user_id']}", 200, "You've uploaded a lot this hour. Try again in a bit.")
    limit = 200 if ctype.startswith("video/") else 40 if ctype.startswith("audio/") else 15
    # UploadFile already spools large multipart files to disk; stream that spool straight to object storage.
    size = await run_in_threadpool(_upload_size, file.file)
    ext = (file.filename or "img.jpg").rsplit(".", 1)[-1].lower()[:5] or "jpg"
    if not re.fullmatch(r"[a-z0-9]{1,5}", ext):
        ext = "bin"
    path = f"{APP_NAME}/uploads/{user['user_id']}/{uuid.uuid4().hex}.{ext}"
    try:
        if size is None:  # non-seekable stream fallback keeps the old behaviour
            data = await bounded_upload(file, limit * 1024 * 1024, f"File too large (max {limit}MB)")
            res = await run_in_threadpool(put_object, path, data, file.content_type or "image/jpeg")
        else:
            if size > limit * 1024 * 1024:
                raise HTTPException(413, f"File too large (max {limit}MB)")
            res = await run_in_threadpool(put_object_stream, path, file.file, size, file.content_type or "image/jpeg")
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 402:
            raise HTTPException(402, "Storage credits exhausted")
        raise HTTPException(502, "Upload failed")
    await db.files.insert_one({"storage_path": res["path"], "owner_id": user["user_id"], "content_type": file.content_type,
                               "original_name": file.filename, "created_at": now(), "is_deleted": False})
    return {"path": res["path"]}


def _upload_size(fileobj):
    try:
        fileobj.seek(0, os.SEEK_END)
        size = fileobj.tell()
        fileobj.seek(0)
        return int(size)
    except Exception:
        return None


# Bounded in-memory caches. Large media streams from object storage instead of being held in RAM.
_MEDIA_CACHE_MAX = 32 * 1024 * 1024
_MEDIA_CACHE_MAX_ITEM = 8 * 1024 * 1024
_SMALL_MEDIA_CACHE_MAX = 1024 * 1024  # cache small images/assets only; video and audio always stream
_MEDIA_CACHE = BoundedTTLCache("media", max_bytes=_MEDIA_CACHE_MAX, max_item=_MEDIA_CACHE_MAX_ITEM,
                               ttl_sec=600.0, max_entries=96)
_WP_CACHE_MAX = 8 * 1024 * 1024
_wp_cache = BoundedTTLCache("wallpapers", max_bytes=_WP_CACHE_MAX, max_item=4 * 1024 * 1024,
                            ttl_sec=900.0, max_entries=16)


def _cache_put(path: str, content: bytes, ctype: str):
    _MEDIA_CACHE.put(path, (content, ctype), len(content))


def _cache_stats_provider() -> dict:
    return {"media": _MEDIA_CACHE.stats(), "wallpapers": _wp_cache.stats()}


perf_runtime.register_cache_provider(_cache_stats_provider)


def _media_headers() -> dict:
    return {"Cache-Control": "private, max-age=86400", "Referrer-Policy": "no-referrer", "Accept-Ranges": "bytes",
            "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox"}


def _range_bounds(rng_header: str, size: int):
    m = re.match(r"bytes=(\d*)-(\d*)$", (rng_header or "").strip())
    if not (m and (m.group(1) or m.group(2))):
        return None
    if m.group(1):
        start = int(m.group(1))
        end = min(int(m.group(2)) if m.group(2) else size - 1, size - 1)
    else:
        start = max(0, size - int(m.group(2)))
        end = size - 1
    if start >= size or start > end:
        return "invalid"
    return start, end


def _serve_bytes(content: bytes, mt: str, rng_header: str):
    base = _media_headers()
    bounds = _range_bounds(rng_header, len(content))
    if bounds == "invalid":
        return Response(status_code=416, headers={**base, "Content-Range": f"bytes */{len(content)}"})
    if bounds:
        start, end = bounds
        return Response(content=content[start:end + 1], status_code=206, media_type=mt,
                        headers={**base, "Content-Range": f"bytes {start}-{end}/{len(content)}"})
    return Response(content=content, media_type=mt, headers=base)


def _open_media_stream(path: str, range_header: Optional[str] = None):
    key = init_storage()
    headers = {"X-Storage-Key": key}
    if range_header:
        headers["Range"] = range_header
    return requests.get(f"{STORAGE_URL}/objects/{path}", headers=headers, stream=True, timeout=(10, 60))


def _iter_media_response(resp):
    try:
        for chunk in resp.iter_content(chunk_size=64 * 1024):
            if chunk:
                yield chunk
    finally:
        with suppress(Exception):
            resp.close()


def _read_all_response(resp) -> tuple[bytes, str]:
    ctype = resp.headers.get("Content-Type", "application/octet-stream")
    buf = bytearray()
    try:
        for chunk in resp.iter_content(chunk_size=64 * 1024):
            if chunk:
                buf.extend(chunk)
        return bytes(buf), ctype
    finally:
        with suppress(Exception):
            resp.close()


def _read_stream_to_temp(resp) -> tuple[str, int]:
    """Spool an ignored-range upstream response to disk with bounded RAM."""
    fd, tmp = tempfile.mkstemp(prefix="vlbe_media_", suffix=".bin")
    try:
        with os.fdopen(fd, "wb") as f:
            for chunk in resp.iter_content(chunk_size=64 * 1024):
                if chunk:
                    f.write(chunk)
        return tmp, os.path.getsize(tmp)
    except Exception:
        with suppress(OSError):
            os.unlink(tmp)
        raise
    finally:
        with suppress(Exception):
            resp.close()


def _content_length(resp) -> Optional[int]:
    try:
        return int(resp.headers.get("Content-Length") or 0) or None
    except ValueError:
        return None


def _iter_temp_range(path: str, start: int, end: int, chunk_size: int = 64 * 1024):
    try:
        remaining = end - start + 1
        with open(path, "rb") as f:
            f.seek(start)
            while remaining > 0:
                chunk = f.read(min(chunk_size, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk
    finally:
        with suppress(OSError):
            os.unlink(path)


POST_MEDIA_FIELDS = (
    "image", "thumbnail", "thumb", "video", "live.frames", "music.path",
    "loopz.cover", "loopz.sound.path",
    "loopz.studio.voiceover_path",
    "loopz.clips.media_path", "loopz.together.clips.media_path", "loopz.studio.clips.media_path",
)
USER_PUBLIC_MEDIA_FIELDS = ("avatar", "banner", "style.bg_image", "family_emblem.path", "song.path")


async def _post_media_visible(viewer: dict, p: dict) -> bool:
    """Same visibility rules as the post feed/detail: owner, admin, privacy, blocks, LOOPZ audience, not deleted/hidden."""
    if not p or p.get("deleted"):
        return False
    uid = viewer["user_id"]
    if uid == p.get("user_id") or viewer.get("role") == "admin":
        return True
    if p.get("auto_hidden"):
        return False
    if p.get("loopz") is not None and not await loopz_can_view(viewer, p):
        return False
    for oid in {x for x in (p.get("user_id"), p.get("repost_author_id")) if x}:
        if not await can_see(viewer, oid) or await _glimpse_blocked(uid, oid) or await private_locked(viewer, oid):
            return False
    return True


LOCAL_GIF_URL_RE = re.compile(r"^[A-Za-z0-9][\w.\-/]*\.(gif|png|jpg|jpeg|webp)$", re.I)


def _local_gif_urls(edit) -> set:
    urls = set()
    if not isinstance(edit, dict):
        return urls
    for o in edit.get("overlays") or []:
        if not isinstance(o, dict) or o.get("kind") != "gif":
            continue
        url = o.get("url")
        if isinstance(url, str) and LOCAL_GIF_URL_RE.match(url):
            urls.add(url)
    return urls


async def _repost_overlay_source_post(root_id: Optional[str], owner_id: Optional[str], path: str) -> Optional[dict]:
    """Legacy repost fallback: a post by the file owner under the same root that already shows path."""
    if not root_id or not owner_id:
        return None
    cand = await db.posts.find_one(
        {"$or": [{"post_id": root_id}, {"repost_of": root_id}], "user_id": owner_id,
         "deleted": {"$ne": True}, "loopz.studio.edit.overlays.url": path},
        {"_id": 0})
    if not cand:
        return None
    edit = ((cand.get("loopz") or {}).get("studio") or {}).get("edit")
    return cand if path in _local_gif_urls(edit) else None


async def _loopz_overlay_url_allowed(p: dict, url: str, owner: Optional[str], viewer: Optional[dict] = None) -> bool:
    if not owner:
        return False
    edit = ((p.get("loopz") or {}).get("studio") or {}).get("edit")
    if url not in _local_gif_urls(edit):
        return False
    if owner == p.get("user_id"):
        return True
    if not (p.get("repost_of") or p.get("repost_author_id")):
        return False
    inherited = p.get("loopz_inherited_overlay_urls")
    if isinstance(inherited, list) and url not in inherited:
        return False
    cand = await _repost_overlay_source_post(p.get("repost_of"), owner, url)
    return bool(cand and (viewer is None or await _post_media_visible(viewer, cand)))


async def _valid_loopz_overlay_urls(p: dict) -> set:
    """Local GIF overlay URLs that p is allowed to keep: its author's own files plus inherited ones."""
    edit = ((p.get("loopz") or {}).get("studio") or {}).get("edit")
    ok = set()
    for url in _local_gif_urls(edit):
        rec = await db.files.find_one({"storage_path": url, "is_deleted": {"$ne": True}}, {"_id": 0, "owner_id": 1})
        owner = rec.get("owner_id") if rec else None
        if await _loopz_overlay_url_allowed(p, url, owner):
            ok.add(url)
    return ok


async def _post_overlay_visible(viewer: dict, p: dict, path: str, media_owner: Optional[str]) -> bool:
    return await _loopz_overlay_url_allowed(p, path, media_owner, viewer)


async def _allowed_post_media(viewer: dict, path: str, media_owner: Optional[str] = None) -> bool:
    direct = {"$or": [{f: path} for f in POST_MEDIA_FIELDS]}
    async for p in db.posts.find(direct, {"_id": 0}):
        if await _post_media_visible(viewer, p):
            return True
    if not media_owner:
        return False
    # Local GIF overlays: own uploads, or files inherited from the copied parent post.
    async for p in db.posts.find({"loopz.studio.edit.overlays.url": path}, {"_id": 0}):
        if await _post_media_visible(viewer, p) and await _post_overlay_visible(viewer, p, path, media_owner):
            return True
    return False


async def _allowed_user_media(viewer: dict, path: str) -> bool:
    q = {"$or": [{f: path} for f in USER_PUBLIC_MEDIA_FIELDS]}
    async for u in db.users.find(q, {"_id": 0, "user_id": 1}).limit(10):
        if await can_see(viewer, u["user_id"]):
            return True
    return False


async def _glimpse_media_visible(viewer: dict, g: dict) -> bool:
    if not g or g.get("deleted"):
        return False
    if g.get("live_stream_id"):
        st = await db.streams.find_one({"stream_id": g["live_stream_id"]}, {"_id": 0, "kicked": 1})
        if st and viewer["user_id"] in (st.get("kicked") or []):
            return False
    return await glimpse_can_view(viewer, g)


async def _allowed_glimpse_media(viewer: dict, path: str, rec: dict) -> bool:
    ors = [{"media_path": path}, {"stickers.path": path}]
    if rec.get("glimpse_id"):
        ors.append({"glimpse_id": rec["glimpse_id"]})
    if rec.get("owner_id"):
        ors.append({"edit.overlays.url": path, "user_id": rec["owner_id"]})
    async for g in db.glimpses.find({"deleted": {"$ne": True}, "$or": ors}, {"_id": 0}):
        if await _glimpse_media_visible(viewer, g):
            return True
    return False


async def _allowed_message_media(viewer: dict, path: str) -> bool:
    uid = viewer["user_id"]
    q = {"$and": [
        {"$or": [{"image": path}, {"audio": path}, {"gif": path}, {"clip.image": path}, {"clip.thumb": path}]},
        {"$or": [{"sender_id": uid}, {"recipient_id": uid}]},
    ]}
    return bool(await db.messages.find_one(q, {"_id": 1}))


async def _allowed_comment_media(viewer: dict, path: str) -> bool:
    q = {"deleted": {"$ne": True}, "$or": [{"image": path}, {"audio": path}, {"gif": path}]}
    async for c in db.comments.find(q, {"_id": 0}).limit(20):
        p = await db.posts.find_one({"post_id": c.get("post_id")}, {"_id": 0})
        if not p or not await _post_media_visible(viewer, p):
            continue
        if (c.get("hidden") or c.get("auto_hidden")) and viewer["user_id"] != p.get("user_id"):
            continue
        return True
    return False


async def _allowed_stream_media(viewer: dict, path: str) -> bool:
    q = {"$or": [{"cover": path}, {"wallpaper": path}, {"thumbnail": path}, {"replay_frames": path}]}
    async for s in db.streams.find(q, {"_id": 0, "user_id": 1, "kicked": 1}).limit(20):
        if await can_see(viewer, s["user_id"]) and viewer["user_id"] not in (s.get("kicked") or []):
            return True
    return False


async def _allowed_clip_job_media(viewer: dict, path: str) -> bool:
    return bool(await db.clip_jobs.find_one({"user_id": viewer["user_id"], "frames": path}, {"_id": 1}))


async def _allowed_user_sound_media(viewer: dict, path: str) -> bool:
    q = {"is_deleted": {"$ne": True}, "$or": [{"path": path}, {"selection.path": path}]}
    docs = await db.user_sounds.find(q, {"_id": 0, "sound_id": 1, "user_id": 1}).limit(20).to_list(20)
    if not docs:
        return False
    uid = viewer["user_id"]
    owner_by_sound = {sd["sound_id"]: sd["user_id"] for sd in docs if sd.get("sound_id")}
    for sd in docs:
        owner = await db.users.find_one({"user_id": sd["user_id"]}, {"_id": 0, "sound_pads": 1, "gift_sounds": 1}) or {}
        assigned = sd["sound_id"] in (owner.get("sound_pads") or []) or sd["sound_id"] in ((owner.get("gift_sounds") or {}).values())
        if assigned and await can_see(viewer, sd["user_id"]) and not await _glimpse_blocked(uid, sd["user_id"]):
            return True
    ids = list(owner_by_sound)
    if not ids:
        return False
    # Legacy selections may store only the saved sound_id and hydrate `path` on read.
    async for u in db.users.find({"song.sound_id": {"$in": ids}}, {"_id": 0, "user_id": 1, "song": 1}).limit(10):
        sg = u.get("song") or {}
        if owner_by_sound.get(sg.get("sound_id")) == u["user_id"] and await can_see(viewer, u["user_id"]):
            return True
    async for p in db.posts.find({"music.sound_id": {"$in": ids}}, {"_id": 0}).limit(20):
        if owner_by_sound.get((p.get("music") or {}).get("sound_id")) == p.get("user_id") and await _post_media_visible(viewer, p):
            return True
    async for g in db.glimpses.find({"deleted": {"$ne": True}, "stickers.sound_id": {"$in": ids}}, {"_id": 0}).limit(20):
        if any(owner_by_sound.get(st.get("sound_id")) == g.get("user_id") for st in (g.get("stickers") or []) if isinstance(st, dict) and st.get("type") == "music") and await _glimpse_media_visible(viewer, g):
            return True
    return False


async def _allowed_gift_media(path: str) -> bool:
    if await db.gift_assets.find_one({"published": True, "$or": [{"video_path": path}, {"sound_path": path}, {"cues.sound_path": path}]}, {"_id": 1}):
        return True
    return bool(await db.studio_gifts.find_one({"published": True, "$or": [{"video_path": path}, {"sound_path": path}]}, {"_id": 1}))


async def _media_allowed(viewer: dict, path: str, rec: dict) -> bool:
    """SEC-02: a file is readable only by its owner/admin or through a feature the viewer may see."""
    if viewer.get("role") == "admin" or rec.get("owner_id") == viewer["user_id"]:
        return True
    return (await _allowed_post_media(viewer, path, rec.get("owner_id")) or await _allowed_user_media(viewer, path)
            or await _allowed_glimpse_media(viewer, path, rec) or await _allowed_message_media(viewer, path)
            or await _allowed_comment_media(viewer, path) or await _allowed_stream_media(viewer, path)
            or await _allowed_clip_job_media(viewer, path)
            or await _allowed_user_sound_media(viewer, path) or await _allowed_gift_media(path)
            or bool(await db.loopz_sounds.find_one({"$or": [{"path": path}, {"cover": path}]}, {"_id": 1})))


@api.get("/files/{path:path}")
async def download(path: str, request: Request, token: Optional[str] = None, authorization: Annotated[Optional[str], Header()] = None):
    viewer = await resolve_media_token(token, authorization)
    if not viewer:
        raise HTTPException(401, "Not authenticated")
    rec = await db.files.find_one({"storage_path": path, "is_deleted": False}, {"_id": 0})
    if not rec:
        raise HTTPException(404, "Not found")
    if not await _media_allowed(viewer, path, rec):
        raise HTTPException(404, "Not found")
    mt = rec.get("content_type") or "application/octet-stream"
    rng = request.headers.get("range", "")
    rng_clean = rng.strip()
    _range_match = re.match(r"bytes=(\d*)-(\d*)$", rng_clean)
    has_range = bool(_range_match and (_range_match.group(1) or _range_match.group(2)))
    cached = _MEDIA_CACHE.get(path)
    if cached:
        content, ctype = cached
        return _serve_bytes(content, rec.get("content_type") or ctype, rng)

    # Stream from object storage. Range requests either forward upstream or spool to disk; they never
    # load a whole video into server memory. Small cached assets still use the fast in-memory path.
    global storage_key
    resp = None
    try:
        try:
            resp = await run_in_threadpool(_open_media_stream, path, rng_clean if has_range else None)
            if resp.status_code == 503:
                resp.close()
                storage_key = None
                resp = await run_in_threadpool(_open_media_stream, path, rng_clean if has_range else None)
        except requests.RequestException:
            raise HTTPException(502, "Media storage unavailable")
        if resp.status_code == 416:
            total_hdr = resp.headers.get("Content-Range", "")
            mtotal = re.search(r"/(\d+)$", total_hdr)
            resp.close()
            resp = None
            if mtotal:
                return Response(status_code=416, headers={**_media_headers(), "Content-Range": f"bytes */{mtotal.group(1)}"})
        elif has_range and resp.status_code == 200:
            content_length = await run_in_threadpool(_content_length, resp)
            if content_length is not None and content_length <= _MEDIA_CACHE_MAX_ITEM:
                content, ctype = await run_in_threadpool(_read_all_response, resp)
                resp = None
                if "/gift-assets/" in path or mt.startswith(("video/", "audio/")):
                    _cache_put(path, content, ctype or mt)
                return _serve_bytes(content, mt if mt != "application/octet-stream" else (ctype or mt), rng)
            tmp_path, total = await run_in_threadpool(_read_stream_to_temp, resp)
            resp = None
            bounds = _range_bounds(rng_clean, total)
            if bounds in (None, "invalid"):
                with suppress(OSError):
                    os.unlink(tmp_path)
                return Response(status_code=416, headers={**_media_headers(), "Content-Range": f"bytes */{total}"})
            start, end = bounds
            return StreamingResponse(_iter_temp_range(tmp_path, start, end), status_code=206, media_type=mt,
                                     headers={**_media_headers(), "Content-Range": f"bytes {start}-{end}/{total}",
                                              "Content-Length": str(end - start + 1)})
        elif resp.status_code in (200, 206):
            if resp.status_code == 200 and not has_range:
                cl = await run_in_threadpool(_content_length, resp)
                if cl is not None and cl <= _SMALL_MEDIA_CACHE_MAX:
                    content, ctype = await run_in_threadpool(_read_all_response, resp)
                    resp = None
                    if not mt.startswith(("video/", "audio/")):
                        _cache_put(path, content, ctype or mt)
                    return Response(content=content, media_type=mt if mt != "application/octet-stream" else (ctype or mt), headers=_media_headers())
            stream_resp = resp
            resp = None
            headers = _media_headers()
            for h in ("Content-Range", "Content-Length"):
                val = stream_resp.headers.get(h)
                if val:
                    headers[h] = val
            stream_type = rec.get("content_type") or stream_resp.headers.get("Content-Type") or "application/octet-stream"
            return StreamingResponse(_iter_media_response(stream_resp), status_code=stream_resp.status_code,
                                     media_type=stream_type, headers=headers)
        else:
            with suppress(Exception):
                resp.close()
            resp = None
    finally:
        if resp is not None:
            with suppress(Exception):
                resp.close()
    raise HTTPException(502, "Media storage unavailable")


# ---------------- Users / follows ----------------
@api.get("/users/{uid}/follows")
async def follow_list(uid: str, kind: str = Query("followers", pattern="^(followers|following)$"), user=Depends(current_user)):
    target = await db.users.find_one({"user_id": uid}, {"_id": 0, "user_id": 1, "ghost": 1})
    if target is None or (target.get("ghost") and uid != user["user_id"] and user.get("role") != "admin"):
        raise HTTPException(404, "User not found")
    mine, theirs = ("following_id", "follower_id") if kind == "followers" else ("follower_id", "following_id")
    ids = [f[theirs] async for f in db.follows.find({mine: uid}, {"_id": 0}).sort("created_at", -1).limit(500)]
    hide = user.get("role") != "admin"
    my_following = set(await following_ids(user["user_id"]))
    hid = await hidden_for(user)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids, "$nin": hid}, **({"ghost": {"$ne": True}} if hide else {})}, {"_id": 0})}
    return [{**public_user(us[i]), "is_following": i in my_following, "is_me": i == user["user_id"]} for i in ids if i in us]


async def following_ids(uid: str) -> list:
    return [f["following_id"] async for f in db.follows.find({"follower_id": uid}, {"_id": 0})]


@api.get("/users")
async def list_users(q: str = "", user=Depends(current_user)):
    filt = {"user_id": {"$nin": [user["user_id"], *(await hidden_for(user))]}, "ghost": {"$ne": True}}
    if q:
        filt["$or"] = [{"name": {"$regex": re.escape(q), "$options": "i"}}, {"username": {"$regex": re.escape(q), "$options": "i"}}]
    users = await db.users.find(filt, {"_id": 0}).limit(100).to_list(100)
    fids = set(await following_ids(user["user_id"]))
    return [{**public_user(u), "is_following": u["user_id"] in fids} for u in users]


@api.get("/users/{uid}")
async def get_user(uid: str, family_of: Optional[str] = None, user=Depends(current_user)):
    u = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if u and uid in await staff_ids(user) and not await can_see(user, uid):  # appeal / report-update chat header
        return {**ADMIN_CONTACT, "user_id": uid, "is_me": False, "followers": 0, "following": 0, "posts": 0, "admin_contact": True}
    if not u or not await can_see(user, uid):
        raise HTTPException(404, "User not found")
    return {**public_user(u), "can_security": uid in (user.get("security_ids") or []), "vybe_security": u.get("role") == "admin",
            **({"banned": bool(ban_message(u))} if user.get("role") == "admin" else {}),
            "followers": await db.follows.count_documents({"following_id": uid}),
            "following": await db.follows.count_documents({"follower_id": uid}),
            "posts_count": await db.posts.count_documents({"user_id": uid}),
            "is_following": bool(await db.follows.find_one({"follower_id": user["user_id"], "following_id": uid})),
            "is_private": bool(u.get("is_private")), "locked": await private_locked(user, uid),
            "follow_requested": bool(await db.follow_requests.find_one({"from_id": user["user_id"], "to_id": uid}, {"_id": 1})),
            **({"follow_requests": await db.follow_requests.count_documents({"to_id": uid})} if uid == user["user_id"] else {}),
            "is_me": uid == user["user_id"], **(await streamer_info(u)),
            # earnings balance is private: only you (or an admin) see it
            "diamonds": u.get("diamonds_balance", 0) if (uid == user["user_id"] or user.get("role") == "admin") and u.get("email") != OWNER_EMAIL else None,
            **(await sub_info(u, user["user_id"])), "scheme_crown": crowned(u), "game_champ": await is_game_champ(u),
            "battle_wins": u.get("battle_wins", 0),
            "headline": u.get("headline", ""), "mood": u.get("mood", ""), "about_me": u.get("about_me", ""), "want_to_meet": u.get("want_to_meet", ""),
            "profile_theme": u.get("profile_theme", "midnight"), "song": await song_out(u.get("song")), "banner": u.get("banner") or None,
            "page_style": u.get("style") or {}, "family_name": u.get("family_name") or "",
            "family_emoji": u.get("family_emoji") or "", "family_emblem": u.get("family_emblem") or None,
            "shared_scheme": u.get("shared_scheme") or None, **({"shared_scheme_uses": u.get("shared_scheme_uses", 0)} if u["user_id"] == user["user_id"] else {}),
            **({"family_chat_color": u.get("family_chat_color") or "", "family_gold_gift": u.get("family_gold_gift") or "", "family_silver_gift": u.get("family_silver_gift") or ""} if u["user_id"] == user["user_id"] else {}),
            "family": await family_tag(uid, family_of),
            "family_badge": await family_badge(uid, family_of) if family_of else None,
            "top_friends": await top_friends_out(u),
            "profile_views": await count_view(uid, user)}


async def family_tag(uid: str, host_id: Optional[str]) -> Optional[str]:
    """Family name shown under a viewer's name on a live: they subscribe to the host and the host has a family."""
    if not host_id or uid == host_id:
        return None
    host = await db.users.find_one({"user_id": host_id}, {"_id": 0, "family_name": 1}) or {}
    if not host.get("family_name"):
        return None
    sub = await db.subscriptions.find_one({"subscriber_id": uid, "streamer_id": host_id, "expires_at": {"$gt": now()}}, {"_id": 1})
    return host["family_name"] if sub else None


async def family_badge(uid: str, host_id: Optional[str]) -> Optional[dict]:
    """The host's family emblem/emoji, shown next to the host's own name and their subscribers' names on their live."""
    if not host_id:
        return None
    host = await db.users.find_one({"user_id": host_id}, {"_id": 0, "family_name": 1, "family_emoji": 1, "family_emblem": 1, "family_chat_color": 1}) or {}
    if not (host.get("family_emoji") or host.get("family_emblem") or host.get("family_chat_color")):
        return None
    sub = None
    if uid != host_id:
        sub = await db.subscriptions.find_one({"subscriber_id": uid, "streamer_id": host_id, "expires_at": {"$gt": now()}}, {"_id": 0, "since": 1, "created_at": 1})
        if not sub:
            return None
    return {"name": host.get("family_name") or "", "emoji": host.get("family_emoji") or "", "emblem": host.get("family_emblem"),
            "chat_color": host.get("family_chat_color") or None, "sub": uid != host_id, **(sub_tier(sub) if sub else {})}


TIER_RANK = {"bronze": 0, "silver": 1, "gold": 2}


async def tier_celebrate(sid: str, host_id: str, user: dict):
    """First time a subscriber shows up in the host's live after reaching silver or gold: confetti moment for everyone watching."""
    sub = await db.subscriptions.find_one({"subscriber_id": user["user_id"], "streamer_id": host_id, "expires_at": {"$gt": now()}}, {"_id": 0})
    if not sub:
        return
    t = sub_tier(sub)["tier"]
    if TIER_RANK[t] < 1:
        return
    r = await db.subscriptions.update_one({"subscriber_id": user["user_id"], "streamer_id": host_id, "celebrated_tier": {"$nin": [t, *(["gold"] if t == "silver" else [])]}},
                                          {"$set": {"celebrated_tier": t}})
    if not r.modified_count:
        if not sub.get(f"{t}_gift_sent"):
            await send_tier_gift(sid, host_id, user, t)  # host couldn't afford it before, or turned the gift on later
        return
    await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": user["user_id"], "kind": "tier_up", "tier": t, "sub": True,
                                     "name": user.get("username") or user["name"], "ns": name_style(user), "fb": await family_badge(user["user_id"], host_id),
                                     "fav": user.get("avatar"), "text": f"is now a {t.title()} family member! 🎉", "created_at": now()})
    await send_tier_gift(sid, host_id, user, t)


async def send_gold_gift(sid: Optional[str], host_id: str, user: dict):
    await send_tier_gift(sid, host_id, user, "gold")


async def send_tier_gift(sid: Optional[str], host_id: str, user: dict, tier: str):
    """Anniversary gift: the streamer's chosen thank-you gift is sent automatically (once per tier) when a subscriber reaches silver or gold.
    Paid from the streamer's coins and given to the subscriber as coins; skipped (and retried later) if the streamer can't afford it."""
    host = await db.users.find_one({"user_id": host_id}, {"_id": 0, f"family_{tier}_gift": 1, "username": 1, "name": 1})
    g = next((x for x in GIFTS if x["id"] == (host or {}).get(f"family_{tier}_gift")), None)
    if not g:
        return
    me, flag = user["user_id"], f"{tier}_gift_sent"
    claim = await db.subscriptions.update_one({"subscriber_id": me, "streamer_id": host_id, flag: {"$ne": True}}, {"$set": {flag: True}})
    if not claim.modified_count:
        return
    await ensure_wallet(host_id)
    paid = await db.users.update_one({"user_id": host_id, "coins": {"$gte": g["coins"]}}, {"$inc": {"coins": -g["coins"]}})
    if not paid.modified_count:
        await db.subscriptions.update_one({"subscriber_id": me, "streamer_id": host_id}, {"$set": {flag: False, f"{tier}_gift_skipped": now()}})
        return
    await ensure_wallet(me)
    await db.users.update_one({"user_id": me}, {"$inc": {"coins": g["coins"]}})
    ref = new_id("ann")
    await ledger(host_id, "anniversary_gift_sent", -g["coins"], ref, {"to": me, "gift": g["id"], "tier": tier})
    await ledger(me, "anniversary_gift_received", g["coins"], ref, {"from": host_id, "gift": g["id"], "tier": tier})
    hname = host.get("username") or host.get("name") or "the streamer"
    if sid:
        await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": host_id, "kind": "thank_gift", "gift": g["id"], "name": hname,
                                         "text": f"sent @{user.get('username') or user['name']} a {g['name']} 🎁 for going {tier.title()} — thank you!", "created_at": now()})
    await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(host_id, me), "sender_id": host_id, "recipient_id": me,
                                  "text": f"🎁 Thank you for {'6' if tier == 'gold' else '3'} months in the family! Here's a {g['name']} ({g['coins']} coins) — they're in your wallet.", "created_at": now()})


def sub_tier(sub: dict) -> dict:
    """Bronze from day one, silver after 3 unbroken months, gold after 6."""
    days = max(0, (now() - _aware(sub.get("since") or sub.get("created_at") or now())).days)
    tier = "gold" if days >= 180 else "silver" if days >= 90 else "bronze"
    return {"tier": tier, "sub_days": days, "next_tier_days": None if tier == "gold" else (90 if tier == "bronze" else 180) - days}


async def top_friends_out(u: dict) -> list:
    fol = set(await following_ids(u["user_id"]))
    ids = [i for i in u.get("top_friends", []) if i in fol]
    found = {f["user_id"]: public_user(f) async for f in db.users.find({"user_id": {"$in": ids}, "ghost": {"$ne": True}}, {"_id": 0})}
    return [found[i] for i in ids if i in found]


async def count_view(uid: str, viewer: dict) -> int:
    """One view per visitor every 6 hours; own and hidden-admin visits don't count."""
    if uid != viewer["user_id"] and not viewer.get("ghost"):
        r = await db.profile_views.update_one({"target": uid, "viewer": viewer["user_id"], "at": {"$gt": now() - timedelta(hours=6)}},
                                              {"$setOnInsert": {"at": now()}}, upsert=True)
        if r.upserted_id:
            await db.users.update_one({"user_id": uid}, {"$inc": {"profile_views": 1}})
    return (await db.users.find_one({"user_id": uid}, {"profile_views": 1}) or {}).get("profile_views", 0)


@api.post("/users/{uid}/follow")
async def toggle_follow(uid: str, user=Depends(current_user)):
    if uid == user["user_id"]:
        raise HTTPException(400, "Cannot follow yourself")
    if not await db.users.find_one({"user_id": uid, "ghost": {"$ne": True}}) or not await can_see(user, uid):
        raise HTTPException(404, "User not found")
    q = {"follower_id": user["user_id"], "following_id": uid}
    if await db.follows.find_one(q):
        await db.follows.delete_one(q)
        return {"is_following": False}
    if await private_locked(user, uid):  # private account: ask first (tap again to cancel the request)
        rq = {"from_id": user["user_id"], "to_id": uid}
        if await db.follow_requests.find_one(rq):
            await db.follow_requests.delete_one(rq)
            return {"is_following": False, "requested": False}
        await db.follow_requests.insert_one({**rq, "created_at": now()})
        await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "follow_request", "user_id": uid, "host_id": user["user_id"], "stream_id": None,
                                         "title": f"@{user.get('username') or user['name']} asked to follow you", "created_at": now()})
        return {"is_following": False, "requested": True}
    await db.follows.insert_one({**q, "created_at": now()})
    return {"is_following": True}


@api.get("/me/follow-requests")
async def follow_requests(user=Depends(current_user)):
    """People waiting to follow your private account (newest first)."""
    rows = await db.follow_requests.find({"to_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(200).to_list(200)
    hid = set(await hidden_for(user))
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["from_id"] for r in rows if r["from_id"] not in hid]}}, {"_id": 0})}
    return [{"user": public_user(us[r["from_id"]]), "at": iso(r["created_at"])} for r in rows if r["from_id"] in us]


class FollowAnswerIn(BaseModel):
    approve: bool


@api.post("/me/follow-requests/{uid}")
async def answer_follow_request(uid: str, body: FollowAnswerIn, user=Depends(current_user)):
    r = await db.follow_requests.delete_one({"from_id": uid, "to_id": user["user_id"]})
    if not r.deleted_count:
        raise HTTPException(404, "This request isn't waiting anymore")
    if body.approve:
        with suppress(DuplicateKeyError):
            await db.follows.insert_one({"follower_id": uid, "following_id": user["user_id"], "created_at": now()})
        await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "follow_approved", "user_id": uid, "host_id": user["user_id"], "stream_id": None,
                                         "title": f"@{user.get('username') or user['name']} accepted your follow request", "created_at": now()})
    return {"ok": True, "approved": body.approve}


# ---------------- Posts ----------------
class InteractiveIn(BaseModel):
    kind: str  # poll | this_or_that | hot_take | quiz | countdown
    question: str = ""
    options: List[str] = []
    answer: Optional[int] = None  # quiz: index of the right option (hidden until you answer)
    ends_at: Optional[str] = None  # countdown target (ISO)
    opponent: Optional[str] = None  # versus: the other creator's username (they must accept)
    secret: Optional[str] = None  # guess the song: the right answer (never shown until you guess it)


class MusicSelectionIn(BaseModel):
    """One universal music selection (library preview, uploaded audio, saved sound or built-in track)."""
    source: Optional[str] = None
    ext_id: Optional[str] = None
    deezer_id: Optional[str] = None
    sound_id: Optional[str] = None
    path: Optional[str] = None
    url: Optional[str] = None
    builtin: Optional[str] = None
    title: str = ""
    artist: str = ""
    album: str = ""
    genre: str = ""
    mood: str = ""
    cover: Optional[str] = None
    preview_url: Optional[str] = None
    start_sec: Optional[float] = None
    end_sec: Optional[float] = None
    duration: Optional[float] = None
    track_duration: Optional[float] = None
    full_length: Optional[bool] = None
    popularity: Optional[float] = None
    commercial_ok: Optional[bool] = None
    commercial_use: bool = False
    volume: Optional[float] = 0.7
    original_volume: Optional[float] = 1.0
    fade_in: Optional[float] = 0.0
    fade_out: Optional[float] = 0.0
    loop: bool = False
    beat_sync: bool = False
    bpm: Optional[float] = None
    label: Optional[str] = None
    lyrics: list = Field(default_factory=list)
    license: Optional[str] = None
    region: Optional[str] = None
    blocked_regions: list = Field(default_factory=list)
    context: Optional[str] = None


class MusicSelectionBody(BaseModel):
    selection: MusicSelectionIn
    context: str = "post"
    draft_id: Optional[str] = None
    save_draft: bool = True


class PostMusicIn(BaseModel):
    music: Optional[MusicSelectionIn] = None


class PostIn(BaseModel):
    image: str = ""
    caption: str = ""
    interactive: Optional[InteractiveIn] = None
    media_type: str = "image"   # image | video
    source: Optional[str] = None  # instagram | facebook when brought over from those apps
    music: Optional[MusicSelectionIn] = None
    idempotency_key: Optional[str] = Field(None, max_length=120)  # retry guard: one key creates at most one post


SOURCES = ("instagram", "facebook")


async def hydrate_posts(posts: list, me_id: str) -> list:
    uids = list({p["user_id"] for p in posts} | {p["repost_author_id"] for p in posts if p.get("repost_author_id")})
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": uids}}, {"_id": 0})}
    eta = await review_eta_hours() if any(p.get("auto_hidden") and p["user_id"] == me_id for p in posts) else None
    music_ctx = await _music_output_context(posts) if any(p.get("music") for p in posts) else None
    out = []
    for p in posts:
        row = {"post_id": p["post_id"], "image": p["image"], "thumbnail": p.get("thumbnail"), "caption": p.get("caption", ""), "created_at": iso(p["created_at"]),
               "media_type": p.get("media_type", "image"), "source": p.get("source"), "repost_count": p.get("repost_count", 0),
               "repost_of": ({"post_id": p["repost_of"], "author": users.get(p.get("repost_author_id"))} if p.get("repost_of") else None),
               "reposted": me_id in p.get("reposters", []), "kind": p.get("kind", "video" if p.get("media_type") == "video" else "post"),
               "live": p.get("live"), "topic": p.get("topic"), "interactive": interactive_out(p, me_id), "vibe": vibe_out(p, me_id),
               "like_count": len(p.get("likes", [])), "liked": me_id in p.get("likes", []),
               "comment_count": p.get("comment_count", 0), "author": users.get(p["user_id"]),
               "saved": me_id in p.get("saves", []), "view_count": p.get("view_count", 0),
               "save_count": len(p.get("saves", [])), "share_count": p.get("share_count", 0),
               **({"auto_hidden": True, "review_requested": bool(p.get("review_requested")), "review_eta_hours": eta} if p.get("auto_hidden") and p["user_id"] == me_id else {})}
        if p.get("music"):
            row["music"] = await music_selection_out(p["music"], ctx=music_ctx)
        if p.get("loopz") is not None:
            lz = dict(p["loopz"])
            lz.setdefault("permissions", {})
            lz["sound_key"] = lz.get("sound_key") or (lz.get("sound") or {}).get("sound_key")
            rusers = p.get("loopz_reaction_users") or {}
            lz["reactions"] = {k: len(v) for k, v in rusers.items() if v}
            lz["my_reaction"] = next((k for k, v in rusers.items() if me_id in v), None)
            row["loopz"] = lz
            row["pinned"] = bool(lz.get("pinned"))
            row["loopz_gift_coins"] = p.get("loopz_gift_coins", 0)
        out.append(row)
    return out


async def insert_post(user: dict, image: str, caption: str, media_type: str = "image", source: Optional[str] = None, extra: Optional[dict] = None) -> dict:
    p = {"post_id": new_id("post"), "user_id": user["user_id"], "image": image, "caption": caption.strip()[:2200],
         "media_type": "video" if media_type == "video" else "image", "source": source if source in SOURCES else None,
         "likes": [], "comment_count": 0, "created_at": now(), **(extra or {})}
    await db.posts.insert_one(dict(p))
    if p["media_type"] == "video":
        bg(video_thumb(p))  # preview still for clip pickers and gamer cards
    return p


INTERACTIVE_KINDS = ("poll", "this_or_that", "hot_take", "quiz", "countdown", "versus", "caption_this", "wrong_answers", "guess_song")
GAME_KINDS = ("caption_this", "wrong_answers", "guess_song")


def norm_guess(t: str) -> str:
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", t or "").lower())


def clean_interactive(i: InteractiveIn) -> dict:
    """Validate an interactive post block (polls, this-or-that, hot takes, quizzes, countdowns)."""
    if i.kind not in INTERACTIVE_KINDS:
        raise HTTPException(400, "Unknown post type")
    q = i.question.strip()[:200]
    opts = [o.strip()[:80] for o in i.options if o.strip()]
    if i.kind == "hot_take":
        opts = ["Agree", "Disagree"]
    if i.kind in GAME_KINDS:
        opts = []
    if i.kind in ("poll", "quiz") and not 2 <= len(opts) <= 4:
        raise HTTPException(400, "Add 2 to 4 options")
    if i.kind == "guess_song" and len(norm_guess(i.secret or "")) < 2:
        raise HTTPException(400, "Add the song's name (only people who guess it see it)")
    if i.kind == "versus":
        opts = []
        if not (i.opponent or "").strip():
            raise HTTPException(400, "Pick who you're facing")
    if i.kind == "this_or_that" and len(opts) != 2:
        raise HTTPException(400, "Add exactly 2 choices")
    if not q:
        raise HTTPException(400, "Add a question or title")
    out = {"kind": i.kind, "question": q, "options": opts if i.kind != "countdown" else [], "votes": {}}
    if i.kind == "guess_song":
        out["secret"] = i.secret.strip()[:120]
    if i.kind == "versus":
        out["opponent"] = i.opponent.strip().lstrip("@").lower()[:40]
        out["status"] = "pending"  # becomes "open" once the other creator agrees
        out["ends_at"] = now() + timedelta(hours=24)
    if i.kind == "quiz":
        if i.answer is None or not 0 <= i.answer < len(opts):
            raise HTTPException(400, "Pick the right answer")
        out["answer"] = i.answer
    if i.kind == "countdown":  # noqa
        try:
            t = datetime.fromisoformat((i.ends_at or "").replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(400, "Pick a date and time")
        if _aware(t) <= now():
            raise HTTPException(400, "Pick a time in the future")
        out["ends_at"] = _aware(t)
    return out


def interactive_out(p: dict, me_id: str) -> Optional[dict]:
    it = p.get("interactive")
    if not it:
        return None
    votes = it.get("votes", {})
    mine = votes.get(me_id)
    counts = [0] * len(it.get("options", []))
    for v in votes.values():
        if 0 <= v < len(counts):
            counts[v] += 1
    show = mine is not None or p["user_id"] == me_id
    out = {"kind": it["kind"], "question": it["question"], "options": it.get("options", []), "my_vote": mine, "total": len(votes),
           "counts": counts if show else None, "answer": it.get("answer") if (it["kind"] == "quiz" and show) else None,
           "ends_at": iso(it["ends_at"]) if it.get("ends_at") else None}
    if it["kind"] == "versus":
        ended = it.get("status") == "open" and it.get("ends_at") and _aware(it["ends_at"]) <= now()
        out.update({"status": "ended" if ended else it.get("status"), "opponent": it.get("opponent"), "opponent_user": it.get("opponent_user"),
                    "counts": counts if (show or ended) else None, "i_am_opponent": it.get("opponent_id") == me_id,
                    "winner": (None if not ended or counts[0] == counts[1] else (0 if counts[0] > counts[1] else 1)) if counts else None})
    if it["kind"] in GAME_KINDS:
        gv = it.get("game_votes") or {}
        solved = it.get("solved") or []
        out.update({"entries_voted": len(gv), "my_pick": gv.get(me_id), "solved": len(solved), "i_solved": me_id in solved,
                    "secret": it.get("secret") if it["kind"] == "guess_song" and (me_id in solved or p["user_id"] == me_id) else None})
    return out


async def notify(uid: str, kind: str, actor: dict, post_id: str, text: str):
    """In-app alert (shown by the app's alert watcher) that opens the post."""
    await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": kind, "user_id": uid, "host_id": actor["user_id"], "stream_id": None,
                                     "post_id": post_id, "title": text[:140], "created_at": now()})


@api.post("/posts/{pid}/versus/{action}")
async def versus_answer(pid: str, action: str, user=Depends(current_user)):
    """Vibe Versus consent: the challenged creator accepts (voting opens for 24h) or declines."""
    p = await db.posts.find_one({"post_id": pid, "interactive.kind": "versus"}, {"_id": 0})
    if not p or p["interactive"].get("opponent") != (user.get("username") or "").lower():
        raise HTTPException(404, "Battle not found")
    if p["interactive"].get("status") != "pending":
        raise HTTPException(409, "This battle was already answered")
    if action not in ("accept", "decline"):
        raise HTTPException(400, "Accept or decline")
    pend = {"post_id": pid, "interactive.status": "pending"}
    if action == "decline":
        r = await db.posts.update_one(pend, {"$set": {"interactive.status": "declined"}})
        if not r.modified_count:
            raise HTTPException(409, "This battle was already answered")
        bg(notify(p["user_id"], "versus", user, post_id=pid, text=f"@{user.get('username')} declined your Vibe Versus"))
    else:
        a = await db.users.find_one({"user_id": p["user_id"]}, {"_id": 0})
        r = await db.posts.update_one(pend, {"$set": {"interactive.status": "open", "interactive.opponent_id": user["user_id"], "interactive.ends_at": now() + timedelta(hours=24),
                                                              "interactive.opponent_user": public_user(user), "interactive.options": [f"@{a.get('username')}", f"@{user.get('username')}"]}})
        if not r.modified_count:
            raise HTTPException(409, "This battle was already answered")
        bg(notify(p["user_id"], "versus", user, post_id=pid, text=f"@{user.get('username')} accepted your Vibe Versus — voting is open for 24 hours!"))
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0})
    return interactive_out(p, user["user_id"])


@api.post("/posts/{pid}/game-pick")
async def game_pick(pid: str, body: dict, user=Depends(current_user)):
    """Comment games: everyone gets one 👑 vote for the best comment (tap another to move it; not your own)."""
    p = await db.posts.find_one({"post_id": pid, "interactive.kind": {"$in": list(GAME_KINDS)}}, {"_id": 0, "user_id": 1, "interactive": 1})
    if not p or not await can_see(user, p["user_id"]):
        raise HTTPException(404, "Game not found")
    c = await db.comments.find_one({"comment_id": body.get("comment_id"), "post_id": pid}, {"_id": 0, "user_id": 1})
    if not c:
        raise HTTPException(404, "That comment is gone")
    if c["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't vote for your own entry")
    key = f"interactive.game_votes.{user['user_id']}"
    if (p["interactive"].get("game_votes") or {}).get(user["user_id"]) == body["comment_id"]:
        await db.posts.update_one({"post_id": pid}, {"$unset": {key: ""}})
    else:
        await db.posts.update_one({"post_id": pid}, {"$set": {key: body["comment_id"]}})
    return {"ok": True}


@api.post("/posts/{pid}/vote")
async def vote_post(pid: str, body: dict, user=Depends(current_user)):
    """Vote / answer on an interactive post. One vote per person; quizzes reveal the answer after you choose."""
    choice = body.get("choice")
    p = await db.posts.find_one({"post_id": pid, "interactive": {"$exists": True}}, {"_id": 0})
    if not p or not await can_see(user, p["user_id"]):
        raise HTTPException(404, "Post not found")
    it = p["interactive"]
    if it.get("kind") == "versus":
        if it.get("status") != "open" or (it.get("ends_at") and _aware(it["ends_at"]) <= now()):
            raise HTTPException(400, "Voting isn't open for this battle")
        if user["user_id"] in (p["user_id"], it.get("opponent_id")):
            raise HTTPException(400, "Creators in the battle can't vote")
    if not isinstance(choice, int) or isinstance(choice, bool) or not 0 <= choice < len(p["interactive"].get("options", [])):
        raise HTTPException(400, "Pick one of the options")
    r = await db.posts.update_one({"post_id": pid, f"interactive.votes.{user['user_id']}": {"$exists": False}},
                                  {"$set": {f"interactive.votes.{user['user_id']}": choice}})
    if not r.modified_count:
        raise HTTPException(409, "You already voted")
    if p["user_id"] != user["user_id"]:
        bg(award_xp(user["user_id"], "vote", pid))
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0})
    return interactive_out(p, user["user_id"])


@api.post("/posts")
async def create_post(body: PostIn, user=Depends(current_user)):
    if body.idempotency_key:
        existing = await db.posts.find_one({"user_id": user["user_id"], "client_request_id": body.idempotency_key, "kind": {"$ne": "loopz"}, "deleted": {"$ne": True}}, {"_id": 0})
        if existing:
            return (await hydrate_posts([existing], user["user_id"]))[0]
    inter = clean_interactive(body.interactive) if body.interactive else None
    if inter and inter["kind"] == "versus":
        opp = await db.users.find_one({"username": {"$regex": f"^{re.escape(inter['opponent'])}$", "$options": "i"}}, {"_id": 0})
        if not opp or opp["user_id"] == user["user_id"] or not await can_see(user, opp["user_id"]):
            raise HTTPException(404, "Couldn't find that creator")
        inter["opponent"] = (opp.get("username") or "").lower()
        inter["opponent_id"] = opp["user_id"]
    if not body.image and not inter:
        raise HTTPException(400, "Image is required")
    if body.image and not body.image.startswith(("http://", "https://")):
        if not await db.files.find_one({"storage_path": body.image, "owner_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 1}):
            raise HTTPException(400, "Upload the photo or video first")
    await check_text(user, f"{body.caption}\n{inter['question'] if inter else ''}\n{' '.join(inter['options']) if inter else ''}", where="post")
    music = None
    if body.music is not None:
        music = await normalize_music_selection(body.music.model_dump(), "post", user)
    extra = {}
    if inter:
        extra["interactive"] = inter
    if music:
        extra["music"] = music
    if body.idempotency_key:
        extra["client_request_id"] = body.idempotency_key
        extra["idempotency_scope"] = "post"
    try:
        p = await insert_post(user, body.image, body.caption, body.media_type, body.source, extra or None)
    except DuplicateKeyError:
        # A concurrent retry won the insert race: return that post instead of failing or duplicating it.
        if body.idempotency_key:
            existing = await db.posts.find_one({"user_id": user["user_id"], "client_request_id": body.idempotency_key,
                                                 "kind": {"$ne": "loopz"}, "deleted": {"$ne": True}}, {"_id": 0})
            if existing:
                return (await hydrate_posts([existing], user["user_id"]))[0]
        raise
    bg(award_xp(user["user_id"], "post", p["post_id"]))
    if inter and inter["kind"] == "versus":
        bg(notify(opp["user_id"], "versus", user, post_id=p["post_id"], text=f"@{user.get('username')} challenged you to a Vibe Versus: {inter['question']}"))
    if body.caption.strip():
        bg(tag_post(p["post_id"], body.caption))
    return (await hydrate_posts([p], user["user_id"]))[0]


async def ghost_ids() -> list:
    return [u["user_id"] async for u in db.users.find({"ghost": True}, {"user_id": 1})]


# ---------------- AI helpers (Gemini text + Nano Banana images, Emergent LLM key) ----------------
class AIWriteIn(BaseModel):
    kind: str  # caption | bio | title
    hint: str = ""
    model: str = "claude"  # claude | gpt | gemini


# Text AI models the user can pick (Emergent LLM key)
AI_MODELS = {"claude": ("anthropic", "claude-sonnet-5-5"), "gpt": ("openai", "gpt-5.6-terra"), "gemini": ("gemini", "gemini-3.1-pro-preview")}


_ai_rate = SlidingWindowLimiter(3600, 20000)


def ai_limit(uid: str, n: int = 20, msg: str = "You've used the AI helper a lot this hour. Try again later."):
    if not _ai_rate.allow(uid, n):
        raise HTTPException(429, msg)


@api.post("/ai/write")
async def ai_write(body: AIWriteIn, user=Depends(current_user)):
    require_share(user, "ai")
    from emergentintegrations.llm.chat import LlmChat, UserMessage, TextDelta, StreamDone
    if body.kind not in ("caption", "bio", "title"):
        raise HTTPException(400, "Unknown kind")
    if body.model not in AI_MODELS:
        raise HTTPException(400, "Unknown AI model")
    ai_limit(user["user_id"])
    await check_text(user, body.hint, where="ai")
    limits = {"caption": "under 150 characters, with 1-3 fitting emojis and up to 3 hashtags", "bio": "under 150 characters, fun and personal",
              "title": "under 60 characters, catchy, for a live stream"}
    chat = LlmChat(api_key=os.environ["EMERGENT_LLM_KEY"], session_id=new_id("aiw"),
                   system_message="You write short social media text for VlBΞ, a live-streaming social app. Reply with ONLY the text, no quotes.").with_model(*AI_MODELS[body.model])
    out = ""
    try:
        async for ev in chat.stream_message(UserMessage(text=f"Write a {body.kind} {limits[body.kind]}. About: {body.hint.strip()[:300] or 'something fun'}")):
            if isinstance(ev, TextDelta):
                out += ev.content
            elif isinstance(ev, StreamDone):
                break
    except Exception:
        raise HTTPException(503, "AI helper is busy, try again")
    return {"text": out.strip().strip('"')[:300]}


class AIImageIn(BaseModel):
    prompt: str
    purpose: str = "post"  # post | banner | cover


@api.post("/ai/image")
async def ai_image(body: AIImageIn, user=Depends(current_user)):
    require_share(user, "ai")
    from emergentintegrations.llm.chat import LlmChat, UserMessage
    if not body.prompt.strip():
        raise HTTPException(400, "Describe the image")
    ai_limit(user["user_id"], 10)
    await check_text(user, body.prompt, where="ai")
    shape = {"banner": "wide 3:1 banner", "cover": "vertical 4:5 cover", "post": "square"}.get(body.purpose, "square")
    chat = LlmChat(api_key=os.environ["EMERGENT_LLM_KEY"], session_id=new_id("aii"), system_message="You create vivid, safe, original artwork.")
    chat.with_model("gemini", "gemini-3-pro-image-preview").with_params(modalities=["image", "text"])
    try:
        _, imgs = await chat.send_message_multimodal_response(UserMessage(text=f"Create a {shape} image, no text or watermarks, family friendly: {body.prompt.strip()[:400]}"))
        data = base64.b64decode(imgs[0]["data"])
    except Exception:
        raise HTTPException(503, "Couldn't make that image, try another idea")
    path = f"{APP_NAME}/uploads/{user['user_id']}/{uuid.uuid4().hex}.png"
    res = await run_in_threadpool(put_object, path, data, "image/png")
    await db.files.insert_one({"storage_path": res["path"], "owner_id": user["user_id"], "content_type": "image/png", "created_at": now(), "is_deleted": False})
    return {"path": res["path"]}


# ---------------- Background helpers ----------------
_bg_tasks: set = set()


def bg(coro):
    """Fire-and-forget a coroutine with a strong reference, failure logging and bounded diagnostics."""
    t = asyncio.create_task(coro)
    _bg_tasks.add(t)
    perf_runtime.background_started()

    def _done(task):
        _bg_tasks.discard(task)
        failed = False
        kind = type(task).__name__
        try:
            exc = task.exception()
            if exc is not None:
                failed = True
                kind = type(exc).__name__
                logger.warning("background task failed: %s", kind)
        except asyncio.CancelledError:
            pass
        except Exception:
            pass
        try:
            perf_runtime.background_finished(failed=failed, kind=kind, detail=(kind + ": background task failed") if failed else "")
        except Exception:
            pass

    t.add_done_callback(_done)
    return t


# ---------------- Jev fast decisions (Emergent LLM key) ----------------
from jev import jev_ask  # noqa: E402
from typesafe_sdk import Choice, Noul, Score  # noqa: E402

POST_TOPICS = {"food": "Food, cooking, drinks, restaurants", "gaming": "Video games, esports, streaming games", "music": "Music, singing, concerts, instruments",
               "fashion": "Fashion, outfits, beauty, makeup", "fitness": "Fitness, sports, workouts", "travel": "Travel, places, nature, outdoors",
               "pets": "Pets and animals", "art": "Art, drawing, photography, design", "funny": "Memes, jokes, funny moments",
               "life": "Everyday life, selfies, friends, feelings, anything else"}
STREAM_CATEGORIES = {"Just Chatting": "Talking with viewers, hanging out, Q&A", "Gaming": "Playing video games", "Music": "Singing, DJ, playing music",
                     "IRL": "Out and about, real life, travel, vlogs", "Art": "Drawing, painting, crafts, design", "Sports": "Sports, workouts, fitness",
                     "Cooking": "Cooking, baking, food"}


async def tag_post(pid: str, caption: str):
    r = await jev_ask({"caption": caption[:500]}, {"topic": Choice(instructions="What is this social media post mainly about?", criteria=POST_TOPICS)})
    if r:
        await db.posts.update_one({"post_id": pid}, {"$set": {"topic": r.choices["topic"].choice}})


async def flag_request(owner: str, sender: str, text: str):
    r = await jev_ask({"first_message_from_stranger": text[:600]},
                      {"spam": Noul(instructions="Is this message spam, a scam, phishing, crypto/money bait, or an unsolicited ad?")})
    if r:
        await db.contact_perms.update_one({"owner_id": owner, "other_id": sender, "kind": "chat"}, {"$set": {"spam": r.nouls["spam"].noul >= 0.8}})


async def check_chat_spam(cid: str, sid: str, uid: str, text: str):
    recent = [c["text"] async for c in db.stream_chat.find({"stream_id": sid, "user_id": uid, "id": {"$ne": cid}}, {"_id": 0, "text": 1}).sort("created_at", -1).limit(4)]
    r = await jev_ask({"message": text, "same_person_recent_messages": recent},
                      {"spam": Noul(instructions="Is this live-stream chat message spam: repeated junk, flooding, keyboard mashing, self-promotion or link spam?")})
    if r and r.nouls["spam"].noul >= 0.85:
        await db.stream_chat.update_one({"id": cid}, {"$set": {"hidden": True}})


async def review_comment(cid: str):
    c = await db.comments.find_one({"comment_id": cid}, {"_id": 0})
    if not c:
        return
    text = c.get("text", "")
    if c.get("audio"):
        try:
            data, _ = await run_in_threadpool(get_object, c["audio"])
            tr = await transcribe_bytes(data, c["audio"].rsplit(".", 1)[-1])
            if tr:
                await db.comments.update_one({"comment_id": cid}, {"$set": {"transcript": tr}})
                text = f"{text} {tr}".strip()
        except Exception as e:
            logger.warning("voice transcript failed: %s", e)
    if not text:
        return
    post = await db.posts.find_one({"post_id": c["post_id"]}, {"_id": 0, "caption": 1}) or {}
    r = await jev_ask({"post_caption": post.get("caption", "")[:300], "comment": text[:500]},
                      {"quality": Score(instructions="How valuable is this comment to other readers of the post?",
                                        criteria=["spam or rude", "low effort", "okay", "good, relevant", "great, thoughtful or funny"])})
    if r:
        await db.comments.update_one({"comment_id": cid}, {"$set": {"quality": round(r.scores["quality"].score, 2)}})


class CategoryIn(BaseModel):
    title: str


@api.post("/ai/category")
async def ai_category(body: CategoryIn, user=Depends(current_user)):
    if not body.title.strip():
        raise HTTPException(400, "Type a title first")
    r = await jev_ask({"live_stream_title": body.title.strip()[:120]},
                      {"category": Choice(instructions="Which category fits this live stream best?", criteria=STREAM_CATEGORIES)})
    if not r:
        raise HTTPException(503, "Couldn't pick a category right now")
    ch = r.choices["category"]
    return {"category": ch.choice, "confidence": ch.confidence}


@api.get("/topics")
async def topics(user=Depends(current_user)):
    return [{"id": k, "label": k.capitalize()} for k in POST_TOPICS]


# ---------------- Speech to text (Emergent managed, gpt-4o-mini-transcribe) ----------------
async def transcribe_bytes(data: bytes, ext: str = "m4a") -> str:
    import tempfile
    from emergentintegrations.llm.openai import OpenAISpeechToText
    if len(data) < 2048:
        return ""
    ext = ext if ext in ("mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm") else "m4a"
    with tempfile.NamedTemporaryFile(suffix=f".{ext}") as f:
        f.write(data)
        f.flush()
        with open(f.name, "rb") as fh:
            resp = await OpenAISpeechToText(api_key=os.environ["EMERGENT_LLM_KEY"]).transcribe(
                file=fh, model="gpt-4o-mini-transcribe", response_format="json", temperature=0.0)
    return (getattr(resp, "text", "") or "").strip()


@api.post("/stt")
async def stt(file: UploadFile = File(...), user=Depends(current_user)):
    require_share(user, "voice")
    ai_limit(f"stt:{user['user_id']}", 120)
    data = await bounded_upload(file, 25 * 1024 * 1024, "Recording too long")
    ext = (file.filename or "rec.m4a").rsplit(".", 1)[-1].lower()
    if ext not in ("mp3", "mp4", "mpeg", "mpga", "m4a", "wav", "webm"):
        ext = "webm" if "webm" in (file.content_type or "") else "m4a"
    try:
        text = await transcribe_bytes(data, ext)
    except Exception as e:
        logger.warning("stt failed: %s", e)
        raise HTTPException(503, "Couldn't hear that, try again")
    return {"text": text}


# ---------------- Text to speech (ElevenLabs) ----------------
VOICES = {"rachel": "21m00Tcm4TlvDq8ikWAM", "adam": "pNInz6obpgDQGcFmaJgB", "bella": "EXAVITQu4vr4xnSDxMaL", "josh": "TxGEqnHWrfWFTfGW9XjX"}


@api.get("/tts")
async def tts(text: str, voice: Optional[str] = None, token: Optional[str] = None, authorization: Annotated[Optional[str], Header()] = None):
    import hashlib
    u = await resolve_media_token(token, authorization)
    if not u:
        raise HTTPException(401, "Not authenticated")
    require_share(u, "voice")
    key = os.environ.get("ELEVENLABS_API_KEY", "").strip()
    if not key:
        raise HTTPException(503, "Voices aren't set up yet")
    text = text.strip()[:400]
    if not text:
        raise HTTPException(400, "Nothing to read")
    vid = VOICES.get(voice or u.get("tts_voice") or "rachel", VOICES["rachel"])
    h = hashlib.sha1(f"{vid}:{text}".encode()).hexdigest()
    hit = await db.tts_cache.find_one({"key": h}, {"_id": 0, "path": 1})
    if hit:
        content, _ = await run_in_threadpool(get_object, hit["path"])
        return Response(content=content, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=86400"})
    ai_limit(f"tts:{u['user_id']}", 300)
    from elevenlabs.client import AsyncElevenLabs
    try:
        client = AsyncElevenLabs(api_key=key, timeout=30.0)
        audio = b""
        async for chunk in client.text_to_speech.convert(text=text, voice_id=vid, model_id="eleven_multilingual_v2"):
            audio += chunk
    except Exception as e:
        logger.warning("tts failed: %s", e)
        raise HTTPException(503, "Couldn't read that aloud right now")
    path = f"{APP_NAME}/tts/{h}.mp3"
    with suppress(Exception):
        await run_in_threadpool(put_object, path, audio, "audio/mpeg")
        await db.tts_cache.update_one({"key": h}, {"$set": {"key": h, "path": path, "created_at": now()}}, upsert=True)
    return Response(content=audio, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=86400"})


@api.get("/tts/voices")
async def tts_voices(user=Depends(current_user)):
    return {"ready": bool(os.environ.get("ELEVENLABS_API_KEY", "").strip()), "voices": list(VOICES), "current": user.get("tts_voice") or "rachel"}


# ---------------- AI chat buddy (Claude / ChatGPT / Gemini / Perplexity) ----------------
BUDDY_MODELS = (*AI_MODELS, "perplexity")
BUDDY_SYSTEM = ("You are VlBΞ Buddy, a friendly, upbeat AI pal inside VlBΞ, a social and live-streaming app. Keep replies short and casual "
                "(1-4 sentences unless asked for more), use the occasional emoji, plain text only (no markdown), help with stream ideas, captions, and life chat. Never pretend to be human.")


class BuddyIn(BaseModel):
    text: str
    model: str = "claude"


def sse(kind: str, payload) -> bytes:
    import json
    return f"event: {kind}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n".encode()


@api.get("/ai/buddy")
async def buddy_history(user=Depends(current_user)):
    ms = await db.ai_buddy.find({"user_id": user["user_id"]}, {"_id": 0, "user_id": 0}).sort("created_at", -1).limit(60).to_list(60)
    return [{**m, "created_at": iso(m["created_at"])} for m in reversed(ms)]


@api.delete("/ai/buddy")
async def buddy_clear(user=Depends(current_user)):
    await db.ai_buddy.delete_many({"user_id": user["user_id"]})
    return {"ok": True}


async def perplexity_stream(history: list):
    import json
    key = os.environ.get("PERPLEXITY_API_KEY", "").strip()
    if not key:
        raise RuntimeError("Perplexity isn't set up yet. Pick another AI for now.")
    body = {"model": "sonar", "messages": history, "stream": True, "web_search_options": {"search_context_size": "low"}}
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "text/event-stream"}
    async with httpx.AsyncClient(timeout=httpx.Timeout(connect=10, read=60, write=30, pool=30)) as cl:
        async with cl.stream("POST", "https://api.perplexity.ai/chat/completions", headers=headers, json=body) as r:
            if r.status_code >= 400:
                raise RuntimeError("Perplexity couldn't answer right now.")
            buf, cites = "", []
            async for raw in r.aiter_text():
                buf += raw
                while "\n\n" in buf:
                    block, buf = buf.split("\n\n", 1)
                    data = next((ln[5:].strip() for ln in block.splitlines() if ln.startswith("data:")), None)
                    if not data or data == "[DONE]":
                        continue
                    with suppress(json.JSONDecodeError):
                        ch = json.loads(data)
                        cites = ch.get("citations") or cites
                        t = ((ch.get("choices") or [{}])[0].get("delta") or {}).get("content") or ""
                        if t:
                            yield t, None
            yield "", [c for c in cites if isinstance(c, str) and c.startswith(("http://", "https://"))][:6]


@api.post("/ai/buddy")
async def buddy_send(body: BuddyIn, user=Depends(current_user)):
    require_share(user, "ai")
    from fastapi.responses import StreamingResponse
    from emergentintegrations.llm.chat import LlmChat, UserMessage, TextDelta, StreamDone
    text = body.text.strip()[:2000]
    if not text:
        raise HTTPException(400, "Say something first")
    if body.model not in BUDDY_MODELS:
        raise HTTPException(400, "Unknown AI model")
    ai_limit(f"buddy:{user['user_id']}", 60)
    await check_text(user, text, where="ai")
    uid = user["user_id"]
    past = await db.ai_buddy.find({"user_id": uid}, {"_id": 0, "role": 1, "content": 1}).sort("created_at", -1).limit(16).to_list(16)
    past = [{"role": m["role"], "content": m["content"]} for m in reversed(past)]
    mine_id = new_id("aib")
    await db.ai_buddy.insert_one({"id": mine_id, "user_id": uid, "role": "user", "content": text, "model": body.model, "created_at": now()})

    async def gen():
        out, cites = "", []
        try:
            if body.model == "perplexity":
                hist = [{"role": "system", "content": BUDDY_SYSTEM}]
                for m in past + [{"role": "user", "content": text}]:  # perplexity needs alternating turns
                    if hist[-1]["role"] == m["role"]:
                        hist[-1] = {"role": m["role"], "content": hist[-1]["content"] + "\n" + m["content"]}
                    else:
                        hist.append(m)
                async for t, c in perplexity_stream(hist):
                    if t:
                        out += t
                        yield sse("token", {"text": t})
                    if c is not None:
                        cites = c
            else:
                chat = LlmChat(api_key=os.environ["EMERGENT_LLM_KEY"], session_id=new_id("bud"), system_message=BUDDY_SYSTEM,
                               initial_messages=[{"role": "system", "content": BUDDY_SYSTEM}, *past]).with_model(*AI_MODELS[body.model])
                async for ev in chat.stream_message(UserMessage(text=text)):
                    if isinstance(ev, TextDelta):
                        out += ev.content
                        yield sse("token", {"text": ev.content})
                    elif isinstance(ev, StreamDone):
                        break
        except Exception as e:
            logger.warning("buddy failed (%s): %s", body.model, e)
            msg = str(e) if isinstance(e, RuntimeError) else "Your buddy is busy right now, try again."
            await db.ai_buddy.delete_one({"id": mine_id})  # don't keep messages that got no reply
            yield sse("error", {"message": msg})
            return
        m = {"id": new_id("aib"), "user_id": uid, "role": "assistant", "content": out.strip(), "model": body.model, "citations": cites, "created_at": now()}
        if m["content"]:
            await db.ai_buddy.insert_one(dict(m))
        yield sse("done", {"id": m["id"], "citations": cites})

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


class SaveLiveIn(BaseModel):
    caption: str = ""


@api.post("/streams/{sid}/save")
async def save_live(sid: str, body: SaveLiveIn, user=Depends(current_user)):
    st = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"]}, {"_id": 0})
    if not st:
        raise HTTPException(404, "Stream not found")
    if st.get("is_live"):
        raise HTTPException(409, "End your live first")
    if await db.posts.find_one({"user_id": user["user_id"], "live.stream_id": sid, "live.clip": {"$ne": True}}, {"_id": 1}):
        raise HTTPException(409, "This live is already on your page")
    image = st.get("cover")
    if not image:
        fr = await db.stream_frames.find_one({"stream_id": sid}, {"_id": 0, "data": 1})
        if fr and fr.get("data"):
            path = f"{APP_NAME}/uploads/{user['user_id']}/{uuid.uuid4().hex}.jpg"
            res = await run_in_threadpool(put_object, path, bytes(fr["data"]), "image/jpeg")
            await db.files.insert_one({"storage_path": res["path"], "owner_id": user["user_id"], "content_type": "image/jpeg", "created_at": now(), "is_deleted": False})
            image = res["path"]
    if not image:
        raise HTTPException(400, "This live has no cover or snapshot to show")
    await check_text(user, body.caption, where="post")
    started = st.get("created_at")
    ended = st.get("ended_at") or now()
    mins = int(((_aware(ended) - _aware(started)).total_seconds() // 60) if started else 0)
    live = {"stream_id": sid, "title": st.get("title", ""), "category": st.get("category"), "peak_viewers": st.get("peak_viewers", st.get("viewers", 0)),
            "gift_total": st.get("gift_total", 0), "likes": st.get("likes", 0), "minutes": max(mins, 0), "frames": st.get("replay_frames") or []}
    p = await insert_post(user, image, body.caption or st.get("title", ""), "image", None, {"kind": "live", "live": live})
    return (await hydrate_posts([p], user["user_id"]))[0]


class RepostIn(BaseModel):
    caption: str = ""


@api.post("/posts/{pid}/repost")
async def repost(pid: str, body: RepostIn, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0})
    if not p or not await can_see(user, p["user_id"]) or not await can_see(user, p.get("repost_author_id") or p["user_id"]):
        raise HTTPException(404, "Post not found")
    if p.get("loopz") is not None and not await loopz_can_view(user, p):
        raise HTTPException(404, "Post not found")
    root_id = p.get("repost_of") or pid
    root_author = p.get("repost_author_id") or p["user_id"]
    if root_author == user["user_id"]:
        raise HTTPException(400, "You can't repost your own post")
    if await db.posts.find_one({"user_id": user["user_id"], "repost_of": root_id}, {"_id": 1}):
        raise HTTPException(409, "You already reposted this")
    await check_text(user, body.caption, where="post")
    r = await db.posts.update_one({"post_id": root_id, "reposters": {"$ne": user["user_id"]}}, {"$addToSet": {"reposters": user["user_id"]}})
    if not r.modified_count:
        raise HTTPException(409, "You already reposted this")
    extra = {"repost_of": root_id, "repost_author_id": root_author, "kind": p.get("kind", "post"), "live": p.get("live")}
    if p.get("loopz") is not None:  # reposted LOOPZ keeps its Studio/sound metadata but gets fresh counters and attribution
        import copy
        lz_copy = copy.deepcopy(p.get("loopz") or {})
        lz_copy.update({"pinned": False, "archived": False, "scheduled_at": None, "repost_of": root_id})
        inherited_urls = await _valid_loopz_overlay_urls(p)
        extra.update({"loopz": lz_copy, "loopz_inherited_overlay_urls": sorted(inherited_urls),
                      "music": p.get("music"), "saves": [], "view_count": 0, "unique_viewers": 0, "loopz_view_events": 0,
                      "watch_total_ms": 0, "completions": 0, "replay_count": 0, "share_count": 0, "loopz_gift_coins": 0, "loopz_reaction_users": {}})
    np = await insert_post(user, p["image"], body.caption or p.get("caption", ""), p.get("media_type", "image"), p.get("source"), extra)
    await db.posts.update_one({"post_id": root_id}, {"$inc": {"repost_count": 1}})
    return (await hydrate_posts([np], user["user_id"]))[0]


@api.get("/feed")
async def feed(topic: Optional[str] = None, following: bool = False, user=Depends(current_user)):
    hidden = list(set(await hidden_for(user)) | set(await blocked_pairs(user["user_id"])) | set(await locked_ids(user)))
    ids = await following_ids(user["user_id"]) + [user["user_id"]]
    if topic:
        if topic not in POST_TOPICS:
            raise HTTPException(400, "Unknown topic")
        q = {"topic": topic, "auto_hidden": {"$ne": True}}
        q["user_id"] = {"$in": ids, "$nin": hidden} if following else {"$nin": hidden}
        posts = await db.posts.find(q, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
        return await hydrate_posts(posts, user["user_id"])
    posts = await db.posts.find({"user_id": {"$in": ids, "$nin": hidden}, "auto_hidden": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
    if not following and len(posts) < 5:  # For You: fill with recent posts from everyone; Following stays strictly followed + you
        seen = {p["post_id"] for p in posts}
        more = await db.posts.find({"post_id": {"$nin": list(seen)}, "user_id": {"$nin": hidden}, "auto_hidden": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).limit(30).to_list(30)
        posts += more
    return await hydrate_posts(posts, user["user_id"])


@api.get("/users/{uid}/top-supporters")
async def top_supporters(uid: str, period: str = "week", stream_id: Optional[str] = None, user=Depends(current_user)):
    """Gifter board for a streamer: period=live (one live; latest if no stream_id), week (last 7 days) or all (all time)."""
    if period not in ("live", "week", "all"):
        raise HTTPException(422, "period must be live, week or all")
    if not await can_see(user, uid):
        raise HTTPException(404, "User not found")
    if period == "live":
        q = {"user_id": uid, **({"stream_id": stream_id} if stream_id else {})}
        last = await db.streams.find_one(q, {"stream_id": 1}, sort=[("created_at", -1)])
        sids = [last["stream_id"]] if last else []
    else:
        sids = [s["stream_id"] async for s in db.streams.find({"user_id": uid}, {"stream_id": 1})]
    hid = set(await hidden_for(user))
    match = {"stream_id": {"$in": sids}, "test": {"$ne": True}, "sender_id": {"$nin": [uid, *hid]}}
    if period == "week":
        match["created_at"] = {"$gte": now() - timedelta(days=7)}
    rows = await db.stream_gifts.aggregate([
        {"$match": match},
        {"$group": {"_id": "$sender_id", "coins": {"$sum": "$coins"}}}, {"$sort": {"coins": -1}}, {"$limit": 10}]).to_list(10)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["_id"] for r in rows]}}, {"_id": 0})}
    return [{"user": public_user(us[r["_id"]]), "coins": r["coins"], "fb": await family_badge(r["_id"], uid)}
            for r in rows if r["_id"] in us and r["_id"] not in hid][:10]


@api.get("/users/{uid}/posts")
async def user_posts(uid: str, user=Depends(current_user)):
    if not await can_see(user, uid) or await private_locked(user, uid):
        return []
    q = {"user_id": uid} if uid == user["user_id"] else {"user_id": uid, "auto_hidden": {"$ne": True}}  # reported posts stay visible to their owner
    posts = await db.posts.find(q, {"_id": 0}).sort("created_at", -1).limit(120).to_list(120)
    out = await hydrate_posts(posts, user["user_id"])
    return sorted(out, key=lambda x: (not (x.get("loopz") or {}).get("pinned"),))  # pinned LOOPZ first, newest otherwise (stable)


@api.get("/posts/{pid}")
async def get_post(pid: str, request: Request, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0})
    if not p or (p.get("auto_hidden") and p["user_id"] != user["user_id"] and user.get("role") != "admin"):  # hidden pending review
        raise HTTPException(404, "Post not found")
    owner = await db.users.find_one({"user_id": p["user_id"]}, {"_id": 0}) or {}
    if not await can_see(user, p["user_id"]) or await private_locked(user, p["user_id"]):
        raise HTTPException(404, "Post not found")
    opts = {k: owner.get(f"{k}_comments", True) is not False for k in ("photo", "gif", "voice")}
    if p.get("loopz") is not None and not await loopz_can_view(user, p):
        raise HTTPException(404, "Post not found")
    lz_comments = (p.get("loopz") or {}).get("permissions", {}).get("comments", True) is not False
    return {**(await hydrate_posts([p], user["user_id"]))[0], "comment_opts": {"comments": lz_comments and owner.get("comments_enabled", True) is not False and p.get("comments_disabled") is not True, **opts},
            "share_url": f"{public_base(request)}/api/p/{pid}"}


@api.patch("/posts/{pid}/music")
async def update_post_music(pid: str, body: PostMusicIn, user=Depends(current_user)):
    """Replace or reposition the music on your post without touching caption, media or other edits."""
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "user_id": 1})
    if not p:
        raise HTTPException(404, "Post not found")
    if p["user_id"] != user["user_id"] and user.get("role") != "admin":
        raise HTTPException(403, "You can only edit music on your own posts")
    sel = await normalize_music_selection(body.music, "post", user) if body.music is not None else None
    await db.posts.update_one({"post_id": pid}, {"$set": {"music": sel}})
    full = await db.posts.find_one({"post_id": pid}, {"_id": 0})
    return (await hydrate_posts([full], user["user_id"]))[0]


def public_base(req: Request) -> str:
    host = req.headers.get("x-forwarded-host") or req.headers.get("host", "")
    proto = req.headers.get("x-forwarded-proto", "https").split(",")[0]
    return f"{proto}://{host.split(',')[0].strip()}"


async def loopz_can_view(user: dict, p: dict) -> bool:
    """Audience/visibility gate for a LOOPZ post (owner and admins always see it)."""
    if not p or p.get("deleted"):
        return False
    uid = user["user_id"]
    owner_id = p["user_id"]
    if uid == owner_id or user.get("role") == "admin":
        return True
    if p.get("auto_hidden"):
        return False
    lz = p.get("loopz") or {}
    aud = lz.get("audience", "all")
    owner = await db.users.find_one({"user_id": owner_id}, {"_id": 0, "close_friends": 1}) or {}
    if aud == "private":
        return False
    if not await can_see(user, owner_id) or await private_locked(user, owner_id):
        return False
    if aud == "close":
        return uid in (owner.get("close_friends") or [])
    if aud == "followers":
        return bool(await db.follows.find_one({"follower_id": uid, "following_id": owner_id}, {"_id": 1}))
    return True


@api.post("/posts/{pid}/like")
async def like(pid: str, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "likes": 1, "user_id": 1})
    if not p or not await can_see(user, p["user_id"]) or await private_locked(user, p["user_id"]):
        raise HTTPException(404, "Post not found")
    liked = user["user_id"] in p.get("likes", [])
    await db.posts.update_one({"post_id": pid}, {"$pull" if liked else "$addToSet": {"likes": user["user_id"]}})
    if not liked and p["user_id"] != user["user_id"]:
        bg(award_xp(p["user_id"], "got_like", f"{pid}:{user['user_id']}"))
    return {"liked": not liked, "like_count": len(p.get("likes", [])) + (-1 if liked else 1)}


class TextIn(BaseModel):
    text: str


@api.get("/posts/{pid}/comments")
async def comments(pid: str, sort: str = Query("best", pattern="^(best|new)$"), user=Depends(current_user)):
    post_doc = await db.posts.find_one({"post_id": pid}, {"_id": 0, "user_id": 1, "interactive": 1})
    if not post_doc:
        return []
    can_mod = post_doc["user_id"] == user["user_id"] or user.get("role") == "admin"
    conds: list = [{"$or": [{"auto_hidden": {"$ne": True}}, {"user_id": user["user_id"]}]}]
    if not can_mod:  # hidden comments stay visible to the post owner and admins only
        conds.append({"hidden": {"$ne": True}})
    q = {"post_id": pid, "$and": conds} if len(conds) > 1 else {"post_id": pid, **conds[0]}
    cs = await db.comments.find(q, {"_id": 0}).sort("created_at", 1).limit(200).to_list(200)
    if sort == "best":  # Jev quality score first (unscored count as "okay"), newest-first within a tie
        cs.sort(key=lambda c: (-(c.get("quality") if c.get("quality") is not None else 2), -_aware(c["created_at"]).timestamp()))
    hid = await hidden_for(user)
    uids = [i for i in {c["user_id"] for c in cs} if i not in hid]
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": uids}}, {"_id": 0})}
    out = []
    for c in cs:
        if c["user_id"] not in users or (users[c["user_id"]].get("ghost") and user.get("role") != "admin"):
            continue
        o = comment_out(c, users.get(c["user_id"]), user["user_id"])
        # viewer's own "what I see" preferences strip those media types
        for kind, field in (("photo", "image"), ("gif", "gif"), ("voice", "audio")):
            if user.get(f"hide_{kind}_comments") and o.get(field):
                o[field] = None
        if o.get("deleted") or o.get("hidden") or o["text"] or o["image"] or o["gif"] or o["audio"]:
            out.append(o)
    post = post_doc if (post_doc.get("interactive") or {}).get("kind") in GAME_KINDS else None
    if post:  # comment games: 👑 votes per entry, the viewer's pick, correct song guesses (✅) hide the guess text from others
        it = post["interactive"]
        gv = it.get("game_votes") or {}
        tally: dict = {}
        for cid in gv.values():
            tally[cid] = tally.get(cid, 0) + 1
        sec = norm_guess(it.get("secret", ""))
        for o in out:
            o["game_votes"] = tally.get(o["comment_id"], 0)
            o["my_pick"] = gv.get(user["user_id"]) == o["comment_id"]
            if it["kind"] == "guess_song":
                o["correct"] = bool(sec) and norm_guess(o["text"]) == sec
                if o["correct"] and o["author"]["user_id"] != user["user_id"] and post["user_id"] != user["user_id"] and user["user_id"] not in (it.get("solved") or []):
                    o["text"] = "✅ Guessed it!"
    return out


COMMENT_REACTIONS = ("❤️", "😂", "🔥", "😮", "👏", "💯")


def comment_out(c: dict, author, me_id: Optional[str] = None) -> dict:
    rx = c.get("reactions") or {}
    deleted = bool(c.get("deleted"))
    return {"comment_id": c["comment_id"], "text": "" if deleted else c.get("text", ""),
            "image": None if deleted else c.get("image"), "gif": None if deleted else c.get("gif"),
            "audio": None if deleted else c.get("audio"), "audio_ms": None if deleted else c.get("audio_ms"),
            "transcript": None if deleted else c.get("transcript"), "best": (c.get("quality") or 0) >= 2.75,
            "parent_id": c.get("parent_id"), "reactions": {e: len(u) for e, u in rx.items() if u},
            "my_reactions": [e for e, u in rx.items() if me_id and me_id in u],
            "created_at": iso(c["created_at"]), "author": author,
            "edited": bool(c.get("edited_at")), "edited_at": iso(c["edited_at"]) if c.get("edited_at") else None,
            "pinned": bool(c.get("pinned")), "hidden": bool(c.get("hidden")), "deleted": deleted}


@api.post("/comments/{cid}/react")
async def react_comment(cid: str, body: dict, user=Depends(current_user)):
    """Toggle one of several emoji reactions on a comment (people can add more than one)."""
    e = body.get("emoji")
    if e not in COMMENT_REACTIONS:
        raise HTTPException(400, "Pick one of the reactions")
    c = await db.comments.find_one({"comment_id": cid}, {"_id": 0, "post_id": 1, "reactions": 1})
    post = c and await db.posts.find_one({"post_id": c["post_id"]}, {"_id": 0, "user_id": 1})
    if not post or not await can_see(user, post["user_id"]):
        raise HTTPException(404, "Comment not found")
    on = user["user_id"] in ((c.get("reactions") or {}).get(e) or [])
    await db.comments.update_one({"comment_id": cid}, {"$pull" if on else "$addToSet": {f"reactions.{e}": user["user_id"]}})
    c = await db.comments.find_one({"comment_id": cid}, {"_id": 0})
    o = comment_out(c, None, user["user_id"])
    return {"reactions": o["reactions"], "my_reactions": o["my_reactions"]}


VIBES = ("🔥", "😂", "😍", "😮", "😢", "😡")


def vibe_out(p: dict, me_id: str) -> dict:
    v = p.get("vibes") or {}
    counts = {e: 0 for e in VIBES}
    for m in v.values():
        if m in counts:
            counts[m] += 1
    return {"counts": counts, "total": len(v), "mine": v.get(me_id)}


@api.post("/posts/{pid}/vibe")
async def vibe_check(pid: str, body: dict, user=Depends(current_user)):
    """Vibe Check: one mood per person per post (tap again to change or the same one to clear); the meter shows how the community feels."""
    m = body.get("mood")
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "user_id": 1, "vibes": 1})
    if not p or not await can_see(user, p["user_id"]):
        raise HTTPException(404, "Post not found")
    if m not in VIBES:
        raise HTTPException(400, "Pick one of the moods")
    key = f"vibes.{user['user_id']}"
    if (p.get("vibes") or {}).get(user["user_id"]) == m:
        await db.posts.update_one({"post_id": pid}, {"$unset": {key: ""}})
    else:
        await db.posts.update_one({"post_id": pid}, {"$set": {key: m}})
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "vibes": 1})
    return vibe_out(p, user["user_id"])


class CommentIn(BaseModel):
    text: str = ""
    image: Optional[str] = None
    gif: Optional[str] = None
    audio: Optional[str] = None
    audio_ms: Optional[int] = None
    parent_id: Optional[str] = None  # reply to another comment (threads are one level deep)


GIF_HOST_RE = re.compile(r"^https://(media\d?|i)\.giphy\.com/")


@api.post("/posts/{pid}/comments")
async def add_comment(pid: str, body: CommentIn, user=Depends(current_user)):
    if not body.text.strip() and not body.image and not body.gif and not body.audio:
        raise HTTPException(400, "Comment is empty")
    if body.gif and body.gif.startswith("http") and not GIF_HOST_RE.match(body.gif):
        raise HTTPException(400, "Unsupported GIF")
    for path in (body.image, body.audio, None if (body.gif or "").startswith("http") else body.gif):
        if path and not await db.files.find_one({"storage_path": path, "owner_id": user["user_id"]}, {"_id": 1}):
            raise HTTPException(400, "Upload the file first")
    post = await db.posts.find_one({"post_id": pid}, {"_id": 0, "user_id": 1, "interactive": 1})
    if not post or not await can_see(user, post["user_id"]):
        raise HTTPException(404, "Post not found")
    owner = await db.users.find_one({"user_id": post["user_id"]}, {"_id": 0}) or {}
    if (post.get("loopz") or {}).get("permissions", {}).get("comments", True) is False:
        raise HTTPException(403, "Comments are turned off for this LOOPZ")
    if owner.get("comments_enabled") is False or post.get("comments_disabled") is True:
        raise HTTPException(403, "Comments are turned off for this post")
    for field, key, label in (("image", "photo_comments", "Photo"), ("gif", "gif_comments", "GIF"), ("audio", "voice_comments", "Voice note")):
        if getattr(body, field) and owner.get(key) is False:
            raise HTTPException(403, f"{label} comments are turned off for this post")
    await check_text(user, body.text, where="comment")
    parent = None
    if body.parent_id:
        par = await db.comments.find_one({"comment_id": body.parent_id, "post_id": pid}, {"_id": 0, "comment_id": 1, "parent_id": 1})
        if not par:
            raise HTTPException(404, "That comment is gone")
        parent = par.get("parent_id") or par["comment_id"]
    c = {"comment_id": new_id("cmt"), "post_id": pid, "user_id": user["user_id"], "parent_id": parent, "text": body.text.strip()[:500], "image": body.image,
         "gif": body.gif, "audio": body.audio, "audio_ms": max(0, min(body.audio_ms or 0, 120_000)) if body.audio else None, "created_at": now()}
    await db.comments.insert_one(dict(c))
    await db.posts.update_one({"post_id": pid}, {"$inc": {"comment_count": 1}})
    bg(review_comment(c["comment_id"]))
    it = post.get("interactive") or {}
    if it.get("kind") == "guess_song" and norm_guess(c["text"]) == norm_guess(it.get("secret", "")) and post["user_id"] != user["user_id"]:
        await db.posts.update_one({"post_id": pid}, {"$addToSet": {"interactive.solved": user["user_id"]}})
    if post["user_id"] != user["user_id"] and (len(c["text"]) >= 3 or c["image"] or c["gif"] or c["audio"]):
        bg(award_xp(user["user_id"], "comment", pid))  # once per post you comment on
        bg(award_xp(post["user_id"], "got_comment", f"{pid}:{user['user_id']}"))
    return comment_out(c, public_user(user), user["user_id"])


class CommentEditIn(BaseModel):
    text: str


class CommentsEnabledIn(BaseModel):
    enabled: bool


async def _comment_manage(cid: str, user: dict, author_only: bool = False):
    """Load a comment + its post and check the caller is its author, the post owner or an admin."""
    c = await db.comments.find_one({"comment_id": cid}, {"_id": 0})
    if not c:
        raise HTTPException(404, "Comment not found")
    post = await db.posts.find_one({"post_id": c["post_id"]}, {"_id": 0, "user_id": 1, "comment_count": 1})
    if not post or not await can_see(user, post["user_id"]):
        raise HTTPException(404, "Comment not found")
    is_author = c["user_id"] == user["user_id"]
    is_post_owner = post["user_id"] == user["user_id"] or user.get("role") == "admin"
    if author_only and not is_author:
        raise HTTPException(403, "You can only edit your own comments")
    if not (is_author or is_post_owner):
        raise HTTPException(403, "You can't manage this comment")
    return c, post, is_author, is_post_owner


@api.patch("/comments/{cid}")
async def edit_comment(cid: str, body: CommentEditIn, user=Depends(current_user)):
    c, _post, _a, _o = await _comment_manage(cid, user, author_only=True)
    if c.get("deleted") or c.get("auto_hidden"):
        raise HTTPException(404, "Comment not found")
    text = body.text.strip()[:500]
    if not text:
        raise HTTPException(400, "Comment is empty")
    await check_text(user, text, where="comment")
    await db.comments.update_one({"comment_id": cid}, {"$set": {"text": text, "edited_at": now()}})
    bg(review_comment(cid))
    c = await db.comments.find_one({"comment_id": cid}, {"_id": 0})
    return comment_out(c, public_user(user), user["user_id"])


@api.delete("/comments/{cid}")
async def delete_comment(cid: str, user=Depends(current_user)):
    c, post, _a, _o = await _comment_manage(cid, user)
    if c.get("deleted"):
        return {"ok": True, "deleted": True, "comment_count": post.get("comment_count", 0)}
    replies = await db.comments.count_documents({"parent_id": cid, "deleted": {"$ne": True}})
    counted = not c.get("auto_hidden") and not c.get("hidden")
    if replies:  # keep a placeholder so replies stay in their thread
        await db.comments.update_one({"comment_id": cid}, {"$set": {
            "deleted": True, "deleted_at": now(), "text": "", "image": None, "gif": None, "audio": None,
            "audio_ms": None, "transcript": None, "pinned": False}, "$unset": {"reactions": ""}})
    else:
        await db.comments.delete_one({"comment_id": cid})
    if counted:
        await db.posts.update_one({"post_id": c["post_id"], "comment_count": {"$gt": 0}}, {"$inc": {"comment_count": -1}})
    post = await db.posts.find_one({"post_id": c["post_id"]}, {"_id": 0, "comment_count": 1}) or post
    return {"ok": True, "deleted": True, "comment_count": post.get("comment_count", 0)}


@api.post("/comments/{cid}/pin")
async def pin_comment(cid: str, user=Depends(current_user)):
    c, _post, _a, is_post_owner = await _comment_manage(cid, user)
    if not is_post_owner:
        raise HTTPException(403, "Only the post owner can pin comments")
    if c.get("deleted") or c.get("hidden") or c.get("auto_hidden"):
        raise HTTPException(404, "Comment not found")
    if c.get("parent_id"):
        raise HTTPException(400, "Only top-level comments can be pinned")
    pin = not c.get("pinned")
    if pin:  # one pinned comment per post
        await db.comments.update_many({"post_id": c["post_id"], "pinned": True}, {"$set": {"pinned": False}})
    await db.comments.update_one({"comment_id": cid}, {"$set": {"pinned": pin}})
    return {"ok": True, "pinned": pin}


@api.post("/comments/{cid}/hide")
async def hide_comment(cid: str, body: dict, user=Depends(current_user)):
    c, post, _a, is_post_owner = await _comment_manage(cid, user)
    if not is_post_owner:
        raise HTTPException(403, "Only the post owner can hide comments")
    if c.get("deleted") or c.get("auto_hidden"):
        raise HTTPException(404, "Comment not found")
    was_hidden = bool(c.get("hidden"))
    want = (not was_hidden) if body.get("hidden") is None else bool(body.get("hidden"))
    if want != was_hidden:
        upd: dict = {"$set": {"hidden": want}}
        if want:
            upd["$set"]["pinned"] = False
        await db.comments.update_one({"comment_id": cid}, upd)
        if want:
            await db.posts.update_one({"post_id": c["post_id"], "comment_count": {"$gt": 0}}, {"$inc": {"comment_count": -1}})
        else:
            await db.posts.update_one({"post_id": c["post_id"]}, {"$inc": {"comment_count": 1}})
    post = await db.posts.find_one({"post_id": c["post_id"]}, {"_id": 0, "comment_count": 1}) or post
    return {"ok": True, "hidden": want, "comment_count": post.get("comment_count", 0)}


@api.post("/posts/{pid}/comments-enabled")
async def set_post_comments_enabled(pid: str, body: CommentsEnabledIn, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "user_id": 1})
    if not p:
        raise HTTPException(404, "Post not found")
    if p["user_id"] != user["user_id"] and user.get("role") != "admin":
        raise HTTPException(403, "Only the post owner can change commenting")
    await db.posts.update_one({"post_id": pid}, {"$set": {"comments_disabled": not body.enabled}})
    return {"ok": True, "comments_enabled": body.enabled}


# ---------------- GIFs (GIPHY) ----------------
STARTER_GIFS = ["3oEjI6SIIHBdRxXI40", "l0MYt5jPR6QX5pnqM", "26ufdipQqU2lhNA4g", "xT9IgG50Fb7Mi0prBC", "3o7abKhOpu0NwenH3O",
                "l3q2K5jinAlChoCLS", "111ebonMs90YLu", "g9582DNuQppxC", "l4FGuhL4U2WyjdkaY", "26tPplGWjN0xLybiU", "3ohzdIuqJoo8QdKlnW", "9Y5BbDSkSTiY8"]


def _starter():
    return [{"id": g, "url": f"https://media.giphy.com/media/{g}/giphy.gif", "preview_url": f"https://media.giphy.com/media/{g}/200w.gif"} for g in STARTER_GIFS]


@api.get("/gifs")
async def gifs(q: str = Query("", max_length=50), offset: int = 0, user=Depends(current_user)):
    key = os.environ.get("GIPHY_API_KEY", "").strip()
    if not key:
        return {"enabled": False, "data": [] if q.strip() else _starter()}
    params = {"api_key": key, "limit": 24, "offset": min(max(offset, 0), 4999), "rating": "pg-13", "bundle": "messaging_non_clips"}
    if q.strip():
        params["q"] = q.strip()
    try:
        async with httpx.AsyncClient(timeout=8) as hc:
            r = await hc.get(f"https://api.giphy.com/v1/gifs/{'search' if q.strip() else 'trending'}", params=params)
        r.raise_for_status()
        items = r.json().get("data", [])
    except Exception:
        logger.error("giphy request failed")
        return {"enabled": True, "data": _starter() if not q.strip() else []}
    data = []
    for it in items:
        im = it.get("images", {})
        full = (im.get("downsized") or im.get("original") or {}).get("url")
        prev = (im.get("fixed_width_small") or im.get("preview_gif") or {}).get("url") or full
        if full and GIF_HOST_RE.match(full):
            data.append({"id": it["id"], "url": full.split("?")[0], "preview_url": prev})
    return {"enabled": True, "data": data}


# ---------------- Public share pages (all VlBΞ accounts are public) ----------------
from html import escape as h


@api.get("/p/{pid}")
async def share_page(pid: str, request: Request):
    p = await db.posts.find_one({"post_id": pid, "auto_hidden": {"$ne": True}}, {"_id": 0})
    if not p:
        return Response("<h2 style='font-family:sans-serif;text-align:center;padding:60px'>This post is no longer on VlBΞ.</h2>", media_type="text/html", status_code=404)
    u = await db.users.find_one({"user_id": p["user_id"]}, {"_id": 0}) or {}
    media = f"{public_base(request)}/api/p/{pid}/media"
    cap = h(p.get("caption") or "")
    who = h(f"{u.get('name', 'Someone')} (@{u.get('username', '')})")
    tag = (f"<video src='{media}' controls playsinline style='width:100%;border-radius:16px'></video>" if p.get("media_type") == "video"
           else f"<img src='{media}' style='width:100%;border-radius:16px'/>")
    html = (f"<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'/><title>{who} on VlBΞ</title>"
            f"<meta property='og:title' content='{who} on VlBΞ'/><meta property='og:description' content='{cap}'/>"
            f"<meta property='og:image' content='{media}'/></head>"
            f"<body style='margin:0;background:#000;color:#fff;font-family:-apple-system,sans-serif'><div style='max-width:520px;margin:0 auto;padding:20px'>"
            f"<h2 style='margin:0 0 4px'>VlBΞ</h2><p style='opacity:.7;margin:0 0 16px'>{who}</p>{tag}<p>{cap}</p>"
            f"<p style='opacity:.6'>{len(p.get('likes', []))} likes · {p.get('comment_count', 0)} comments · Open VlBΞ to like and comment.</p></div></body></html>")
    return Response(html, media_type="text/html")


@api.get("/s/{sid}")
async def share_live_page(sid: str):
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0, "title": 1, "user_id": 1, "is_live": 1})
    if not st:
        return Response("<h2 style='font-family:sans-serif;text-align:center;padding:60px'>This live is no longer on VlBΞ.</h2>", media_type="text/html", status_code=404)
    u = await db.users.find_one({"user_id": st["user_id"]}, {"_id": 0, "name": 1, "username": 1}) or {}
    who = h(f"{u.get('name', 'Someone')} (@{u.get('username', '')})")
    state = "is live now" if st.get("is_live") else "was live"
    html = (f"<!doctype html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'/><title>{who} on VlBΞ</title>"
            f"<meta property='og:title' content='{who} {state} on VlBΞ'/><meta property='og:description' content='{h(st.get('title') or '')}'/></head>"
            f"<body style='margin:0;background:#0A0A0A;color:#F5F5F5;font-family:-apple-system,sans-serif'><div style='max-width:520px;margin:0 auto;padding:40px 20px'>"
            f"<h2 style='margin:0 0 4px;color:#D4AF37'>VlBΞ</h2><p style='opacity:.8'>{who} {state}</p><h3>{h(st.get('title') or '')}</h3>"
            f"<p style='opacity:.6'>Open VlBΞ to watch, chat and send gifts.</p></div></body></html>")
    return Response(html, media_type="text/html")


@api.get("/p/{pid}/media")
async def share_media(pid: str):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "image": 1})
    if not p:
        raise HTTPException(404, "Not found")
    if p["image"].startswith("http"):
        from fastapi.responses import RedirectResponse
        return RedirectResponse(p["image"])
    rec = await db.files.find_one({"storage_path": p["image"], "is_deleted": False}, {"_id": 0})
    if not rec:
        raise HTTPException(404, "Not found")
    content, ctype = await run_in_threadpool(get_object, p["image"])
    return Response(content=content, media_type=rec.get("content_type") or ctype, headers={"Cache-Control": "public, max-age=3600"})


# ---------------- Instagram / Facebook linking (Meta Graph API) ----------------
import secrets as pysecrets



# ---------------- Chat ----------------
def conv_id(a, b):
    return "_".join(sorted([a, b]))


def msg_out(m):
    return {"message_id": m["message_id"], "sender_id": m["sender_id"], "text": m["text"], "created_at": iso(m["created_at"]),
            **({"kind": m["kind"], "clip": m.get("clip")} if m.get("kind") in ("clip_react", "clip_reply") else {}),
            **({"rating": m["rating"]} if m.get("rating") else {})}


@api.get("/conversations")
async def conversations(user=Depends(current_user)):
    uid = user["user_id"]
    pipeline = [{"$match": {"$or": [{"sender_id": uid}, {"recipient_id": uid}]}}, {"$sort": {"created_at": -1}},
                {"$group": {"_id": "$conv_id", "last": {"$first": "$$ROOT"}}}, {"$sort": {"last.created_at": -1}}, {"$limit": 50}]
    rows = await db.messages.aggregate(pipeline).to_list(50)
    other_ids = [r["last"]["recipient_id"] if r["last"]["sender_id"] == uid else r["last"]["sender_id"] for r in rows]
    hid = await hidden_for(user)
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": other_ids, "$nin": hid}, "ghost": {"$ne": True}}, {"_id": 0})}
    for aid in await staff_ids(user):
        if aid in other_ids:
            users[aid] = ADMIN_CONTACT | {"user_id": aid}
    pending = {p["other_id"]: p.get("spam", False) async for p in db.contact_perms.find({"owner_id": uid, "kind": "chat", "status": "pending"}, {"other_id": 1, "spam": 1})}
    return [{"user": users.get(oid), "last_message": msg_out(r["last"]), "request": oid in pending, "spam": bool(pending.get(oid))}
            for r, oid in zip(rows, other_ids) if users.get(oid)]


ADMIN_CONTACT = {"name": "VlBΞ Admin", "username": "vybe_admin", "avatar": None, "bio": "", "away_message": "", "online": False, "last_seen": None, "style": None}


def login_methods(u: dict) -> dict:
    """Which sign-in methods reach this account."""
    return {"email": bool(u.get("password_hash")), "apple": bool(u.get("apple_sub")) and not u.get("apple_unlinked"),
            "google": not u.get("google_unlinked") and (bool(u.get("google_linked")) or not (u.get("password_hash") or u.get("apple_sub")))}


@api.post("/me/logins/{method}/{action}")
async def change_login(method: str, action: str, user=Depends(current_user)):
    """Unlink a sign-in method (one must stay), or re-allow Google/Apple."""
    if method not in ("email", "google", "apple") or action not in ("unlink", "link"):
        raise HTTPException(404, "Unknown sign-in method")
    m = login_methods(user)
    if action == "link":
        if method == "email":
            raise HTTPException(400, "Use \"Forgot password\" on the login screen to add a password")
        await db.users.update_one({"user_id": user["user_id"]}, {"$unset": {f"{method}_unlinked": ""}, "$set": {f"{method}_allowed_at": now()}})
        return {"ok": True}
    if not m[method]:
        if method in ("google", "apple") and not user.get(f"{method}_unlinked"):  # block a not-yet-linked Google/Apple from ever signing in
            await db.users.update_one({"user_id": user["user_id"]}, {"$set": {f"{method}_unlinked": True}})
            return {"ok": True, "logins": login_methods(await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}))}
        raise HTTPException(400, "That sign-in method isn't linked")
    if sum(m.values()) <= 1:
        raise HTTPException(400, "Keep at least one way to sign in")
    if method == "email":
        await db.users.update_one({"user_id": user["user_id"]}, {"$unset": {"password_hash": ""}})
    else:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {f"{method}_unlinked": True}})
    return {"ok": True, "logins": login_methods(await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}))}


async def appeal_admin_id(user: dict) -> Optional[str]:
    """The (hidden) admin this user appealed to — the one hidden account they can still read replies from."""
    m = await db.messages.find_one({"sender_id": user["user_id"], "appeal": True}, {"_id": 0, "recipient_id": 1})
    return m["recipient_id"] if m else None


async def staff_ids(user: dict) -> set:
    """Admins this user can always read as the official "VlBΞ Admin" contact: appeal replies and report updates."""
    ids = set(await db.messages.distinct("sender_id", {"recipient_id": user["user_id"], "kind": {"$in": ["report_update", "post_hidden", "support"]}}))
    aid = await appeal_admin_id(user)
    return ids | {aid} if aid else ids


@api.get("/messages/{other_id}")
async def get_messages(other_id: str, after: Optional[str] = None, user=Depends(current_user)):
    if not await can_see(user, other_id) and other_id not in await staff_ids(user):
        raise HTTPException(404, "User not found")
    q = {"conv_id": conv_id(user["user_id"], other_id)}
    if after:
        q["created_at"] = {"$gt": datetime.fromisoformat(after)}
    ms = await db.messages.find(q, {"_id": 0}).sort("created_at", 1).limit(300).to_list(300)
    out = [msg_out(m) for m in ms]
    if user.get("role") != "admin" and other_id in await staff_admin_ids():  # Reply Ratings: people can rate VlBΞ Admin answers
        for o, m in zip(out, ms):
            if m["sender_id"] == other_id and m.get("kind") not in AUTO_KINDS:
                o["rateable"] = True
    return out


AUTO_KINDS = ("post_hidden", "report_update")


class RateIn(BaseModel):
    rating: Optional[str] = None  # "up", "down" or None to clear


@api.post("/messages/rate/{message_id}")
async def rate_support_reply(message_id: str, body: RateIn, user=Depends(current_user)):
    if body.rating not in ("up", "down", None):
        raise HTTPException(400, "Rating must be up or down")
    m = await db.messages.find_one({"message_id": message_id, "recipient_id": user["user_id"]}, {"_id": 0})
    if not m or m.get("kind") in AUTO_KINDS or m["sender_id"] not in await staff_admin_ids():
        raise HTTPException(404, "Only VlBΞ Admin replies sent to you can be rated")
    await db.messages.update_one({"message_id": message_id}, {"$set": {"rating": body.rating, "rated_at": now()}})
    return {"ok": True, "rating": body.rating}


@api.post("/messages/{other_id}")
async def send_message(other_id: str, body: TextIn, user=Depends(current_user)):
    if not body.text.strip():
        raise HTTPException(400, "Message is empty")
    other = await db.users.find_one({"user_id": other_id}, {"_id": 0})
    if not other or not (await can_see(user, other_id) or other_id in await staff_ids(user)):  # staff: reply to VlBΞ Admin
        raise HTTPException(404, "User not found")
    me = user["user_id"]
    if await is_blocked(me, other_id, "chat"):
        raise HTTPException(403, "You blocked chat with this user. Unblock them in Settings to message.")
    if await is_blocked(other_id, me, "chat"):
        raise HTTPException(403, "You can't message this user.")
    st = await perm(other_id, me, "chat")
    if st == "pending" and other_id in await staff_ids(user):  # VlBΞ Admin replied, so the conversation is open
        st = "accepted"
    if st == "pending":
        raise HTTPException(403, f"Waiting for {other.get('name', 'them')} to accept your message request.")
    await check_text(user, body.text, where="message")
    if st is None:  # first message becomes a request; the sender implicitly accepts replies
        await set_perm(other_id, me, "chat", "pending")
        await set_perm(me, other_id, "chat", "accepted")
    m = {"message_id": new_id("msg"), "conv_id": conv_id(me, other_id), "sender_id": me,
         "recipient_id": other_id, "text": body.text.strip()[:2000], "created_at": now()}
    await db.messages.insert_one(dict(m))
    if st is None:
        bg(flag_request(other_id, me, m["text"]))
    return {**msg_out(m), "request": st is None}


# ---------------- Message/call requests & blocks ----------------
async def perm(owner: str, other: str, kind: str) -> Optional[str]:
    """Has `owner` accepted `kind` (chat|call) from `other`? accepted | pending | None."""
    p = await db.contact_perms.find_one({"owner_id": owner, "other_id": other, "kind": kind}, {"_id": 0, "status": 1})
    if p:
        return p["status"]
    if kind == "chat" and await db.messages.find_one({"sender_id": owner, "recipient_id": other}, {"_id": 1}):
        return "accepted"  # owner already messaged them before requests existed
    return None


async def set_perm(owner: str, other: str, kind: str, status: Optional[str]):
    q = {"owner_id": owner, "other_id": other, "kind": kind}
    if status is None:
        await db.contact_perms.delete_one(q)
    else:
        await db.contact_perms.update_one(q, {"$set": {**q, "status": status, "updated_at": now()}}, upsert=True)


async def is_blocked(blocker: str, blocked: str, kind: str) -> bool:
    return bool(await db.blocks.find_one({"blocker_id": blocker, "blocked_id": blocked, kind: True}, {"_id": 1}))


@api.get("/contacts/{uid}")
async def contact_state(uid: str, user=Depends(current_user)):
    me = user["user_id"]
    b = await db.blocks.find_one({"blocker_id": me, "blocked_id": uid}, {"_id": 0}) or {}
    return {"chat_in": await perm(me, uid, "chat"), "chat_out": await perm(uid, me, "chat"),
            "call_in": await perm(me, uid, "call"), "call_out": await perm(uid, me, "call"),
            "blocked": {"chat": bool(b.get("chat")), "call": bool(b.get("call"))},
            "blocked_me": {"chat": await is_blocked(uid, me, "chat"), "call": await is_blocked(uid, me, "call")},
            "i_follow": bool(await db.follows.find_one({"follower_id": me, "following_id": uid}))}


@api.get("/requests")
async def my_requests(user=Depends(current_user)):
    rows = await db.contact_perms.find({"owner_id": user["user_id"], "status": "pending"}, {"_id": 0}).to_list(200)
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": [r["other_id"] for r in rows]}}, {"_id": 0})}
    return [{"kind": r["kind"], "user": users[r["other_id"]]} for r in rows if r["other_id"] in users]


@api.post("/requests/{uid}/{kind}/{action}")
async def answer_request(uid: str, kind: str, action: str, user=Depends(current_user)):
    if kind not in ("chat", "call") or action not in ("accept", "decline"):
        raise HTTPException(400, "Bad request")
    me = user["user_id"]
    if action == "accept":
        await set_perm(me, uid, kind, "accepted")
        if kind == "chat":
            await set_perm(uid, me, "chat", "accepted")
    else:  # decline: drop the request; they may ask again later unless blocked
        await set_perm(me, uid, kind, None)
        if kind == "chat":
            await db.messages.delete_many({"sender_id": uid, "recipient_id": me})
            await set_perm(uid, me, "chat", None)
    return {"ok": True}


class BlockIn(BaseModel):
    chat: bool = True
    call: bool = True


@api.get("/blocks")
async def list_blocks(user=Depends(current_user)):
    rows = await db.blocks.find({"blocker_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).to_list(500)
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": [r["blocked_id"] for r in rows]}}, {"_id": 0})}
    return [{"user": users[r["blocked_id"]], "chat": r.get("chat", False), "call": r.get("call", False)} for r in rows if r["blocked_id"] in users]


@api.post("/blocks/{uid}")
async def block_user(uid: str, body: BlockIn, user=Depends(current_user)):
    if uid == user["user_id"]:
        raise HTTPException(400, "You can't block yourself")
    target = await db.users.find_one({"user_id": uid}, {"_id": 0, "user_id": 1, "role": 1})
    if not target:
        raise HTTPException(404, "User not found")
    if target.get("role") == "admin":
        raise HTTPException(403, "VlBΞ security can't be blocked")
    q = {"blocker_id": user["user_id"], "blocked_id": uid}
    if not body.chat and not body.call:
        await db.blocks.delete_one(q)
    else:
        await db.blocks.update_one(q, {"$set": {**q, "chat": body.chat, "call": body.call}, "$setOnInsert": {"created_at": now()}}, upsert=True)
        if body.call:
            await db.calls.update_many({"caller_id": uid, "callee_id": user["user_id"], "status": "ringing"}, {"$set": {"status": "declined"}})
    return {"chat": body.chat, "call": body.call}


@api.delete("/blocks/{uid}")
async def unblock_user(uid: str, user=Depends(current_user)):
    await db.blocks.delete_one({"blocker_id": user["user_id"], "blocked_id": uid})
    return {"ok": True}


# ---------------- Audio / video calls ----------------
RING_SECONDS = 40


class CallIn(BaseModel):
    callee_id: str
    kind: str = "audio"  # audio | video


def _aware(dt):
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


async def call_out(c: dict, me: str) -> dict:
    if c.get("stream_id") and c["status"] in ("ringing", "accepted"):  # a live call ends with the live, the guest box or the off-stream slot
        st = await db.streams.find_one({"stream_id": c["stream_id"]}, {"_id": 0, "is_live": 1, "guests": 1, "call_offstream": 1}) or {}
        gone = not st.get("is_live") or (c["status"] == "accepted" and (
            (c.get("mode") == "on" and not any(g.get("call_id") == c["call_id"] for g in st.get("guests") or [])) or
            (c.get("mode") == "off" and (st.get("call_offstream") or {}).get("call_id") != c["call_id"])))
        if gone:
            c["status"] = "missed" if c["status"] == "ringing" else "ended"  # an unanswered ring stays "missed" for the recap
            await db.calls.update_one({"call_id": c["call_id"]}, {"$set": {"status": c["status"], "ended_at": now()}})
            await end_live_call(c)
    if c["status"] == "ringing" and now() - _aware(c["created_at"]) > timedelta(seconds=RING_SECONDS):
        await db.calls.update_one({"call_id": c["call_id"], "status": "ringing"}, {"$set": {"status": "missed"}})
        c["status"] = "missed"
    other_id = c["callee_id"] if c["caller_id"] == me else c["caller_id"]
    other = await db.users.find_one({"user_id": other_id}, {"_id": 0})
    return {"call_id": c["call_id"], "kind": c["kind"], "status": c["status"], "first_time": c.get("first_time", False),
            "incoming": c["callee_id"] == me, "other": public_user(other) if other else None, "created_at": iso(c["created_at"]),
            "answered_at": iso(c.get("answered_at")), "media_ready": bool(livekit_cfg()),
            "stream_id": c.get("stream_id"), "mode": c.get("mode"), "live_title": c.get("live_title")}


@api.post("/calls")
async def start_call(body: CallIn, user=Depends(current_user)):
    me, them = user["user_id"], body.callee_id
    if them == me:
        raise HTTPException(400, "You can't call yourself")
    other = await db.users.find_one({"user_id": them}, {"_id": 0})
    if not other or not await can_see(user, them):
        raise HTTPException(404, "User not found")
    day = now() - timedelta(hours=24)
    if not await db.follows.find_one({"follower_id": me, "following_id": them}) and not await db.calls.find_one(
            {"caller_id": me, "callee_id": them, "stream_id": {"$exists": True}, "created_at": {"$gte": day}}, {"_id": 1}) and not await db.live_alerts.find_one(
            {"host_id": me, "user_id": them, "created_at": {"$gte": day}}, {"_id": 1}):
        raise HTTPException(403, f"Follow {other.get('name', 'them')} to call them.")  # streamers can call back anyone they rang from a live today
    if await is_blocked(me, them, "call"):
        raise HTTPException(403, "You blocked calls with this user. Unblock them in Settings to call.")
    if await is_blocked(them, me, "call"):
        raise HTTPException(403, "This user isn't taking calls from you.")
    st = await perm(them, me, "call")
    await db.calls.update_many({"caller_id": me, "status": "ringing", "created_at": {"$lt": now() - timedelta(seconds=RING_SECONDS)}}, {"$set": {"status": "missed"}})
    await db.calls.update_many({"caller_id": me, "status": "ringing"}, {"$set": {"status": "ended"}})
    c = {"call_id": new_id("call"), "caller_id": me, "callee_id": them, "kind": "video" if body.kind == "video" else "audio",
         "status": "ringing", "first_time": st != "accepted", "created_at": now()}
    if c["first_time"]:
        await set_perm(them, me, "call", "pending")
    await db.calls.insert_one(dict(c))
    return await call_out(c, me)


@api.get("/calls/incoming")
async def incoming_calls(user=Depends(current_user)):
    cs = await db.calls.find({"callee_id": user["user_id"], "status": "ringing", "created_at": {"$gte": now() - timedelta(seconds=RING_SECONDS)}},
                             {"_id": 0}).sort("created_at", -1).limit(1).to_list(1)
    return [await call_out(c, user["user_id"]) for c in cs]


async def my_call(cid: str, uid: str) -> dict:
    c = await db.calls.find_one({"call_id": cid, "$or": [{"caller_id": uid}, {"callee_id": uid}]}, {"_id": 0})
    if not c:
        raise HTTPException(404, "Call not found")
    return c


@api.get("/calls/{cid}")
async def get_call(cid: str, user=Depends(current_user)):
    return await call_out(await my_call(cid, user["user_id"]), user["user_id"])


@api.post("/calls/{cid}/{action}")
async def call_action(cid: str, action: str, mode: Optional[str] = None, user=Depends(current_user)):
    c = await my_call(cid, user["user_id"])
    me = user["user_id"]
    if c.get("stream_id") and action == "accept":
        return await accept_live_call(c, user, mode)
    if c.get("stream_id") and action == "end":
        await end_live_call(c)
    if action in ("accept", "decline"):
        if c["callee_id"] != me or c["status"] != "ringing":
            raise HTTPException(409, "This call is no longer ringing")
        if action == "accept":
            if c.get("first_time"):
                await set_perm(me, c["caller_id"], "call", "accepted")
            await db.calls.update_one({"call_id": cid}, {"$set": {"status": "accepted", "answered_at": now()}})
        else:
            if c.get("first_time"):
                await set_perm(me, c["caller_id"], "call", None)
            await db.calls.update_one({"call_id": cid}, {"$set": {"status": "declined"}})
    elif action == "end":
        await db.calls.update_one({"call_id": cid, "status": {"$in": ["ringing", "accepted"]}}, {"$set": {"status": "ended", "ended_at": now()}})
    else:
        raise HTTPException(400, "Unknown action")
    return await call_out(await my_call(cid, me), me)


# ---------------- Calls from a live + join alerts ----------------
async def live_now_ids(ids: list) -> set:
    return set(await db.streams.distinct("user_id", {"user_id": {"$in": ids}, "is_live": True}))


async def require_follower(host_id: str, uid: str):
    if not await db.follows.find_one({"follower_id": uid, "following_id": host_id}, {"_id": 1}):
        raise HTTPException(403, "You can only reach people who follow you")


class LiveCallIn(BaseModel):
    user_id: str


@api.post("/streams/{sid}/call")
async def live_call(sid: str, body: LiveCallIn, user=Depends(current_user)):
    """Streamer rings a follower while live. The live keeps going while ringing and during the call."""
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can call from this live")
    them = body.user_id
    other = await db.users.find_one({"user_id": them}, {"_id": 0})
    if not other or them == user["user_id"] or not await can_see(user, them):
        raise HTTPException(404, "User not found")
    await require_follower(user["user_id"], them)
    if await is_blocked(them, user["user_id"], "call"):
        raise HTTPException(403, "This user isn't taking calls from you.")
    if await live_now_ids([them]):
        raise HTTPException(409, "They're live right now, so VlBΞ won't interrupt them")
    await db.calls.update_many({"caller_id": user["user_id"], "callee_id": them, "status": "ringing"}, {"$set": {"status": "ended"}})
    c = {"call_id": new_id("call"), "caller_id": user["user_id"], "callee_id": them, "kind": "audio", "status": "ringing",
         "first_time": False, "stream_id": sid, "live_title": st.get("title", ""), "created_at": now()}
    await db.calls.insert_one(dict(c))
    return await call_out(c, user["user_id"])


async def accept_live_call(c: dict, user: dict, mode: Optional[str]):
    """The follower picks: on-stream (lands in a guest box) or off-stream (viewers only hear the streamer)."""
    me = user["user_id"]
    if c["callee_id"] != me or c["status"] != "ringing":
        raise HTTPException(409, "This call is no longer ringing")
    st = await live_stream_or_404(c["stream_id"])
    mode = "on" if mode == "on" else "off"
    if mode == "on":
        if is_minor(user):
            raise HTTPException(403, "Users under 18 can't join guest boxes. Answer off-stream instead.")
        r = await db.streams.update_one({"stream_id": st["stream_id"], f"guests.{MAX_GUESTS - 1}": {"$exists": False}, "guests.user_id": {"$ne": me}},
                                        {"$push": {"guests": {"user_id": me, "muted": False, "joined_at": now(), "call_id": c["call_id"]}},
                                         "$pull": {"guest_requests": me, "guest_invites": me}})
        if not r.modified_count and not any(g["user_id"] == me for g in st.get("guests") or []):
            raise HTTPException(409, "All guest boxes are full. Answer off-stream instead.")
    else:
        r = await db.streams.update_one({"stream_id": st["stream_id"], "call_offstream": {"$exists": False}},
                                        {"$set": {"call_offstream": {"user_id": me, "call_id": c["call_id"]}}})
        if not r.modified_count:
            raise HTTPException(409, "The streamer is already on an off-stream call. Join on stream instead.")
    await db.calls.update_one({"call_id": c["call_id"]}, {"$set": {"status": "accepted", "answered_at": now(), "mode": mode}})
    return await call_out(await my_call(c["call_id"], me), me)


async def end_live_call(c: dict):
    if c.get("mode") == "on":
        await db.streams.update_one({"stream_id": c["stream_id"]}, {"$pull": {"guests": {"call_id": c["call_id"]}}})
    await db.streams.update_one({"stream_id": c["stream_id"], "call_offstream.call_id": c["call_id"]}, {"$unset": {"call_offstream": ""}})


ALERT_GAP = timedelta(minutes=15)


class JoinAlertIn(BaseModel):
    user_id: Optional[str] = None  # empty = all followers


@api.post("/streams/{sid}/join-alert")
async def join_alert(sid: str, body: JoinAlertIn, user=Depends(current_user)):
    """Ask followers to join the live: in-app alert with a Join button, plus a text/email for followers who turned those on.
    All followers: once every 15 minutes. One follower: once every 15 minutes each. Anyone live right now is skipped."""
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can send join alerts")
    if body.user_id:
        await require_follower(user["user_id"], body.user_id)
        if await db.live_alerts.find_one({"stream_id": sid, "user_id": body.user_id, "created_at": {"$gte": now() - ALERT_GAP}}, {"_id": 1}):
            raise HTTPException(429, "You already alerted them. Try again in a few minutes.")
        targets = [body.user_id]
    else:
        r = await db.streams.update_one({"stream_id": sid, "$or": [{"alert_all_at": {"$exists": False}}, {"alert_all_at": {"$lt": now() - ALERT_GAP}}]},
                                        {"$set": {"alert_all_at": now()}})
        if not r.modified_count:
            last = _aware(st["alert_all_at"])
            mins = max(1, int((last + ALERT_GAP - now()).total_seconds() // 60) + 1)
            raise HTTPException(429, f"You can alert all followers again in {mins} min")
        targets = await follower_ids(user["user_id"])
    sent, live = await fanout_join_alerts(user, st, targets)
    if body.user_id and not sent:
        raise HTTPException(409, "They're live right now, so VlBΞ won't interrupt them" if live else "You can't alert this person")
    return {"sent": sent, "skipped_live": len(live), "next_all_at": iso(now() + ALERT_GAP) if not body.user_id else None}


async def fanout_join_alerts(host: dict, st: dict, targets: list):
    """In-app alert (+ text/email for opted-in followers). Skips anyone live right now, hidden or suspended."""
    hid = set(await hidden_for(host))
    live = await live_now_ids(targets)
    ok = [u async for u in db.users.find({"user_id": {"$in": [t for t in targets if t not in hid and t not in live]}, "suspended": {"$ne": True}}, {"_id": 0})]
    docs = [{"alert_id": new_id("la"), "user_id": u["user_id"], "host_id": host["user_id"], "stream_id": st["stream_id"], "title": st.get("title", ""),
             "created_at": now()} for u in ok]
    if docs:
        await db.live_alerts.insert_many([dict(d) for d in docs])
        bg(deliver_join_alerts(host, st, ok))
    return len(docs), live


async def follower_ids(uid: str) -> list:
    return [f["follower_id"] async for f in db.follows.find({"following_id": uid}, {"follower_id": 1}).limit(5000)]


# ---------------- Scheduled lives ----------------
class ScheduleIn(BaseModel):
    title: str
    category: Optional[str] = None
    starts_at: str  # ISO time


def sched_out(x: dict, me: Optional[str] = None) -> dict:
    return {"schedule_id": x["schedule_id"], "user_id": x["user_id"], "title": x["title"], "category": x.get("category"),
            "starts_at": iso(x["starts_at"]), "status": x["status"], "stream_id": x.get("stream_id"),
            "reminded": me in (x.get("reminders") or []), "reminder_count": len(x.get("reminders") or [])}


@api.post("/scheduled-lives/{sch}/remind")
async def toggle_remind(sch: str, user=Depends(current_user)):
    """Remind me: a heads-up 10 minutes before the planned start (in-app, plus email if turned on). Tap again to turn off."""
    x = await db.scheduled_lives.find_one({"schedule_id": sch, "status": "upcoming"}, {"_id": 0})
    if not x or not await can_see(user, x["user_id"]):
        raise HTTPException(404, "Scheduled live not found")
    if x["user_id"] == user["user_id"]:
        raise HTTPException(400, "This is your own live")
    on = user["user_id"] not in (x.get("reminders") or [])
    await db.scheduled_lives.update_one({"schedule_id": sch}, {"$addToSet" if on else "$pull": {"reminders": user["user_id"]}})
    x = await db.scheduled_lives.find_one({"schedule_id": sch}, {"_id": 0})
    if on and x.get("reminders_sent"):  # opted in after the 10-minute heads-up went out: send theirs right away
        await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "reminder", "user_id": user["user_id"], "host_id": x["user_id"],
                                         "stream_id": None, "schedule_id": sch, "title": x["title"], "created_at": now()})
    return sched_out(x, user["user_id"])


async def reminder_loop():
    while True:
        await asyncio.sleep(30)
        with suppress(Exception):
            await send_due_reminders()
        with suppress(Exception):
            await send_streak_nudges()
        with suppress(Exception):
            await send_game_night_reminders()
        with suppress(Exception):
            await award_weekly_trophies()
        with suppress(Exception):
            await send_support_overdue_alerts()
        with suppress(Exception):
            await check_livekit_health()
        with suppress(Exception):
            await sweep_streams()


async def award_weekly_trophies():
    """Every Monday (UTC) the past week's top 3 tribes earn a medal for their trophy shelf (once per week)."""
    t = now()
    week = (t - timedelta(days=t.weekday() + 7)).date().isoformat()  # Monday of the week just finished (awarded once, early in the new week)
    if await db.tribe_trophies.find_one({"week": week}, {"_id": 1}):
        return
    rows = [r for r in (await tribes_leaderboard({"user_id": ""}))[:3] if r["active_members"] or r["game_nights"]]
    for r in rows:
        with suppress(DuplicateKeyError):
            await db.tribe_trophies.insert_one({"week": week, "tag": r["tag"], "rank": r["rank"], "score": r["score"],
                                                "active_members": r["active_members"], "game_nights": r["game_nights"], "created_at": now()})
    if not rows:
        with suppress(DuplicateKeyError):
            await db.tribe_trophies.insert_one({"week": week, "tag": "", "rank": 0, "created_at": now()})  # marks the week as done


async def send_game_night_reminders():
    """15 minutes before a tribe game night: ping everyone who RSVP'd 'going'."""
    while True:
        e = await db.tribe_events.find_one_and_update(
            {"cancelled": {"$ne": True}, "reminded": {"$ne": True}, "starts_at": {"$lte": now() + timedelta(minutes=15), "$gte": now() - timedelta(minutes=5)}},
            {"$set": {"reminded": True}})
        if not e:
            return
        ids = await db.tribe_members.distinct("user_id", {"tag": e["tag"], "user_id": {"$in": e.get("going", [])}})
        users = await db.users.find({"user_id": {"$in": ids}, "suspended": {"$ne": True}}, {"_id": 0, "user_id": 1}).to_list(1000)
        if users:
            await db.live_alerts.insert_many([{"alert_id": new_id("la"), "kind": "game_night", "user_id": u["user_id"], "host_id": e["created_by"],
                                               "stream_id": None, "tag": e["tag"], "event_id": e["event_id"], "title": e["title"], "starts_at": e["starts_at"], "created_at": now()} for u in users])


async def send_due_reminders():
    while True:
        x = await db.scheduled_lives.find_one_and_update(
            {"status": "upcoming", "reminders_sent": {"$ne": True}, "starts_at": {"$lte": now() + timedelta(minutes=10), "$gte": now() - timedelta(minutes=5)}},
            {"$set": {"reminders_sent": True}})
        if not x:
            return
        ids = x.get("reminders") or []
        host = await db.users.find_one({"user_id": x["user_id"]}, {"_id": 0})
        if not ids or not host:
            continue
        live = await live_now_ids(ids)
        users = [u async for u in db.users.find({"user_id": {"$in": [i for i in ids if i not in live]}, "suspended": {"$ne": True}}, {"_id": 0})]
        if users:
            await db.live_alerts.insert_many([{"alert_id": new_id("la"), "kind": "reminder", "user_id": u["user_id"], "host_id": host["user_id"],
                                               "stream_id": None, "schedule_id": x["schedule_id"], "title": x["title"], "created_at": now()} for u in users])
        name = host.get("username") or host["name"]
        when = _aware(x["starts_at"])
        for u in users:
            if ig.email_ready() and u.get("email_live_alerts") and u.get("email") and shares(u, "alerts"):
                mins = max(1, int((when - now()).total_seconds() // 60))
                body = (f"<p><b>@{h(name)}</b> goes live in about {mins} minutes: {h(x['title'])}</p>"
                        "<p>Open the VlBΞ app to watch.</p><p style='font-size:12px;color:#777'>Turn these emails off in Settings › Notifications.</p>")
                bg(ig.send_email(u["email"], f"@{name} goes live soon on VlBΞ", ig.email_shell("Starting soon!", body)))


@api.post("/scheduled-lives")
async def schedule_live(body: ScheduleIn, user=Depends(adult_user)):
    """Plan a live. When the streamer goes live within 2 hours of the planned time, every follower gets a join alert."""
    title = body.title.strip()[:80]
    if not title:
        raise HTTPException(400, "Title is required")
    await check_text(user, title, where="stream_title", gaming=body.category == "Gaming")
    try:
        at = _aware(datetime.fromisoformat(body.starts_at.replace("Z", "+00:00")))
    except ValueError:
        raise HTTPException(400, "Pick a valid date and time")
    if at < now() + timedelta(minutes=5) or at > now() + timedelta(days=30):
        raise HTTPException(400, "Pick a time at least 5 minutes from now and within 30 days")
    if await db.scheduled_lives.count_documents({"user_id": user["user_id"], "status": "upcoming", "starts_at": {"$gte": now() - timedelta(hours=2)}}) >= 10:
        raise HTTPException(400, "You can have up to 10 upcoming lives")
    x = {"schedule_id": new_id("sch"), "user_id": user["user_id"], "title": title, "category": body.category, "starts_at": at, "status": "upcoming", "created_at": now()}
    await db.scheduled_lives.insert_one(dict(x))
    return sched_out(x)


@api.get("/me/best-times")
async def best_times(user=Depends(current_user)):
    """When your followers are most active (last 30 days of watching, chatting and posting), as the next 3 upcoming time slots."""
    fids = await follower_ids(user["user_id"])
    since = now() - timedelta(days=30)
    seen: set = set()  # one vote per follower per date+hour, so one very active follower can't dominate a slot
    for col, field, uf in ((db.stream_viewers, "joined_at", "user_id"), (db.stream_chat, "created_at", "user_id"), (db.posts, "created_at", "user_id")):
        async for d in col.find({uf: {"$in": fids}, field: {"$gte": since.replace(tzinfo=None)}}, {"_id": 0, field: 1, uf: 1}).limit(20000):
            t = d.get(field)
            if isinstance(t, datetime):
                seen.add((t.date(), t.hour, d.get(uf)))
    counts: dict = defaultdict(int)
    for day, hr, _ in seen:
        counts[(day.weekday(), hr)] += 1
    total = sum(counts.values())
    if total < 3:  # need at least 3 follower visits (one per follower per date+hour)
        return {"enough_data": False, "slots": [], "followers": len(fids)}
    base = now().replace(minute=0, second=0, microsecond=0)
    slots = []
    for (wd, hr), n in sorted(counts.items(), key=lambda kv: -kv[1])[:3]:
        t = base.replace(hour=hr)
        t += timedelta(days=(wd - t.weekday()) % 7)
        if t < now() + timedelta(minutes=10):
            t += timedelta(days=7)
        slots.append({"starts_at": iso(t), "share": round(n / total, 2)})
    return {"enough_data": True, "slots": sorted(slots, key=lambda x: x["starts_at"]), "followers": len(fids)}


@api.get("/users/{uid}/scheduled-lives")
async def user_scheduled(uid: str, user=Depends(current_user)):
    if not await can_see(user, uid):
        raise HTTPException(404, "User not found")
    rows = await db.scheduled_lives.find({"user_id": uid, "status": "upcoming", "starts_at": {"$gte": now() - timedelta(hours=2)}}, {"_id": 0}).sort("starts_at", 1).to_list(10)
    return [sched_out(x, user["user_id"]) for x in rows]


@api.delete("/scheduled-lives/{sch}")
async def cancel_scheduled(sch: str, user=Depends(current_user)):
    r = await db.scheduled_lives.update_one({"schedule_id": sch, "user_id": user["user_id"], "status": "upcoming"}, {"$set": {"status": "cancelled"}})
    if not r.modified_count:
        raise HTTPException(404, "Scheduled live not found")
    return {"ok": True}


async def start_scheduled(host: dict, st: dict):
    """Going live close to a planned time (2h before to 2h after) starts it and alerts all followers."""
    x = await db.scheduled_lives.find_one_and_update(
        {"user_id": host["user_id"], "status": "upcoming", "starts_at": {"$gte": now() - timedelta(hours=2), "$lte": now() + timedelta(hours=2)}},
        {"$set": {"status": "started", "stream_id": st["stream_id"], "started_at": now()}}, sort=[("starts_at", 1)])
    if not x and await db.streak_nudges.find_one_and_update({"user_id": host["user_id"], "week": list(now().isocalendar()[:2]), "used": {"$ne": True}},
                                                            {"$set": {"used": True}}):
        # went live from the Sunday streak nudge: counts as this week's on-schedule live
        x = {"schedule_id": new_id("sch"), "user_id": host["user_id"], "title": st.get("title", ""), "category": st.get("category"), "starts_at": now(),
             "status": "started", "stream_id": st["stream_id"], "started_at": now(), "created_at": now(), "from_nudge": True}
        await db.scheduled_lives.insert_one(dict(x))
    if x:
        await db.streams.update_one({"stream_id": st["stream_id"]}, {"$set": {"alert_all_at": now(), "schedule_id": x["schedule_id"]}})
        # followers + everyone who tapped Remind me get a one-tap Join alert the moment it starts
        await fanout_join_alerts(host, st, list(dict.fromkeys(await follower_ids(host["user_id"]) + (x.get("reminders") or []))))
        await award_streak_milestones(host["user_id"])


STREAK_REWARDS = [(3, 100), (6, 250), (12, 600), (26, 1500), (52, 4000)]  # weeks in a row -> bonus coins


async def award_streak_milestones(uid: str):
    """Bonus coins the first time a streamer's on-schedule streak reaches each milestone (never paid twice)."""
    streak = await schedule_streak(uid)
    for weeks, coins in STREAK_REWARDS:
        if streak < weeks:
            break
        try:
            await db.streak_rewards.insert_one({"user_id": uid, "weeks": weeks, "coins": coins, "paid": False, "created_at": now()})
        except DuplicateKeyError:
            continue
        await db.users.update_one({"user_id": uid}, {"$inc": {"coins": coins}})
        await ledger(uid, "streak_reward", coins, f"streak_{weeks}", {"weeks": weeks})
        await db.streak_rewards.update_one({"user_id": uid, "weeks": weeks}, {"$set": {"paid": True}})


@api.get("/me/streak-rewards")
async def my_streak_rewards(user=Depends(current_user)):
    got = {r["weeks"] async for r in db.streak_rewards.find({"user_id": user["user_id"]}, {"_id": 0, "weeks": 1})}
    return {"streak": await schedule_streak(user["user_id"]), "shield": await shield_state(user["user_id"]),
            "milestones": [{"weeks": w, "coins": c, "earned": w in got} for w, c in STREAK_REWARDS]}


@api.get("/me/weekly-highlights")
async def weekly_highlights(user=Depends(current_user)):
    """Last week (Mon–Sun, UTC) at a glance: lives, minutes, best crowd, gifts, diamonds and new fans."""
    today = now().replace(hour=0, minute=0, second=0, microsecond=0)
    end = today - timedelta(days=today.weekday())
    start = end - timedelta(days=7)
    me = user["user_id"]
    rng = {"$gte": start.replace(tzinfo=None), "$lt": end.replace(tzinfo=None)}
    lives = await db.streams.find({"user_id": me, "created_at": rng}, {"_id": 0, "stream_id": 1, "created_at": 1, "ended_at": 1, "peak_active": 1, "title": 1}).to_list(200)
    sids = [l["stream_id"] for l in lives]
    gifts = await db.stream_gifts.aggregate([{"$match": {"stream_id": {"$in": sids}, "test": {"$ne": True}}},
                                             {"$group": {"_id": "$sender_id", "coins": {"$sum": "$coins"}, "n": {"$sum": 1}}}, {"$sort": {"coins": -1}}]).to_list(500)
    top = await db.users.find_one({"user_id": gifts[0]["_id"]}, {"_id": 0}) if gifts else None
    minutes = sum(max(0, int((_aware(l.get("ended_at") or l["created_at"]) - _aware(l["created_at"])).total_seconds() // 60)) for l in lives)
    best = max(lives, key=lambda l: l.get("peak_active", 0), default=None)
    return {"week_start": start.date().isoformat(), "week_end": (end - timedelta(days=1)).date().isoformat(), "lives": len(lives), "minutes": minutes,
            "peak_viewers": (best or {}).get("peak_active", 0), "best_live": (best or {}).get("title"),
            "gifts": sum(g["n"] for g in gifts), "diamonds": sum(g["coins"] for g in gifts),
            "new_fans": await db.follows.count_documents({"following_id": me, "created_at": rng}),
            "top_gifter": public_user(top) if top else None, "streak": await schedule_streak(me)}


@api.get("/scheduled-lives/{sch}.ics")
async def scheduled_ics(sch: str):
    """Calendar file for a public scheduled live (used by browsers; phones add it to the calendar directly)."""
    x = await db.scheduled_lives.find_one({"schedule_id": sch, "status": "upcoming"}, {"_id": 0})
    if not x:
        raise HTTPException(404, "Scheduled live not found")
    host = await db.users.find_one({"user_id": x["user_id"]}, {"_id": 0, "username": 1, "name": 1, "ghost": 1, "suspended": 1}) or {}
    if host.get("ghost") or host.get("suspended"):
        raise HTTPException(404, "Scheduled live not found")
    t0 = _aware(x["starts_at"])
    f = lambda d: d.strftime("%Y%m%dT%H%M%SZ")
    esc = lambda v: re.sub(r"([,;\\])", r"\\\1", v).replace("\n", " ")
    who = host.get("username") or host.get("name") or "a streamer"
    ics = "\r\n".join(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//VlBΞ//Lives//EN", "BEGIN:VEVENT", f"UID:{sch}@vlbe",
                        f"DTSTAMP:{f(now())}", f"DTSTART:{f(t0)}", f"DTEND:{f(t0 + timedelta(hours=1))}",
                        f"SUMMARY:{esc('@' + who + ' live: ' + x['title'])}", "DESCRIPTION:Watch on VlBΞ",
                        "BEGIN:VALARM", "TRIGGER:-PT10M", "ACTION:DISPLAY", "DESCRIPTION:Live starts soon", "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""])
    return Response(content=ics, media_type="text/calendar", headers={"Content-Disposition": f'attachment; filename="vlbe-live-{sch}.ics"'})


@api.get("/explore/schedule")
async def follow_schedule(user=Depends(current_user)):
    """Upcoming lives in the next 7 days from people you follow."""
    ids = await following_ids(user["user_id"])
    hid = set(await hidden_for(user))
    rows = await db.scheduled_lives.find({"user_id": {"$in": [i for i in ids if i not in hid]}, "status": "upcoming",
                                          "starts_at": {"$gte": now() - timedelta(minutes=30), "$lte": now() + timedelta(days=7)}}, {"_id": 0}).sort("starts_at", 1).to_list(200)
    us = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": list({r["user_id"] for r in rows})}, "suspended": {"$ne": True}}, {"_id": 0})}
    return [{**sched_out(r, user["user_id"]), "host": us[r["user_id"]]} for r in rows if r["user_id"] in us]


async def deliver_join_alerts(host: dict, st: dict, users: list):
    name = host.get("username") or host["name"]
    link = f"{os.environ.get('PUBLIC_APP_URL', '').rstrip('/')}/stream/{st['stream_id']}" if os.environ.get("PUBLIC_APP_URL", "").startswith("https://") else None
    since = now() - timedelta(hours=1)
    for u in users:
        if not shares(u, "alerts") or await db.alert_log.find_one({"user_id": u["user_id"], "host_id": host["user_id"], "created_at": {"$gte": since}}, {"_id": 1}):
            continue  # max one text/email per streamer per hour
        sent = False
        if ig.sms_ready() and u.get("sms_alerts") and u.get("phone_verified"):
            sent = await ig.send_sms(u["phone"], f"VlBΞ: @{name} wants you to join their live: {st.get('title', '')[:50]}. Reply STOP to opt out.")
        if ig.email_ready() and u.get("email_live_alerts") and u.get("email"):
            body = f"<p><b>@{h(name)}</b> is live and wants you to join: {h(st.get('title', ''))}</p>"
            body += f"<p><a href='{link}'>Join the live</a></p>" if link else "<p>Open the VlBΞ app and tap the alert to join.</p>"
            body += "<p style='font-size:12px;color:#777'>Turn these emails off in VlBΞ Settings › Notifications.</p>"
            sent = await ig.send_email(u["email"], f"@{name} is live on VlBΞ", ig.email_shell("Come join the live!", body)) or sent
        if sent:
            await db.alert_log.insert_one({"user_id": u["user_id"], "host_id": host["user_id"], "created_at": now()})


@api.get("/me/join-alerts")
async def my_join_alerts(user=Depends(current_user)):
    rows = await db.live_alerts.find({"user_id": user["user_id"], "seen": {"$ne": True}, "$or": [
        {"created_at": {"$gte": now() - timedelta(minutes=30)}},
        {"kind": {"$in": ["shoutout", "nudge", "gamer_match", "game_night", "support_overdue", "livekit_down", "livekit_ok", "versus", "glimpse_mention", "glimpse_gift"]}, "created_at": {"$gte": now() - timedelta(hours=12)}}]},
                                     {"_id": 0}).sort("created_at", -1).limit(5).to_list(5)
    live = set(await db.streams.distinct("stream_id", {"stream_id": {"$in": [r["stream_id"] for r in rows if r.get("stream_id")]}, "is_live": True}))
    upcoming = {x["schedule_id"]: x async for x in db.scheduled_lives.find(
        {"schedule_id": {"$in": [r.get("schedule_id") for r in rows if r.get("kind") == "reminder"]}, "status": "upcoming"}, {"_id": 0, "schedule_id": 1, "starts_at": 1})}
    hosts = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": [r["host_id"] for r in rows]}}, {"_id": 0})}
    return [{"alert_id": r["alert_id"], "kind": r.get("kind", "join"), "stream_id": r.get("stream_id"), "post_id": r.get("post_id"), "title": r["title"], "host": hosts.get(r["host_id"]),
             "starts_at": iso(upcoming[r["schedule_id"]]["starts_at"]) if r.get("kind") == "reminder" else iso(r["starts_at"]) if r.get("starts_at") else None, "post_id": r.get("post_id"),
             "tag": r.get("tag"), "glimpse_id": r.get("glimpse_id"), "created_at": iso(r["created_at"])}
            for r in rows if r["host_id"] in hosts and (r.get("stream_id") in live or r.get("schedule_id") in upcoming or r.get("kind") in ("shoutout", "nudge", "gamer_match", "game_night", "support_overdue", "livekit_down", "livekit_ok", "versus", "glimpse_mention", "glimpse_gift"))]


@api.post("/me/join-alerts/{aid}/seen")
async def seen_join_alert(aid: str, user=Depends(current_user)):
    await db.live_alerts.update_one({"alert_id": aid, "user_id": user["user_id"]}, {"$set": {"seen": True}})
    return {"ok": True}


@api.get("/streams/{sid}/followers")
async def stream_followers(sid: str, user=Depends(current_user)):
    """Streamer's followers for the Call / Alert sheet, with who is live (can't be reached) and who is already watching."""
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can see this")
    ids = [f["follower_id"] async for f in db.follows.find({"following_id": user["user_id"]}, {"follower_id": 1}).sort("created_at", -1).limit(500)]
    hid = await hidden_for(user)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids, "$nin": hid}, "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    live = await live_now_ids(ids)
    watching = set(await db.stream_viewers.distinct("user_id", {"stream_id": sid, "last_seen": {"$gte": now() - timedelta(seconds=25)}}))
    alerted = set(await db.live_alerts.distinct("user_id", {"stream_id": sid, "created_at": {"$gte": now() - ALERT_GAP}}))
    last = st.get("alert_all_at")
    return {"followers": [{**public_user(us[i]), "live": i in live, "watching": i in watching, "alerted": i in alerted} for i in ids if i in us],
            "alert_all_at": iso(_aware(last) + ALERT_GAP) if last and _aware(last) + ALERT_GAP > now() else None}


@api.get("/me/missed-recap")
async def missed_recap(sid: Optional[str] = None, user=Depends(current_user)):
    """After a live: followers who missed or declined the streamer's call, or got a join alert but never came (last 24h)."""
    me, since = user["user_id"], now() - timedelta(hours=24)
    sq = {"user_id": me, "created_at": {"$gte": since - timedelta(hours=12)}}
    if sid:
        sq["stream_id"] = sid
    streams = {x["stream_id"]: x async for x in db.streams.find(sq, {"_id": 0, "stream_id": 1, "title": 1})}
    out: dict = {}
    async for c in db.calls.find({"caller_id": me, "stream_id": {"$in": list(streams)}, "created_at": {"$gte": since}}, {"_id": 0}).sort("created_at", 1):
        expired = c["status"] == "ringing" and now() - _aware(c["created_at"]) > timedelta(seconds=RING_SECONDS)
        if c["status"] in ("missed", "declined") or expired:
            out[c["callee_id"]] = {"reason": "declined" if c["status"] == "declined" else "missed_call", "stream_id": c["stream_id"], "at": c["created_at"]}
        elif c["status"] in ("accepted", "ended"):
            out.pop(c["callee_id"], None)
    came = {(v["stream_id"], v["user_id"]) async for v in db.stream_viewers.find({"stream_id": {"$in": list(streams)}}, {"_id": 0, "stream_id": 1, "user_id": 1})}
    async for a in db.live_alerts.find({"host_id": me, "stream_id": {"$in": list(streams)}, "created_at": {"$gte": since}}, {"_id": 0}):
        if a["user_id"] in out or (a["stream_id"], a["user_id"]) in came:
            continue
        out[a["user_id"]] = {"reason": "alert", "stream_id": a["stream_id"], "at": a["created_at"]}
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": list(out)}, "suspended": {"$ne": True}}, {"_id": 0})}
    rows = sorted(((k, v) for k, v in out.items() if k in us), key=lambda kv: kv[1]["at"], reverse=True)[:50]
    return [{"user": public_user(us[k]), "reason": v["reason"], "stream_title": streams.get(v["stream_id"], {}).get("title", ""), "at": iso(v["at"])} for k, v in rows]


@api.get("/streams/{sid}/recap")
async def stream_recap(sid: str, user=Depends(current_user)):
    """Streamer-only summary of a live: length, peak viewers, gifts earned and new followers."""
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    if not st or st["user_id"] != user["user_id"]:
        raise HTTPException(404, "Stream not found")
    start, end = _aware(st["created_at"]), _aware(st.get("ended_at") or now())
    gifts = await db.stream_gifts.aggregate([{"$match": {"stream_id": sid, "test": {"$ne": True}}},
                                             {"$group": {"_id": "$sender_id", "coins": {"$sum": "$coins"}, "n": {"$sum": 1}}}, {"$sort": {"coins": -1}}]).to_list(500)
    top = await db.users.find_one({"user_id": gifts[0]["_id"]}, {"_id": 0}) if gifts else None
    gu = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [g["_id"] for g in gifts[:6]]}, "ghost": {"$ne": True}}, {"_id": 0})}
    top3 = [{"user_id": g["_id"], "name": gu[g["_id"]].get("username") or gu[g["_id"]].get("name", ""), "avatar": gu[g["_id"]].get("avatar"),
             "coins": g["coins"]} for g in gifts[:6] if g["_id"] in gu][:3]
    new_f = await db.follows.count_documents({"following_id": user["user_id"], "created_at": {"$gte": start.replace(tzinfo=None), "$lte": (end + timedelta(minutes=5)).replace(tzinfo=None)}})
    return {"stream_id": sid, "title": st.get("title", ""), "is_live": bool(st.get("is_live")),
            "minutes": max(0, int((end - start).total_seconds() // 60)),
            "peak_viewers": max(st.get("peak_active", 0), 0), "total_viewers": await db.stream_viewers.count_documents({"stream_id": sid}),
            "gifts": sum(g["n"] for g in gifts), "diamonds_earned": sum(g["coins"] for g in gifts), "gifters": len(gifts),
            "top_gifter": public_user(top) if top else None, "top3": top3, "new_followers": new_f,
            "chat_messages": await db.stream_chat.count_documents({"stream_id": sid, "user_id": {"$ne": None}}), "likes": st.get("likes", 0)}


def _render_recap_png(name: str, title: str, stats: list, avatar: Optional[bytes], header: str = "LIVE RECAP",
                      footer: str = "Follow me for the next live", podium: Optional[list] = None) -> bytes:
    from PIL import Image, ImageDraw, ImageFont, ImageOps
    W, H = 1080, (1350 if stats else 1080)  # no stats (shoutouts): square, so the post view doesn't crop it
    if podium:
        H += 330
    img = Image.new("RGB", (W, H), (23, 21, 28))
    d = ImageDraw.Draw(img)
    for y in range(H):  # red-to-dark glow at the top
        a = max(0.0, 1 - y / 700)
        d.line([(0, y), (W, y)], fill=(int(23 + 160 * a), int(21 + 10 * a), int(28 + 20 * a)))
    F = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
    f = lambda n: ImageFont.truetype(F, n)
    d.text((W // 2, 90), "VlBΞ", font=f(72), fill=(255, 255, 255), anchor="mm")
    d.text((W // 2, 160), header, font=f(36), fill=(245, 179, 1), anchor="mm")
    if avatar:
        try:
            av = ImageOps.fit(Image.open(io.BytesIO(avatar)).convert("RGB"), (300, 300))
            mask = Image.new("L", (300, 300), 0)
            ImageDraw.Draw(mask).ellipse((0, 0, 300, 300), fill=255)
            img.paste(av, (W // 2 - 150, 220), mask)
        except Exception:
            avatar = None
    if not avatar:
        d.ellipse((W // 2 - 150, 220, W // 2 + 150, 520), fill=(239, 68, 68))
        d.text((W // 2, 370), (name[:1] or "?").upper(), font=f(150), fill=(255, 255, 255), anchor="mm")
    d.ellipse((W // 2 - 154, 216, W // 2 + 154, 524), outline=(245, 179, 1), width=8)
    d.text((W // 2, 590), name[:28], font=f(60), fill=(255, 255, 255), anchor="mm")
    d.text((W // 2, 650), title[:44], font=f(34), fill=(200, 200, 210), anchor="mm")
    for i, (label, value) in enumerate(stats):
        cx, cy = 200 + (i % 3) * 340, 790 + (i // 3) * 230
        d.rounded_rectangle((cx - 150, cy - 90, cx + 150, cy + 100), radius=28, fill=(40, 36, 48))
        d.text((cx, cy - 10), value, font=f(70), fill=(255, 255, 255), anchor="mm")
        d.text((cx, cy + 60), label, font=f(28), fill=(190, 190, 200), anchor="mm")
    if podium:  # top 3 gifters: gold, silver, bronze
        y0 = 1290
        d.text((W // 2, y0), "TOP GIFTERS", font=f(36), fill=(245, 179, 1), anchor="mm")
        ranks = [(245, 179, 1), (192, 199, 209), (205, 127, 50)]
        slots = {1: [W // 2], 2: [W // 2 - 170, W // 2 + 170], 3: [W // 2, W // 2 - 340, W // 2 + 340]}[len(podium)]
        for i, (pname, coins, pav) in enumerate(podium):
            cx, cy, r = slots[i], y0 + 130 + (0 if i == 0 else 20), 70 if i == 0 else 60
            ok = False
            if pav:
                try:
                    av = ImageOps.fit(Image.open(io.BytesIO(pav)).convert("RGB"), (2 * r, 2 * r))
                    mask = Image.new("L", (2 * r, 2 * r), 0)
                    ImageDraw.Draw(mask).ellipse((0, 0, 2 * r, 2 * r), fill=255)
                    img.paste(av, (cx - r, cy - r), mask)
                    ok = True
                except Exception:
                    ok = False
            if not ok:
                d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(60, 54, 72))
                d.text((cx, cy), (pname[:1] or "?").upper(), font=f(r), fill=(255, 255, 255), anchor="mm")
            d.ellipse((cx - r - 5, cy - r - 5, cx + r + 5, cy + r + 5), outline=ranks[i], width=8)
            d.ellipse((cx + r - 34, cy - r - 10, cx + r + 10, cy - r + 34), fill=ranks[i])
            d.text((cx + r - 12, cy - r + 12), str(i + 1), font=f(30), fill=(0, 0, 0), anchor="mm")
            d.text((cx, cy + r + 32), pname[:14], font=f(30), fill=(255, 255, 255), anchor="mm")
            d.text((cx, cy + r + 70), f"{coins} coins", font=f(26), fill=ranks[i], anchor="mm")
    d.text((W // 2, H - 70), footer[:48], font=f(38), fill=(245, 179, 1), anchor="mm")
    out = io.BytesIO()
    img.save(out, "PNG", optimize=True)
    return out.getvalue()


async def avatar_bytes(u: dict) -> Optional[bytes]:
    a = u.get("avatar")
    try:
        if a and a.startswith("https://"):
            async with httpx.AsyncClient(timeout=8, follow_redirects=False) as cl:
                resp = await cl.get(a)
            return resp.content if resp.status_code == 200 and len(resp.content) < 8_000_000 else None
        if a and not a.startswith("http"):
            return (await run_in_threadpool(get_object, a))[0]
    except Exception:
        return None
    return None


def kfmt(v: int) -> str:
    return f"{v / 1000:.1f}k" if v >= 10000 else f"{v:,}"


@api.get("/me/weekly-highlights.png")
async def weekly_highlights_png(user=Depends(current_user)):
    """Last week's highlights as a shareable picture."""
    w = await weekly_highlights(user)
    stats = [("Lives", kfmt(w["lives"])), ("Minutes", kfmt(w["minutes"])), ("Best crowd", kfmt(w["peak_viewers"])),
             ("Diamonds", kfmt(w["diamonds"])), ("Gifts", kfmt(w["gifts"])), ("New fans", kfmt(w["new_fans"]))]
    title = f"Week of {w['week_start'][5:].replace('-', '/')} – {w['week_end'][5:].replace('-', '/')}"
    png = await run_in_threadpool(_render_recap_png, user.get("name") or "", title, stats, await avatar_bytes(user), "MY WEEK")
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "no-store"})


class ShoutoutIn(BaseModel):
    user_id: str
    message: Optional[str] = None


@api.post("/me/shoutout")
async def fan_shoutout(body: ShoutoutIn, user=Depends(current_user)):
    """Thank a fan who gifted you in the last 30 days: posts a shoutout card to your profile and tells them."""
    me, fan = user["user_id"], body.user_id
    sids = await db.streams.distinct("stream_id", {"user_id": me, "created_at": {"$gte": (now() - timedelta(days=30)).replace(tzinfo=None)}})
    agg = await db.stream_gifts.aggregate([{"$match": {"stream_id": {"$in": sids}, "sender_id": fan, "test": {"$ne": True}}},
                                           {"$group": {"_id": None, "coins": {"$sum": "$coins"}}}]).to_list(1)
    u = await db.users.find_one({"user_id": fan, "suspended": {"$ne": True}}, {"_id": 0})
    if not u or not await can_see(user, fan):
        raise HTTPException(404, "User not found")
    if not agg or fan == me:
        raise HTTPException(400, "You can only thank fans who gifted you in the last 30 days")
    await db.shoutout_locks.delete_many({"host_id": me, "fan_id": fan, "created_at": {"$lt": now() - timedelta(days=7)}})
    try:  # one shoutout per fan per 7 days, even if tapped twice at once
        await db.shoutout_locks.insert_one({"host_id": me, "fan_id": fan, "created_at": now()})
    except DuplicateKeyError:
        raise HTTPException(429, "You already gave them a shoutout this week")
    msg = (body.message or "").strip()[:200]
    try:
        if msg:
            await check_text(user, msg, where="post")
        return await _post_shoutout(user, u, fan, msg, agg[0]["coins"])
    except Exception:
        await db.shoutout_locks.delete_one({"host_id": me, "fan_id": fan})  # failed: let them try again
        raise


async def _post_shoutout(user: dict, u: dict, fan: str, msg: str, coins: int):
    me = user["user_id"]
    fan_name = u.get("username") or u["name"]
    png = await run_in_threadpool(_render_recap_png, u.get("name") or fan_name, f"Thank you for {coins:,} coins of gifts!", [], await avatar_bytes(u),
                                  "FAN SHOUTOUT", f"With love, @{user.get('username') or user['name']}")
    path = f"{APP_NAME}/uploads/{me}/{uuid.uuid4().hex}.png"
    res = await run_in_threadpool(put_object, path, png, "image/png")
    await db.files.insert_one({"storage_path": res["path"], "owner_id": me, "content_type": "image/png", "created_at": now(), "is_deleted": False})
    caption = f"🏆 Shoutout to @{fan_name}! " + (msg or "Thank you for the gifts and the love on my lives ❤️")
    p = await insert_post(user, res["path"], caption, extra={"kind": "shoutout", "shoutout_user": fan})
    await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "shoutout", "user_id": fan, "host_id": me, "stream_id": None,
                                     "post_id": p["post_id"], "title": caption[:80], "created_at": now()})
    return (await hydrate_posts([p], me))[0]


async def award_weekly_gifters(force: bool = False, only_host: Optional[str] = None) -> int:
    """Every Monday (UTC): each streamer's top 3 gifters of last week get a 🥇🥈🥉 badge next to their name
    for 7 days, and the streamer's profile gets one automatic thank-you shout-out post. Runs once per host per week."""
    t = now()
    if not force and t.weekday() != 0:
        return 0
    start = (t - timedelta(days=t.weekday() + 7)).replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=7)
    wk = f"{start.isocalendar()[0]}-{start.isocalendar()[1]}"
    match = {"test": {"$ne": True}, "created_at": {"$gte": start, "$lt": end}}
    rows = await db.stream_gifts.aggregate([{"$match": match}, {"$group": {"_id": {"s": "$stream_id", "f": "$sender_id"}, "coins": {"$sum": "$coins"}}}]).to_list(100000)
    hosts = {s["stream_id"]: s["user_id"] async for s in db.streams.find({"stream_id": {"$in": list({r["_id"]["s"] for r in rows})}}, {"_id": 0, "stream_id": 1, "user_id": 1})}
    per: dict = {}
    for r in rows:
        h = hosts.get(r["_id"]["s"])
        if h and h != r["_id"]["f"] and (not only_host or h == only_host):
            per.setdefault(h, {}).setdefault(r["_id"]["f"], 0)
            per[h][r["_id"]["f"]] += r["coins"]
    done = 0
    for h, fans in per.items():
        host = await db.users.find_one({"user_id": h, "suspended": {"$ne": True}}, {"_id": 0})
        if not host:
            continue
        try:  # once per host per week, even if two workers run at the same time
            await db.gifter_awards.insert_one({"host_id": h, "week": wk, "created_at": t})
        except DuplicateKeyError:
            continue
        top = []
        for fid, coins in sorted(fans.items(), key=lambda x: -x[1]):
            u = await db.users.find_one({"user_id": fid, "suspended": {"$ne": True}}, {"_id": 0})
            if u and u.get("email") != OWNER_EMAIL:
                top.append((u, coins))
            if len(top) == 3:
                break
        if not top:
            continue
        hname = host.get("username") or host["name"]
        for i, (u, coins) in enumerate(top, 1):
            cur = u.get("gifter_badge") or {}
            cur_until = cur.get("until")
            valid = cur_until and (cur_until.replace(tzinfo=timezone.utc) if cur_until.tzinfo is None else cur_until) > t
            if not valid or i < cur.get("rank", 9):  # keep the best medal they hold this week
                await db.users.update_one({"user_id": u["user_id"]}, {"$set": {"gifter_badge": {"rank": i, "host_id": h, "host_name": hname, "until": t + timedelta(days=7)}}})
            await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "shoutout", "user_id": u["user_id"], "host_id": h, "stream_id": None,
                                             "title": f"{['🥇', '🥈', '🥉'][i - 1]} You were @{hname}'s #{i} gifter last week!", "created_at": t})
        names = "  ".join(f"{i}. @{u.get('username') or u['name']}" for i, (u, _) in enumerate(top, 1))
        try:
            png = await run_in_threadpool(_render_recap_png, top[0][0].get("name") or "", names, [], await avatar_bytes(top[0][0]),
                                          "TOP GIFTERS THIS WEEK", f"With love, @{hname}")
            path = f"{APP_NAME}/uploads/{h}/{uuid.uuid4().hex}.png"
            res = await run_in_threadpool(put_object, path, png, "image/png")
            await db.files.insert_one({"storage_path": res["path"], "owner_id": h, "content_type": "image/png", "created_at": now(), "is_deleted": False})
            medals = " ".join(f"{['🥇', '🥈', '🥉'][i - 1]} @{u.get('username') or u['name']}" for i, (u, _) in enumerate(top, 1))
            await insert_post(host, res["path"], f"🏆 My top gifters this week: {medals}. Thank you for the love on my lives ❤️",
                              extra={"kind": "shoutout", "shoutout_user": top[0][0]["user_id"], "weekly_gifters": [u["user_id"] for u, _ in top]})
        except Exception as e:
            logger.warning("weekly gifter post failed for %s: %s", h, type(e).__name__)
        done += 1
    return done


@api.post("/admin/gifter-awards/run")
async def admin_run_gifter_awards(host_id: Optional[str] = None, user=Depends(admin_only)):
    """Run the weekly top-gifter awards now (normally automatic every Monday). Each host is still awarded at most once a week."""
    return {"hosts_awarded": await award_weekly_gifters(force=True, only_host=host_id)}


async def send_streak_nudges():
    """Sunday afternoon (UTC): nudge streamers with a streak who haven't gone live on schedule this week."""
    t = now()
    if t.weekday() != 6 or t.hour < 12:
        return
    wk = list(t.isocalendar()[:2])
    ids = await db.scheduled_lives.distinct("user_id", {"status": "started", "started_at": {"$gte": (t - timedelta(days=14)).replace(tzinfo=None)}})
    ids = await db.users.distinct("user_id", {"user_id": {"$in": ids}, "suspended": {"$ne": True}})
    for uid in ids:
        if await db.scheduled_lives.find_one({"user_id": uid, "status": "started", "started_at": {"$gte": (t - timedelta(days=t.weekday())).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)}}, {"_id": 1}):
            continue
        streak = await schedule_streak(uid)
        if streak < 1:
            continue
        try:
            await db.streak_nudges.insert_one({"user_id": uid, "week": wk, "created_at": t})
        except DuplicateKeyError:
            continue
        await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "nudge", "user_id": uid, "host_id": uid, "stream_id": None,
                                         "title": f"{streak}", "created_at": t})


@api.get("/streams/{sid}/recap-card.png")
async def recap_card(sid: str, user=Depends(current_user)):
    """The live recap as a shareable picture (streamer's photo + stats). Streamer only."""
    r = await stream_recap(sid, user)
    av = await avatar_bytes(user)
    k = lambda v: f"{v / 1000:.1f}k" if v >= 10000 else f"{v:,}"
    stats = [("Peak viewers", k(r["peak_viewers"])), ("Total viewers", k(r["total_viewers"])), ("Diamonds", k(r["diamonds_earned"])),
             ("Gifts", k(r["gifts"])), ("New followers", k(r["new_followers"])), ("Minutes live", k(r["minutes"]))]
    podium = []
    for g in r.get("top3", []):
        podium.append((g["name"], k(g["coins"]), await avatar_bytes(g)))
    png = await run_in_threadpool(_render_recap_png, user.get("name") or "", r["title"] or "", stats, av, podium=podium)
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "no-store"})


@api.post("/me/suggestions/{uid}/hide")
async def hide_suggestion(uid: str, user=Depends(current_user)):
    if uid not in (user.get("hidden_suggestions") or []):
        await db.users.update_one({"user_id": user["user_id"]}, {"$push": {"hidden_suggestions": {"$each": [uid], "$slice": -500}}})
    return {"ok": True}


@api.get("/me/suggestions")
async def friend_suggestions(user=Depends(current_user)):
    """Friends of friends: people followed by the people you follow (including friends found from contacts)."""
    me = user["user_id"]
    following = await following_ids(me)
    if not following:
        return []
    hid = await hidden_for(user)
    rows = await db.follows.aggregate([
        {"$match": {"follower_id": {"$in": following}, "following_id": {"$nin": following + hid + [me] + (user.get("hidden_suggestions") or [])}}},
        {"$group": {"_id": "$following_id", "n": {"$sum": 1}, "via": {"$addToSet": "$follower_id"}}},
        {"$sort": {"n": -1}}, {"$limit": 40}]).to_list(40)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["_id"] for r in rows] + [v for r in rows for v in r["via"]]},
                                                        "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    out = []
    for r in rows:
        if r["_id"] not in us:
            continue
        names = [us[v].get("username") or us[v]["name"] for v in r["via"] if v in us]
        if not names:
            continue
        out.append({**public_user(us[r["_id"]]), "mutual_count": len(names), "via": names[:2]})
    return out[:15]


# ---------------- Contact sync ----------------
class ContactsIn(BaseModel):
    phones: list[str] = []
    emails: list[str] = []


def norm_phone(p: str) -> str:
    d = re.sub(r"[^\d]", "", p or "")
    if (p or "").strip().startswith("+"):
        return "+" + d
    if len(d) == 10:
        return "+1" + d
    return "+" + d


@api.post("/contacts/match")
async def contacts_match(body: ContactsIn, user=Depends(current_user)):
    """Find people from your phone contacts who are on VlBΞ. Contacts are only compared, never saved."""
    if await db.contact_syncs.count_documents({"user_id": user["user_id"], "created_at": {"$gte": now() - timedelta(hours=1)}}) >= 5:
        raise HTTPException(429, "You've synced a lot. Try again in an hour.")
    await db.contact_syncs.insert_one({"user_id": user["user_id"], "created_at": now()})
    phones = list({norm_phone(p) for p in body.phones[:3000] if p and len(re.sub(r"[^\d]", "", p)) >= 7})
    emails = list({e.strip().lower() for e in body.emails[:3000] if e and "@" in e})
    if not phones and not emails:
        return []
    hid = await hidden_for(user)
    q = {"$or": [{"phone": {"$in": phones}, "phone_verified": True}, {"email": {"$in": emails}}],
         "user_id": {"$nin": hid + [user["user_id"]]}, "ghost": {"$ne": True}, "suspended": {"$ne": True}}
    mine = set(await following_ids(user["user_id"]))
    out = []
    async for u in db.users.find(q, {"_id": 0}).limit(500):
        via = u.get("phone") if u.get("phone") in phones and u.get("phone_verified") else (u.get("email") or "").lower()
        out.append({**public_user(u), "is_following": u["user_id"] in mine, "via": via})
    return out


class LKTokenIn(BaseModel):
    room_type: str  # call | stream
    id: str


@api.post("/livekit/token")
async def livekit_token(body: LKTokenIn, user=Depends(current_user)):
    cfg = livekit_cfg()
    if not cfg:
        raise HTTPException(503, "Live audio/video isn't set up yet")
    me = user["user_id"]
    if body.room_type == "call":
        c = await my_call(body.id, me)
        if c["status"] != "accepted":
            raise HTTPException(409, "Call isn't connected")
        publish = True
    elif body.room_type == "stream":
        s = await db.streams.find_one({"stream_id": body.id, "is_live": True}, {"_id": 0, "user_id": 1, "kicked": 1})
        if not s or not await can_see(user, s["user_id"]):  # 13-17 and 18+ never share live video/voice
            raise HTTPException(404, "This stream is not live")
        check_not_kicked(s, me)
        full = await db.streams.find_one({"stream_id": body.id}, {"_id": 0})
        sources = await lk_guest_sources(full, me)  # streamer + approved guests only; decided here, enforced by LiveKit
        publish = bool(sources)
        if s["user_id"] == me:
            ensure_safety_monitor(body.id, me)
    else:
        raise HTTPException(400, "Unknown room")
    from livekit import api as lk
    if body.room_type == "call":
        sources = None
    grants = lk.VideoGrants(room_join=True, room=f"{body.room_type}_{body.id}", can_publish=publish, can_subscribe=True, can_publish_data=False)
    if sources:
        grants.can_publish_sources = [{1: "camera", 2: "microphone", 3: "screen_share", 4: "screen_share_audio"}[int(x)] for x in sources]
    tok = (lk.AccessToken(cfg[0], cfg[1]).with_identity(me).with_name(user.get("username") or "guest").with_ttl(timedelta(minutes=30)).with_grants(grants))
    return {"server_url": cfg[2], "token": tok.to_jwt(), "publish": publish}


# Server-side safety: a hidden VlBΞ participant watches each LiveKit live and scans a frame every few seconds.
_monitors: dict = {}
SCAN_EVERY = 5


def ensure_safety_monitor(sid: str, host_id: str):
    t = _monitors.get(sid)
    if t and not t.done():
        return
    _monitors[sid] = asyncio.create_task(safety_monitor(sid, host_id))


async def safety_monitor(sid: str, host_id: str):
    from livekit import rtc, api as lk
    from PIL import Image
    cfg = livekit_cfg()
    if not cfg:
        return
    jwt = (lk.AccessToken(cfg[0], cfg[1]).with_identity(f"safety_{sid}").with_name("VlBΞ Safety").with_ttl(timedelta(hours=12))
           .with_grants(lk.VideoGrants(room_join=True, room=f"stream_{sid}", can_publish=False, can_subscribe=True, hidden=True))).to_jwt()
    room = rtc.Room()

    async def consume(track):
        last = 0.0
        async for ev in rtc.VideoStream(track):
            t = time.monotonic()
            if t - last < SCAN_EVERY:
                continue
            last = t
            try:
                f = ev.frame.convert(rtc.VideoBufferType.RGBA)
                img = Image.frombytes("RGBA", (f.width, f.height), bytes(f.data)).convert("RGB")
                img.thumbnail((480, 480))
                buf = io.BytesIO()
                img.save(buf, "JPEG", quality=60)
                asyncio.create_task(scan_frame(sid, buf.getvalue()))
            except Exception as e:
                logger.error("safety frame failed: %s", type(e).__name__)

    @room.on("track_subscribed")
    def _on_track(track, pub, participant):
        if track.kind == rtc.TrackKind.KIND_VIDEO and participant.identity == host_id:
            asyncio.create_task(consume(track))

    try:
        await room.connect(cfg[2], jwt)
        while await db.streams.find_one({"stream_id": sid, "is_live": True}, {"_id": 1}):
            await asyncio.sleep(10)
    except Exception as e:
        logger.error("safety monitor %s stopped: %s", sid, type(e).__name__)
    finally:
        await room.disconnect()
        _monitors.pop(sid, None)


def livekit_cfg():
    k, s_, u = (os.environ.get(n, "").strip() for n in ("LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_URL"))
    return (k, s_, u) if k and s_ and u.startswith(("wss://", "https://")) and k.startswith("API") else None


# ---------------- Live streams ----------------
class StreamIn(BaseModel):
    title: str
    category: str = "Just Chatting"
    cover: Optional[str] = None
    goal_title: Optional[str] = None
    goal_target: Optional[int] = None
    filter: Optional[str] = None


HOST_RECOVERY_SECS = 60


def host_reconnecting(s: dict) -> bool:
    """Viewers see 'Reconnecting…' once the host's 5s heartbeat has been missing for 15s (until the 60s window ends the live)."""
    return bool(s.get("is_live") and not s.get("paused") and s.get("last_heartbeat") and _aware(s["last_heartbeat"]) < now() - timedelta(seconds=15))  # a host whose network drops gets this long to come back before the live ends


_last_sweep = 0.0


async def sweep_streams(force: bool = False):
    """End streams whose host app closed: no heartbeat for 60s while live (SmartStream recovery window), or paused for over 5 minutes.
    Runs at most every 10s (every viewer's live poll calls it; once is enough)."""
    global _last_sweep
    if not force and time.time() - _last_sweep < 10:
        return
    _last_sweep = time.time()
    await apply_nudity_bans()
    gone = [x async for x in db.streams.find({"is_live": True, "paused": {"$ne": True}, "last_heartbeat": {"$lt": now() - timedelta(seconds=HOST_RECOVERY_SECS)}},
                                              {"_id": 0, "stream_id": 1, "user_id": 1, "created_at": 1})]
    for x in gone:  # long lives that ended because the app closed still earn their Vibe XP
        if x.get("created_at") and now() - _aware(x["created_at"]) >= timedelta(minutes=5):
            bg(award_xp(x["user_id"], "live", x["stream_id"]))
    await db.streams.update_many({"is_live": True, "paused": {"$ne": True}, "last_heartbeat": {"$lt": now() - timedelta(seconds=HOST_RECOVERY_SECS)}},
                                 {"$set": {"is_live": False, "ended_reason": "app_closed", "ended_at": now()}})
    await db.streams.update_many({"is_live": True, "paused": True, "paused_reason": {"$nin": ["nudity_warning", "background", "away"]}, "paused_at": {"$lt": now() - timedelta(minutes=5)}},
                                 {"$set": {"is_live": False, "ended_reason": "paused_timeout", "ended_at": now()}})
    # in the background / on another screen the app is still open; a phone that kills the app stops answering for good
    await db.streams.update_many({"is_live": True, "paused": True, "paused_reason": {"$in": ["background", "away"]}, "last_heartbeat": {"$lt": now() - timedelta(minutes=30)}},
                                 {"$set": {"is_live": False, "ended_reason": "paused_timeout", "ended_at": now()}})


PROBE_BYTES = os.urandom(400_000)


@api.get("/net/ping")
async def net_ping():
    return {"ok": True}


@api.get("/net/probe")
async def net_probe(user=Depends(current_user)):
    """Pre-live connection test: a fixed 400 KB download the app times to estimate bandwidth."""
    return Response(PROBE_BYTES, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})


@api.post("/net/probe")
async def net_probe_up(request: Request, user=Depends(current_user)):
    """Pre-live connection test: the app uploads ~300 KB and times it to estimate upload speed."""
    n = 0
    async for chunk in request.stream():
        n += len(chunk)
        if n > 2_000_000:
            raise HTTPException(413, "Too big")
    return {"bytes": n}


@api.post("/streams/{sid}/heartbeat")
async def heartbeat(sid: str, away: bool = False, user=Depends(current_user)):
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True},
                                    {"$set": {"last_heartbeat": now()}})
    if not r.matched_count:
        raise HTTPException(404, "Live stream not found")
    active = await db.stream_viewers.count_documents({"stream_id": sid, "last_seen": {"$gte": now() - timedelta(seconds=25)}})
    await db.streams.update_one({"stream_id": sid}, {"$max": {"peak_active": active}})
    if away:  # streamer is browsing another screen of the app: the live stays on, viewers see "be right back"
        await db.streams.update_one({"stream_id": sid, "paused_reason": {"$nin": ["minor_detected", "nudity_warning", "away"]}},
                                    {"$set": {"paused": True, "paused_reason": "away", "paused_at": now()}})
        return {"ok": True}
    # a background pause clears on return; a child-safety pause only clears via /resume
    await db.streams.update_one({"stream_id": sid, "paused_reason": {"$nin": ["minor_detected", "nudity_warning"]}}, {"$set": {"paused": False, "paused_reason": None}})
    return {"ok": True}


@api.post("/streams/{sid}/resume")
async def resume_stream(sid: str, user=Depends(current_user)):
    if await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "paused_reason": "nudity_warning"}):
        raise HTTPException(409, "This live is paused for a nudity violation and can't be resumed")
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True, "paused_reason": {"$ne": "nudity_warning"}},
                                    {"$set": {"paused": False, "paused_reason": None, "last_heartbeat": now()}, "$unset": {"minor_since": ""}})
    if not r.matched_count:
        raise HTTPException(404, "Live stream not found")
    _last_scan[sid] = now().timestamp()
    return {"ok": True}


@api.post("/streams/{sid}/pause")
async def pause_stream(sid: str, user=Depends(current_user)):
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True, "paused_reason": {"$nin": ["minor_detected", "nudity_warning"]}},
                                    {"$set": {"paused": True, "paused_reason": "background", "paused_at": now(), "last_heartbeat": now()}})
    if not r.matched_count and not await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True}):
        raise HTTPException(404, "Live stream not found")
    return {"ok": True}


class StreamTitleIn(BaseModel):
    title: str


@api.patch("/streams/{sid}/title")
async def update_stream_title(sid: str, body: StreamTitleIn, user=Depends(current_user)):
    title = " ".join(body.title.split())
    if not title:
        raise HTTPException(400, "Give your stream a title")
    if len(title) > 100:
        raise HTTPException(400, "Keep your title to 100 characters or less")
    st = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"]}, {"_id": 0, "is_live": 1})
    if not st:
        raise HTTPException(404, "Stream not found")
    if not st.get("is_live"):
        raise HTTPException(409, "This live has already ended")
    await check_text(user, title, where="stream_title")
    await db.streams.update_one({"stream_id": sid}, {"$set": {"title": title}})
    await db.glimpses.update_many({"live_stream_id": sid}, {"$set": {"text": f"🔴 LIVE now: {title}"}})
    return {"ok": True, "title": title}


async def stream_out(s, users=None):
    host = (users or {}).get(s["user_id"]) or public_user(await db.users.find_one({"user_id": s["user_id"]}, {"_id": 0}))
    return {"stream_id": s["stream_id"], "title": s["title"], "category": s.get("category", ""), "cover": s.get("cover"),
            "is_live": s["is_live"], "viewers": await db.stream_viewers.count_documents({"stream_id": s["stream_id"], "last_seen": {"$gte": now() - timedelta(seconds=25)}}) if s["is_live"] else s.get("viewers", 0), "started_at": iso(s["created_at"]), "host": host,
            "has_video": bool(s.get("frame_seq")), "media_ready": bool(livekit_cfg()), "media_trouble": await live_video_trouble(), "gift_total": s.get("gift_total", 0), "paused": bool(s.get("paused")),
            "screencast_active": bool((s.get("screencast") or {}).get("shares") and any(v.get("active") for v in (s.get("screencast") or {}).get("shares", {}).values() if isinstance(v, dict))),
            "host_reconnecting": host_reconnecting(s)}


@api.get("/streams")
async def list_streams(user=Depends(current_user)):
    await sweep_streams()
    hidden = await hidden_for(user)
    ss = await db.streams.find({"is_live": True, "user_id": {"$nin": hidden}}, {"_id": 0}).sort("viewers", -1).limit(50).to_list(50)
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": [s["user_id"] for s in ss]}}, {"_id": 0})}
    out = [await stream_out(s, users) for s in ss]
    return sorted(out, key=lambda x: x["viewers"], reverse=True)  # order by who's actually watching now


@api.post("/streams")
async def go_live(body: StreamIn, user=Depends(adult_user)):
    if not body.title.strip():
        raise HTTPException(400, "Title is required")
    if body.cover and not body.cover.startswith(("http://", "https://")):
        if not await db.files.find_one({"storage_path": body.cover, "owner_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 1}):
            raise HTTPException(400, "Upload the cover image first")
    await check_text(user, body.title, body.goal_title, where="stream_title", gaming=body.category == "Gaming")
    await db.streams.update_many({"user_id": user["user_id"], "is_live": True}, {"$set": {"is_live": False, "ended_at": now()}})
    s = {"stream_id": new_id("live"), "user_id": user["user_id"], "title": body.title.strip()[:100], "category": body.category,
         "cover": body.cover, "is_live": True, "viewers": 0, "created_at": now(), "last_heartbeat": now(), "paused": False}
    if body.goal_target and body.goal_target >= 10 and (body.goal_title or "").strip():
        s.update({"goal_title": body.goal_title.strip()[:40], "goal_target": min(body.goal_target, 10_000_000), "goal_progress": 0})
    if body.filter and FILTER_LEVELS.get(body.filter, 99) <= streamer_level(user.get("diamonds_earned", 0)):
        s["filter"] = body.filter
    await db.streams.insert_one(dict(s))
    # Live Glimpse: followers see "LIVE now" in their Glimpses row; it disappears when the live ends
    await db.glimpses.insert_one({"glimpse_id": new_id("gl"), "user_id": user["user_id"], "text": f"🔴 LIVE now: {s['title']}", "bg": "rose", "audience": "all",
                                  "media_path": s.get("cover"), "media_type": "image" if s.get("cover") else "text", "live_stream_id": s["stream_id"],
                                  "created_at": now(), "expires_at": now() + timedelta(hours=GLIMPSE_HOURS), "viewers": [], "likes": [], "reacted": {},
                                  "reaction_counts": {}, "stickers": [], "poll_votes": {}})
    bg(sms_live_alerts(user, s["title"]))
    bg(discord_live_post(user, s))
    bg(start_scheduled(user, s))
    return await stream_out(s)


@api.get("/streams/{sid}")
async def get_stream(sid: str, join: bool = False, user=Depends(current_user)):
    if join:
        r = await db.streams.find_one_and_update({"stream_id": sid, "user_id": {"$ne": user["user_id"]}, "kicked": {"$ne": user["user_id"]}}, {"$inc": {"viewers": 1}},
                                                 projection={"viewers": 1}, return_document=True)
        if r:
            await db.streams.update_one({"stream_id": sid}, {"$max": {"peak_viewers": r["viewers"]}})
            host_id = (await db.streams.find_one({"stream_id": sid}, {"_id": 0, "user_id": 1}) or {}).get("user_id")
            if host_id and await is_stream_security(host_id, user) and not await db.stream_chat.find_one(
                    {"stream_id": sid, "kind": "join", "joiner": user["user_id"], "created_at": {"$gte": now() - timedelta(minutes=10)}}, {"_id": 1}):
                # security entering the live is announced with their gold ribbon (the hidden admin shows only as "VlBΞ Team")
                await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": None if user.get("ghost") else user["user_id"],
                                                 "joiner": user["user_id"], "kind": "join", "sec": True,
                                                 "name": "VlBΞ Team" if user.get("ghost") else (user.get("username") or user["name"]),
                                                 "ns": None if user.get("ghost") else name_style(user), "text": "joined the live", "created_at": now()})
            if host_id and not user.get("ghost") and await db.streams.find_one({"stream_id": sid, "is_live": True}, {"_id": 1}):
                await tier_celebrate(sid, host_id, user)
    s = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    if not s or not await can_see(user, s["user_id"]):
        raise HTTPException(404, "Stream not found")
    check_not_kicked(s, user["user_id"])
    return await stream_out(s)


@api.get("/streams/{sid}/viewers")
async def active_viewers(sid: str, user=Depends(current_user)):
    """Streamer (and their security) taps the view count: who's watching right now."""
    st = await live_stream_or_404(sid)
    if await stream_role(st, user) not in ("host", "security"):
        raise HTTPException(403, "Only the streamer and their security can see viewers")
    vs = await db.stream_viewers.find({"stream_id": sid, "last_seen": {"$gte": now() - timedelta(seconds=25)}}, {"_id": 0}).sort("joined_at", 1).to_list(1000)
    ids = [v["user_id"] for v in vs]
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids}, "ghost": {"$ne": True}}, {"_id": 0})}
    host = await db.users.find_one({"user_id": st["user_id"]}, {"_id": 0, "security_ids": 1}) or {}
    sec = set(host.get("security_ids") or [])
    out = [{**public_user(us[i]), "diamonds": us[i].get("diamonds_balance", 0) if user.get("role") == "admin" and us[i].get("email") != OWNER_EMAIL else None, "security": i in sec, "guest": any(g["user_id"] == i for g in st.get("guests") or [])} for i in ids if i in us]
    return {"viewers": out, "count": len(out)}


@api.post("/streams/{sid}/leave")
async def leave_stream(sid: str, user=Depends(current_user)):
    await db.stream_viewers.update_one({"stream_id": sid, "user_id": user["user_id"]}, {"$set": {"last_seen": now() - timedelta(minutes=5)}})
    await db.streams.update_one({"stream_id": sid, "viewers": {"$gt": 0}, "user_id": {"$ne": user["user_id"]}}, {"$inc": {"viewers": -1}})
    return {"ok": True}


@api.post("/streams/{sid}/end")
async def end_stream(sid: str, user=Depends(current_user)):
    st = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"]}, {"_id": 0, "created_at": 1, "is_live": 1})
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"]}, {"$set": {"is_live": False, "ended_at": now()}})
    if not r.matched_count:
        raise HTTPException(404, "Stream not found")
    if st and st.get("is_live") and st.get("created_at") and now() - _aware(st["created_at"]) >= timedelta(minutes=5):
        bg(award_xp(user["user_id"], "live", sid))
    await db.calls.update_many({"stream_id": sid, "status": "ringing"}, {"$set": {"status": "missed", "ended_at": now()}})
    await db.calls.update_many({"stream_id": sid, "status": "accepted"}, {"$set": {"status": "ended", "ended_at": now()}})
    return {"ok": True}


@api.get("/streams/{sid}/chat")
async def stream_chat(sid: str, user=Depends(current_user)):
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0, "user_id": 1, "kicked": 1})
    if not st or not await can_see(user, st["user_id"]):
        raise HTTPException(404, "Stream not found")
    check_not_kicked(st, user["user_id"])
    cs = await db.stream_chat.find({"stream_id": sid, "$or": [{"hidden": {"$ne": True}}, {"user_id": user["user_id"]}]}, {"_id": 0}).sort("created_at", -1).limit(60).to_list(60)
    return [{"id": c["id"], "name": c["name"], "text": c["text"], "created_at": iso(c["created_at"])} for c in reversed(cs)]


async def is_stream_security(host_id: str, user: dict) -> bool:
    if user.get("role") == "admin":
        return True
    host = await db.users.find_one({"user_id": host_id}, {"_id": 0, "security_ids": 1}) or {}
    return user["user_id"] in (host.get("security_ids") or [])


@api.post("/streams/{sid}/chat")
async def post_stream_chat(sid: str, body: TextIn, user=Depends(current_user)):
    if not body.text.strip():
        raise HTTPException(400, "Message is empty")
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0, "category": 1, "user_id": 1, "subs_only_chat": 1, "kicked": 1, "stream_id": 1, "title": 1, "viewer_count": 1, "guests": 1})
    if not st or not await can_see(user, st["user_id"]):
        raise HTTPException(404, "Stream not found")
    check_not_kicked(st, user["user_id"])
    # Split battle chat: a host who splits their chat keeps it for their own live community only.
    # Viewers from the opposing live (and the opposing host/team) cannot post in it.
    sb = await active_battle(sid)
    if sb and sb.get("status") == "live" and (sb.get("chat_mode") or {}).get(st["user_id"]) == "split":
        other_sid = sb["stream_ids"][1] if sb["stream_ids"][0] == sid else sb["stream_ids"][0]
        ost = await db.streams.find_one({"stream_id": other_sid}, {"_id": 0, "user_id": 1, "guests": 1})
        uid = user["user_id"]
        own_team = uid == st["user_id"] or any(g["user_id"] == uid for g in (st.get("guests") or [])) or await is_stream_security(st["user_id"], user)
        other_team = bool(ost) and uid in team_ids(ost)
        watching_here = await db.stream_viewers.find_one({"stream_id": sid, "user_id": uid}, {"_id": 1})
        watching_other = await db.stream_viewers.find_one({"stream_id": other_sid, "user_id": uid}, {"_id": 1})
        if not own_team and (other_team or not watching_here or (watching_other and not watching_here)):
            raise HTTPException(403, "This chat is split and private to its own live community")
    # Per-host battle chat moderation: slow mode and followers-only apply only to this host's chat.
    # Hosts, their guests, their RΞF crew and platform admins are exempt; split privacy was checked first.
    if sb and sb.get("status") == "live":
        cs = (sb.get("chat_settings") or {}).get(st["user_id"]) or {}
        uid = user["user_id"]
        privileged = uid == st["user_id"] or any(g["user_id"] == uid for g in (st.get("guests") or [])) or await is_stream_security(st["user_id"], user) or user.get("role") == "admin"
        if not privileged:
            if cs.get("followers_only") and not await db.follows.find_one({"follower_id": uid, "following_id": st["user_id"]}, {"_id": 1}):
                raise HTTPException(403, "This battle chat is for followers only right now. Follow the host to join in.")
            slow = int(cs.get("slow_sec") or 0)
            if slow > 0:
                recent = await db.stream_chat.find({"stream_id": sid, "user_id": uid, "created_at": {"$gt": now() - timedelta(seconds=slow)}}, {"_id": 1}).sort("created_at", -1).limit(1).to_list(1)
                if recent:
                    raise HTTPException(429, f"Slow mode is on: wait {slow}s between messages.")
    if (st or {}).get("subs_only_chat") and st["user_id"] != user["user_id"] and user.get("role") != "admin" and not await db.subscriptions.find_one(
            {"subscriber_id": user["user_id"], "streamer_id": st["user_id"], "expires_at": {"$gt": now()}}, {"_id": 1}):
        raise HTTPException(403, "Chat is for subscribers only right now. Subscribe to join in!")
    await check_text(user, body.text, where="stream_chat", gaming=(st or {}).get("category") == "Gaming")
    host = (await db.streams.find_one({"stream_id": sid}, {"_id": 0, "user_id": 1}) or {}).get("user_id")
    is_sub = bool(await db.subscriptions.find_one({"subscriber_id": user["user_id"], "streamer_id": host, "expires_at": {"$gt": now()}}, {"_id": 1}))
    c = {"id": new_id("sc"), "stream_id": sid, "user_id": user["user_id"], "sub": is_sub, "name": "VlBΞ Team" if user.get("ghost") else (user.get("username") or user["name"]),
         "ns": None if user.get("ghost") else name_style(user), "fam": await family_tag(user["user_id"], st["user_id"]),
         "fb": None if user.get("ghost") else await family_badge(user["user_id"], st["user_id"]),
         "sec": await is_stream_security(st["user_id"], user), "text": body.text.strip()[:300], "created_at": now(),
         "av": None if user.get("ghost") else user.get("avatar"), "is_host": user["user_id"] == host}
    if c["fb"] and c["fb"].get("sub"):
        c["fav"] = user.get("avatar")  # family perk: emblem-framed avatar next to the message
        await tier_celebrate(sid, st["user_id"], user)
    await db.stream_chat.insert_one(dict(c))
    asyncio.create_task(hype_check(st, c["text"], uid=user["user_id"]))
    bg(check_chat_spam(c["id"], sid, user["user_id"], c["text"]))
    return {"id": c["id"], "name": c["name"], "text": c["text"], "created_at": iso(c["created_at"])}


# ---------------- Guest boxes, security team & kicks ----------------
MAX_GUESTS = 8  # 9 live tiles incl. the host: the most a phone can decode smoothly at once


async def lk_guest_sources(st: dict, uid: str) -> list:
    """What a person may publish in a live's LiveKit room, decided only on the server.
    Host: camera + mic + screen. Guest: camera + mic (audio-only speakers: mic only); a host-muted guest loses the mic."""
    from livekit import api as lk
    T = lk.TrackSource
    if st["user_id"] == uid:
        return [T.CAMERA, T.MICROPHONE, T.SCREEN_SHARE, T.SCREEN_SHARE_AUDIO]
    g = next((g for g in st.get("guests") or [] if g["user_id"] == uid), None)
    if not g:
        return []
    src = [] if g.get("audio_only") else [T.CAMERA]
    if g.get("muted_by") != "host":
        src.append(T.MICROPHONE)
    raw_sc = st.get("screencast") or {}
    sh = (raw_sc.get("shares") or {}).get(uid) or {}
    if uid in (raw_sc.get("approved") or []) or (isinstance(sh, dict) and sh.get("active")):
        src.extend([T.SCREEN_SHARE, T.SCREEN_SHARE_AUDIO])
    return src


async def lk_sync_guest(sid: str, uid: str):
    """Push the current publish rights to the person's live connection right away (no reconnect for anyone).
    Removing rights makes LiveKit unpublish their tracks, so a kicked or muted guest can't keep sending."""
    cfg = livekit_cfg()
    if not cfg:
        return
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    if not st:
        return
    with suppress(Exception):
        from livekit import api as lk
        src = await lk_guest_sources(st, uid)
        a = lk.LiveKitAPI(cfg[2].replace("wss://", "https://"), cfg[0], cfg[1])
        try:
            await a.room.update_participant(lk.UpdateParticipantRequest(room=f"stream_{sid}", identity=uid,
                                            permission=lk.ParticipantPermission(can_subscribe=True, can_publish=bool(src), can_publish_sources=src, can_publish_data=False)))
        finally:
            await a.aclose()


class GuestModeIn(BaseModel):
    audio_only: bool = False  # join as a speaker: voice only, camera stays off


async def stream_role(st: dict, user: dict) -> str:
    uid = user["user_id"]
    if st["user_id"] == uid:
        return "host"
    host = await db.users.find_one({"user_id": st["user_id"]}, {"_id": 0, "security_ids": 1}) or {}
    if uid in (host.get("security_ids") or []) or user.get("role") == "admin":
        return "security"
    if any(g["user_id"] == uid for g in st.get("guests", [])):
        return "guest"
    return "viewer"


async def live_stream_or_404(sid: str) -> dict:
    st = await db.streams.find_one({"stream_id": sid, "is_live": True}, {"_id": 0})
    if not st:
        raise HTTPException(404, "Live stream not found")
    return st


async def mod_stream(sid: str, user: dict) -> dict:
    st = await live_stream_or_404(sid)
    if await stream_role(st, user) not in ("host", "security"):
        raise HTTPException(403, "Only the streamer or their security team can do that")
    return st


def check_not_kicked(st: dict, uid: str):
    if uid in (st.get("kicked") or []):
        raise HTTPException(403, "You were removed from this live")


@api.post("/users/{uid}/security")
async def toggle_security(uid: str, user=Depends(current_user)):
    """Streamer adds/removes someone from their security team."""
    if uid == user["user_id"] or not await can_see(user, uid):
        raise HTTPException(404, "User not found")
    on = uid not in (user.get("security_ids") or [])
    await db.users.update_one({"user_id": user["user_id"]}, {"$addToSet" if on else "$pull": {"security_ids": uid}})
    return {"security": on}


@api.post("/streams/{sid}/guests/request")
async def guest_request(sid: str, body: Optional[GuestModeIn] = None, user=Depends(adult_user)):
    body = body or GuestModeIn()
    st = await live_stream_or_404(sid)
    check_not_kicked(st, user["user_id"])
    if st["user_id"] == user["user_id"]:
        raise HTTPException(400, "You're the host")
    if len(st.get("guests", [])) >= MAX_GUESTS:
        raise HTTPException(409, "All guest boxes are full")
    if user["user_id"] in (st.get("guest_invites") or []):
        return await guest_join(sid, body, user)
    await db.streams.update_one({"stream_id": sid}, {"$addToSet": {"guest_requests": user["user_id"]}, "$set": {f"guest_modes.{user['user_id']}": "audio" if body.audio_only else "video"}})
    return {"requested": True}


class GuestPickIn(BaseModel):
    user_id: str


@api.post("/streams/{sid}/guests/invite")
async def guest_invite(sid: str, body: GuestPickIn, user=Depends(current_user)):
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can invite guests")
    target = await db.users.find_one({"user_id": body.user_id}, {"_id": 0})
    if not target or not await can_see(user, body.user_id):
        raise HTTPException(404, "User not found")
    if is_minor(target):
        raise HTTPException(403, "Users under 18 can't join guest boxes")
    if body.user_id in (st.get("guest_requests") or []):  # they already asked: accepting = joining
        return await guest_accept(sid, body, user)
    await db.streams.update_one({"stream_id": sid}, {"$addToSet": {"guest_invites": body.user_id}})
    return {"invited": True}


@api.post("/streams/{sid}/guests/accept")
async def guest_accept(sid: str, body: GuestPickIn, user=Depends(current_user)):
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can accept guests")
    if body.user_id not in (st.get("guest_requests") or []):
        raise HTTPException(404, "No request from that person")
    ao = (st.get("guest_modes") or {}).get(body.user_id) == "audio"
    r = await db.streams.update_one({"stream_id": sid, f"guests.{MAX_GUESTS - 1}": {"$exists": False}, "guests.user_id": {"$ne": body.user_id}},
                                    {"$push": {"guests": {"user_id": body.user_id, "muted": False, "audio_only": ao, "joined_at": now()}}, "$pull": {"guest_requests": body.user_id}})
    if not r.modified_count:
        raise HTTPException(409, "All guest boxes are full")
    await lk_sync_guest(sid, body.user_id)
    return {"accepted": True}


@api.post("/streams/{sid}/guests/decline")
async def guest_decline(sid: str, body: GuestPickIn, user=Depends(current_user)):
    await mod_stream(sid, user)
    await db.streams.update_one({"stream_id": sid}, {"$pull": {"guest_requests": body.user_id}})
    return {"ok": True}


@api.post("/streams/{sid}/guests/join")
async def guest_join(sid: str, body: Optional[GuestModeIn] = None, user=Depends(adult_user)):
    body = body or GuestModeIn()
    st = await live_stream_or_404(sid)
    check_not_kicked(st, user["user_id"])
    if user["user_id"] not in (st.get("guest_invites") or []):
        raise HTTPException(403, "You haven't been invited")
    r = await db.streams.update_one({"stream_id": sid, f"guests.{MAX_GUESTS - 1}": {"$exists": False}, "guests.user_id": {"$ne": user["user_id"]}},
                                    {"$push": {"guests": {"user_id": user["user_id"], "muted": False, "audio_only": body.audio_only, "joined_at": now()}},
                                     "$pull": {"guest_invites": user["user_id"], "guest_requests": user["user_id"]}})
    if not r.modified_count:
        raise HTTPException(409, "All guest boxes are full")
    await lk_sync_guest(sid, user["user_id"])
    return {"joined": True}


@api.post("/streams/{sid}/guests/leave")
async def guest_leave(sid: str, user=Depends(current_user)):
    await db.streams.update_one({"stream_id": sid}, {"$pull": {"guests": {"user_id": user["user_id"]}, "guest_invites": user["user_id"], "guest_requests": user["user_id"]}})
    await db.guest_frames.delete_one({"stream_id": sid, "user_id": user["user_id"]})
    await lk_sync_guest(sid, user["user_id"])
    return {"ok": True}


@api.post("/streams/{sid}/guests/{uid}/kick")
async def guest_kick(sid: str, uid: str, user=Depends(current_user)):
    await mod_stream(sid, user)
    if (await db.users.find_one({"user_id": uid}, {"_id": 0, "role": 1}) or {}).get("role") == "admin":
        raise HTTPException(403, "VlBΞ security can't be removed from a live")
    await db.streams.update_one({"stream_id": sid}, {"$pull": {"guests": {"user_id": uid}}})
    await db.guest_frames.delete_one({"stream_id": sid, "user_id": uid})
    await lk_sync_guest(sid, uid)  # stop their camera/mic reaching the live immediately
    return {"ok": True}


class MuteIn(BaseModel):
    muted: bool


@api.post("/streams/{sid}/guests/me/mute")
async def guest_self_mute(sid: str, body: MuteIn, user=Depends(current_user)):
    """A guest mutes/unmutes themselves — but can't unmute if the streamer (or security) muted them."""
    st = await live_stream_or_404(sid)
    g = next((g for g in st.get("guests") or [] if g["user_id"] == user["user_id"]), None)
    if not g:
        raise HTTPException(404, "You're not in a guest box")
    if not body.muted and g.get("muted_by") == "host":
        raise HTTPException(403, "The streamer muted you. Only they can unmute you.")
    await db.streams.update_one({"stream_id": sid, "guests.user_id": user["user_id"]}, {"$set": {"guests.$.muted": body.muted, "guests.$.muted_by": "self" if body.muted else None}})
    return {"muted": body.muted}


@api.post("/streams/{sid}/guests/{uid}/mute")
async def guest_mute(sid: str, uid: str, body: MuteIn, user=Depends(current_user)):
    await mod_stream(sid, user)
    if (await db.users.find_one({"user_id": uid}, {"_id": 0, "role": 1}) or {}).get("role") == "admin":
        raise HTTPException(403, "VlBΞ security can't be muted")
    r = await db.streams.update_one({"stream_id": sid, "guests.user_id": uid}, {"$set": {"guests.$.muted": body.muted, "guests.$.muted_by": "host" if body.muted else None}})
    if not r.matched_count:
        raise HTTPException(404, "That guest isn't in a box")
    await lk_sync_guest(sid, uid)  # host mute is enforced by the media server, not just the app
    return {"muted": body.muted}


@api.post("/streams/{sid}/mute-self")
async def host_self_mute(sid: str, body: MuteIn, user=Depends(current_user)):
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can do this")
    await db.streams.update_one({"stream_id": sid}, {"$set": {"host_muted": body.muted}})
    return {"muted": body.muted}


@api.post("/streams/{sid}/kick")
async def kick_viewer(sid: str, body: GuestPickIn, user=Depends(current_user)):
    st = await mod_stream(sid, user)
    if body.user_id == st["user_id"]:
        raise HTTPException(400, "You can't kick the streamer")
    if (await db.users.find_one({"user_id": body.user_id}, {"_id": 0, "role": 1}) or {}).get("role") == "admin":
        raise HTTPException(403, "VlBΞ security can't be removed from a live")
    # RΞF crew limit: a host's RΞF can moderate only their own host's live, never the opposing
    # team, the opposing host's RΞF crew, or viewers who belong only to the opposing live.
    kb = await active_battle(sid)
    if not kb:
        kb = await db.battles.find_one({"stream_ids": sid, "status": "ended", "ended_at": {"$gte": now() - timedelta(seconds=BATTLE_RESULT_SECS)}}, {"_id": 0, "stream_ids": 1, "challenger_id": 1, "target_id": 1})
    if kb and user["user_id"] != st["user_id"] and user.get("role") != "admin":
        other_sid = kb["stream_ids"][1] if kb["stream_ids"][0] == sid else kb["stream_ids"][0]
        ost = await db.streams.find_one({"stream_id": other_sid}, {"_id": 0, "user_id": 1, "guests": 1}) or {}
        other_host = await db.users.find_one({"user_id": ost.get("user_id")}, {"_id": 0, "security_ids": 1}) or {}
        other_ids = set(team_ids(ost) if ost else []) | set(other_host.get("security_ids") or []) | {kb["challenger_id"], kb["target_id"]}
        watching_here = await db.stream_viewers.find_one({"stream_id": sid, "user_id": body.user_id}, {"_id": 1})
        watching_other = await db.stream_viewers.find_one({"stream_id": other_sid, "user_id": body.user_id}, {"_id": 1})
        if body.user_id in other_ids or (watching_other and not watching_here):
            raise HTTPException(403, "RΞF crew can only moderate their own host's live")
    host = await db.users.find_one({"user_id": st["user_id"]}, {"_id": 0, "security_ids": 1}) or {}
    if st["user_id"] != user["user_id"] and body.user_id in (host.get("security_ids") or []) and user.get("role") != "admin":
        raise HTTPException(403, "Only the streamer can kick security")
    await db.streams.update_one({"stream_id": sid}, {"$addToSet": {"kicked": body.user_id},
                                                    "$pull": {"guests": {"user_id": body.user_id}, "guest_requests": body.user_id, "guest_invites": body.user_id}})
    await db.guest_frames.delete_one({"stream_id": sid, "user_id": body.user_id})
    # Remove them from the media room right away (camera/mic stop instantly); check_not_kicked blocks a new token.
    if livekit_cfg():
        with suppress(Exception):
            from livekit import api as lk
            cfg = livekit_cfg()
            a = lk.LiveKitAPI(cfg[2].replace("wss://", "https://"), cfg[0], cfg[1])
            try:
                await a.room.remove_participant(lk.RoomParticipantIdentity(room=f"stream_{sid}", identity=body.user_id))
            finally:
                await a.aclose()
    return {"kicked": True}


@api.post("/streams/{sid}/guest-frame")
async def push_guest_frame(sid: str, file: UploadFile = File(...), user=Depends(current_user)):
    st = await live_stream_or_404(sid)
    if not any(g["user_id"] == user["user_id"] for g in st.get("guests", [])):
        raise HTTPException(403, "You're not in a guest box")
    data = await bounded_upload(file, 300 * 1024, "Frame too large")
    from bson.binary import Binary
    r = await db.guest_frames.find_one_and_update({"stream_id": sid, "user_id": user["user_id"]},
                                                  {"$set": {"data": Binary(data), "updated_at": now()}, "$inc": {"seq": 1}},
                                                  upsert=True, return_document=True, projection={"seq": 1, "_id": 0})
    return {"seq": r["seq"]}


@api.get("/streams/{sid}/guest-frame/{uid}")
async def get_guest_frame(sid: str, uid: str, token: Optional[str] = None, authorization: Annotated[Optional[str], Header()] = None):
    viewer = await resolve_media_token(token, authorization)
    if not viewer:
        raise HTTPException(401, "Not authenticated")
    await frame_access(sid, viewer)
    f = await db.guest_frames.find_one({"stream_id": sid, "user_id": uid}, {"_id": 0})
    if not f:
        raise HTTPException(404, "No video yet")
    return Response(content=bytes(f["data"]), media_type="image/jpeg", headers={"Cache-Control": "no-store"})


async def frame_access(sid: str, viewer: dict):
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0, "user_id": 1, "kicked": 1})
    if not st or not await can_see(viewer, st["user_id"]):
        raise HTTPException(404, "Stream not found")
    check_not_kicked(st, viewer["user_id"])


async def guest_state(s: dict, user: dict, role: str) -> dict:
    gids = [g["user_id"] for g in s.get("guests", [])]
    req = (s.get("guest_requests") or []) if role in ("host", "security") else []
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": gids + req}}, {"_id": 0, "user_id": 1, "name": 1, "username": 1, "avatar": 1})}
    seqs = {f["user_id"]: f.get("seq", 0) async for f in db.guest_frames.find({"stream_id": s["stream_id"]}, {"_id": 0, "user_id": 1, "seq": 1})}
    card = lambda i: {"user_id": i, "name": us.get(i, {}).get("name", ""), "username": us.get(i, {}).get("username", ""), "avatar": us.get(i, {}).get("avatar")}  # noqa: E731
    return {"guests": [{**card(g["user_id"]), "muted": g.get("muted", False), "muted_by": g.get("muted_by"), "audio_only": bool(g.get("audio_only")), "frame_seq": seqs.get(g["user_id"], 0)} for g in s.get("guests", []) if g["user_id"] in us],
            "guest_requests": [{**card(i), "mode": (s.get("guest_modes") or {}).get(i, "video")} for i in req if i in us], "my_role": role,
            "invited": user["user_id"] in (s.get("guest_invites") or []), "requested": user["user_id"] in (s.get("guest_requests") or [])}


# ---------------- Live video frames (camera snapshots) ----------------
class ConvertIn(BaseModel):
    to: str  # coins | boost


@api.post("/wallet/convert-admin-gifts")
async def convert_admin_gifts(body: ConvertIn, user=Depends(adult_user)):
    """Admin gift coins -> spendable coins (to gift other streamers) or a faster cash-out review."""
    amt = int(user.get("admin_gift_coins") or 0)
    if amt <= 0:
        raise HTTPException(400, "You have no admin gift coins")
    if body.to not in ("coins", "boost"):
        raise HTTPException(400, "Pick coins or a faster cash-out")
    r = await db.users.update_one({"user_id": user["user_id"], "admin_gift_coins": amt}, {"$set": {"admin_gift_coins": 0},
                                  **({"$inc": {"coins": amt}} if body.to == "coins" else {"$set": {"admin_gift_coins": 0, "cashout_boost": True}})})
    if not r.modified_count:
        raise HTTPException(409, "Try again")
    await ledger(user["user_id"], "admin_gift_convert", amt if body.to == "coins" else 0, new_id("cnv"), {"to": body.to})
    if body.to == "boost":
        await db.payouts.update_many({"user_id": user["user_id"], "status": "pending"}, {"$set": {"priority": True}})
    return {"ok": True, "to": body.to, "amount": amt}


@api.post("/streams/{sid}/clip")
async def clip_live(sid: str, user=Depends(current_user)):
    """Viewer clips the next ~15 seconds of a live; it posts straight to the streamer's Saved Lives, credited to the viewer."""
    st = await live_stream_or_404(sid)
    if not await can_see(user, st["user_id"]):
        raise HTTPException(404, "Live stream not found")
    check_not_kicked(st, user["user_id"])
    if st["user_id"] == user["user_id"]:
        raise HTTPException(400, "Viewers make clips. Save your whole live when you end it.")
    if await db.clip_jobs.find_one({"stream_id": sid, "user_id": user["user_id"], "done": {"$ne": True}, "created_at": {"$gte": now() - timedelta(minutes=6)}}):
        raise HTTPException(429, "You're already clipping. Wait a few seconds.")
    job = new_id("clip")
    await db.clip_jobs.insert_one({"job_id": job, "stream_id": sid, "user_id": user["user_id"], "created_at": now()})
    bg(record_clip(st, user, job))
    return {"clipping": True, "job_id": job}


@api.post("/streams/{sid}/clip/stop")
async def stop_clip(sid: str, user=Depends(current_user)):
    """Viewer taps the clip button again: stop recording now and post what was captured."""
    r = await db.clip_jobs.update_one({"stream_id": sid, "user_id": user["user_id"], "done": {"$ne": True}, "stop": {"$ne": True}},
                                      {"$set": {"stop": True, "stopped_at": now()}})
    if not r.matched_count:  # the live may have ended (or hit the 5-minute cap) — the clip is still ready to edit
        j = await db.clip_jobs.find_one({"stream_id": sid, "user_id": user["user_id"], "posted": {"$ne": True}, "created_at": {"$gte": now() - timedelta(minutes=10)}},
                                        {"_id": 0, "job_id": 1}, sort=[("created_at", -1)])
        if not j:
            raise HTTPException(404, "You're not clipping right now")
        return {"stopped": True, "job_id": j["job_id"]}
    return {"stopped": True}


AUTO_CLIPPER = {"user_id": "vybe_auto", "name": "VlBΞ Auto-clip", "username": "VlBΞ Auto-clip"}
HYPE_WORDS = {
    "laughter": re.compile(r"(lo+l|lmf?ao|ha(ha)+|he(he)+|😂|🤣|💀|dead|crying)", re.I),
    "screaming": re.compile(r"(a{3,}h*|ah{3,}|scream|😱|🙀|no+o+|wha+t+)", re.I),
    "excitement": re.compile(r"(let'?s go+|w+o+w+|omg+|insane|clutch|🔥|🎉|gg|poggers|pog|hype|yes{3,})", re.I),
    "drama": re.compile(r"(drama|beef|tea|☕|exposed|fight|wtf|bruh|😳|🍿)", re.I),
}
_hype: dict = defaultdict(deque)
_hype_last_clip: dict = {}


async def hype_check(st: dict, text: str = "", gift: bool = False, uid: Optional[str] = None):
    """Auto-clips a live when chat + gifts suddenly spike with laughter, screaming, excitement or drama."""
    sid = st["stream_id"]
    t = time.time()
    hits = [k for k, rx in HYPE_WORDS.items() if text and rx.search(text)]
    q = _hype[sid]
    q.append((t, 3 if gift else 1 + 2 * bool(hits), hits[0] if hits else ("excitement" if gift else None), uid))
    while q and t - q[0][0] > 15:
        q.popleft()
    score = sum(w for _, w, _, _ in q)
    if len(_hype) > 500:
        _hype.clear()
    if score < 14 or len({u for *_, u in q if u}) < 2 or t - _hype_last_clip.get(sid, 0) < 180:
        return
    _hype_last_clip[sid] = t
    kinds = [k for _, _, k, _ in q if k]
    reason = max(set(kinds), key=kinds.count) if kinds else "excitement"
    q.clear()
    if await db.clip_jobs.find_one({"stream_id": sid, "user_id": "vybe_auto", "done": {"$ne": True}}):
        return
    job = new_id("clip")
    await db.clip_jobs.insert_one({"job_id": job, "stream_id": sid, "user_id": "vybe_auto", "reason": reason, "created_at": now()})
    bg(record_clip(st, {**AUTO_CLIPPER, "reason": reason}, job))


async def record_clip(st: dict, viewer: dict, job: str):
    try:
        await _record_clip(st, viewer, job)
    finally:
        await db.clip_jobs.update_one({"job_id": job}, {"$set": {"done": True, "done_at": now()}})


VIEWER_CLIP_MAX = 300  # a viewer's clip has no timer; it runs until they tap again (safety cap: 5 minutes)


async def _record_clip(st: dict, viewer: dict, job: str):
    start = await db.stream_frames.find_one({"stream_id": st["stream_id"]}, {"_id": 0, "seq": 1})
    frames, stamps, last_seq = [], [], (start or {}).get("seq")  # only frames newer than the moment the clip started
    auto = viewer["user_id"] == "vybe_auto"
    uploads = []

    async def _up(path: str, data: bytes) -> Optional[str]:
        try:
            await run_in_threadpool(put_object, path, data, "image/jpeg")
            await db.files.insert_one({"storage_path": path, "owner_id": st["user_id"], "content_type": "image/jpeg", "created_at": now(), "is_deleted": False})
            return path
        except Exception:
            return None
    for i in range(15 if auto else VIEWER_CLIP_MAX):
        t0 = time.time()
        if i and await db.clip_jobs.find_one({"job_id": job, "stop": True}, {"_id": 1}):
            break  # viewer stopped the clip early
        cur = await db.streams.find_one({"stream_id": st["stream_id"]}, {"_id": 0, "is_live": 1, "paused": 1})
        if not cur or not cur.get("is_live"):
            break
        f = None if cur.get("paused") else await db.stream_frames.find_one({"stream_id": st["stream_id"]}, {"_id": 0})  # never clip a paused (moderated) live
        if f and f.get("seq") != last_seq and f.get("data"):
            last_seq = f["seq"]
            # upload in the background so the clip keeps a steady 1 frame per second
            uploads.append(asyncio.create_task(_up(f"{APP_NAME}/clips/{st['stream_id']}/{new_id('f')}.jpg", bytes(f["data"]))))
            stamps.append(now())
        await asyncio.sleep(max(0.0, 1 - (time.time() - t0)))
    done = await asyncio.gather(*uploads)
    keep = [k for k, pth in enumerate(done) if pth]
    frames, stamps = [done[k] for k in keep], [stamps[k] for k in keep]
    if not auto:  # viewer picks which part to post (or VlBΞ's highlights) in the clip editor
        await db.clip_jobs.update_one({"job_id": job}, {"$set": {"status": "ready", "frames": frames, "stamps": stamps,
                                                                 "highlights": await clip_highlights(st["stream_id"], stamps)}})
        return
    if not frames:
        return
    host = await db.users.find_one({"user_id": st["user_id"]}, {"_id": 0})
    if not host:
        return
    by = {"user_id": viewer["user_id"], "username": viewer.get("username") or viewer["name"], "auto": viewer["user_id"] == "vybe_auto", "reason": viewer.get("reason")}
    live = {"stream_id": st["stream_id"], "title": st.get("title", ""), "category": st.get("category"), "clip": True, "frames": frames, "clipped_by": by,
            "minutes": 0, "peak_viewers": st.get("viewer_count", 0), "likes": st.get("likes", 0), "gift_total": 0}
    cap = f"Auto-clip ({viewer['reason']}) from \"{st.get('title', 'my live')}\"" if by["auto"] else f"Clip from \"{st.get('title', 'my live')}\""
    await insert_post(host, frames[0], cap, "image", None, {"kind": "live", "live": live})


async def clip_highlights(sid: str, stamps: list) -> list:
    """VlBΞ's best moments: the seconds where chat + gifts spiked most (laughs, screams, hype words count extra)."""
    if not stamps:
        return []
    lo, hi = stamps[0] - timedelta(seconds=2), stamps[-1] + timedelta(seconds=2)
    score = [0.0] * len(stamps)
    evs = [(c["created_at"], 1 + 2 * any(rx.search(c.get("text", "")) for rx in HYPE_WORDS.values()))
           async for c in db.stream_chat.find({"stream_id": sid, "created_at": {"$gte": lo, "$lte": hi}, "kind": {"$ne": "join"}}, {"_id": 0, "created_at": 1, "text": 1})]
    evs += [(g["created_at"], 3) async for g in db.stream_gifts.find({"stream_id": sid, "created_at": {"$gte": lo, "$lte": hi}}, {"_id": 0, "created_at": 1})]
    for t, w in evs:
        i = min(range(len(stamps)), key=lambda k: abs((_aware(stamps[k]) - _aware(t)).total_seconds()))
        score[i] += w
    out, used = [], set()
    for i in sorted(range(len(score)), key=lambda k: -score[k]):
        if score[i] <= 0 or len(out) == 3 or i in used:
            continue
        a, b = max(0, i - 5), min(len(stamps) - 1, i + 4)
        used.update(range(a, b + 1))
        out.append({"start": a, "end": b, "label": f"Big moment #{len(out) + 1}", "score": score[i]})
    if not out:
        out.append({"start": max(0, len(stamps) - 10), "end": len(stamps) - 1, "label": "Latest moment", "score": 0})
    return sorted(out, key=lambda h: h["start"])


@api.get("/streams/{sid}/clip/{job}")
async def get_clip_draft(sid: str, job: str, user=Depends(current_user)):
    j = await db.clip_jobs.find_one({"job_id": job, "stream_id": sid, "user_id": user["user_id"]}, {"_id": 0})
    if not j:
        raise HTTPException(404, "Clip not found")
    return {"status": j.get("status", "recording"), "frames": j.get("frames", []), "highlights": j.get("highlights", []), "posted": bool(j.get("posted"))}


class ClipPostIn(BaseModel):
    start: int
    end: int


@api.post("/streams/{sid}/clip/{job}/post")
async def post_clip(sid: str, job: str, body: ClipPostIn, user=Depends(current_user)):
    """Viewer posts the part of their clip they chose to the streamer's Saved Lives."""
    j = await db.clip_jobs.find_one({"job_id": job, "stream_id": sid, "user_id": user["user_id"]}, {"_id": 0})
    if not j or j.get("status") != "ready":
        raise HTTPException(404, "Clip isn't ready yet")
    if j.get("posted"):
        raise HTTPException(409, "You already posted this clip")
    fr = j.get("frames") or []
    if not fr or not 0 <= body.start <= body.end < len(fr):
        raise HTTPException(400, "Pick where the clip starts and ends")
    if body.end - body.start + 1 > 120:
        raise HTTPException(400, "Clips can be up to 2 minutes — pick a shorter part")
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    host = await db.users.find_one({"user_id": (st or {}).get("user_id")}, {"_id": 0})
    if not st or not host:
        raise HTTPException(404, "Live not found")
    check_not_kicked(st, user["user_id"])
    r = await db.clip_jobs.update_one({"job_id": job, "posted": {"$ne": True}}, {"$set": {"posted": True}})
    if not r.modified_count:
        raise HTTPException(409, "You already posted this clip")
    frames = fr[body.start: body.end + 1]
    by = {"user_id": user["user_id"], "username": user.get("username") or user["name"], "auto": False}
    live = {"stream_id": sid, "title": st.get("title", ""), "category": st.get("category"), "clip": True, "frames": frames, "clipped_by": by,
            "minutes": 0, "peak_viewers": st.get("viewer_count", 0), "likes": st.get("likes", 0), "gift_total": 0}
    p = await insert_post(host, frames[0], f"Clip from \"{st.get('title', 'my live')}\"", "image", None, {"kind": "live", "live": live})
    return {"posted": True, "post_id": (p or {}).get("post_id")}


class NameColorsIn(BaseModel):
    name_color: Optional[str] = None
    handle_color: Optional[str] = None
    handle_glow: Optional[bool] = None  # neon glow in the @username colour


@api.put("/me/name-colors")
async def set_name_colors(body: NameColorsIn, user=Depends(current_user)):
    """Edit profile: change name and @username colours without touching the rest of the page style."""
    upd = {}
    for k, v in body.model_dump().items():
        if v is None:
            continue
        if k == "handle_glow":
            upd["style.handle_glow"] = True if v else None
            continue
        if v and not re.match(r"^#[0-9a-fA-F]{6}$", v):
            raise HTTPException(400, "Pick a color from the wheel")
        upd[f"style.{k}"] = v or None
    if upd:
        await db.users.update_one({"user_id": user["user_id"], "style": {"$not": {"$type": "object"}}}, {"$set": {"style": {}}})
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {k: (v.upper() if isinstance(v, str) and v else v) for k, v in upd.items()}})
    return {"ok": True}


# ---------------- Green screen: wallpaper replaces the room behind the streamer ----------------
# The segmentation model is loaded lazily on first use and released after an idle period under
# resource pressure, so lives without green screen do not pay its memory cost.
_seg_session = None
_seg_lock = threading.Lock()
_seg_last_used = 0.0


def _segmenter():
    global _seg_session, _seg_last_used
    if _seg_session is None:
        with _seg_lock:
            if _seg_session is None:
                from rembg import new_session
                _seg_session = new_session("u2net_human_seg")
    _seg_last_used = time.time()
    return _seg_session


def _release_idle_segmenter(max_idle_sec: float = 300.0) -> bool:
    global _seg_session
    with _seg_lock:
        if _seg_session is None or (time.time() - _seg_last_used) < max_idle_sec:
            return False
        _seg_session = None
    gc.collect()
    return True


def green_screen(frame: bytes, wallpaper: bytes) -> bytes:
    """Cut the person out of the camera frame and place them over the wallpaper."""
    from PIL import Image, ImageFilter
    from rembg import remove
    fg = Image.open(io.BytesIO(frame)).convert("RGB")
    small = fg.copy()
    small.thumbnail((320, 320))
    mask = remove(small, session=_segmenter(), only_mask=True).convert("L").resize(fg.size).filter(ImageFilter.GaussianBlur(1.5))
    bg = Image.open(io.BytesIO(wallpaper)).convert("RGB")
    w, h = fg.size  # cover-crop the wallpaper to the frame
    sc = max(w / bg.width, h / bg.height)
    bg = bg.resize((max(w, round(bg.width * sc)), max(h, round(bg.height * sc))))
    l, t = (bg.width - w) // 2, (bg.height - h) // 2
    bg = bg.crop((l, t, l + w, t + h))
    out = io.BytesIO()
    Image.composite(fg, bg, mask).save(out, "JPEG", quality=70)
    return out.getvalue()


async def wallpaper_bytes(path: str) -> Optional[bytes]:
    hit = _wp_cache.get(path)
    if hit:
        return hit
    try:
        data, _ = await run_in_threadpool(get_object, path)
    except Exception:
        return None
    _wp_cache.put(path, data, len(data))
    return data


@api.post("/streams/{sid}/frame")
async def push_frame(sid: str, file: UploadFile = File(...), user=Depends(current_user)):
    s = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True}, {"_id": 0, "stream_id": 1, "wallpaper": 1})
    if not s:
        raise HTTPException(404, "Live stream not found")
    data = await bounded_upload(file, 400 * 1024, "Frame too large")
    await db.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": now()}})
    await db.streams.update_one({"stream_id": sid, "paused_reason": {"$nin": ["minor_detected", "nudity_warning"]}}, {"$set": {"paused": False, "paused_reason": None}})
    t = now().timestamp()
    if t - _last_scan.get(sid, 0) >= 5:
        _last_scan[sid] = t
        asyncio.create_task(scan_frame(sid, data))
    if s.get("wallpaper"):
        # Green screen runs in the background so the upload returns at once. If the last frame is still
        # being processed this one is skipped (viewers always get the newest frame, ~1-2 per second).
        if sid in _gs_busy:
            return {"seq": None, "skipped": True}
        _gs_busy.add(sid)
        asyncio.create_task(_green_frame(sid, data, s["wallpaper"], file.content_type))
        return {"seq": None, "processing": True}
    return {"seq": await store_frame(sid, data, file.content_type, False)}


_gs_busy: set = set()


async def store_frame(sid: str, data: bytes, ctype: Optional[str], gs: bool) -> int:
    from bson.binary import Binary
    r = await db.stream_frames.find_one_and_update(
        {"stream_id": sid}, {"$set": {"data": Binary(data), "green_screen": gs, "content_type": ctype or "image/jpeg", "updated_at": now()}, "$inc": {"seq": 1}},
        upsert=True, return_document=True, projection={"seq": 1, "_id": 0})
    await db.streams.update_one({"stream_id": sid}, {"$set": {"frame_seq": r["seq"]}})
    t = time.time()
    if t - _replay_last.get(sid, 0) >= 3:  # keep a frame every 3s so the recap can be replayed by everyone
        _replay_last[sid] = t
        asyncio.create_task(_save_replay_frame(sid, data))
    return r["seq"]


_replay_last: dict = {}


async def drop_recent_replay(sid: str):
    """Moderation paused the live: remove the replay frames from the seconds before it was flagged."""
    for _ in range(3):
        await db.streams.update_one({"stream_id": sid, "replay_count": {"$gt": 0}}, {"$pop": {"replay_frames": 1}, "$inc": {"replay_count": -1}})


async def _save_replay_frame(sid: str, data: bytes):
    st = await db.streams.find_one({"stream_id": sid}, {"_id": 0, "user_id": 1, "replay_count": 1, "paused": 1})
    if not st or st.get("paused") or (st.get("replay_count") or 0) >= 600:  # never keep frames from a paused (moderated) live
        return
    path = f"{APP_NAME}/replays/{sid}/{new_id('f')}.jpg"
    with suppress(Exception):
        await run_in_threadpool(put_object, path, data, "image/jpeg")
        await db.files.insert_one({"storage_path": path, "owner_id": st["user_id"], "content_type": "image/jpeg", "created_at": now(), "is_deleted": False})
        await db.streams.update_one({"stream_id": sid}, {"$push": {"replay_frames": path}, "$inc": {"replay_count": 1}})


async def _green_frame(sid: str, data: bytes, wallpaper: str, ctype: Optional[str]):
    try:
        shown, gs = data, False
        wp = await wallpaper_bytes(wallpaper)
        if wp:
            try:
                shown, gs = await run_in_threadpool(green_screen, data, wp), True
            except Exception as e:
                logger.warning("green screen failed: %s", e)
        await store_frame(sid, shown, "image/jpeg" if gs else ctype, gs)
    finally:
        _gs_busy.discard(sid)


@api.get("/streams/{sid}/frame-seq")
async def frame_seq(sid: str, user=Depends(current_user)):
    """Tiny, fast poll so viewers fetch each new camera frame as soon as it lands."""
    s = await db.streams.find_one({"stream_id": sid}, {"_id": 0, "frame_seq": 1, "is_live": 1})
    if not s:
        raise HTTPException(404, "Live stream not found")
    await frame_access(sid, user)
    return {"seq": s.get("frame_seq", 0), "is_live": s.get("is_live", False)}


@api.get("/streams/{sid}/frame")
async def get_frame(sid: str, token: Optional[str] = None, authorization: Annotated[Optional[str], Header()] = None):
    viewer = await resolve_media_token(token, authorization)
    if not viewer:
        raise HTTPException(401, "Not authenticated")
    await frame_access(sid, viewer)
    if await db.streams.find_one({"stream_id": sid, "paused": True}, {"_id": 1}):
        raise HTTPException(423, "Stream paused")
    f = await db.stream_frames.find_one({"stream_id": sid}, {"_id": 0})
    if not f:
        raise HTTPException(404, "No video yet")
    return Response(content=bytes(f["data"]), media_type=f.get("content_type", "image/jpeg"), headers={"Cache-Control": "no-store"})


# ---------------- Coins, gifts & payments ----------------
import stripe
logging.getLogger("stripe").setLevel(logging.WARNING)
STRIPE_API_VERSION = "2025-03-31.basil"  # minimum version supporting Managed Payments  # never log request details from the Stripe client
from collections import defaultdict, deque

GIFTS = [
    {"id": "rose", "name": "Rose", "icon": "rose", "coins": 1, "tier": 1, "color": "#E11D48", "color2": "#FB7185", "anim": "rain"},
    {"id": "heart", "name": "Big Love", "icon": "heart", "coins": 5, "tier": 1, "color": "#DB2777", "color2": "#F9A8D4", "anim": "hearts"},
    {"id": "fire", "name": "On Fire", "icon": "flame", "coins": 10, "tier": 1, "color": "#EA580C", "color2": "#FDE047", "anim": "flames"},
    {"id": "balloons", "name": "Balloons", "icon": "balloon", "coins": 25, "tier": 1, "color": "#2563EB", "color2": "#F472B6", "anim": "float"},
    {"id": "star", "name": "Superstar", "icon": "star", "coins": 50, "tier": 2, "color": "#CA8A04", "color2": "#FEF08A", "anim": "burst"},
    {"id": "diamond", "name": "Diamond", "icon": "diamond", "coins": 100, "tier": 2, "color": "#0891B2", "color2": "#A5F3FC", "anim": "spin"},
    {"id": "music", "name": "Encore", "icon": "musical-notes", "coins": 250, "tier": 2, "color": "#7C3AED", "color2": "#22D3EE", "anim": "notes"},
    {"id": "rocket", "name": "Rocket", "icon": "rocket", "coins": 500, "tier": 3, "color": "#6D28D9", "color2": "#F472B6", "anim": "rise"},
    {"id": "trophy", "name": "Champion", "icon": "trophy", "coins": 1000, "tier": 3, "color": "#D97706", "color2": "#FDE68A", "anim": "spin"},
    {"id": "supercar", "name": "Supercar", "icon": "car-sport", "coins": 2500, "tier": 3, "color": "#DC2626", "color2": "#FCA5A5", "anim": "drive"},
    {"id": "yacht", "name": "Yacht", "icon": "boat", "coins": 5000, "tier": 3, "color": "#0369A1", "color2": "#7DD3FC", "anim": "sail"},
    {"id": "galaxy", "name": "Galaxy", "icon": "planet", "coins": 10000, "tier": 3, "color": "#4338CA", "color2": "#C084FC", "anim": "orbit"},
    {"id": "universe", "name": "Universe", "icon": "infinite", "coins": 25000, "tier": 3, "color": "#0F172A", "color2": "#F0ABFC", "anim": "orbit"},
    {"id": "world", "name": "World Tour", "icon": "earth", "coins": 50000, "tier": 3, "color": "#047857", "color2": "#FDE047", "anim": "spin"},
]
# VlBΞ Cinematic Gift Engine: seven rarities by price. Studio gifts (admin-made, with uploaded cinematic overlay
# video / sound) join the catalog once published.
RARITIES = [(0, "common"), (10, "rare"), (50, "epic"), (250, "legendary"), (1000, "mythical"), (5000, "celestial"), (10000, "primordial")]


def rarity_of(coins: int) -> str:
    return [r for c, r in RARITIES if coins >= c][-1]


for _g in GIFTS:
    _g.setdefault("rarity", rarity_of(_g["coins"]))
GIFT_MAP = {g["id"]: g for g in GIFTS}
STUDIO_FIELDS = ("name", "coins", "rarity", "icon", "color", "color2", "anim", "video_path", "sound_path", "duration", "volume", "season", "published", "min_quality")


async def all_gifts(include_drafts: bool = False) -> list:
    q = {} if include_drafts else {"published": True}
    studio = await db.studio_gifts.find(q, {"_id": 0}).sort("coins", 1).to_list(200)
    out = sorted(GIFTS + [{**g, "tier": 3 if g["coins"] >= 500 else 2 if g["coins"] >= 50 else 1, "studio": True} for g in studio], key=lambda g: g["coins"])
    # published AI / uploaded media replaces each gift's look and sound (price and id never change)
    assets = {a["gift_id"]: a for a in await db.gift_assets.find({"published": True}, {"_id": 0, "draft": 0}).to_list(500)}
    return [{**g, **{k: a[k] for k in ("video_path", "video_audio", "sound_path", "cues", "volume") if a.get(k) is not None}, "asset_version": a.get("version")}
            if (a := assets.get(g["id"])) else g for g in out]


async def find_gift(gid: str) -> Optional[dict]:
    return GIFT_MAP.get(gid) or next((g for g in await all_gifts() if g["id"] == gid), None)
PACKS = [
    {"id": "coins_100", "coins": 100, "bonus": 0, "usd": 0.99},
    {"id": "coins_550", "coins": 500, "bonus": 50, "usd": 4.99},
    {"id": "coins_1200", "coins": 1000, "bonus": 200, "usd": 9.99},
    {"id": "coins_6500", "coins": 5000, "bonus": 1500, "usd": 49.99},
]
PACK_MAP = {p["id"]: p for p in PACKS}
WELCOME_COINS = 50
DIAMOND_USD = 0.005
PLATFORM_FEE = 0.10          # 10% of streamer cash-outs goes to the VlBΞ admin wallet          # creator earns 1 diamond per coin gifted, worth $0.005 (50% share)
MIN_PAYOUT_DIAMONDS = 10000  # $50
DAILY_PURCHASE_LIMIT_USD = 500
TERMS = ("All sales are final. Coins are a digital item for use inside VlBΞ only, have no cash value, "
         "and are non-refundable and non-transferable once purchased. Gifts sent are final and cannot be reversed. "
         "By buying you confirm you are the authorized holder of the payment method and agree not to dispute this charge. "
         "Accounts involved in fraud, chargebacks or abuse may be suspended and their coins and earnings forfeited.")
_gift_rate = SlidingWindowLimiter(5, 20000)


def level_for(gifted: int) -> int:
    return int((max(gifted, 0) / 10) ** 0.5) + 1


def streamer_level(diamonds: int) -> int:
    return int((max(diamonds, 0) / 20) ** 0.5) + 1


BADGES = [  # (id, name, icon, required streamer level, color)
    ("first_live", "First Live", "radio", 1, "#EF4444"),
    ("rising_star", "Rising Star", "star", 2, "#EAB308"),
    ("crowd_pleaser", "Crowd Pleaser", "people", 4, "#22C55E"),
    ("gift_magnet", "Gift Magnet", "magnet", 6, "#EC4899"),
    ("trendsetter", "Trendsetter", "trending-up", 8, "#06B6D4"),
    ("icon", "VlBΞ Icon", "diamond", 12, "#8B5CF6"),
    ("legend", "Legend", "trophy", 20, "#F59E0B"),
]
FILTER_LEVELS = {"none": 1, "glow": 1, "porcelain": 1, "golden": 1, "softfocus": 2, "bubblegum": 1, "vhs": 2, "neon": 3,
                 "vapor": 4, "dream": 5, "aurora": 6, "sparkle": 8, "prism": 12}


async def streamer_info(u: dict) -> dict:
    d = u.get("diamonds_earned", 0)
    lvl = streamer_level(d)
    streamed = await db.streams.count_documents({"user_id": u["user_id"]}) > 0
    nxt = (lvl ** 2) * 20
    streak = await schedule_streak(u["user_id"])
    return {"streamer_level": lvl, "diamonds_earned": d, "next_level_at": nxt, "schedule_streak": streak,
            "badges": [{"id": b[0], "name": b[1], "icon": b[2], "level": b[3], "color": b[4],
                        "earned": (streamed and lvl >= b[3]) if b[0] == "first_live" else lvl >= b[3]} for b in BADGES]
            + [{"id": "on_schedule", "name": f"Streak ×{streak}" if streak >= STREAK_WEEKS else "On Schedule",
                "icon": "calendar", "level": 0, "color": "#0EA5E9", "earned": streak >= STREAK_WEEKS}]}


STREAK_WEEKS = 3  # weeks in a row going live on schedule to earn the badge


async def schedule_streak(uid: str) -> int:
    """Consecutive weeks (ending this week or last week) with at least one live started on schedule."""
    rows = await db.scheduled_lives.find({"user_id": uid, "status": "started", "started_at": {"$gte": now() - timedelta(weeks=60)}},
                                         {"_id": 0, "started_at": 1}).to_list(500)
    weeks = {_aware(r["started_at"]).isocalendar()[:2] for r in rows}
    shields = {tuple(x["week"]) async for x in db.streak_shields.find({"user_id": uid}, {"_id": 0, "week": 1})}
    cur = now()
    if cur.isocalendar()[:2] not in weeks:
        cur -= timedelta(weeks=1)  # this week isn't over yet: the streak can still continue
    n = 0
    while cur.isocalendar()[:2] in weeks or (n == 0 and cur.isocalendar()[:2] in shields and (cur - timedelta(weeks=1)).isocalendar()[:2] in weeks) \
            or (n > 0 and cur.isocalendar()[:2] in shields):
        if cur.isocalendar()[:2] in weeks:
            n += 1  # a shielded week keeps the streak alive but doesn't add to it
        cur -= timedelta(weeks=1)
    return n


SHIELD_COST = 200  # coins


async def shield_state(uid: str) -> dict:
    """A streak is at risk when last week had no on-schedule live but the week before did (and it isn't shielded yet)."""
    rows = await db.scheduled_lives.find({"user_id": uid, "status": "started", "started_at": {"$gte": now() - timedelta(weeks=60)}}, {"_id": 0, "started_at": 1}).to_list(500)
    weeks = {_aware(r["started_at"]).isocalendar()[:2] for r in rows}
    last, before = (now() - timedelta(weeks=1)).isocalendar()[:2], (now() - timedelta(weeks=2)).isocalendar()[:2]
    shielded = bool(await db.streak_shields.find_one({"user_id": uid, "week": list(last)}, {"_id": 1}))
    recent = await db.streak_shields.find_one({"user_id": uid, "created_at": {"$gte": now() - timedelta(weeks=8)}}, {"_id": 1})
    at_risk = last not in weeks and before in weeks and not shielded
    saved = 0
    cur = now() - timedelta(weeks=2)
    while cur.isocalendar()[:2] in weeks:
        saved += 1
        cur -= timedelta(weeks=1)
    return {"at_risk": at_risk, "saved_streak": saved if at_risk else 0, "shielded_last_week": shielded, "can_shield": at_risk and not recent, "cost": SHIELD_COST,
            "cooldown": bool(recent) and at_risk, "week": list(last)}


@api.post("/me/streak-shield")
async def buy_streak_shield(user=Depends(current_user)):
    """Spend coins to protect the streak for one missed week (one shield every 8 weeks)."""
    st = await shield_state(user["user_id"])
    if not st["at_risk"]:
        raise HTTPException(400, "Your streak isn't at risk right now")
    if not st["can_shield"]:
        raise HTTPException(400, "You can only use one streak shield every 8 weeks")
    r = await db.users.update_one({"user_id": user["user_id"], "coins": {"$gte": SHIELD_COST}}, {"$inc": {"coins": -SHIELD_COST}})
    if not r.modified_count:
        raise HTTPException(400, f"You need {SHIELD_COST} coins for a streak shield")
    try:
        await db.streak_shields.insert_one({"user_id": user["user_id"], "week": st["week"], "created_at": now()})
    except DuplicateKeyError:
        await db.users.update_one({"user_id": user["user_id"]}, {"$inc": {"coins": SHIELD_COST}})
        raise HTTPException(409, "Already shielded")
    await ledger(user["user_id"], "streak_shield", -SHIELD_COST, f"shield_{st['week'][0]}_{st['week'][1]}")
    return {"ok": True, "streak": await schedule_streak(user["user_id"])}


class FilterIn(BaseModel):
    filter_id: str


@api.post("/streams/{sid}/filter")
async def set_filter(sid: str, body: FilterIn, user=Depends(current_user)):
    need = FILTER_LEVELS.get(body.filter_id)
    if need is None:
        raise HTTPException(400, "Unknown filter")
    if streamer_level(user.get("diamonds_earned", 0)) < need:
        raise HTTPException(403, f"Unlocks at streamer level {need}")
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"]}, {"$set": {"filter": body.filter_id}})
    if not r.matched_count:
        raise HTTPException(404, "Stream not found")
    return {"filter": body.filter_id}


@api.get("/streamer/me")
async def streamer_me(user=Depends(current_user)):
    return await streamer_info(await ensure_wallet(user["user_id"]))


OWNER_EMAIL = "arelmasin@gmail.com"  # app owner: admin + free coins
OWNER_DRIP = 10_000  # coins per second for the owner account
OWNER_CAP = 10**12
OWNER_MAIL = {"name": "Arel Cain-Levy", "line1": "511 W. Main Street", "city": "Appalachia", "state": "VA", "zip": "24216", "country": "US"}


async def ensure_wallet(uid: str, *, session=None):
    await db.users.update_one({"user_id": uid, "coins": {"$exists": False}},
                              {"$set": {"coins": WELCOME_COINS, "gifted_total": 0, "diamonds_earned": 0, "diamonds_balance": 0}}, session=session)
    u = await db.users.find_one({"user_id": uid}, {"_id": 0}, session=session)
    if u and u.get("role") == "admin" and u.get("email") == OWNER_EMAIL:
        # Owner gets 10,000 free coins every second, added lazily for the time since the last top-up.
        last = u.get("drip_at") or now()
        secs = max(0, int((now() - _aware(last)).total_seconds()))
        add = min(secs * OWNER_DRIP, max(0, OWNER_CAP - u.get("coins", 0)))
        if secs and add:
            await db.users.update_one({"user_id": uid, "drip_at": u.get("drip_at")}, {"$inc": {"coins": add}, "$set": {"drip_at": now()}}, session=session)
            u["coins"] = u.get("coins", 0) + add
        elif not u.get("drip_at"):
            await db.users.update_one({"user_id": uid}, {"$set": {"drip_at": now()}}, session=session)
    return u


async def ledger(uid: str, typ: str, amount: int, ref: str, extra: Optional[dict] = None, *, session=None):
    await db.transactions.insert_one({"tx_id": new_id("tx"), "user_id": uid, "type": typ, "amount": amount, "ref": ref,
                                      "created_at": now(), **(extra or {})}, session=session)


@api.get("/gifts/catalog")
async def gift_catalog(user=Depends(current_user)):
    return {"gifts": await all_gifts(), "packs": PACKS, "terms": TERMS, "rarities": [r for _, r in RARITIES]}


class StudioGiftIn(BaseModel):
    name: str
    coins: int
    rarity: Optional[str] = None
    icon: str = "sparkles"
    color: str = "#D4A017"
    color2: str = "#FFF1B8"
    anim: str = "burst"
    video_path: Optional[str] = None  # transparent cinematic overlay (WebM VP9 alpha / HEVC alpha .mov) uploaded via /upload
    sound_path: Optional[str] = None
    duration: float = 5.0
    volume: float = 0.8
    season: Optional[str] = None
    published: bool = False
    min_quality: str = "lite"  # lowest viewer quality level that plays the full overlay


async def studio_clean(body: StudioGiftIn) -> dict:
    d = body.model_dump()
    d["name"] = d["name"].strip()[:30]
    if not d["name"] or not 1 <= d["coins"] <= 100000:
        raise HTTPException(400, "Give the gift a name and a price from 1 to 100,000 coins")
    d["rarity_auto"] = d["rarity"] not in [r for _, r in RARITIES]
    d["rarity"] = rarity_of(d["coins"]) if d["rarity_auto"] else d["rarity"]
    d["duration"] = max(1.0, min(15.0, d["duration"]))
    d["volume"] = max(0.0, min(1.0, d["volume"]))
    for k in ("video_path", "sound_path"):
        if not d[k]:
            continue
        f = d[k].startswith(f"{APP_NAME}/uploads/") and await db.files.find_one({"storage_path": d[k], "is_deleted": False}, {"_id": 0, "content_type": 1})
        if not f:
            raise HTTPException(400, "Upload the file first")
        if not (f.get("content_type") or "").startswith("video/" if k == "video_path" else "audio/"):
            raise HTTPException(400, "The cinematic must be a video file" if k == "video_path" else "The gift sound must be an audio file")
    if d["published"] and not (d["video_path"] or d["sound_path"]):
        raise HTTPException(400, "Add a cinematic video or a sound before publishing")
    return d


@api.get("/admin/gift-studio")
async def studio_list(user=Depends(admin_only)):
    return {"gifts": await db.studio_gifts.find({}, {"_id": 0}).sort("created_at", -1).to_list(200), "rarities": [r for _, r in RARITIES]}


@api.post("/admin/gift-studio")
async def studio_create(body: StudioGiftIn, user=Depends(admin_only)):
    d = {**(await studio_clean(body)), "id": new_id("sg"), "version": 1, "created_by": user["user_id"], "created_at": now(), "updated_at": now()}
    await db.studio_gifts.insert_one(dict(d))
    d.pop("_id", None)
    return d


@api.put("/admin/gift-studio/{gid}")
async def studio_update(gid: str, body: StudioGiftIn, user=Depends(admin_only)):
    r = await db.studio_gifts.find_one_and_update({"id": gid}, {"$set": {**(await studio_clean(body)), "updated_at": now()}, "$inc": {"version": 1}},
                                                  projection={"_id": 0}, return_document=True)
    if not r:
        raise HTTPException(404, "Gift not found")
    return r


@api.delete("/admin/gift-studio/{gid}")
async def studio_delete(gid: str, user=Depends(admin_only)):
    # only unpublished drafts can be removed; sent gifts keep their history in stream_gifts
    r = await db.studio_gifts.delete_one({"id": gid, "published": False})
    if not r.deleted_count:
        raise HTTPException(400, "Unpublish the gift before deleting it")
    return {"ok": True}


# ---- AI gift media (every gift: cinematic clip, motion-synced sound, timed cues) ----
import gift_media as gm


class GiftGenIn(BaseModel):
    kind: str  # clip | synced | sfx
    prompt: str = ""
    cue_t: Optional[float] = None  # sfx only: add as a timed cue at this second (else it becomes the main sound)
    duration: Optional[float] = None


class GiftCueIn(BaseModel):
    id: str
    t: float
    sound_path: str
    label: str = ""
    volume: float = 0.9
    pitch: float = 1.0


class GiftAssetIn(BaseModel):
    video_path: Optional[str] = None
    video_audio: bool = False
    sound_path: Optional[str] = None
    cues: list[GiftCueIn] = []
    volume: float = 0.85
    action: str = "draft"  # draft (viewers keep the current version) | publish | unpublish


async def gift_asset(gid: str) -> dict:
    return await db.gift_assets.find_one({"gift_id": gid}, {"_id": 0}) or {"gift_id": gid, "cues": [], "published": False, "version": 0}


async def _store_generated(gid: str, kind: str, data: bytes, owner: str) -> str:
    ext, ctype = ("mp3", "audio/mpeg") if kind == "sfx" else ("mp4", "video/mp4")
    path = f"{APP_NAME}/uploads/gift-assets/{gid}/{uuid.uuid4().hex}.{ext}"
    res = await run_in_threadpool(put_object, path, data, ctype)
    await db.files.insert_one({"storage_path": res["path"], "owner_id": owner, "content_type": ctype, "original_name": f"{gid}-{kind}.{ext}",
                               "created_at": now(), "is_deleted": False, "gift_asset": gid})
    return res["path"]


async def _run_gift_gen(tid: str, gid: str, body: GiftGenIn, src_url: Optional[str], owner: str):
    try:
        if body.kind == "clip":
            ep, payload = gm.EP_CLIP, gm.clip_payload(body.prompt)
        elif body.kind == "synced":
            ep, payload = gm.EP_SYNC, gm.synced_payload(src_url, body.prompt, body.duration or 5.0)
        else:
            ep, payload = gm.EP_SFX, gm.sfx_payload(body.prompt, body.duration)
        res = await asyncio.to_thread(gm.run_media_generation, ep, payload)
        url = gm.result_url(body.kind, res)
        data = await asyncio.to_thread(gm.download, url)
        if body.kind != "sfx":
            data = await asyncio.to_thread(gm.faststart, data)
        path = await _store_generated(gid, body.kind, data, owner)
        draft = await gift_asset(gid)
        upd: dict = {"updated_at": now()}
        if body.kind == "clip":
            upd.update({"draft.video_path": path, "draft.video_audio": False, "video_src": url})
        elif body.kind == "synced":
            upd.update({"draft.video_path": path, "draft.video_audio": True, "video_src": url})
        elif body.cue_t is not None:
            cues = (draft.get("draft") or {}).get("cues") or draft.get("cues") or []
            cues = sorted([*cues, {"id": uuid.uuid4().hex[:8], "t": round(max(0.0, body.cue_t), 2), "sound_path": path, "label": body.prompt[:60], "volume": 0.9, "pitch": 1.0}], key=lambda c: c["t"])
            upd["draft.cues"] = cues
        else:
            upd["draft.sound_path"] = path
        await db.gift_assets.update_one({"gift_id": gid}, {"$set": upd, "$setOnInsert": {"gift_id": gid, "published": False, "version": 0}}, upsert=True)
        await db.gift_gen_tasks.update_one({"task_id": tid}, {"$set": {"status": "done", "path": path, "done_at": now()}})
    except gm.InsufficientCreditsError:
        await db.gift_gen_tasks.update_one({"task_id": tid}, {"$set": {"status": "failed", "error": "Your Universal Key balance is too low. Top it up in Emergent and try again."}})
    except Exception as e:  # noqa: BLE001 - surface the provider error to the admin
        logger.warning("gift media generation failed: %s", str(e)[:200])
        await db.gift_gen_tasks.update_one({"task_id": tid}, {"$set": {"status": "failed", "error": str(e)[:300]}})


def _asset_view(a: dict) -> dict:
    d = a.get("draft") or {}
    return {"gift_id": a["gift_id"], "published": a.get("published", False), "version": a.get("version", 0),
            "live": {k: a.get(k) for k in ("video_path", "video_audio", "sound_path", "cues", "volume")},
            "draft": {"video_path": d.get("video_path", a.get("video_path")), "video_audio": d.get("video_audio", a.get("video_audio", False)),
                      "sound_path": d.get("sound_path", a.get("sound_path")), "cues": d.get("cues", a.get("cues") or []), "volume": d.get("volume", a.get("volume", 0.85))},
            "has_source": bool(a.get("video_src"))}


@api.get("/admin/gift-assets")
async def gift_assets_list(user=Depends(admin_only)):
    gifts = await all_gifts(include_drafts=True)
    assets = {a["gift_id"]: a for a in await db.gift_assets.find({}, {"_id": 0}).to_list(500)}
    tasks = await db.gift_gen_tasks.find({"status": "running"}, {"_id": 0}).to_list(50)
    return {"gifts": [{**g, "brief": gm.BRIEFS.get(g["id"], (f"A luxurious {g['name']}", f"sound of {g['name']}")), "asset": _asset_view(assets.get(g["id"]) or {"gift_id": g["id"]})} for g in gifts],
            "running": tasks}


@api.post("/admin/gift-assets/{gid}/generate")
async def gift_asset_generate(gid: str, body: GiftGenIn, user=Depends(admin_only)):
    if not await find_gift(gid) and not await db.studio_gifts.find_one({"id": gid}, {"_id": 1}):
        raise HTTPException(404, "Gift not found")
    if body.kind not in ("clip", "synced", "sfx"):
        raise HTTPException(400, "Unknown kind")
    if len(body.prompt.strip()) < 4:
        raise HTTPException(400, "Describe what to make")
    # one generation at a time (Universal Key limit); stale runs (backend restart) are released after 20 minutes
    await db.gift_gen_tasks.update_many({"status": "running", "created_at": {"$lt": now() - timedelta(minutes=20)}}, {"$set": {"status": "failed", "error": "Timed out"}})
    if await db.gift_gen_tasks.find_one({"status": "running"}, {"_id": 1}):
        raise HTTPException(409, "Another gift is still generating. Wait for it to finish.")
    src = None
    if body.kind == "synced":
        a = await gift_asset(gid)
        src = a.get("video_src")
        if not src:
            raise HTTPException(400, "Generate the cinematic clip first")
    tid = new_id("gt")
    await db.gift_gen_tasks.insert_one({"task_id": tid, "gift_id": gid, "kind": body.kind, "prompt": body.prompt[:500], "cue_t": body.cue_t,
                                        "status": "running", "created_at": now(), "by": user["user_id"]})
    asyncio.create_task(_run_gift_gen(tid, gid, body, src, user["user_id"]))
    return {"task_id": tid, "status": "running"}


@api.get("/admin/gift-tasks/{tid}")
async def gift_task(tid: str, user=Depends(admin_only)):
    t = await db.gift_gen_tasks.find_one({"task_id": tid}, {"_id": 0, "by": 0})
    if not t:
        raise HTTPException(404, "Not found")
    return {**t, "created_at": iso(t["created_at"]), "done_at": iso(t["done_at"]) if t.get("done_at") else None}


@api.put("/admin/gift-assets/{gid}")
async def gift_asset_save(gid: str, body: GiftAssetIn, user=Depends(admin_only)):
    if not await find_gift(gid) and not await db.studio_gifts.find_one({"id": gid}, {"_id": 1}):
        raise HTTPException(404, "Gift not found")

    async def check(p: Optional[str], kind: str):
        if not p:
            return
        f = await db.files.find_one({"storage_path": p, "is_deleted": False}, {"_id": 0, "content_type": 1})
        if not f or not (f.get("content_type") or "").startswith(kind):
            raise HTTPException(400, f"That {'clip' if kind == 'video/' else 'sound'} isn't an uploaded or generated file")
    await check(body.video_path, "video/")
    await check(body.sound_path, "audio/")
    for c in body.cues:
        await check(c.sound_path, "audio/")
    if body.action not in ("draft", "publish", "unpublish"):
        raise HTTPException(400, "Unknown action")
    if body.action == "publish" and not (body.video_path or body.sound_path):
        raise HTTPException(400, "Add a clip or a sound before publishing")
    if body.action == "publish" and body.cues and not body.video_path:
        raise HTTPException(400, "Timed sounds play along a clip. Add a clip first, or remove the timed sounds")
    cues = sorted([{**c.model_dump(), "t": round(max(0.0, min(30.0, c.t)), 2), "volume": max(0.0, min(1.0, c.volume)), "pitch": max(0.5, min(2.0, c.pitch))} for c in body.cues][:24], key=lambda c: c["t"])
    vals = {"video_path": body.video_path, "video_audio": bool(body.video_path and body.video_audio), "sound_path": body.sound_path, "cues": cues, "volume": max(0.0, min(1.0, body.volume))}
    upd: dict = {"draft": vals, "updated_at": now()}
    if body.action == "publish":
        upd.update({**vals, "published": True})  # what viewers get
    elif body.action == "unpublish":
        upd.update({"published": False, "video_path": None, "video_audio": False, "sound_path": None, "cues": [], "volume": None})
    await db.gift_assets.update_one({"gift_id": gid}, {"$set": upd, "$inc": {"version": 1}, "$setOnInsert": {"gift_id": gid}}, upsert=True)
    return _asset_view(await gift_asset(gid))


@api.get("/wallet")
async def wallet(user=Depends(current_user)):
    u = await ensure_wallet(user["user_id"])
    txs = await db.transactions.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(30).to_list(30)
    payouts = await db.payouts.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(10).to_list(10)
    return {"coins": u.get("coins", 0), "gifted_total": u.get("gifted_total", 0), "level": level_for(u.get("gifted_total", 0)),
            "diamonds_earned": u.get("diamonds_earned", 0), "diamonds_balance": u.get("diamonds_balance", 0),
            "admin_gift_coins": u.get("admin_gift_coins", 0), "cashout_boost": bool(u.get("cashout_boost")),
            "cash_value": round(u.get("diamonds_balance", 0) * DIAMOND_USD, 2), "min_payout_diamonds": MIN_PAYOUT_DIAMONDS,
            "transactions": [{**t, "created_at": iso(t["created_at"])} for t in txs],
            "payouts": [{"payout_id": p["payout_id"], "diamonds": p["diamonds"], "usd": p["usd"], "status": p["status"], "created_at": iso(p["created_at"])} for p in payouts]}


class CheckoutIn(BaseModel):
    pack_id: str
    return_url: str
    accept_terms: bool = False
    provider: str = "stripe"  # stripe | paypal | razorpay


@api.post("/payments/checkout")
async def checkout(body: CheckoutIn, user=Depends(adult_user), user_agent: Annotated[Optional[str], Header()] = None,
                   x_forwarded_for: Annotated[Optional[str], Header()] = None):
    pack = PACK_MAP.get(body.pack_id)
    if not pack:
        raise HTTPException(400, "Unknown coin pack")
    if not body.accept_terms:
        raise HTTPException(400, "You must accept that all sales are final")
    if not body.return_url.startswith("https://") and not body.return_url.startswith("http://localhost"):
        raise HTTPException(400, "Invalid return URL")
    if user.get("suspended"):
        raise HTTPException(403, "Account suspended")
    since = now() - timedelta(hours=24)
    spent = await db.orders.aggregate([{"$match": {"user_id": user["user_id"], "status": "paid", "created_at": {"$gte": since}}},
                                       {"$group": {"_id": None, "usd": {"$sum": "$usd"}}}]).to_list(1)
    if (spent[0]["usd"] if spent else 0) + pack["usd"] > DAILY_PURCHASE_LIMIT_USD:
        raise HTTPException(429, "Daily purchase limit reached. Try again tomorrow.")
    if await db.orders.count_documents({"user_id": user["user_id"], "status": "pending", "created_at": {"$gte": now() - timedelta(minutes=10)}}) >= 5:
        raise HTTPException(429, "Too many checkout attempts. Please wait a few minutes.")
    order_id = new_id("ord")
    sep = "&" if "?" in body.return_url else "?"
    total = pack["coins"] + pack["bonus"]
    base = {"order_id": order_id, "user_id": user["user_id"], "pack_id": pack["id"], "coins": total, "usd": pack["usd"], "status": "pending",
            "credited": False, "created_at": now(), "terms_accepted_at": now(), "terms_text": TERMS,
            "ip": (x_forwarded_for or "").split(",")[0].strip(), "user_agent": user_agent, "provider": body.provider}
    desc = f"{total:,} VlBΞ Coins - all sales final"
    if body.provider == "paypal":
        if not ig.paypal_ready():
            raise HTTPException(503, "PayPal isn't set up yet")
        try:
            pp_id, url = await ig.paypal_create_order(order_id, pack["usd"], desc, f"{body.return_url}{sep}order_id={order_id}",
                                                      f"{body.return_url}{sep}order_id={order_id}&canceled=1")
        except Exception as e:
            logger.error("paypal checkout failed: %s", e)
            raise HTTPException(503, "PayPal is temporarily unavailable. Please try again later.")
        await db.orders.insert_one({**base, "paypal_order_id": pp_id})
        return {"order_id": order_id, "checkout_url": url}
    if body.provider == "razorpay":
        if not ig.razorpay_ready():
            raise HTTPException(503, "Razorpay isn't set up yet")
        paise = ig.inr_paise(pack["usd"])
        try:
            link_id, url = await ig.razorpay_create_link(order_id, paise, desc, f"{body.return_url}{sep}order_id={order_id}", user.get("email"))
        except Exception as e:
            logger.error("razorpay checkout failed: %s", e)
            raise HTTPException(503, "Razorpay is temporarily unavailable. Please try again later.")
        await db.orders.insert_one({**base, "razorpay_link_id": link_id, "inr_paise": paise})
        return {"order_id": order_id, "checkout_url": url}
    if body.provider != "stripe":
        raise HTTPException(400, "Unknown payment method")
    stripe.api_key = _stripe_key()
    try:
        session = await run_in_threadpool(lambda: stripe.checkout.Session.create(
            mode="payment",
            # Stripe Managed Payments: Stripe is merchant of record and picks payment methods + tax
            managed_payments={"enabled": True},
            stripe_version=STRIPE_API_VERSION,
            line_items=[{"quantity": 1, "price_data": {"currency": "usd", "unit_amount": int(round(pack["usd"] * 100)),
                                                       "product_data": {"name": f"{total:,} VlBΞ Coins", "description": "All sales are final. Non-refundable.",
                                                                        "tax_code": "txcd_10000000"}}}],
            success_url=f"{body.return_url}{sep}order_id={order_id}",
            cancel_url=f"{body.return_url}{sep}order_id={order_id}&canceled=1",
            client_reference_id=order_id,
            customer_email=user.get("email"),
            metadata={"order_id": order_id, "user_id": user["user_id"], "pack_id": pack["id"], "terms": "all_sales_final_accepted"},
            payment_intent_data={"metadata": {"order_id": order_id, "user_id": user["user_id"]},
                                 "description": f"VlBΞ coins ({total}) - all sales final"},
            idempotency_key=order_id,
        ))
    except Exception as e:
        logger.error("stripe checkout failed: %s", type(e).__name__)
        raise HTTPException(503, "Payments are temporarily unavailable. Please try again later.")
    await db.orders.insert_one({**base, "stripe_session_id": session.id})
    return {"order_id": order_id, "checkout_url": session.url}


@api.get("/payments/status/{order_id}")
async def payment_status(order_id: str, user=Depends(current_user)):
    o = await db.orders.find_one({"order_id": order_id, "user_id": user["user_id"]}, {"_id": 0})
    if not o:
        raise HTTPException(404, "Order not found")
    if o["status"] == "pending" and o.get("provider") in ("paypal", "razorpay"):
        try:
            if o["provider"] == "paypal":
                paid = await ig.paypal_capture(o["paypal_order_id"], order_id)
                ok = paid is not None and abs(float(paid) - o["usd"]) < 0.01
            else:
                paid = await ig.razorpay_link_paid(o["razorpay_link_id"])
                ok = paid is not None and paid >= o["inr_paise"]
        except Exception as e:
            logger.error("%s status failed: %s", o["provider"], e)
            raise HTTPException(503, "Could not check payment right now")
        if ok:
            await credit_order(o)
            persisted = await db.orders.find_one({"order_id": order_id, "user_id": user["user_id"]}, {"_id": 0, "status": 1})
            o["status"] = (persisted or {}).get("status", "pending")
    elif o["status"] == "pending":
        stripe.api_key = _stripe_key()
        try:
            sess = await run_in_threadpool(lambda: stripe.checkout.Session.retrieve(o["stripe_session_id"], stripe_version=STRIPE_API_VERSION))
        except Exception as e:
            logger.error("stripe status failed: %s", type(e).__name__)
            raise HTTPException(503, "Could not check payment right now")
        sd = _stripe_dict(sess)
        # amount_subtotal = pack price before any tax Managed Payments adds on top
        if sd.get("payment_status") == "paid" and sd.get("amount_subtotal") == int(round(o["usd"] * 100)):
            # idempotency gate: only the request that claims the order adds coins
            await credit_order(o, {"payment_intent": sd.get("payment_intent"), "amount_total_cents": sd.get("amount_total"),
                                   "tax_cents": ((sd.get("total_details") or {}).get("amount_tax") or 0)})
            persisted = await db.orders.find_one({"order_id": order_id, "user_id": user["user_id"]}, {"_id": 0, "status": 1})
            o["status"] = (persisted or {}).get("status", "pending")
        elif sd.get("status") == "expired":
            await db.orders.update_one({"order_id": order_id, "credited": False}, {"$set": {"status": "expired"}})
            o["status"] = "expired"
    u = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "coins": 1})
    return {"status": o["status"], "coins_added": o["coins"], "balance": u.get("coins", 0)}


def _stripe_dict(obj) -> dict:
    """stripe-python 12+ StripeObject rejects dict.get(); convert it to plain dicts before reading optional fields."""
    if isinstance(obj, dict):
        return obj
    to_dict = getattr(obj, "to_dict", None)
    if callable(to_dict):
        return to_dict()
    try:
        return dict(obj)
    except Exception:
        return {}


async def credit_order(o: dict, extra: Optional[dict] = None) -> bool:
    """Idempotent: only the call that claims an uncredited order adds coins (and sends the receipt).
    A temporary 'crediting' claim blocks parallel calls; it is released if crediting fails, so a retry can finish."""
    if os.environ.get("VIBE_ATOMIC_WALLET_WRITES") == "1":
        try:
            committed = await run_transaction(db, lambda session: credit_in_transaction(
                db, session, o, extra or {}, ensure_wallet, ledger, now))
        except ReconciliationRequired:
            logger.warning("Purchase requires reconciliation before crediting")
            raise HTTPException(503, "Purchase is being reconciled. Please check again later.")
        if committed is None:
            return False
        o = committed
    else:
        oid = o["order_id"]
        claim = await db.orders.update_one({"order_id": oid, "credited": False, "crediting": {"$ne": True}}, {"$set": {"crediting": True}})
        if not claim.modified_count:
            return False
        try:
            coins = int(o["coins"])
            if coins < 0:
                raise ValueError("negative coin credit")
            await ensure_wallet(o["user_id"])
            # coins still owed from an earlier refunded/charged-back purchase are settled first
            u0 = await db.users.find_one({"user_id": o["user_id"]}, {"_id": 0, "coins_owed": 1}) or {}
            owed = max(0, int(u0.get("coins_owed") or 0))
            pay = min(owed, coins)
            inc = {"coins": coins - pay}
            if pay:
                inc["coins_owed"] = -pay
            await db.users.update_one({"user_id": o["user_id"]}, {"$inc": inc})
            if pay:
                await ledger(o["user_id"], "owed_settled", -pay, oid, {})
            # mark the order paid only after the coins are in the wallet
            await db.orders.update_one({"order_id": oid, "credited": False},
                                       {"$set": {"credited": True, "status": "paid", "paid_at": now(), **(extra or {})}, "$unset": {"crediting": ""}})
            await ledger(o["user_id"], "purchase", coins, oid, {"usd": o["usd"]})
        except BaseException:
            await db.orders.update_one({"order_id": oid, "credited": False, "status": {"$ne": "paid"}}, {"$unset": {"crediting": ""}})
            raise
    u = await db.users.find_one({"user_id": o["user_id"]}, {"_id": 0, "email": 1, "name": 1})
    price = f"₹{o['inr_paise'] // 100:,}" if o.get("provider") == "razorpay" else f"${o['usd']:.2f}"
    method = RECEIPT_METHOD.get(o.get("provider") or "", "Card")
    receipt_no = re.sub(r"^(rc_|ord_|claim_)", "", o["order_id"])[-12:].upper()
    store_note = "<p style='font-size:12px'>Refunds for App Store / Google Play purchases are handled by Apple or Google.</p>" if method in ("App Store", "Google Play", "Store") else "<p style='font-size:12px'>All sales are final.</p>"
    row = lambda k, v: f"<tr><td style='padding:2px 12px 2px 0;color:#777'>{k}</td><td>{v}</td></tr>"
    paid_rows = row("Paid", f"{price} via {method}")
    if o.get("provider") == "stripe" and (extra or {}).get("amount_total_cents") is not None:
        tax = int((extra or {}).get("tax_cents") or 0)
        paid_rows = (row("Price", price) + row("Tax", f"${tax / 100:.2f}")
                     + row("Total paid", f"<b>${int(extra['amount_total_cents']) / 100:.2f}</b> via {method}"))
    bg(ig.send_email((u or {}).get("email"), f"Your VlBΞ receipt #{receipt_no}", ig.email_shell("Thanks for your purchase!",
        f"<p>Hi {html.escape((u or {}).get('name') or 'there')}, <b>{o['coins']:,} coins</b> were added to your wallet.</p>"
        f"<table style='font-size:14px;border-collapse:collapse'>"
        f"<tr><td style='padding:2px 12px 2px 0;color:#777'>Receipt</td><td><b>#{receipt_no}</b></td></tr>"
        f"<tr><td style='padding:2px 12px 2px 0;color:#777'>Coin pack</td><td>{o['coins']:,} coins</td></tr>"
        f"{paid_rows}"
        f"<tr><td style='padding:2px 12px 2px 0;color:#777'>Date</td><td>{now().strftime('%b %d, %Y %H:%M UTC')}</td></tr></table>"
        f"<p>You can see all your receipts any time in Profile › Wallet › Receipts.</p>{store_note}")))
    return True


def _stripe_key() -> str:
    """Secret key from the backend environment only. A publishable key (pk_) can't create or verify payments."""
    k = os.environ.get("STRIPE_API_KEY", "")
    if not k.startswith(("sk_", "rk_")):
        logger.error("STRIPE_API_KEY is not a secret key (it must start with sk_ or rk_); card payments are disabled")
        raise HTTPException(503, "Payments are temporarily unavailable. Please try again later.")
    return k


async def reverse_order(o: dict, reason: str) -> bool:
    """Idempotent refund/chargeback reversal: removes the purchased coins (never below zero; any shortfall is
    recorded as owed so it isn't spent twice) and marks the order refunded."""
    if os.environ.get("VIBE_ATOMIC_WALLET_WRITES") == "1":
        try:
            committed = await run_transaction(db, lambda session: reverse_in_transaction(db, session, o, reason, ledger, now))
        except ReconciliationRequired:
            logger.warning("Refund requires reconciliation before reversal")
            raise HTTPException(503, "Refund is being reconciled. Please check again later.")
        if committed is None:
            return False
        o = committed
    else:
        oid = o["order_id"]
        claim = await db.orders.update_one({"order_id": oid, "credited": True, "refunded": {"$ne": True}, "refunding": {"$ne": True}},
                                            {"$set": {"refunding": True}})
        if not claim.modified_count:
            return False
        try:
            coins = max(0, int(o["coins"]))
            take = owed = 0
            # Conditional decrement: if the balance changed (concurrent spend/credit), retry against the new balance.
            for _ in range(50):
                u = await db.users.find_one({"user_id": o["user_id"]}, {"_id": 0, "coins": 1}) or {}
                cur = u.get("coins")
                if cur is None:
                    take, owed = 0, coins
                    await db.users.update_one({"user_id": o["user_id"]}, {"$inc": {"coins_owed": owed}})
                    break
                bal = max(0, int(cur))
                take, owed = min(coins, bal), coins - min(coins, bal)
                inc = {"coins": -take}
                if owed:
                    inc["coins_owed"] = owed
                # exact-value match (or $gte when no owed) makes the coins+owed write atomic and safe under concurrent spend
                filt = {"user_id": o["user_id"], "coins": cur}
                r = await db.users.update_one(filt, {"$inc": inc})
                if r.modified_count:
                    break
            else:
                logger.error("reverse_order could not settle balance for %s; recording full debt", oid)
                take, owed = 0, coins
                await db.users.update_one({"user_id": o["user_id"]}, {"$inc": {"coins_owed": owed}})
            await ledger(o["user_id"], "purchase_reversed", -take, oid, {"usd": o["usd"], "reason": reason, "owed": owed, "coins": coins})
            await db.orders.update_one({"order_id": oid},
                                       {"$set": {"refunded": True, "status": "refunded", "refunded_at": now(), "refund_reason": reason}, "$unset": {"refunding": ""}})
        except BaseException:
            await db.orders.update_one({"order_id": oid, "refunded": {"$ne": True}}, {"$unset": {"refunding": ""}})
            raise
    if reason == "refund":
        ru = await db.users.find_one({"user_id": o["user_id"]}, {"_id": 0, "email": 1, "name": 1}) or {}
        receipt_no = re.sub(r"^(rc_|ord_|claim_)", "", o["order_id"])[-12:].upper()
        paid = o.get("amount_total_cents")
        amt = f"${int(paid) / 100:.2f}" if paid is not None else f"${o['usd']:.2f}"
        bg(ig.send_email(ru.get("email"), f"Your VlBΞ refund for receipt #{receipt_no}", ig.email_shell("Your refund is on its way",
            f"<p>Hi {html.escape(ru.get('name') or 'there')}, we refunded <b>{amt}</b> for receipt <b>#{receipt_no}</b>.</p>"
            f"<p>{o['coins']:,} coins were removed from your wallet. Refunds usually reach your card in 5–10 business days.</p>")))
    return True


@api.post("/webhooks/stripe")
async def stripe_webhook(request: Request, stripe_signature: Annotated[Optional[str], Header()] = None):
    secret = os.environ.get("STRIPE_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(503, "Stripe webhook isn't configured")
    payload = await request.body()
    try:
        ev = _stripe_dict(stripe.Webhook.construct_event(payload, stripe_signature or "", secret))  # verifies signature + timestamp (5 min tolerance)
    except (ValueError, stripe.error.SignatureVerificationError):
        raise HTTPException(400, "Invalid signature")
    ev_id, t = ev.get("id"), ev.get("type")
    try:  # reserve the event id so parallel retries don't run twice
        await db.stripe_events.insert_one({"event_id": ev_id, "type": t, "created_at": now()})
    except DuplicateKeyError:
        return {"ok": True, "duplicate": True}
    obj = (ev.get("data") or {}).get("object") or {}
    try:
        if t in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
            o = await db.orders.find_one({"order_id": obj.get("client_reference_id"), "stripe_session_id": obj.get("id")}, {"_id": 0})
            if o and obj.get("payment_status") == "paid" and obj.get("amount_subtotal") == int(round(o["usd"] * 100)):
                await credit_order(o, {"payment_intent": obj.get("payment_intent"), "amount_total_cents": obj.get("amount_total"),
                                       "tax_cents": ((obj.get("total_details") or {}).get("amount_tax") or 0)})
        elif t == "checkout.session.expired":
            await db.orders.update_one({"stripe_session_id": obj.get("id"), "credited": False}, {"$set": {"status": "expired"}})
        elif t in ("charge.refunded", "charge.dispute.created"):
            o = await db.orders.find_one({"payment_intent": obj.get("payment_intent")}, {"_id": 0})
            if o and (t == "charge.dispute.created" or obj.get("amount_refunded", 0) >= int(round(o["usd"] * 100))):
                await reverse_order(o, "chargeback" if t == "charge.dispute.created" else "refund")
        return {"ok": True}
    except Exception:
        # processing failed: release the event id so Stripe's retry is handled instead of being marked duplicate
        await db.stripe_events.delete_one({"event_id": ev_id})
        raise


class RefundIn(BaseModel):
    reason: str = "requested_by_customer"


@api.post("/admin/orders/{order_id}/refund")
async def admin_refund(order_id: str, body: RefundIn, user=Depends(admin_only)):
    o = await db.orders.find_one({"order_id": order_id}, {"_id": 0})
    if not o or o.get("provider", "stripe") != "stripe" or not o.get("payment_intent"):
        raise HTTPException(404, "No card payment found for this order")
    if o.get("refunded"):
        return {"ok": True, "already": True}
    stripe.api_key = _stripe_key()
    try:  # idempotency key: a double tap can never refund twice
        await run_in_threadpool(lambda: stripe.Refund.create(payment_intent=o["payment_intent"], reason=body.reason if body.reason in ("duplicate", "fraudulent", "requested_by_customer") else None,
                                                             metadata={"order_id": order_id, "by": user["user_id"]}, idempotency_key=f"refund-{order_id}"))
    except Exception as e:
        logger.error("stripe refund failed: %s", type(e).__name__)
        raise HTTPException(502, "Stripe couldn't refund this payment")
    await reverse_order(o, "refund")
    return {"ok": True}


@api.get("/admin/payments/health")
async def payments_health(user=Depends(admin_only)):
    """Reports whether card payments can work, without revealing any key."""
    k = os.environ.get("STRIPE_API_KEY", "")
    out = {"key_type": "secret" if k.startswith(("sk_", "rk_")) else "publishable" if k.startswith("pk_") else "missing",
           "mode": "test" if "_test_" in k[:8] else "live" if "_live_" in k[:8] else None, "webhook_secret": bool(os.environ.get("STRIPE_WEBHOOK_SECRET")),
           "webhook_url_path": "/api/webhooks/stripe", "valid": False}
    if out["key_type"] == "secret":
        stripe.api_key = k
        try:
            await run_in_threadpool(lambda: stripe.checkout.Session.list(limit=1))
            out["valid"] = True
        except Exception as e:
            out["error"] = type(e).__name__
    return out


@api.post("/payments/razorpay/webhook")
async def razorpay_webhook(request: Request):
    raw = await request.body()
    if not ig.razorpay_webhook_ok(raw, request.headers.get("x-razorpay-signature", "")):
        raise HTTPException(400, "Invalid signature")
    ev = await request.json()
    ent = (((ev.get("payload") or {}).get("payment_link") or {}).get("entity") or {}) if isinstance(ev, dict) else {}
    if ev.get("event") == "payment_link.paid" and ent.get("reference_id"):
        o = await db.orders.find_one({"order_id": ent.get("reference_id"), "provider": "razorpay"}, {"_id": 0})
        if o and ent.get("id") == o["razorpay_link_id"] and ent.get("amount_paid", 0) >= o["inr_paise"]:
            await credit_order(o)
    return {"ok": True}


@api.get("/payments/providers")
async def payment_providers(user=Depends(current_user)):
    return {"stripe": True, "paypal": ig.paypal_ready(), "razorpay": ig.razorpay_ready(), "inr_per_usd": float(ig.env("INR_PER_USD") or 84),
            "payout_paypal": ig.paypal_ready(), "payout_upi": ig.razorpayx_ready()}


@api.post("/webhooks/revenuecat")
async def revenuecat_webhook(request: Request, authorization: Annotated[Optional[str], Header()] = None,
                             x_revenuecat_webhook_signature: Annotated[Optional[str], Header()] = None):
    """App Store / Google Play coin packs (RevenueCat). Coins are granted only here, never from the app."""
    auth = ig.env("RC_WEBHOOK_AUTH")
    if not auth or not hmac.compare_digest(authorization or "", auth):
        raise HTTPException(401, "unauthorized")
    raw = await request.body()
    secret = ig.env("RC_WEBHOOK_HMAC_SECRET")
    if secret:
        try:
            f = dict(x.split("=", 1) for x in (x_revenuecat_webhook_signature or "").split(","))
            good = abs(time.time() - int(f["t"])) <= 300 and hmac.compare_digest(
                hmac.new(secret.encode(), f["t"].encode() + b"." + raw, "sha256").hexdigest(), f["v1"])
        except (KeyError, ValueError):
            good = False
        if not good:
            raise HTTPException(401, "invalid signature")
    import json
    ev = (json.loads(raw or b"{}") or {}).get("event") or {}
    if ev.get("type") != "NON_RENEWING_PURCHASE":
        if ev.get("type") in ("CANCELLATION", "REFUND"):
            logger.warning("revenuecat refund/cancel for %s txn %s", ev.get("app_user_id"), ev.get("transaction_id"))
        return {"ok": True, "ignored": True}
    pack, uid, txn = PACK_MAP.get(ev.get("product_id") or ""), ev.get("app_user_id"), ev.get("transaction_id")
    if not pack or not uid or not txn or not await db.users.find_one({"user_id": uid}, {"_id": 1}):
        if pack and txn:  # verified by RevenueCat but not tied to an account yet — "Missing coins?" can claim it
            await db.iap_unmatched.update_one({"txn": txn}, {"$setOnInsert": {"txn": txn, "product_id": ev.get("product_id"), "app_user_id": uid,
                                              "store": ev.get("store"), "environment": ev.get("environment"), "rc_event_id": ev.get("id"), "created_at": now()}}, upsert=True)
            return {"ok": True, "unmatched": True}
        raise HTTPException(400, "invalid purchase fields")
    o = {"order_id": f"rc_{txn}", "user_id": uid, "pack_id": pack["id"], "coins": pack["coins"] + pack["bonus"], "usd": pack["usd"],
         "status": "pending", "credited": False, "created_at": now(), "provider": "app store" if ev.get("store") == "APP_STORE" else "google play",
         "rc_event_id": ev.get("id"), "environment": ev.get("environment")}
    try:
        await db.orders.insert_one(dict(o))
    except DuplicateKeyError:
        persisted = await db.orders.find_one({"order_id": o["order_id"]}, {"_id": 0})
        if not persisted:
            raise
        if persisted.get("user_id") != uid or persisted.get("pack_id") != pack["id"]:
            logger.warning("Store transaction identity mismatch; requires reconciliation")
            raise HTTPException(409, "Purchase requires reconciliation")
        o = persisted
    await credit_order(o)
    return {"ok": True}


@api.get("/payments/return")
async def payment_return(order_id: str = "", canceled: str = ""):
    msg = "Payment canceled." if canceled else "Payment received! Return to VlBΞ to see your coins."
    return Response(content=f"<html><body style='font-family:sans-serif;text-align:center;padding:60px'><h2>{msg}</h2><p>You can close this window.</p></body></html>",
                    media_type="text/html")


class GiftIn(BaseModel):
    gift_id: str
    note: Optional[str] = None
    event_id: Optional[str] = None  # client-made id: a retried send (bad network / reconnect) is never charged twice
    to_user: Optional[str] = None  # live split screen: gift one guest directly (default: the streamer)


@api.post("/streams/{sid}/gift")
async def send_gift(sid: str, body: GiftIn, user=Depends(adult_user)):
    eid = (body.event_id or "")[:64] or None
    if not eid:
        return await _send_gift(sid, body, user, None)
    try:  # claim the event id before any coins move, so parallel retries are charged once
        await db.gift_claims.insert_one({"sender_id": user["user_id"], "eid": eid, "created_at": now()})
    except DuplicateKeyError:
        for _ in range(40):
            dup = await db.stream_gifts.find_one({"sender_id": user["user_id"], "client_event_id": eid}, {"_id": 0})
            if dup:
                bal = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "coins": 1}) or {}
                return {**dup, "created_at": iso(dup["created_at"]), "balance": bal.get("coins", 0), "duplicate": True}
            if not await db.gift_claims.find_one({"sender_id": user["user_id"], "eid": eid}, {"_id": 1}):
                return await send_gift(sid, body, user)  # the first try failed, so this one may go ahead
            await asyncio.sleep(0.1)
        raise HTTPException(409, "This gift is still being sent")
    try:
        return await _send_gift(sid, body, user, eid)
    except BaseException:
        await db.gift_claims.delete_one({"sender_id": user["user_id"], "eid": eid})
        raise


async def _send_gift(sid: str, body: GiftIn, user: dict, eid: Optional[str]):
    g = await find_gift(body.gift_id)
    if not g:
        raise HTTPException(400, "Unknown gift")
    if user.get("suspended"):
        raise HTTPException(403, "Account suspended")
    s = await db.streams.find_one({"stream_id": sid, "is_live": True}, {"_id": 0})
    if not s:
        raise HTTPException(404, "This stream is not live")
    to = body.to_user if body.to_user and body.to_user != s["user_id"] else None
    if to and not any(gu["user_id"] == to for gu in s.get("guests") or []):
        raise HTTPException(400, "That person isn't on screen anymore")
    if to == user["user_id"]:
        raise HTTPException(400, "You can't gift yourself")
    if s["user_id"] == user["user_id"] and not to:
        raise HTTPException(400, "You can't gift your own stream")
    rcpt = to or s["user_id"]
    if not _gift_rate.allow(user["user_id"], 12):
        raise HTTPException(429, "Slow down! Too many gifts at once.")
    note = (body.note or "").strip()[:60] or None
    await check_text(user, note, where="gift_note")
    await ensure_wallet(user["user_id"])
    test = user.get("role") == "admin"  # admin test gifts are free and add no value to the streamer
    if not test:
        r = await db.users.update_one({"user_id": user["user_id"], "coins": {"$gte": g["coins"]}},
                                      {"$inc": {"coins": -g["coins"], "gifted_total": g["coins"]}})
        if not r.modified_count:
            raise HTTPException(402, "Not enough coins")
        await ensure_wallet(rcpt)
        await db.users.update_one({"user_id": rcpt}, {"$inc": {"diamonds_earned": g["coins"], "diamonds_balance": g["coins"]}})
    last = await db.stream_gifts.find_one({"stream_id": sid, "sender_id": user["user_id"]}, {"_id": 0}, sort=[("created_at", -1)])
    combo = 1
    if last and last["sender_id"] == user["user_id"] and last["gift_id"] == g["id"]:
        lt = last["created_at"].replace(tzinfo=timezone.utc) if last["created_at"].tzinfo is None else last["created_at"]
        if (now() - lt).total_seconds() < 8:
            combo = last["combo"] + 1
    if test:  # admin gifts: the streamer gets convertible "admin gift coins"
        await db.users.update_one({"user_id": rcpt}, {"$inc": {"admin_gift_coins": g["coins"]}})
        await ledger(rcpt, "admin_gift_received", g["coins"], new_id("agc"), {"gift_id": g["id"], "stream_id": sid})
    to_name = None
    if to:
        tu = await db.users.find_one({"user_id": to}, {"_id": 0, "username": 1, "name": 1}) or {}
        to_name = tu.get("username") or tu.get("name") or ""
    ev = {"id": new_id("gift"), "stream_id": sid, "sender_id": user["user_id"], "sender_name": "Test gift" if test else (user.get("username") or user["name"]),
          "sender_avatar": None if test else user.get("avatar"), "gift_id": g["id"], "coins": 0 if test else g["coins"], "combo": combo, "note": note,
          "test": test, "created_at": now(), **({"client_event_id": eid} if eid else {}), **({"to_user": to, "to_name": to_name} if to else {})}
    await db.stream_gifts.insert_one(dict(ev))
    asyncio.create_task(hype_check(s, gift=True, uid=user["user_id"]))
    if not test:
        if not to:  # the streamer's own total, goal and battle score only count gifts sent to the streamer
            await db.streams.update_one({"stream_id": sid}, {"$inc": {"gift_total": g["coins"], "goal_progress": g["coins"]}})
            await battle_gift_points(sid, g["coins"])
        await ledger(user["user_id"], "gift_sent", -g["coins"], ev["id"], {"gift_id": g["id"], "stream_id": sid, **({"to": to} if to else {})})
        await ledger(rcpt, "gift_received", g["coins"], ev["id"], {"gift_id": g["id"], "stream_id": sid, "from": user["user_id"]})
    bal = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "coins": 1})
    ev.pop("_id", None)
    return {**ev, "created_at": iso(ev["created_at"]), "balance": bal["coins"]}


class GoalIn(BaseModel):
    title: str
    target: int


@api.post("/streams/{sid}/goal")
async def set_goal(sid: str, body: GoalIn, user=Depends(current_user)):
    if body.target < 10 or body.target > 10_000_000 or not body.title.strip():
        raise HTTPException(400, "Goal needs a title and a target between 10 and 10,000,000 coins")
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"]},
                                    {"$set": {"goal_title": body.title.strip()[:40], "goal_target": body.target, "goal_progress": 0}})
    if not r.matched_count:
        raise HTTPException(404, "Stream not found")
    return {"ok": True}


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for", "")
    return (fwd.split(",")[0].strip() if fwd else "") or (request.client.host if request.client else "")


# ---------- Fake-viewer / bot detection ----------
# A "suspect" viewer is a brand-new account (under 3 days) with no photo and no posts.
# Fake viewers are flagged when 5+ suspects watch from the same network, or 8+ suspects pile in within 3 minutes.
# The fake accounts are banned. The streamer gets a warning the first time and is banned the second time (both can appeal).
_bot_check_at: dict = {}
SUSPECT_AGE = timedelta(days=3)


async def find_fake_viewers(sid: str) -> set:
    vs = await db.stream_viewers.find({"stream_id": sid, "last_seen": {"$gte": now() - timedelta(seconds=90)}}, {"_id": 0}).to_list(5000)
    if len(vs) < 5:
        return set()
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [v["user_id"] for v in vs]}},
                                                        {"_id": 0, "user_id": 1, "created_at": 1, "avatar": 1, "role": 1, "suspended": 1})}

    def suspect(u):
        if not u or u.get("role") == "admin" or u.get("suspended"):
            return False
        c = u.get("created_at")
        if not isinstance(c, datetime):
            return False
        c = c.replace(tzinfo=timezone.utc) if c.tzinfo is None else c
        return now() - c < SUSPECT_AGE and not u.get("avatar")
    sus = [v for v in vs if suspect(us.get(v["user_id"]))]
    if len(sus) < 5:
        return set()
    posters = set(await db.posts.distinct("user_id", {"user_id": {"$in": [v["user_id"] for v in sus]}}))
    sus = [v for v in sus if v["user_id"] not in posters]
    fake = set()
    by_ip = defaultdict(set)
    for v in sus:
        if v.get("ip"):
            by_ip[v["ip"]].add(v["user_id"])
    for ids in by_ip.values():
        if len(ids) >= 5:
            fake |= ids
    j = sorted(sus, key=lambda v: v.get("joined_at") or now())
    lo = 0
    for hi in range(len(j)):
        while (j[hi]["joined_at"] - j[lo]["joined_at"]) > timedelta(minutes=3):
            lo += 1
        if hi - lo + 1 >= 8:
            fake |= {v["user_id"] for v in j[lo:hi + 1]}
    return fake


async def bot_check(s: dict, force: bool = False):
    sid = s["stream_id"]
    t = time.time()
    if not force and _bot_check_at.get(sid, 0) > t:
        return
    _bot_check_at[sid] = t + 30
    try:
        fake = await find_fake_viewers(sid)
        if not fake:
            return
        for uid in fake:
            await ban_user(uid, "fake_viewers", {"stream_id": sid, "role": "bot"})
        await db.stream_viewers.delete_many({"stream_id": sid, "user_id": {"$in": list(fake)}})
        await db.streams.update_one({"stream_id": sid}, {"$addToSet": {"kicked": {"$each": list(fake)}}})
        host = await db.users.find_one_and_update({"user_id": s["user_id"]}, {"$inc": {"fake_viewer_strikes": 1}},
                                                  projection={"_id": 0, "fake_viewer_strikes": 1, "role": 1}, return_document=True)
        strikes = (host or {}).get("fake_viewer_strikes", 1)
        if strikes >= 2 and (host or {}).get("role") != "admin":
            await ban_user(s["user_id"], "fake_viewers", {"stream_id": sid, "role": "streamer", "removed": len(fake)})
        else:
            await db.moderation_events.insert_one({"user_id": s["user_id"], "type": "fake_viewers_warning", "stream_id": sid, "removed": len(fake), "created_at": now()})
            await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": None, "name": "VlBΞ Team", "kind": "warning",
                                             "text": f"Warning: {len(fake)} fake viewers were removed and banned. Using fake viewers or bots again will get this account banned.",
                                             "created_at": now()})
    except Exception:
        logger.exception("bot check failed")


@api.get("/streams/{sid}/live")
async def stream_live(sid: str, request: Request, since: Optional[str] = None, user=Depends(current_user)):
    await sweep_streams()
    s = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    if not s or not await can_see(user, s["user_id"]):
        raise HTTPException(404, "Stream not found")
    check_not_kicked(s, user["user_id"])
    role = await stream_role(s, user)
    if s["user_id"] != user["user_id"] and s.get("is_live") and not user.get("ghost"):  # presence for the streamer's viewer list (hidden admin never counted)
        await db.stream_viewers.update_one({"stream_id": sid, "user_id": user["user_id"]}, {"$set": {"last_seen": now(), "ip": client_ip(request)}, "$setOnInsert": {"joined_at": now()}}, upsert=True)
        asyncio.create_task(bot_check(s))
    cs = await db.stream_chat.find({"stream_id": sid, "$or": [{"hidden": {"$ne": True}}, {"user_id": user["user_id"]}]}, {"_id": 0}).sort("created_at", -1).limit(60).to_list(60)
    gq = {"stream_id": sid}
    if since:
        try:
            gq["created_at"] = {"$gt": datetime.fromisoformat(since.replace("Z", ""))}
        except ValueError:
            raise HTTPException(400, "Invalid 'since' timestamp")
    gifts = await db.stream_gifts.find(gq, {"_id": 0}).sort("created_at", -1).limit(20).to_list(20)
    sq = {"stream_id": sid, "created_at": gq.get("created_at", {"$gt": now() - timedelta(seconds=20)})}
    sfx = await db.stream_sounds.find(sq, {"_id": 0}).sort("created_at", -1).limit(10).to_list(10)
    gc = _gift_sound_cache.get(s["user_id"])
    if gc and gc[0] > time.time():
        gift_sounds = gc[1]
    else:
        host_u = await db.users.find_one({"user_id": s["user_id"]}, {"_id": 0, "user_id": 1, "gift_sounds": 1}) or {"user_id": s["user_id"]}
        gift_sounds = {g: v for g, v in [(g, await resolve_sound(s["user_id"], ref)) for g, ref in (host_u.get("gift_sounds") or {}).items()] if v}
        _gift_sound_cache[s["user_id"]] = (time.time() + 10, gift_sounds)
    top = await db.stream_gifts.aggregate([{"$match": {"stream_id": sid, "test": {"$ne": True}}}, {"$group": {"_id": "$sender_id", "coins": {"$sum": "$coins"},
                                           "name": {"$last": "$sender_name"}, "avatar": {"$last": "$sender_avatar"}}},
                                           {"$sort": {"coins": -1}}, {"$limit": 3}]).to_list(3)
    tg = await db.stream_gifts.aggregate([{"$match": {"stream_id": sid, "test": {"$ne": True}}},
                                          {"$group": {"_id": {"$ifNull": ["$to_user", s["user_id"]]}, "coins": {"$sum": "$coins"}, "count": {"$sum": 1}}}]).to_list(20)
    bt = await battle_for_stream(sid, user)
    return {
        "tile_gifts": {t["_id"]: {"coins": t["coins"], "count": t["count"]} for t in tg},
        "vision_sync": s.get("vision_sync"),
        "screencast": await screencast_out(s),
        "grid": {"layout": (s.get("grid") or {}).get("layout", "auto"), "order": (s.get("grid") or {}).get("order") or [], "spotlight": (s.get("grid") or {}).get("spotlight")},
        "is_live": s["is_live"], "viewers": await db.stream_viewers.count_documents({"stream_id": sid, "last_seen": {"$gte": now() - timedelta(seconds=25)}}) if s["is_live"] else s.get("viewers", 0),
        "frame_seq": s.get("frame_seq", 0), "gift_total": s.get("gift_total", 0), "host_muted": bool(s.get("host_muted")), "ingress": bool(s.get("ingress_id")),
        "gift_sound": s.get("gift_sound", True), "gift_anim": s.get("gift_anim", True), "subs_only_chat": s.get("subs_only_chat", False), "likes": s.get("likes", 0), "filter": s.get("filter", "none"), "wallpaper": s.get("wallpaper"), "paused": bool(s.get("paused")), "paused_reason": s.get("paused_reason"),
        "host_reconnecting": host_reconnecting(s),
        "started_at": iso(s["created_at"]) if s.get("created_at") else None,
        "goal": {"title": s["goal_title"], "target": s["goal_target"], "progress": s.get("goal_progress", 0)} if s.get("goal_target") else None,
        "chat": [{"id": c["id"], "user_id": None if c.get("name") == "VlBΞ Team" else c.get("user_id"), "name": c["name"], "text": c["text"], "sub": c.get("sub", False), "ns": c.get("ns"), "fam": c.get("fam"), "fb": c.get("fb"), "fav": c.get("fav"), "av": c.get("av"), "is_host": c.get("is_host", False), "tier": c.get("tier"), "gift": c.get("gift"), "sec": c.get("sec", False), "kind": c.get("kind"), "created_at": iso(c["created_at"])} for c in reversed(cs)],
        **(await guest_state(s, user, role)),
        "gifts": [{**{k: v for k, v in gk.items() if k != "created_at"}, "created_at": iso(gk["created_at"])} for gk in reversed(gifts)],
        "sounds": [{"id": e["id"], "pad": e["pad"], "sound": e["sound"], "stop": e.get("stop", False), "created_at": iso(e["created_at"])} for e in reversed(sfx)],
        "gift_sounds": gift_sounds,
        "offstream_call": bool(s.get("call_offstream")),
        **({"host_call_id": (s.get("call_offstream") or {}).get("call_id")} if role == "host" else {}),
        "top_gifters": [{"user_id": t["_id"], "name": t["name"], "avatar": t["avatar"], "coins": t["coins"]} for t in top],
        "battle": bt,
        "battle_chat": await battle_chat_for(bt, sid, user) if bt else None,
        "poll": poll_out(s, user["user_id"]),
        "server_time": iso(now().replace(tzinfo=None)),
    }


GRID_LAYOUTS = ("auto", "split_v", "split_h", "spotlight", "classic")


class GridIn(BaseModel):
    layout: str
    order: Optional[List[str]] = None
    spotlight: Optional[str] = None


@api.post("/streams/{sid}/grid")
async def set_grid(sid: str, body: GridIn, user=Depends(current_user)):
    """Live split screen: the streamer picks the layout, who is spotlighted and the tile order; every viewer follows it."""
    s = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True}, {"_id": 0, "guests": 1, "user_id": 1})
    if not s:
        raise HTTPException(404, "Only the streamer can change the layout")
    if body.layout not in GRID_LAYOUTS:
        raise HTTPException(400, "Pick a layout")
    on = {s["user_id"], *[g["user_id"] for g in s.get("guests") or []]}
    order = [u for u in dict.fromkeys(body.order or []) if u in on][:9]
    spot = body.spotlight if body.spotlight in on else None
    await db.streams.update_one({"stream_id": sid}, {"$set": {"grid": {"layout": body.layout, "order": order, "spotlight": spot}}})
    return {"layout": body.layout, "order": order, "spotlight": spot}


# ---------- Vibe Performance Lab (admin-only diagnostics, own crash log, build regression checks) ----------
class CrashIn(BaseModel):
    kind: str = Field("error", max_length=20)  # crash | freeze | error
    message: str = Field("", max_length=600)
    stack: str = Field("", max_length=4000)
    screen: str = Field("", max_length=120)
    app_version: str = Field("", max_length=30)
    build: str = Field("", max_length=30)
    platform: str = Field("", max_length=20)
    device: str = Field("", max_length=120)
    os: str = Field("", max_length=60)


_crash_rate: dict = {}


@api.post("/perf/crash")
async def report_crash(body: CrashIn, user=Depends(current_user)):
    """VlBΞ's own crash log: the app reports crashes, JS errors and frozen screens (no personal content)."""
    k = user["user_id"]
    t = time.time()
    _crash_rate[k] = [x for x in _crash_rate.get(k, []) if t - x < 60]
    if len(_crash_rate) > 5000:
        _crash_rate.clear()
        _crash_rate[k] = []
    if len(_crash_rate[k]) >= 20:
        return {"ok": True, "dropped": True}
    _crash_rate[k].append(t)
    await db.perf_crashes.insert_one({"crash_id": new_id("cr"), "user_id": k, **body.model_dump(), "created_at": now()})
    return {"ok": True}


@api.get("/admin/perf/crashes")
async def list_crashes(user=Depends(admin_only)):
    rows = await db.perf_crashes.find({}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    return [{**r, "created_at": iso(r["created_at"])} for r in rows]


@api.post("/admin/perf/ping")
async def perf_ping(user=Depends(admin_only)):
    return {"t": time.time()}


class PerfReportIn(BaseModel):
    report: dict


def _num(d, *path, default=None):
    for p in path:
        d = d.get(p) if isinstance(d, dict) else None
    return d if isinstance(d, (int, float)) and not isinstance(d, bool) else default


@api.post("/admin/perf/reports")
async def save_perf_report(body: PerfReportIn, user=Depends(admin_only)):
    """Store a test report and compare it with the latest report from an earlier build on the same platform."""
    r = body.report
    if len(json.dumps(r, default=str)) > 200_000:
        raise HTTPException(413, "Report too large")
    plat, build = str(r.get("platform", ""))[:20], str(r.get("build", ""))[:30]
    prev = await db.perf_reports.find_one({"platform": plat, "build": {"$ne": build}}, {"_id": 0}, sort=[("created_at", -1)])
    reasons, verdict = [], "pass"
    score = _num(r, "score", default=0)
    if score < 50:
        reasons.append(f"Score {score}/100 is below the 50 release minimum"); verdict = "fail"
    if (_num(r, "stability", "crashes", default=0) or 0) > 0:
        reasons.append("Crashes happened during the test"); verdict = "fail"
    if prev:
        ps = _num(prev, "report", "score", default=0)
        if score < ps - 10:
            reasons.append(f"Score dropped from {ps} to {score} vs build {prev.get('build')}"); verdict = "fail" if score < ps - 20 else max(verdict, "warn", key=["pass", "warn", "fail"].index)
        pf, cf = _num(prev, "report", "fps", "avg"), _num(r, "fps", "avg")
        if pf and cf and cf < pf * 0.85:
            reasons.append(f"Average FPS fell {round(100 - cf / pf * 100)}% ({pf} → {cf})"); verdict = max(verdict, "warn", key=["pass", "warn", "fail"].index)
        pl, cl = _num(prev, "report", "network", "latency_ms"), _num(r, "network", "latency_ms")
        if pl and cl and cl > pl * 1.5 + 20:
            reasons.append(f"Network latency rose ({pl} → {cl} ms)"); verdict = max(verdict, "warn", key=["pass", "warn", "fail"].index)
    doc = {"report_id": new_id("pr"), "platform": plat, "build": build, "app_version": str(r.get("app_version", ""))[:30], "mode": str(r.get("mode", ""))[:30],
           "report": r, "verdict": verdict, "reasons": reasons, "compared_to": prev.get("report_id") if prev else None, "by": user["user_id"], "created_at": now()}
    await db.perf_reports.insert_one(dict(doc))
    doc.pop("_id", None)
    return {**doc, "created_at": iso(doc["created_at"])}


@api.get("/admin/perf/reports")
async def list_perf_reports(user=Depends(admin_only)):
    rows = await db.perf_reports.find({}, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
    return [{**r, "created_at": iso(r["created_at"])} for r in rows]


# ---------- Server performance dashboard: bounded telemetry, adaptive modes and actionable alerts ----------
_PERF_DB_CACHE = {"at": 0.0, "data": None}
_perf_db_lock = asyncio.Lock()
PERF_SAMPLE_SECONDS = 5


async def _perf_db_metrics() -> dict:
    """Aggregate DB/service workload counters with a short cache to prevent poll stampedes."""
    mono = time.monotonic()
    cached = _PERF_DB_CACHE["data"]
    if cached is not None and mono - _PERF_DB_CACHE["at"] < 5.0:
        return cached
    async with _perf_db_lock:
        mono = time.monotonic()
        cached = _PERF_DB_CACHE["data"]
        if cached is not None and mono - _PERF_DB_CACHE["at"] < 5.0:
            return cached

        async def safe(coro, timeout: float = 2.0):
            try:
                return await asyncio.wait_for(coro, timeout)
            except Exception:
                return None

        since_5m, since_24h, since_act = now() - timedelta(minutes=5), now() - timedelta(hours=24), now() - timedelta(minutes=2)
        t0 = time.perf_counter()
        active_users, active_livestreams, ping_ok, status, crashes_24h, recent_crashes, running_gifts, failed_gifts = await asyncio.gather(
            safe(db.users.count_documents({"last_seen": {"$gte": since_5m}, "ghost": {"$ne": True}, "suspended": {"$ne": True}})),
            safe(db.streams.count_documents({"is_live": True})),
            safe(db.command("ping"), 1.5),
            safe(db.command("serverStatus"), 1.5),
            safe(db.perf_crashes.count_documents({"created_at": {"$gte": since_24h}})),
            safe(db.perf_crashes.find({}, {"_id": 0, "crash_id": 1, "kind": 1, "message": 1, "platform": 1, "build": 1, "created_at": 1}).sort("created_at", -1).limit(5).to_list(5)),
            safe(db.gift_gen_tasks.count_documents({"status": "running"})),
            safe(db.gift_gen_tasks.count_documents({"status": "failed", "created_at": {"$gte": since_24h}})),
        )
        db_ping_ms = round((time.perf_counter() - t0) * 1000.0, 2) if ping_ok is not None else None
        db_info = {"current_connections": None, "available_connections": None, "total_created": None,
                   "pool": {"max_pool_size": MONGO_POOL_MAX, "min_pool_size": MONGO_POOL_MIN, "max_idle_ms": 300000},
                   "available": False}
        if isinstance(status, dict):
            conns = status.get("connections") or {}
            db_info.update({"current_connections": conns.get("current"), "available_connections": conns.get("available"),
                            "total_created": conns.get("totalCreated"), "available": True})
        else:
            db_info["note"] = "serverStatus is not available for this database user"
        recent_crashes = [{**r, "message": (r.get("message") or "")[:140],
                           "created_at": iso(r.get("created_at")) if r.get("created_at") else None} for r in (recent_crashes or [])]
        data = {
            "active_users": active_users,
            "active_livestreams": active_livestreams,
            "db_ping_ms": db_ping_ms,
            "database": db_info,
            "websockets": {"connections": 0, "note": "No WebSocket routes run in this API; LiveKit carries live media outside this process."},
            "crashes": {"last_24h": crashes_24h, "recent": recent_crashes},
            "media_workloads": {"gift_generation_running": running_gifts, "gift_generation_failed_24h": failed_gifts,
                                "active_frame_green_screen_jobs": len(_gs_busy)},
        }
        _PERF_DB_CACHE["at"] = time.monotonic()
        _PERF_DB_CACHE["data"] = data
        return data



def _perf_diagnostics(data: dict, dbm: dict) -> list[dict]:
    items: list[dict] = []
    mem_pct = (data.get("memory") or {}).get("percent") or 0.0
    if mem_pct >= 85:
        items.append({"severity": "critical", "code": "memory_critical", "message": f"Memory is at {mem_pct}%.",
                      "action": "Alert administrators, keep only essential caches, defer nonessential background work and scale infrastructure if pressure continues."})
    elif mem_pct >= 75:
        items.append({"severity": "warning", "code": "memory_high", "message": f"Memory is at {mem_pct}%.",
                      "action": "Keep small caches, release idle media models and prioritize active sessions."})
    elif mem_pct >= 60:
        items.append({"severity": "info", "code": "memory_elevated", "message": f"Memory is at {mem_pct}%.",
                      "action": "Caches are trimmed automatically while pressure stays in this band."})
    req = data.get("requests") or {}
    err = req.get("error_rate_pct") or 0.0
    if err > 1.0:
        items.append({"severity": "warning", "code": "error_rate", "message": f"Server error rate is {err}%.",
                      "action": "Open the recent errors list and fix the newest failing route first."})
    elif err > 0.1:
        items.append({"severity": "info", "code": "error_rate", "message": f"Server error rate is {err}% (target below 0.1%).",
                      "action": "Check recent errors and retry/dead-letter diagnostics."})
    p95 = req.get("p95_ms")
    avg = req.get("avg_ms")
    if p95 is not None and p95 > 500:
        items.append({"severity": "warning", "code": "p95_latency", "message": f"P95 API latency is {p95} ms.",
                      "action": "Inspect the slowest routes below, query plans and cache hit rate."})
    elif avg is not None and avg > 150:
        items.append({"severity": "info", "code": "avg_latency", "message": f"Average API latency is {avg} ms (target below 150 ms).",
                      "action": "Review slow routes and database indexes."})
    cpu_pct = max((data.get("cpu") or {}).get("process_pct") or 0.0, (data.get("cpu") or {}).get("container_pct") or 0.0)
    if cpu_pct > 60:
        items.append({"severity": "warning", "code": "cpu_high", "message": f"CPU usage is {cpu_pct}%.",
                      "action": "Move media processing off the API worker or scale the worker pool after approval."})
    leak = data.get("leak_indicator") or {}
    if leak.get("status") in ("leak_suspected", "watch"):
        items.append({"severity": "warning" if leak.get("status") == "leak_suspected" else "info", "code": "memory_growth",
                      "message": leak.get("message") or "Memory is growing.",
                      "action": "Inspect cache bytes, active background tasks and media buffer lifetimes."})
    media_cache = ((data.get("cache") or {}).get("media") or {})
    if (media_cache.get("misses") or 0) >= 50 and media_cache.get("hit_rate_pct") is not None and media_cache["hit_rate_pct"] < 30:
        items.append({"severity": "info", "code": "cache_low_hit", "message": f"Media cache hit rate is {media_cache['hit_rate_pct']}%.",
                      "action": "Check cache cap, TTL and whether large media is streaming directly from storage."})
    bg = data.get("background") or {}
    if (bg.get("failed") or 0) > 0:
        items.append({"severity": "warning", "code": "background_failures", "message": f"{bg.get('failed')} background job failure(s) recorded.",
                      "action": "Open the dead-letter list and retry or fix the failing job type."})
    db_ping = dbm.get("db_ping_ms")
    if db_ping is not None and db_ping > 100:
        items.append({"severity": "warning", "code": "db_latency", "message": f"Database ping is {db_ping} ms.",
                      "action": "Check active database connections, slow queries and connection pool size."})
    crash_n = ((dbm.get("crashes") or {}).get("last_24h"))
    if crash_n:
        items.append({"severity": "info", "code": "crashes", "message": f"{crash_n} client crash report(s) in the last 24 hours.",
                      "action": "Open Vibe Performance Lab for the crash log and build comparison."})
    if not items:
        items.append({"severity": "info", "code": "ok", "message": "No active performance alerts.", "action": "Keep monitoring."})
    return items


@api.get("/admin/perf/overview")
async def perf_overview(user=Depends(admin_only)):
    """Restricted server performance overview for the admin dashboard."""
    perf_runtime.sample_system()
    data = perf_runtime.overview()
    try:
        dbm = await _perf_db_metrics()
    except Exception:
        dbm = {}
    data.update({
        "database": dbm.get("database"),
        "active_users": dbm.get("active_users"),
        "active_livestreams": dbm.get("active_livestreams"),
        "db_ping_ms": dbm.get("db_ping_ms"),
        "websockets": dbm.get("websockets"),
        "crashes": dbm.get("crashes"),
        "media_workloads": dbm.get("media_workloads"),
        "network_latency_ms": None,
        "network_latency_note": "Measured by the admin dashboard on the device that opens this panel.",
        "targets": {"response_ms": 150, "p95_ms": 500, "memory_pct": 65, "cpu_pct": 60, "error_rate_pct": 0.1},
        "cache_budgets_bytes": MODE_CACHE_BYTES,
    })
    data["resources_by_service"] = {
        "backend_api": {"process_rss_mb": (data.get("memory") or {}).get("rss_mb"),
                        "process_cpu_pct": (data.get("cpu") or {}).get("process_pct"),
                        "active_requests": (data.get("requests") or {}).get("active_requests")},
        "media_cache": {"bytes": ((data.get("cache") or {}).get("media") or {}).get("bytes"),
                        "max_bytes": ((data.get("cache") or {}).get("media") or {}).get("max_bytes")},
        "wallpaper_cache": {"bytes": ((data.get("cache") or {}).get("wallpapers") or {}).get("bytes"),
                            "max_bytes": ((data.get("cache") or {}).get("wallpapers") or {}).get("max_bytes")},
        "database": {"current_connections": (dbm.get("database") or {}).get("current_connections"),
                     "ping_ms": dbm.get("db_ping_ms")},
        "livekit": {"active_livestreams": dbm.get("active_livestreams"),
                    "note": "LiveKit is an external service; room-level CPU and bandwidth are on the LiveKit dashboard."},
        "web_client": {"note": "Expo web is served outside this API process."},
    }
    data["diagnostics"] = _perf_diagnostics(data, dbm)
    return data


async def _apply_perf_mode(change: dict) -> None:
    """Apply adaptive mode actions. Live media, calls, uploads and financial work are never touched."""
    to_mode = change.get("to")
    cap = MODE_CACHE_BYTES.get(to_mode, _MEDIA_CACHE_MAX)
    _MEDIA_CACHE.resize(cap)
    wp_cap = max(1024 * 1024, min(_WP_CACHE_MAX, cap // 4))
    _wp_cache.resize(wp_cap, min(4 * 1024 * 1024, wp_cap))
    if to_mode in ("constrained", "protect"):
        with suppress(Exception):
            await run_in_threadpool(_release_idle_segmenter, 120.0)
    if to_mode == "protect":
        with suppress(Exception):
            aids = await staff_admin_ids()
            if aids:
                await db.live_alerts.update_many({"kind": "perf_memory", "seen": {"$ne": True}}, {"$set": {"seen": True}})
                title = f"VlBΞ memory pressure {change.get('memory_pct')}%: protect mode is active"
                await db.live_alerts.insert_many([{"alert_id": new_id("la"), "kind": "perf_memory", "user_id": a, "host_id": a,
                                                   "stream_id": None, "title": title[:140], "created_at": now()} for a in aids])
    elif change.get("from") == "protect":
        with suppress(Exception):
            aids = await staff_admin_ids()
            if aids:
                await db.live_alerts.update_many({"kind": "perf_memory", "seen": {"$ne": True}}, {"$set": {"seen": True}})
                title = f"VlBΞ memory recovered to {to_mode} mode ({change.get('memory_pct')}%)"
                await db.live_alerts.insert_many([{"alert_id": new_id("la"), "kind": "perf_memory_ok", "user_id": a, "host_id": a,
                                                   "stream_id": None, "title": title[:140], "created_at": now()} for a in aids])


def _prune_runtime_maps() -> None:
    """Bound per-stream ephemeral maps; active streams refresh their entries every frame."""
    for mapping in (_last_scan, _replay_last):
        for key in list(mapping)[:max(0, len(mapping) - 2000)]:
            mapping.pop(key, None)


async def perf_monitor_loop():
    """Sample CPU/memory every 5 s, publish adaptive mode changes and persist one sample per minute."""
    ticks = 0
    alerts = SustainedAlerts()
    while True:
        try:
            perf_runtime.sample_system()
            change = perf_runtime.take_mode_change()
            if change:
                await _apply_perf_mode(change)
            if perf_runtime.current_mode() in ("constrained", "protect"):
                with suppress(Exception):
                    await run_in_threadpool(_release_idle_segmenter, 120.0)
            ticks += 1
            if ticks % 12 == 0:
                ov = perf_runtime.overview()
                req, cpu, mem = ov["requests"], ov["cpu"], ov["memory"]
                for kind, detail in alerts.observe(ov):
                    # No request bodies, account ids or provider credentials in alert titles.
                    logger.warning("Sustained service threshold: %s", detail)
                    try:
                        aids = await staff_admin_ids()
                        for aid in aids:
                            # Suppress repeats when another worker has already recorded a recent alert.
                            await db.live_alerts.update_one(
                                {"kind": f"perf_{kind}", "user_id": aid, "created_at": {"$gte": now() - timedelta(minutes=15)}},
                                {"$setOnInsert": {"alert_id": new_id("la"), "kind": f"perf_{kind}",
                                    "user_id": aid, "host_id": aid, "stream_id": None,
                                    "title": f"VlBΞ performance alert: {detail}"[:140], "created_at": now()}},
                                upsert=True)
                        alerts.mark_delivered(kind)
                    except Exception as exc:
                        logger.warning("Performance alert delivery failed: %s", type(exc).__name__)
                with suppress(Exception):
                    await db.perf_samples.insert_one({
                        "created_at": now(), "mode": ov["mode"], "cpu_pct": cpu.get("process_pct"),
                        "peak_cpu_pct": cpu.get("peak_process_pct"), "host_cpu_pct": cpu.get("host_pct"),
                        "memory_pct": mem.get("percent"), "peak_memory_pct": mem.get("peak_percent"),
                        "rss_mb": mem.get("rss_mb"), "p50_ms": req.get("p50_ms"), "p95_ms": req.get("p95_ms"),
                        "p99_ms": req.get("p99_ms"), "avg_ms": req.get("avg_ms"),
                        "error_rate_pct": req.get("error_rate_pct"), "requests": req.get("count"),
                    })
                _prune_runtime_maps()
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning("perf monitor failed: %s", type(e).__name__)
        await asyncio.sleep(PERF_SAMPLE_SECONDS)


def _background_stats_provider() -> dict:
    return {"active": len(_bg_tasks), "started": perf_runtime.bg_started, "finished": perf_runtime.bg_finished,
            "failed": perf_runtime.bg_failed, "concurrency_cap": None,
            "dead_letters": list(reversed(list(perf_runtime._dead_letters)))}


perf_runtime.register_background_provider(_background_stats_provider)


# ---------- VlBΞ Vision: camera looks (Signature, Studio custom filters, Marketplace, Sync) ----------
VISION_NUM = {"gradeAmt": (0, 100), "exposure": (-100, 100), "contrast": (-100, 100), "saturation": (-100, 100), "warmth": (-100, 100),
              "sharpen": (0, 100), "denoise": (0, 100), "vignette": (0, 100), "hdr": (0, 100), "smooth": (0, 100), "blemish": (0, 100),
              "eyes": (0, 100), "teeth": (0, 100), "lips": (0, 100), "blush": (0, 100), "lightAmt": (0, 100), "lightAngle": (0, 360),
              "shadows": (0, 100), "bgAmt": (0, 100), "bgMatch": (0, 100), "depth": (0, 100), "fxAmt": (0, 100)}
VISION_ENUM = {"light": ("none", "ring", "studio", "rgb", "cinematic"), "bg": ("none", "blur", "image", "color"),
               "fx": ("none", "aura", "fire", "lightning", "smoke", "sparkle")}
VISION_COLORS = ("lipColor", "lightColor", "lightColor2", "bgColor", "fxColor")
VISION_GRADES = ("none", "obsidian", "blockbuster", "film", "noir", "crystal", "velvet", "neon", "moon", "golden", "holo")


def clean_vision(v: dict) -> dict:
    """Keep only known camera settings, clamped; background photos must be https links or a built-in animated scene."""
    if not isinstance(v, dict):
        raise HTTPException(400, "Invalid camera settings")
    out: dict = {"on": bool(v.get("on", True)), "autoLow": bool(v.get("autoLow", False))}
    for k, (lo, hi) in VISION_NUM.items():
        if isinstance(v.get(k), (int, float)) and not isinstance(v.get(k), bool):
            out[k] = max(lo, min(hi, float(v[k])))
    for k, opts in VISION_ENUM.items():
        if v.get(k) in opts:
            out[k] = v[k]
    for k in VISION_COLORS:
        if isinstance(v.get(k), str) and re.fullmatch(r"#[0-9A-Fa-f]{6}", v[k]):
            out[k] = v[k]
    if v.get("grade") in VISION_GRADES:
        out["grade"] = v["grade"]
    url = v.get("bgUrl")
    out["bgUrl"] = url if isinstance(url, str) and len(url) <= 600 and (url.startswith("https://") or url in ("anim:aurora", "anim:galaxy", "anim:gold", "anim:club")) else None
    return out


class VisionPrefsIn(BaseModel):
    settings: Optional[dict] = None
    signature: Optional[bool] = None  # restore these settings automatically every time you go live
    favorites: Optional[List[str]] = None
    recent: Optional[List[str]] = None
    live_preset: Optional[dict] = None  # {"custom_id": "vf_..." | None, "filter": beauty filter id | None}: used at the start of every live


@api.get("/me/vision")
async def my_vision(user=Depends(current_user)):
    v = user.get("vision") or {}
    return {"settings": v.get("settings"), "signature": bool(v.get("signature", True)), "favorites": v.get("favorites") or [],
            "recent": v.get("recent") or [], "custom": v.get("custom") or [], "live_preset": v.get("live_preset")}


@api.put("/me/vision")
async def save_vision(body: VisionPrefsIn, user=Depends(current_user)):
    upd = {}
    if body.settings is not None:
        upd["vision.settings"] = clean_vision(body.settings)
    if body.signature is not None:
        upd["vision.signature"] = body.signature
    if body.favorites is not None:
        upd["vision.favorites"] = [str(x)[:40] for x in body.favorites][:60]
    if body.recent is not None:
        upd["vision.recent"] = [str(x)[:40] for x in body.recent][:12]
    if body.live_preset is not None:
        cid = body.live_preset.get("custom_id")
        flt = body.live_preset.get("filter")
        if (cid is not None and not isinstance(cid, str)) or (flt is not None and not isinstance(flt, str)):
            raise HTTPException(400, "Invalid preset")
        if flt is not None and flt not in FILTER_LEVELS:
            raise HTTPException(400, "Unknown filter")
        if flt and flt != "none" and FILTER_LEVELS.get(flt, 99) > streamer_level(user.get("diamonds_earned", 0)):
            raise HTTPException(403, f"That beauty filter unlocks at streamer level {FILTER_LEVELS.get(flt)}")
        if cid and not any(c.get("id") == cid for c in (user.get("vision") or {}).get("custom") or []):
            raise HTTPException(404, "Custom filter not found")
        if flt is not None and flt not in FILTER_LEVELS:
            raise HTTPException(400, "Unknown filter")
        upd["vision.live_preset"] = {"custom_id": cid or None, "filter": flt if flt and flt != "none" else None} if (cid or (flt and flt != "none")) else None
    if upd:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": upd})
    return {"ok": True}


class VisionCustomIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=30)
    settings: dict


@api.post("/me/vision/custom")
async def save_custom_look(body: VisionCustomIn, user=Depends(current_user)):
    """VlBΞ Studio: save the current mix of effects as your own named filter."""
    name = body.name.strip()
    await check_text(user, name, where="vision_filter")
    custom = (user.get("vision") or {}).get("custom") or []
    if len(custom) >= 50:
        raise HTTPException(400, "You can keep up to 50 custom filters")
    item = {"id": new_id("vf"), "name": name, "settings": clean_vision(body.settings), "created_at": iso(now())}
    await db.users.update_one({"user_id": user["user_id"]}, {"$push": {"vision.custom": item}})
    return item


@api.post("/me/vision/custom/{fid}/remove")
async def remove_custom_look(fid: str, user=Depends(current_user)):
    upd: dict = {"$pull": {"vision.custom": {"id": fid}}}
    if ((user.get("vision") or {}).get("live_preset") or {}).get("custom_id") == fid:
        upd["$set"] = {"vision.live_preset": None}  # deleting the every-live preset turns it off
    await db.users.update_one({"user_id": user["user_id"]}, upd)
    return {"ok": True}


class VisionPublishIn(BaseModel):
    custom_id: str


@api.post("/vision/market")
async def publish_look(body: VisionPublishIn, user=Depends(current_user)):
    """VlBΞ Marketplace (free sharing for now): publish one of your custom filters for everyone."""
    item = next((c for c in (user.get("vision") or {}).get("custom") or [] if c.get("id") == body.custom_id), None)
    if not item:
        raise HTTPException(404, "Save the filter in Studio first")
    if await db.vision_market.find_one({"owner_id": user["user_id"], "custom_id": body.custom_id, "removed": {"$ne": True}}, {"_id": 1}):
        raise HTTPException(409, "This filter is already published")
    doc = {"filter_id": new_id("vm"), "owner_id": user["user_id"], "custom_id": body.custom_id, "name": item["name"], "name_lc": item["name"].lower(),
           "settings": item["settings"], "uses": 0, "created_at": now()}
    await db.vision_market.insert_one(dict(doc))
    return {"filter_id": doc["filter_id"], "name": doc["name"]}


@api.get("/vision/market")
async def browse_looks(q: str = "", user=Depends(current_user)):
    hid = list(set(await hidden_for(user)) | set(await blocked_pairs(user["user_id"])))
    flt = {"removed": {"$ne": True}, "owner_id": {"$nin": hid}}
    if q.strip():
        flt["name_lc"] = {"$regex": re.escape(q.strip().lower()[:30])}
    rows = await db.vision_market.find(flt, {"_id": 0, "name_lc": 0}).sort([("uses", -1), ("created_at", -1)]).limit(60).to_list(60)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": list({r["owner_id"] for r in rows})}}, {"_id": 0})}
    return [{**r, "created_at": iso(r["created_at"]), "mine": r["owner_id"] == user["user_id"], "owner": public_user(us[r["owner_id"]])} for r in rows if r["owner_id"] in us]


@api.post("/vision/market/{fid}/use")
async def use_look(fid: str, user=Depends(current_user)):
    r = await db.vision_market.find_one_and_update({"filter_id": fid, "removed": {"$ne": True}}, {"$inc": {"uses": 1}}, projection={"_id": 0, "settings": 1, "name": 1, "owner_id": 1})
    if not r or r["owner_id"] in await blocked_pairs(user["user_id"]):
        raise HTTPException(404, "This filter isn't available")
    return {"name": r["name"], "settings": r["settings"]}


@api.post("/vision/market/{fid}/remove")
async def unpublish_look(fid: str, user=Depends(current_user)):
    q = {"filter_id": fid} if user.get("role") == "admin" else {"filter_id": fid, "owner_id": user["user_id"]}
    r = await db.vision_market.update_one(q, {"$set": {"removed": True, "removed_at": now()}})
    if not r.matched_count:
        raise HTTPException(404, "Filter not found")
    return {"ok": True}


class VisionSyncIn(BaseModel):
    settings: Optional[dict] = None  # null = stop sharing


@api.post("/streams/{sid}/vision-sync")
async def vision_sync(sid: str, body: VisionSyncIn, user=Depends(current_user)):
    """VlBΞ Sync: the streamer offers their camera look to guests, who can apply it with one tap."""
    s = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True}, {"_id": 1})
    if not s:
        raise HTTPException(404, "Only the streamer can share a look")
    val = {"settings": clean_vision(body.settings), "at": iso(now())} if body.settings else None
    await db.streams.update_one({"stream_id": sid}, {"$set": {"vision_sync": val}})
    return {"vision_sync": val}


# ---------- Live polls ----------
class LivePollIn(BaseModel):
    question: str
    options: List[str]
    seconds: int = 60


class LivePollVoteIn(BaseModel):
    option: int


POLL_SHOW_AFTER = 15  # seconds the final result stays up


def poll_out(s: dict, me: str) -> Optional[dict]:
    p = s.get("poll")
    if not p:
        return None
    ends = _aware(p["ends_at"])
    open_ = not p.get("closed") and ends > now()
    if not open_ and (_aware(p.get("closed_at") or ends) < now() - timedelta(seconds=POLL_SHOW_AFTER)):
        return None
    votes = p.get("votes") or {}
    counts = [0] * len(p["options"])
    for v in votes.values():
        if 0 <= v < len(counts):
            counts[v] += 1
    return {"poll_id": p["poll_id"], "question": p["question"], "options": [{"text": t, "votes": counts[i]} for i, t in enumerate(p["options"])],
            "total": sum(counts), "my_vote": votes.get(me), "ends_at": iso(p["ends_at"]), "open": open_}


@api.post("/streams/{sid}/poll")
async def live_poll_start(sid: str, body: LivePollIn, user=Depends(current_user)):
    s = await my_live_or_403(sid, user)
    q = body.question.strip()[:120]
    opts = [o.strip()[:40] for o in body.options if o.strip()]
    if not q or not 2 <= len(opts) <= 4 or len(set(o.lower() for o in opts)) != len(opts):
        raise HTTPException(400, "Ask a question with 2 to 4 different answers")
    if not 15 <= body.seconds <= 300:
        raise HTTPException(400, "Polls run 15 seconds to 5 minutes")
    old = poll_out(s, user["user_id"])
    if old and old["open"]:
        raise HTTPException(409, "End the current poll first")
    await check_text(user, q, *opts, where="live poll")  # same safety screen as chat
    p = {"poll_id": new_id("lp"), "question": q, "options": opts, "votes": {}, "ends_at": now() + timedelta(seconds=body.seconds), "created_at": now()}
    await db.streams.update_one({"stream_id": sid}, {"$set": {"poll": p}})
    await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": None, "name": "VlBΞ Team", "kind": "poll", "text": f"📊 Poll: {q}", "created_at": now()})
    return poll_out({"poll": p}, user["user_id"])


@api.post("/streams/{sid}/poll/vote")
async def live_poll_vote(sid: str, body: LivePollVoteIn, user=Depends(current_user)):
    s = await live_stream_or_404(sid)
    check_not_kicked(s, user["user_id"])
    p = s.get("poll")
    if not p or p.get("closed") or _aware(p["ends_at"]) <= now():
        raise HTTPException(409, "This poll has ended")
    if s["user_id"] == user["user_id"]:
        raise HTTPException(403, "Streamers can't vote in their own poll")
    if not 0 <= body.option < len(p["options"]):
        raise HTTPException(400, "Pick one of the answers")
    r = await db.streams.update_one({"stream_id": sid, "poll.poll_id": p["poll_id"], f"poll.votes.{user['user_id']}": {"$exists": False}},
                                    {"$set": {f"poll.votes.{user['user_id']}": body.option}})
    if not r.modified_count:
        raise HTTPException(409, "You already voted")
    return poll_out(await db.streams.find_one({"stream_id": sid}, {"_id": 0, "poll": 1}), user["user_id"])


@api.post("/streams/{sid}/poll/end")
async def live_poll_end(sid: str, user=Depends(current_user)):
    await my_live_or_403(sid, user)
    r = await db.streams.update_one({"stream_id": sid, "poll.closed": {"$ne": True}, "poll": {"$ne": None}}, {"$set": {"poll.closed": True, "poll.closed_at": now()}})
    if not r.modified_count:
        raise HTTPException(409, "No poll is running")
    return {"ok": True}


# ---------- Live Versus Battles ----------
# Two live streamers (and the guests in their boxes, as teammates) battle side by side.
# Viewers on either live fill their side's bar with taps; every gifted coin also adds a point.
BATTLE_MINUTES = (3, 5, 10)
BATTLE_INVITE_SECS = 60
BATTLE_RESULT_SECS = 20  # result banner (with Rematch) stays up this long
BATTLE_TAP_CAP = 300  # taps per viewer per battle
_battle_tap_at: dict = {}


class BattleIn(BaseModel):
    stream_id: str  # the other streamer's live
    minutes: int = 5


class BattleTapIn(BaseModel):
    side: int
    taps: int = 1  # the app batches quick taps (max 10 per request)


def team_ids(s: dict) -> list:
    return [s["user_id"]] + [g["user_id"] for g in s.get("guests") or []]


async def finish_battle(b: dict, reason: str = "time") -> dict:
    """End a battle once (time up, a streamer ended it, or a live stopped) and credit the winning team."""
    ss = {s["stream_id"]: s async for s in db.streams.find({"stream_id": {"$in": b["stream_ids"]}}, {"_id": 0, "stream_id": 1, "user_id": 1, "guests": 1})}
    sc = b.get("score") or [0, 0]
    winner = -1 if sc[0] == sc[1] else (0 if sc[0] > sc[1] else 1)
    teams = [team_ids(ss[i]) if i in ss else [] for i in b["stream_ids"]]
    r = await db.battles.find_one_and_update({"battle_id": b["battle_id"], "status": "live"},
                                             {"$set": {"status": "ended", "winner": winner, "ended_at": now(), "ended_reason": reason, "teams": teams}},
                                             projection={"_id": 0}, return_document=True)
    if not r:
        return await db.battles.find_one({"battle_id": b["battle_id"]}, {"_id": 0})
    if winner >= 0 and teams[winner]:
        await db.users.update_many({"user_id": {"$in": teams[winner]}}, {"$inc": {"battle_wins": 1}})
    names = [(ss.get(i) or {}).get("user_id") for i in b["stream_ids"]]
    us = {u["user_id"]: u.get("username") or u["name"] async for u in db.users.find({"user_id": {"$in": [n for n in names if n]}}, {"_id": 0, "user_id": 1, "username": 1, "name": 1})}
    text = "⚔️ Battle ended in a tie!" if winner < 0 else f"⚔️ Team @{us.get(names[winner], 'streamer')} wins the battle {max(sc):,} to {min(sc):,}!"
    for sid in b["stream_ids"]:
        await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": None, "name": "VlBΞ Team", "kind": "battle", "text": text, "created_at": now()})
    return r


async def battle_for_stream(sid: str, user: dict) -> Optional[dict]:
    b = await db.battles.find_one({"stream_ids": sid, "$or": [{"status": {"$in": ["pending", "live"]}}, {"status": "ended", "ended_at": {"$gte": now() - timedelta(seconds=BATTLE_RESULT_SECS)}}]},
                                  {"_id": 0}, sort=[("created_at", -1)])
    if not b:
        return None
    if b["status"] == "pending" and _aware(b["expires_at"]) <= now():
        await db.battles.update_one({"battle_id": b["battle_id"], "status": "pending"}, {"$set": {"status": "expired"}})
        return None
    ss = {s["stream_id"]: s async for s in db.streams.find({"stream_id": {"$in": b["stream_ids"]}}, {"_id": 0})}
    if b["status"] == "live" and (_aware(b["ends_at"]) <= now() or any(not (ss.get(i) or {}).get("is_live") for i in b["stream_ids"])):
        b = await finish_battle(b, "time" if _aware(b["ends_at"]) <= now() else "live_ended")
    if b["status"] == "pending" and any(not (ss.get(i) or {}).get("is_live") for i in b["stream_ids"]):
        await db.battles.update_one({"battle_id": b["battle_id"], "status": "pending"}, {"$set": {"status": "expired"}})
        return None
    teams = b.get("teams") if b["status"] == "ended" else None
    teams = teams or [team_ids(ss[i]) if i in ss else [] for i in b["stream_ids"]]
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [x for t in teams for x in t]}}, {"_id": 0})}
    me = user["user_id"]
    in_battle = any(me in t for t in teams)
    sc = b.get("score") or [0, 0]
    sup = await battle_supporters(b) if b["status"] != "pending" else [[], []]
    return {"battle_id": b["battle_id"], "status": b["status"], "minutes": b["minutes"], "supporters": sup,
            "i_host": me in (b["challenger_id"], b["target_id"]), "rematch_of": b.get("rematch_of"),
            "ends_at": iso(b["ends_at"]) if b.get("ends_at") else None, "expires_at": iso(b["expires_at"]) if b["status"] == "pending" else None,
            "my_side": b["stream_ids"].index(sid), "winner": b.get("winner"),
            "sides": [{"stream_id": i, "host": public_user(us[t[0]]) if t and t[0] in us else None,
                       "team": [public_user(us[x]) for x in t[1:] if x in us], "score": sc[n], "taps": (b.get("taps") or [0, 0])[n], "gift_points": (b.get("gift_points") or [0, 0])[n]}
                      for n, (i, t) in enumerate(zip(b["stream_ids"], teams))],
            "i_challenged": b["challenger_id"] == me, "i_am_invited": b["target_id"] == me and b["status"] == "pending",
            "can_tap": b["status"] == "live" and not in_battle and not user.get("ghost"), "my_taps": (b.get("tappers") or {}).get(me, 0),
            "in_battle": in_battle,
            "chat_modes": [(b.get("chat_mode") or {}).get(b["challenger_id"], "merged"), (b.get("chat_mode") or {}).get(b["target_id"], "merged")],
            "my_chat_mode": (b.get("chat_mode") or {}).get(me, "merged") if me in (b["challenger_id"], b["target_id"]) else None}


CHAT_MODES = ("merged", "split")
BATTLE_THEMES = {"liquid_gold", "inferno", "frozen_kingdom", "lightning_storm", "cosmic_void", "black_hole", "royal_palace", "cyberpunk",
                 "ocean_depths", "dragon_realm", "celestial_heaven", "shadow_realm", "money_rain", "diamond_world", "cherry_blossom",
                 "liquid_glass", "holographic_aura"}
CHAT_THEME_KEYS = {"bg", "bubble", "username", "border", "intensity", "speed", "transparency", "density", "glow", "depth", "holo"}


def battle_chat_msg(c: dict) -> dict:
    return {"id": c["id"], "user_id": None if c.get("name") == "VlBΞ Team" else c.get("user_id"), "name": c["name"], "text": c["text"],
            "sub": c.get("sub", False), "ns": c.get("ns"), "fam": c.get("fam"), "fb": c.get("fb"), "fav": c.get("fav"), "av": c.get("av"),
            "is_host": c.get("is_host", False), "tier": c.get("tier"), "gift": c.get("gift"), "sec": c.get("sec", False),
            "kind": c.get("kind"), "created_at": iso(c["created_at"])}


async def battle_chat_for(b: Optional[dict], sid: str, user: dict) -> Optional[dict]:
    """Battle chat state for the live this user is watching, with split-chat privacy enforced here.
    Both chats are side by side only when both hosts keep their chat merged. As soon as either host
    splits, each live community receives only its own chat; the opposing host cannot override it.
    Each side also carries its own moderation settings, RΞF crew and RΞF message labels."""
    if not b:
        return None
    if "stream_ids" not in b and b.get("battle_id"):
        # Callers may pass the public battle state (from battle_for_stream); load the stored battle fields here.
        b = await db.battles.find_one({"battle_id": b["battle_id"]}, {"_id": 0})
        if not b:
            return None
    if sid not in (b.get("stream_ids") or []):
        return None
    sids = b["stream_ids"]
    hosts = [b["challenger_id"], b["target_id"]]
    saved = b.get("chat_mode") or {}
    modes = [saved.get(h, "merged") if saved.get(h) in CHAT_MODES else "merged" for h in hosts]
    my_side = sids.index(sid)
    visible = [0, 1] if modes == ["merged", "merged"] else [my_side]
    streams = {s["stream_id"]: s async for s in db.streams.find({"stream_id": {"$in": sids}}, {"_id": 0, "stream_id": 1, "user_id": 1, "guests": 1})}
    host_docs = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": hosts}}, {"_id": 0, "user_id": 1, "username": 1, "name": 1, "security_ids": 1})}
    rif_sets = {i: set((host_docs.get(hosts[i]) or {}).get("security_ids") or []) for i in (0, 1)}
    host_handles = {i: f"@{((host_docs.get(hosts[i]) or {}).get('username') or (host_docs.get(hosts[i]) or {}).get('name') or 'streamer')}" for i in (0, 1)}
    all_rifs = rif_sets[0] | rif_sets[1]
    rif_us = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": list(all_rifs)}}, {"_id": 0})} if all_rifs else {}
    themes = b.get("chat_theme") or {}
    sett = b.get("chat_settings") or {}
    sides = []
    for i in visible:
        st = streams.get(sids[i]) or {}
        ids_i = team_ids(st) if st else [hosts[i]]
        us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids_i}}, {"_id": 0})}
        cs = await db.stream_chat.find({"stream_id": sids[i], "$or": [{"hidden": {"$ne": True}}, {"user_id": user["user_id"]}]}, {"_id": 0}).sort("created_at", -1).limit(40).to_list(40)
        msgs = []
        for c in reversed(cs):
            m = battle_chat_msg(c)
            author = c.get("user_id")
            rside = None
            if author:
                if author in rif_sets[i]:
                    rside = i
                elif author in rif_sets[1 - i]:
                    rside = 1 - i
            m["rif_side"] = rside
            m["rif_host"] = host_handles[rside] if rside is not None else None
            msgs.append(m)
        cfg = sett.get(hosts[i]) or {}
        sides.append({"index": i, "stream_id": sids[i], "mode": modes[i],
                      "host": public_user(us[ids_i[0]]) if ids_i and ids_i[0] in us else None,
                      "team": [public_user(us[x]) for x in ids_i[1:] if x in us],
                      "rifs": [rif_us[x] for x in sorted(rif_sets[i]) if x in rif_us],
                      "settings": {"slow_sec": int(cfg.get("slow_sec") or 0), "followers_only": bool(cfg.get("followers_only", False)), "sounds": cfg.get("sounds", True) is not False},
                      "chat": msgs, "theme": themes.get(hosts[i])})
    me = user["user_id"]
    role = "host" if me == hosts[my_side] else ("rif" if me in rif_sets[my_side] else ("admin" if user.get("role") == "admin" else "viewer"))
    return {"you_side": my_side, "can_manage": me == hosts[my_side], "can_moderate": role in ("host", "rif", "admin"),
            "my_role": role, "modes": modes, "visible_sides": visible, "sides": sides}


async def battle_supporters(b: dict) -> list:
    """Top 3 gifters per side during this battle; the overall #1 is the battle MVP 👑."""
    rng = {"$gte": b.get("started_at") or b["created_at"]}
    if b.get("ended_at"):
        rng["$lte"] = b["ended_at"]
    rows = await db.stream_gifts.aggregate([
        {"$match": {"stream_id": {"$in": b["stream_ids"]}, "created_at": rng, "test": {"$ne": True}}},
        {"$group": {"_id": {"s": "$stream_id", "u": "$sender_id"}, "coins": {"$sum": "$coins"}, "last": {"$max": "$created_at"}}},
        {"$sort": {"coins": -1, "last": 1}}]).to_list(200)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": list({r["_id"]["u"] for r in rows})}}, {"_id": 0})}
    mvp = next((r["_id"]["u"] for r in rows if r["_id"]["u"] in us), None)
    out = [[], []]
    for r in rows:
        i = b["stream_ids"].index(r["_id"]["s"])
        u = us.get(r["_id"]["u"])
        if u and len(out[i]) < 3:
            out[i].append({"user": public_user(u), "coins": r["coins"], "mvp": r["_id"]["u"] == mvp})
    return out


async def battle_gift_points(sid: str, coins: int):
    """Gifts during a live battle count for the streamer's side (1 coin = 1 point)."""
    b = await db.battles.find_one({"stream_ids": sid, "status": "live", "ends_at": {"$gt": now()}}, {"_id": 0, "battle_id": 1, "stream_ids": 1})
    if b:
        i = b["stream_ids"].index(sid)
        await db.battles.update_one({"battle_id": b["battle_id"], "status": "live"}, {"$inc": {f"score.{i}": coins, f"gift_points.{i}": coins}})


async def my_live_or_403(sid: str, user: dict) -> dict:
    s = await db.streams.find_one({"stream_id": sid, "user_id": user["user_id"], "is_live": True}, {"_id": 0})
    if not s:
        raise HTTPException(403, "Only the streamer can do this from their live")
    return s


async def active_battle(sid: str) -> Optional[dict]:
    return await db.battles.find_one({"stream_ids": sid, "$or": [{"status": "live", "ends_at": {"$gt": now()}}, {"status": "pending", "expires_at": {"$gt": now()}}]}, {"_id": 0})


@api.get("/streams/{sid}/battle/opponents")
async def battle_opponents(sid: str, user=Depends(current_user)):
    """Other streamers live right now that you can challenge (not already in a battle)."""
    await my_live_or_403(sid, user)
    await sweep_streams()
    hidden = await hidden_for(user)
    busy = set(await db.battles.distinct("stream_ids", {"$or": [{"status": "live", "ends_at": {"$gt": now()}}, {"status": "pending", "expires_at": {"$gt": now()}}]}))
    ss = await db.streams.find({"is_live": True, "user_id": {"$nin": hidden + [user["user_id"]]}, "stream_id": {"$nin": list(busy)}}, {"_id": 0}).sort("viewers", -1).limit(30).to_list(30)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [s["user_id"] for s in ss]}}, {"_id": 0})}
    out = []
    for s in ss:
        u = us.get(s["user_id"])
        if u and not u.get("ghost") and not u.get("is_minor") and await can_see(u, user["user_id"]):
            out.append({"stream_id": s["stream_id"], "title": s["title"], "host": public_user(u), "guests": len(s.get("guests") or []), "battle_wins": u.get("battle_wins", 0)})
    return out


@api.post("/streams/{sid}/battle")
async def battle_challenge(sid: str, body: BattleIn, user=Depends(adult_user)):
    s = await my_live_or_403(sid, user)
    if body.minutes not in BATTLE_MINUTES:
        raise HTTPException(400, "Pick 3, 5 or 10 minutes")
    o = await db.streams.find_one({"stream_id": body.stream_id, "is_live": True}, {"_id": 0})
    if not o or o["user_id"] == user["user_id"]:
        raise HTTPException(404, "That streamer isn't live anymore")
    ou = await db.users.find_one({"user_id": o["user_id"]}, {"_id": 0})
    if not ou or ou.get("is_minor") or not await can_see(user, o["user_id"]) or not await can_see(ou, user["user_id"]):
        raise HTTPException(404, "That streamer isn't live anymore")
    if await active_battle(sid) or await active_battle(o["stream_id"]):
        raise HTTPException(409, "One of you is already in a battle")
    b = {"battle_id": new_id("bt"), "stream_ids": [s["stream_id"], o["stream_id"]], "challenger_id": user["user_id"], "target_id": o["user_id"],
         "minutes": body.minutes, "status": "pending", "score": [0, 0], "taps": [0, 0], "gift_points": [0, 0], "tappers": {},
         "created_at": now(), "expires_at": now() + timedelta(seconds=BATTLE_INVITE_SECS)}
    await db.battles.insert_one(dict(b))
    await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": o["stream_id"], "user_id": None, "name": "VlBΞ Team", "kind": "battle",
                                     "text": f"⚔️ @{user.get('username') or user['name']} challenged this live to a {body.minutes}-minute team battle!", "created_at": now()})
    return await battle_for_stream(sid, user)


@api.post("/battles/{bid}/tap")
async def battle_tap(bid: str, body: BattleTapIn, user=Depends(current_user)):
    """Viewers fill a side's vote bar. Battling teams can't tap; each viewer has a tap budget per battle."""
    if body.side not in (0, 1):
        raise HTTPException(400, "Pick a side")
    n = max(1, min(int(body.taps or 1), 10))
    b = await db.battles.find_one({"battle_id": bid, "status": "live", "ends_at": {"$gt": now()}}, {"_id": 0, "stream_ids": 1, "tappers": 1})
    if not b:
        raise HTTPException(409, "This battle isn't running")
    ss = await db.streams.find({"stream_id": {"$in": b["stream_ids"]}}, {"_id": 0, "user_id": 1, "guests": 1, "kicked": 1}).to_list(2)
    if any(user["user_id"] in team_ids(s) for s in ss):
        raise HTTPException(403, "Teams in the battle can't vote")
    if any(user["user_id"] in (s.get("kicked") or []) for s in ss) or user.get("ghost"):
        raise HTTPException(403, "You can't vote in this battle")
    k = (bid, user["user_id"])
    t = time.time()
    if t - _battle_tap_at.get(k, 0) < 0.4:
        raise HTTPException(429, "Easy! Keep tapping, we'll count them together.")
    _battle_tap_at[k] = t
    have = (b.get("tappers") or {}).get(user["user_id"], 0)
    n = min(n, BATTLE_TAP_CAP - have)
    if n <= 0:
        raise HTTPException(429, "You've used all your taps for this battle. Gifts still count!")
    r = await db.battles.update_one({"battle_id": bid, "status": "live", f"tappers.{user['user_id']}": {"$not": {"$gt": BATTLE_TAP_CAP - n}}},
                                    {"$inc": {f"score.{body.side}": n, f"taps.{body.side}": n, f"tappers.{user['user_id']}": n}})
    if not r.modified_count:
        raise HTTPException(429, "You've used all your taps for this battle. Gifts still count!")
    sc = (await db.battles.find_one({"battle_id": bid}, {"_id": 0, "score": 1}))["score"]
    return {"score": sc, "my_taps": have + n, "left": BATTLE_TAP_CAP - have - n}


class BattleChatModeIn(BaseModel):
    mode: str


@api.post("/battles/{bid}/chat-mode")
async def battle_chat_mode(bid: str, body: BattleChatModeIn, user=Depends(current_user)):
    """Each host controls their own side of the battle chat: merged side-by-side or split (own community only)."""
    if body.mode not in CHAT_MODES:
        raise HTTPException(400, "Pick merged or split chat")
    b = await db.battles.find_one({"battle_id": bid}, {"_id": 0})
    if not b or user["user_id"] not in (b["challenger_id"], b["target_id"]):
        raise HTTPException(404, "Battle not found")
    if b["status"] != "live":
        raise HTTPException(409, "Chat modes can change while the battle is live")
    mine = b["stream_ids"][0 if user["user_id"] == b["challenger_id"] else 1]
    await db.battles.update_one({"battle_id": bid, "status": "live"}, {"$set": {f"chat_mode.{user['user_id']}": body.mode}})
    return await battle_for_stream(mine, user)


class BattleThemeIn(BaseModel):
    theme: str
    settings: dict = {}


@api.post("/battles/{bid}/chat-theme")
async def battle_chat_theme(bid: str, body: BattleThemeIn, user=Depends(current_user)):
    """A host styles only their own battle chat side. Viewers receive theme ids + settings, not video."""
    if body.theme not in BATTLE_THEMES:
        raise HTTPException(400, "Pick a battle chat theme")
    b = await db.battles.find_one({"battle_id": bid}, {"_id": 0})
    if not b or user["user_id"] not in (b["challenger_id"], b["target_id"]):
        raise HTTPException(404, "Battle not found")
    if b["status"] not in ("pending", "live"):
        raise HTTPException(409, "The battle is over")
    mine = b["stream_ids"][0 if user["user_id"] == b["challenger_id"] else 1]
    clean = {}
    for k, v in (body.settings or {}).items():
        if k not in CHAT_THEME_KEYS:
            continue
        if isinstance(v, bool):
            clean[k] = v
        elif isinstance(v, (int, float)):
            clean[k] = round(max(0.0, min(3.0, float(v))), 3)
        elif isinstance(v, str) and len(v) <= 24:
            clean[k] = v
    await db.battles.update_one({"battle_id": bid}, {"$set": {f"chat_theme.{user['user_id']}": {"theme": body.theme, "settings": clean}}})
    return await battle_for_stream(mine, user)


class BattleChatSettingsIn(BaseModel):
    slow_sec: Optional[int] = None
    followers_only: Optional[bool] = None
    sounds: Optional[bool] = None
    side: Optional[int] = None  # platform admins pick which host side to moderate


@api.post("/battles/{bid}/chat-settings")
async def battle_chat_settings(bid: str, body: BattleChatSettingsIn, user=Depends(current_user)):
    """Per-host battle chat moderation: slow mode and followers-only chat, plus optional sound cues.
    A host or their own RΞF crew can change only that host's side; the opposing host cannot override it.
    Platform admins can moderate either side: they pass `side` (0 or 1), or target their own side when they host."""
    b = await db.battles.find_one({"battle_id": bid}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Battle not found")
    h0, h1 = b["challenger_id"], b["target_id"]
    uid = user["user_id"]
    is_host = uid in (h0, h1)
    if user.get("role") == "admin" and (not is_host or body.side in (0, 1)):
        if body.side not in (0, 1):
            raise HTTPException(400, "Pick which side to moderate")
        host_uid = (h0, h1)[body.side]
    elif is_host:
        host_uid = uid
    else:
        owners = []
        for h in (h0, h1):
            hu = await db.users.find_one({"user_id": h}, {"_id": 0, "security_ids": 1}) or {}
            if uid in (hu.get("security_ids") or []):
                owners.append(h)
        if len(owners) != 1:
            raise HTTPException(403, "Only this host or their RΞF crew can change this chat")
        host_uid = owners[0]
    if b["status"] != "live":
        raise HTTPException(409, "Chat settings can change while the battle is live")
    updates = {}
    if body.slow_sec is not None:
        if body.slow_sec not in (0, 2, 5, 10, 30):
            raise HTTPException(400, "Pick a slow mode of 0, 2, 5, 10 or 30 seconds")
        updates[f"chat_settings.{host_uid}.slow_sec"] = body.slow_sec
    if body.followers_only is not None:
        updates[f"chat_settings.{host_uid}.followers_only"] = body.followers_only
    if body.sounds is not None:
        updates[f"chat_settings.{host_uid}.sounds"] = body.sounds
    if not updates:
        raise HTTPException(400, "Nothing to change")
    await db.battles.update_one({"battle_id": bid, "status": "live"}, {"$set": updates})
    mine = b["stream_ids"][0 if host_uid == h0 else 1]
    return await battle_for_stream(mine, user)


@api.post("/battles/{bid}/{action}")
async def battle_action(bid: str, action: str, user=Depends(current_user)):
    b = await db.battles.find_one({"battle_id": bid}, {"_id": 0})
    if not b or user["user_id"] not in (b["challenger_id"], b["target_id"]):
        raise HTTPException(404, "Battle not found")
    mine = b["stream_ids"][0 if user["user_id"] == b["challenger_id"] else 1]
    if action == "accept":
        if user["user_id"] != b["target_id"]:
            raise HTTPException(403, "Only the challenged streamer can accept")
        live = await db.streams.count_documents({"stream_id": {"$in": b["stream_ids"]}, "is_live": True})
        if live < 2:
            raise HTTPException(409, "The other streamer isn't live anymore")
        r = await db.battles.update_one({"battle_id": bid, "status": "pending", "expires_at": {"$gt": now()}},
                                        {"$set": {"status": "live", "started_at": now(), "ends_at": now() + timedelta(minutes=b["minutes"])}})
        if not r.modified_count:
            raise HTTPException(409, "This challenge expired")
        for sid in b["stream_ids"]:
            await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": None, "name": "VlBΞ Team", "kind": "battle",
                                             "text": f"⚔️ Battle on! {b['minutes']} minutes. Tap your side's bar and send gifts to win.", "created_at": now()})
    elif action in ("decline", "cancel"):
        if action == "decline" and user["user_id"] != b["target_id"]:
            raise HTTPException(403, "Only the challenged streamer can decline")
        if action == "cancel" and user["user_id"] != b["challenger_id"]:
            raise HTTPException(403, "Only the streamer who sent the challenge can cancel it")
        r = await db.battles.update_one({"battle_id": bid, "status": "pending"}, {"$set": {"status": "declined" if action == "decline" else "cancelled"}})
        if not r.modified_count:
            raise HTTPException(409, "This challenge was already answered")
    elif action == "rematch":
        # Either streamer can ask for an instant rematch from the result banner; the other side gets Accept / Decline.
        if b["status"] != "ended" or _aware(b["ended_at"]) < now() - timedelta(seconds=BATTLE_RESULT_SECS + 40):
            raise HTTPException(409, "Rematches are available right after a battle ends")
        if await db.streams.count_documents({"stream_id": {"$in": b["stream_ids"]}, "is_live": True}) < 2:
            raise HTTPException(409, "The other streamer isn't live anymore")
        if any([await active_battle(i) for i in b["stream_ids"]]):
            raise HTTPException(409, "A rematch is already waiting")
        me_i = 0 if user["user_id"] == b["challenger_id"] else 1
        other = b["target_id"] if me_i == 0 else b["challenger_id"]
        nb = {"battle_id": new_id("bt"), "stream_ids": [b["stream_ids"][me_i], b["stream_ids"][1 - me_i]], "challenger_id": user["user_id"], "target_id": other,
              "minutes": b["minutes"], "status": "pending", "score": [0, 0], "taps": [0, 0], "gift_points": [0, 0], "tappers": {}, "rematch_of": bid,
              "created_at": now(), "expires_at": now() + timedelta(seconds=BATTLE_INVITE_SECS)}
        # Claim the finished battle first so two simultaneous Rematch taps can only create one rematch.
        claim = await db.battles.update_one({"battle_id": bid, "rematch_id": {"$exists": False}}, {"$set": {"rematch_id": nb["battle_id"]}})
        if not claim.modified_count:
            raise HTTPException(409, "A rematch is already waiting")
        await db.battles.insert_one(dict(nb))
        for sid in b["stream_ids"]:
            await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": None, "name": "VlBΞ Team", "kind": "battle",
                                             "text": f"🔁 @{user.get('username') or user['name']} wants a rematch!", "created_at": now()})
    elif action == "end":
        if b["status"] != "live":
            raise HTTPException(409, "This battle isn't running")
        await finish_battle(b, "ended_early")
    else:
        raise HTTPException(400, "Unknown action")
    return await battle_for_stream(mine, user)


# ---------- Explore ----------
@api.get("/explore/streaks")
async def streak_leaders(user=Depends(current_user)):
    """Streamers with the longest on-schedule streaks (weeks in a row going live at their scheduled time)."""
    hid = await hidden_for(user)
    ids = await db.scheduled_lives.distinct("user_id", {"status": "started", "started_at": {"$gte": now() - timedelta(days=15)}, "user_id": {"$nin": hid}})
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids}, "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    rows = [(await schedule_streak(i), i) for i in us]
    rows = sorted([r for r in rows if r[0] > 0], key=lambda r: -r[0])[:20]
    live = await live_now_ids([i for _, i in rows])
    return [{**public_user(us[i]), "streak": n, "badge": n >= STREAK_WEEKS, "is_live": i in live} for n, i in rows]


@api.get("/explore/vybe")
async def explore_vybe(user=Depends(current_user)):
    """Trending VlBΞ posts from the last 2 weeks (likes, comments and reposts), topped up with the newest posts."""
    hidden = await hidden_for(user)
    posts = await db.posts.find({"user_id": {"$nin": hidden}, "created_at": {"$gte": now() - timedelta(days=14)}, "auto_hidden": {"$ne": True}}, {"_id": 0}).to_list(500)
    posts.sort(key=lambda p: len(p.get("likes", [])) * 2 + p.get("comment_count", 0) * 3 + p.get("repost_count", 0) * 4, reverse=True)
    posts = posts[:40]
    if len(posts) < 10:
        seen = [p["post_id"] for p in posts]
        posts += await db.posts.find({"post_id": {"$nin": seen}, "user_id": {"$nin": hidden}, "auto_hidden": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).limit(20).to_list(20)
    return await hydrate_posts(posts, user["user_id"])


_yt_cache: dict = {}


@api.get("/explore/youtube")
async def explore_youtube(region: str = "US", user=Depends(current_user)):
    """Trending YouTube videos (server-side key, cached 10 minutes)."""
    key = os.environ.get("YOUTUBE_API_KEY")
    if not key:
        return {"configured": False, "items": []}
    region = region.upper() if re.fullmatch(r"[A-Za-z]{2}", region or "") else "US"
    c = _yt_cache.get(region)
    if c and c[0] > time.time():
        return {"configured": True, "items": c[1]}
    try:
        async with httpx.AsyncClient(timeout=10) as cl:
            r = await cl.get("https://www.googleapis.com/youtube/v3/videos", params={"part": "snippet,statistics", "chart": "mostPopular", "regionCode": region, "maxResults": 25, "key": key})
        r.raise_for_status()
        data = r.json().get("items", [])
    except Exception as e:
        logger.warning("youtube trending failed: %s", type(e).__name__)
        return {"configured": True, "items": c[1] if c else [], "error": "YouTube trending isn't available right now"}
    items = []
    for it in data:
        sn, stt = it.get("snippet", {}), it.get("statistics", {})
        th = sn.get("thumbnails", {})
        th = th.get("high") or th.get("medium") or th.get("default") or {}
        items.append({"id": it["id"], "title": sn.get("title", ""), "channel": sn.get("channelTitle", ""), "thumbnail": th.get("url"),
                      "views": int(stt["viewCount"]) if stt.get("viewCount") else None, "url": f"https://www.youtube.com/watch?v={it['id']}"})
    _yt_cache[region] = (time.time() + 600, items)
    return {"configured": True, "items": items}


@api.get("/admin/owner-earnings")
async def owner_earnings(user=Depends(current_user)):
    """Private to @user_34ee88: the 10% of cash-outs, week by week (last 12 weeks)."""
    if user.get("email") != OWNER_EMAIL or user.get("role") != "admin":
        raise HTTPException(404, "Not found")
    today = now().replace(hour=0, minute=0, second=0, microsecond=0)
    start = today - timedelta(days=today.weekday() + 7 * 11)
    txs = await db.transactions.find({"user_id": user["user_id"], "type": {"$in": ["platform_fee", "platform_fee_reversed"]},
                                      "created_at": {"$gte": start.replace(tzinfo=None)}}, {"_id": 0, "amount": 1, "created_at": 1}).to_list(20000)
    weeks = [0] * 12
    for t in txs:
        c = t["created_at"].replace(tzinfo=timezone.utc) if t["created_at"].tzinfo is None else t["created_at"]
        i = (c - start).days // 7
        if 0 <= i < 12:
            weeks[i] += t["amount"]
    out = [{"week_start": (start + timedelta(weeks=i)).date().isoformat(), "diamonds": d, "usd": round(d * DIAMOND_USD, 2)} for i, d in enumerate(weeks)]
    return {"weeks": out, "total_diamonds": user.get("platform_diamonds", 0), "this_week": out[-1]}


class PayoutIn(BaseModel):
    diamonds: int
    destination: str
    method: str = "manual"  # manual (Cash App/other) | paypal | upi


@api.post("/wallet/payout")
async def request_payout(body: PayoutIn, user=Depends(adult_user)):
    if len(body.destination.strip()) < 3:
        raise HTTPException(400, "Add your Cash App $cashtag or PayPal email for the payout")
    if body.method not in ("manual", "paypal", "upi"):
        raise HTTPException(400, "Unknown payout method")
    if body.method == "paypal" and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", body.destination.strip()):
        raise HTTPException(400, "Enter the email of your PayPal account")
    if body.method == "upi" and not re.match(r"^[\w.\-]{2,256}@[a-zA-Z]{2,64}$", body.destination.strip()):
        raise HTTPException(400, "Enter a valid UPI ID, like name@bank")
    if body.diamonds < MIN_PAYOUT_DIAMONDS:
        raise HTTPException(400, f"Minimum cash-out is {MIN_PAYOUT_DIAMONDS:,} diamonds")
    if user.get("suspended"):
        raise HTTPException(403, "Account suspended")
    if await db.payouts.find_one({"user_id": user["user_id"], "status": {"$in": ["pending", "sending"]}}):
        raise HTTPException(409, "You already have a cash-out request in review")
    # atomic per-user lock so two taps at once can't both cash out
    lock = await db.payout_locks.update_one({"user_id": user["user_id"], "until": {"$lt": now()}},
                                            {"$set": {"until": now() + timedelta(seconds=10)}}, upsert=False)
    if not lock.modified_count:
        try:
            await db.payout_locks.insert_one({"user_id": user["user_id"], "until": now() + timedelta(seconds=10)})
        except Exception:
            raise HTTPException(409, "You already have a cash-out request in review")
    # re-check under the lock: a request that passed the check above before another payout was inserted must not slip through
    if await db.payouts.find_one({"user_id": user["user_id"], "status": {"$in": ["pending", "sending"]}}):
        await db.payout_locks.delete_one({"user_id": user["user_id"]})
        raise HTTPException(409, "You already have a cash-out request in review")
    r = await db.users.update_one({"user_id": user["user_id"], "diamonds_balance": {"$gte": body.diamonds}},
                                  {"$inc": {"diamonds_balance": -body.diamonds}})
    if not r.modified_count:
        await db.payout_locks.delete_one({"user_id": user["user_id"]})
        raise HTTPException(402, "Not enough diamonds")
    await db.users.update_one({"user_id": user["user_id"]}, {"$unset": {"cashout_boost": ""}})
    gross = round(body.diamonds * DIAMOND_USD, 2)
    is_owner = user.get("email") == OWNER_EMAIL  # only the owner skips the fee
    fee = 0.0 if is_owner else round(gross * PLATFORM_FEE, 2)
    fee_diamonds = 0 if is_owner else int(round(body.diamonds * PLATFORM_FEE))
    if fee_diamonds:  # hidden: 10% of every cash-out goes to the owner's diamonds (updates, operations, maintenance)
        owner = await db.users.find_one({"email": OWNER_EMAIL}, {"_id": 0, "user_id": 1})
        if owner:
            await db.users.update_one({"user_id": owner["user_id"]}, {"$inc": {"diamonds_balance": fee_diamonds, "platform_diamonds": fee_diamonds}})
            await db.transactions.insert_one({"tx_id": new_id("tx"), "user_id": owner["user_id"], "type": "platform_fee", "amount": fee_diamonds,
                                              "ref": user["user_id"], "created_at": now()})
    p = {"payout_id": new_id("pay"), "user_id": user["user_id"], "destination": body.destination.strip()[:120], "diamonds": body.diamonds,
         "gross_usd": gross, "platform_fee_usd": fee, "fee_diamonds": fee_diamonds, "usd": round(gross - fee, 2), "method": body.method, "priority": bool(user.get("cashout_boost")),
         "status": "pending", "created_at": now()}
    await db.payouts.insert_one(dict(p))
    await db.payout_locks.delete_one({"user_id": user["user_id"]})
    await ledger(user["user_id"], "payout_request", -body.diamonds, p["payout_id"], {"usd": p["usd"], "fee_usd": fee})
    # admin wallet only receives money when a streamer cashes out (10% platform share)
    await db.admin_wallet.update_one({"_id": "platform"}, {"$inc": {"balance_usd": fee, "lifetime_usd": fee}}, upsert=True)
    await db.admin_ledger.insert_one({"entry_id": new_id("fee"), "payout_id": p["payout_id"], "streamer_id": user["user_id"],
                                      "streamer": user.get("username"), "gross_usd": gross, "fee_usd": fee, "created_at": now()})
    return {"payout_id": p["payout_id"], "usd": p["usd"], "gross_usd": gross, "platform_fee_usd": fee, "status": "pending"}


@api.get("/admin/wallet")
async def admin_wallet(user=Depends(current_user)):
    if not wallet_admin_allowed(user, OWNER_EMAIL, os.environ.get("ADMIN_EMAIL")):
        raise HTTPException(403, "Platform wallet access is restricted")
    w = await db.admin_wallet.find_one({"_id": "platform"}) or {}
    entries = await db.admin_ledger.find({}, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
    pending = await db.payouts.count_documents({"status": "pending"})
    mails = await db.owner_payouts.find({}, {"_id": 0}).sort("created_at", -1).limit(10).to_list(10)
    return {"balance_usd": round(w.get("balance_usd", 0), 2), "lifetime_usd": round(w.get("lifetime_usd", 0), 2), "fee_percent": int(PLATFORM_FEE * 100),
            "pending_payouts": pending, "mail_to": OWNER_MAIL, "mail_requests": [{**m, "created_at": iso(m["created_at"])} for m in mails], "entries": [{**e, "created_at": iso(e["created_at"])} for e in entries]}


@api.post("/admin/wallet/mail-payout")
async def admin_mail_payout(user=Depends(current_user)):
    """Owner asks for all platform profits to be mailed as a check to the owner's address."""
    if not wallet_admin_allowed(user, OWNER_EMAIL, os.environ.get("ADMIN_EMAIL")):
        raise HTTPException(403, "Platform wallet access is restricted")
    w = await db.admin_wallet.find_one_and_update({"_id": "platform", "balance_usd": {"$gt": 0}}, [{"$set": {"_last": "$balance_usd", "balance_usd": 0}}],
                                                  return_document=True)
    if not w:
        raise HTTPException(400, "There are no profits to send yet")
    amt = round(w.get("_last", 0), 2)
    rec = {"id": new_id("mail"), "usd": amt, "mail_to": OWNER_MAIL, "status": "requested", "created_at": now()}
    await db.owner_payouts.insert_one(dict(rec))
    await db.admin_ledger.insert_one({"type": "owner_mail_payout", "usd": -amt, "ref": rec["id"], "created_at": now()})
    bg(ig.send_email(user.get("email"), "VlBΞ profits check requested", ig.email_shell("Check requested",
        f"<p>${amt:,.2f} in VlBΞ profits is set to be mailed by check to:</p><p>{OWNER_MAIL['name']}<br>{OWNER_MAIL['line1']}<br>"
        f"{OWNER_MAIL['city']}, {OWNER_MAIL['state']} {OWNER_MAIL['zip']}</p>")))
    rec.pop("_id", None)
    return {**rec, "created_at": iso(rec["created_at"])}


# ---------------- Admin control (ghost admin only) ----------------


@api.get("/admin/users")
async def admin_users(q: str = "", user=Depends(admin_only)):
    filt = {"user_id": {"$ne": user["user_id"]}}
    if q:
        filt["$or"] = [{"name": {"$regex": re.escape(q), "$options": "i"}}, {"username": {"$regex": re.escape(q), "$options": "i"}},
                       {"email": {"$regex": re.escape(q), "$options": "i"}}]
    us = await db.users.find(filt, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    return [{**public_user(u), "email": u.get("email"), "suspended": bool(u.get("suspended")), "suspended_reason": u.get("suspended_reason"),
             "banned_until": iso(u.get("banned_until")), "coins": u.get("coins", 0), "diamonds_balance": u.get("diamonds_balance", 0)} for u in us]


class AdminBanIn(BaseModel):
    reason: str = ""


@api.post("/admin/users/{uid}/ban")
async def admin_ban(uid: str, body: Optional[AdminBanIn] = None, user=Depends(admin_only)):
    if uid == user["user_id"] or not await db.users.find_one({"user_id": uid}):
        raise HTTPException(404, "User not found")
    await ban_user(uid, "admin", {"by": user["user_id"], "note": (body.reason if body else "")[:300]})
    return {"banned": True}


@api.post("/admin/users/{uid}/unban")
async def admin_unban(uid: str, user=Depends(admin_only)):
    if not await db.users.find_one({"user_id": uid}):
        raise HTTPException(404, "User not found")
    await db.users.update_one({"user_id": uid}, {"$set": {"suspended": False}, "$unset": {"suspended_reason": "", "banned_until": ""}})
    await db.moderation_events.insert_one({"user_id": uid, "type": "admin_unban", "by": user["user_id"], "created_at": now()})
    return {"banned": False}


@api.post("/admin/streams/{sid}/end")
async def admin_end_stream(sid: str, user=Depends(admin_only)):
    await db.streams.update_one({"stream_id": sid}, {"$set": {"is_live": False, "ended_reason": "admin", "ended_at": now()}})
    return {"ok": True}


# ---------------- Content reports (posts, comments, live chat, messages, profiles, lives) ----------------
REPORT_REASONS = {"spam": "Spam", "harassment": "Harassment or bullying", "hate": "Hate speech", "nudity": "Nudity or sexual content",
                  "violence": "Violence or threats", "child_safety": "Child safety", "scam": "Scam or fraud", "copyright": "Copyright infringement", "other": "Something else"}


class ReportIn(BaseModel):
    kind: str
    target_id: str
    reason: str
    note: str = ""


async def report_target(kind: str, tid: str, user: dict) -> Optional[dict]:
    """Owner + a snapshot of what was reported (kept even if the content is later deleted)."""
    if kind in ("post", "loopz"):
        p = await db.posts.find_one({"post_id": tid}, {"_id": 0})
        return p and {"owner_id": p["user_id"], "text": p.get("caption", ""), "image": p.get("image") or p.get("thumbnail"), "post_id": tid}
    if kind == "comment":
        c = await db.comments.find_one({"comment_id": tid}, {"_id": 0})
        return c and {"owner_id": c["user_id"], "text": c.get("text", ""), "image": c.get("image") or c.get("gif"), "post_id": c["post_id"]}
    if kind == "stream_chat":
        c = await db.stream_chat.find_one({"id": tid}, {"_id": 0})
        return c and c.get("user_id") and {"owner_id": c["user_id"], "text": c.get("text", ""), "stream_id": c["stream_id"]}
    if kind == "glimpse":
        g = await db.glimpses.find_one({"glimpse_id": tid}, {"_id": 0})
        return g and await glimpse_can_view(user, g) and {"owner_id": g["user_id"], "text": g.get("text", ""), "image": g.get("media_path"), "glimpse_id": tid}
    if kind == "message":
        m = await db.messages.find_one({"message_id": tid, "recipient_id": user["user_id"]}, {"_id": 0})  # only messages sent to you
        return m and {"owner_id": m["sender_id"], "text": m.get("text", ""), "image": m.get("image")}
    if kind == "user":
        u = await db.users.find_one({"user_id": tid}, {"_id": 0, "user_id": 1, "bio": 1, "avatar": 1})
        return u and {"owner_id": tid, "text": u.get("bio", ""), "image": u.get("avatar")}
    if kind == "stream":
        st = await db.streams.find_one({"stream_id": tid}, {"_id": 0})
        return st and {"owner_id": st["user_id"], "text": st.get("title", ""), "image": st.get("thumbnail"), "stream_id": tid}
    return None


@api.post("/reports")
async def report_content(body: ReportIn, user=Depends(current_user)):
    if body.reason not in REPORT_REASONS:
        raise HTTPException(400, "Pick a reason")
    t = await report_target(body.kind, body.target_id, user)
    if not t or not await can_see(user, t["owner_id"]):
        raise HTTPException(404, "We couldn't find that")
    if t["owner_id"] == user["user_id"]:
        raise HTTPException(400, "You can't report yourself")
    q = {"kind": body.kind, "target_id": body.target_id, "reporter_id": user["user_id"], "status": "open"}
    if await db.reports.find_one(q, {"_id": 1}):
        return {"ok": True, "already": True}
    await db.reports.insert_one({**q, "id": new_id("rep"), "reason": body.reason, "note": body.note.strip()[:300], **t, "created_at": now()})
    n = len(await db.reports.distinct("reporter_id", {"kind": body.kind, "target_id": body.target_id, "status": "open"}))
    if body.kind in ("post", "loopz") and n >= AUTO_HIDE_REPORTERS:  # hide from feeds until an admin reviews
        r = await db.posts.update_one({"post_id": body.target_id, "auto_hidden": {"$ne": True}}, {"$set": {"auto_hidden": True, "hidden_at": now()}})
        if r.modified_count:
            await notify_post_hidden(t["owner_id"])
    elif body.kind == "comment" and n >= AUTO_HIDE_COMMENT_REPORTERS:
        if (await db.comments.update_one({"comment_id": body.target_id, "auto_hidden": {"$ne": True}}, {"$set": {"auto_hidden": True}})).modified_count:
            await db.posts.update_one({"post_id": t["post_id"], "comment_count": {"$gt": 0}}, {"$inc": {"comment_count": -1}})  # hidden ones don't count
    elif body.kind == "stream_chat" and n >= AUTO_HIDE_COMMENT_REPORTERS:
        await db.stream_chat.update_one({"id": body.target_id}, {"$set": {"hidden": True, "auto_hidden": True}})
    return {"ok": True}


async def notify_post_hidden(owner_id: str):
    """Hidden Post Notice: a message from the official VlBΞ Admin contact."""
    a = await db.users.find_one({"role": "admin", "user_id": {"$ne": owner_id}}, {"_id": 0, "user_id": 1}, sort=[("created_at", 1)])
    if a:
        await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(a["user_id"], owner_id), "sender_id": a["user_id"], "recipient_id": owner_id,
                                      "kind": "post_hidden", "created_at": now(),
                                      "text": "🙈 VlBΞ Safety: one of your posts was reported by several people, so it's hidden from feeds while we review it. You can still see it on your profile — tap \"Ask for a second look\" on the post if you think it's a mistake."})


@api.post("/posts/{pid}/review-request")
async def post_review_request(pid: str, user=Depends(current_user)):
    """Owner of an auto-hidden post asks the team for a quick second look."""
    r = await db.posts.update_one({"post_id": pid, "user_id": user["user_id"], "auto_hidden": True, "review_requested": {"$ne": True}},
                                  {"$set": {"review_requested": True, "review_requested_at": now()}})
    eta = await review_eta_hours()
    if not r.modified_count:
        p = await db.posts.find_one({"post_id": pid, "user_id": user["user_id"]}, {"_id": 0, "auto_hidden": 1, "review_requested": 1})
        if not p or not p.get("auto_hidden"):
            raise HTTPException(404, "This post isn't under review")
        return {"ok": True, "already": True, "eta_hours": eta}
    return {"ok": True, "eta_hours": eta}


REPORT_OUTCOMES = {"open": "Under review", "dismissed": "Reviewed — we didn't find a rule break",
                   "remove": "Reviewed — the content was removed", "ban": "Reviewed — the content was removed and the account was restricted"}
KIND_LABELS = {"post": "Post", "loopz": "LOOPZ", "loopz_sound": "Sound", "comment": "Comment", "stream_chat": "Live chat message", "message": "Message", "user": "Profile", "stream": "Live"}
REPEAT_REPORTERS = 3  # different people reporting one account → flagged in the admin Reports tab
AUTO_HIDE_REPORTERS = 5  # different people reporting one post → hidden from feeds until reviewed
AUTO_HIDE_COMMENT_REPORTERS = 3  # different people reporting a comment or live chat message → hidden until reviewed


@api.post("/me/safety-checkin")
async def safety_checkin_seen(user=Depends(current_user)):
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"safety_checkin_seen": True}})
    return {"ok": True}


@api.get("/me/reports")
async def my_reports(peek: bool = False, user=Depends(current_user)):
    """Your reports and what the VlBΞ team did. peek=true doesn't mark updates as seen."""
    rs = await db.reports.find({"reporter_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
    seen = user.get("reports_seen_at")
    if seen and seen.tzinfo is None:
        seen = seen.replace(tzinfo=timezone.utc)
    def closed(r):
        c = r.get("closed_at")
        return c.replace(tzinfo=timezone.utc) if c and c.tzinfo is None else c
    unseen = sum(1 for r in rs if r["status"] != "open" and closed(r) and (not seen or closed(r) > seen))
    if not peek and unseen:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"reports_seen_at": now()}})
    items = [{"id": r["id"], "kind": r["kind"], "kind_label": KIND_LABELS.get(r["kind"], r["kind"]), "reason_label": REPORT_REASONS.get(r["reason"], r["reason"]),
              "snippet": (r.get("text") or "")[:120], "status": r["status"],
              "outcome": REPORT_OUTCOMES["open" if r["status"] == "open" else "dismissed" if r["status"] == "dismissed" else r.get("action", "remove")],
              "created_at": iso(r["created_at"]), "closed_at": iso(closed(r)) if closed(r) else None,
              "new": bool(r["status"] != "open" and closed(r) and (not seen or closed(r) > seen))} for r in rs]
    return {"unseen": unseen, "items": items}


@api.get("/admin/report-stats")
async def admin_report_stats(user=Depends(admin_only)):
    """Most common report reasons: this week (last 7 days) vs the week before."""
    t = now()
    async def week(a, b):
        return {c["_id"]: c["n"] async for c in db.reports.aggregate([{"$match": {"created_at": {"$gte": a, "$lt": b}}}, {"$group": {"_id": "$reason", "n": {"$sum": 1}}}])}
    cur, prev = await week(t - timedelta(days=7), t), await week(t - timedelta(days=14), t - timedelta(days=7))
    rows = sorted([{"reason": k, "label": v, "count": cur.get(k, 0), "prev": prev.get(k, 0)} for k, v in REPORT_REASONS.items()], key=lambda r: (-r["count"], -r["prev"]))
    return {"total": sum(cur.values()), "prev_total": sum(prev.values()), "reasons": rows}


@api.get("/admin/review-leaderboard")
async def admin_review_leaderboard(user=Depends(admin_only)):
    """Who reviewed reports this week (one review = one reported thing closed) and their average time to act."""
    rows = await db.reports.aggregate([
        {"$match": {"status": {"$ne": "open"}, "closed_at": {"$gte": now() - timedelta(days=7)}, "by": {"$ne": None}}},
        {"$group": {"_id": {"by": "$by", "t": {"$concat": ["$kind", ":", "$target_id"]}, "c": "$closed_at"}, "first": {"$min": "$created_at"}, "action": {"$first": "$action"}}},
        {"$group": {"_id": "$_id.by", "reviews": {"$sum": 1}, "ms": {"$avg": {"$subtract": ["$_id.c", "$first"]}},
                    "removed": {"$sum": {"$cond": [{"$in": ["$action", ["remove", "ban"]]}, 1, 0]}}}},
        {"$sort": {"reviews": -1}}]).to_list(50)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["_id"] for r in rows]}}, {"_id": 0, "user_id": 1, "username": 1, "name": 1})}
    return [{"user_id": r["_id"], "username": us.get(r["_id"], {}).get("username") or us.get(r["_id"], {}).get("name") or "admin",
             "reviews": r["reviews"], "removed": r["removed"], "avg_hours": round((r["ms"] or 0) / 3600000, 1)} for r in rows]


class CoinRestoreIn(BaseModel):
    transactions: list[dict] = []  # [{transaction_id, product_id, purchase_date}] from the store SDK


@api.post("/wallet/restore")
async def wallet_restore(body: CoinRestoreIn, user=Depends(current_user)):
    """Missing coins? Recheck the phone's recent store purchases. Coins are only added for purchases the store's
    signed webhook already confirmed; anything else goes to the team to check (never credited on the app's word)."""
    credited = coins = already = 0
    pending = []
    for t in body.transactions[:50]:
        txn, pid = str(t.get("transaction_id") or "")[:120], str(t.get("product_id") or "")
        pack = PACK_MAP.get(pid)
        if not txn or not pack:
            continue
        o = await db.orders.find_one({"order_id": f"rc_{txn}"}, {"_id": 0})
        if o and o.get("user_id") != user["user_id"]:
            # Do not reveal another account's transaction or reassign it.
            pending.append(pid)
            continue
        if o and o.get("credited"):
            already += 1
            continue
        if o and o["user_id"] == user["user_id"]:
            if await credit_order(o):
                credited, coins = credited + 1, coins + o["coins"]
            continue
        # A client-reported transaction ID alone is not proof of ownership.
        # Unlinked/anonymous purchases remain eligible for the existing staff verification flow.
        um = await db.iap_unmatched.find_one({"txn": txn, "product_id": pid, "app_user_id": user["user_id"]}, {"_id": 0})
        if um:
            o = {"order_id": f"rc_{txn}", "user_id": user["user_id"], "pack_id": pack["id"], "coins": pack["coins"] + pack["bonus"], "usd": pack["usd"],
                 "status": "pending", "credited": False, "created_at": now(), "provider": "app store" if um.get("store") == "APP_STORE" else "google play",
                 "rc_event_id": um.get("rc_event_id"), "environment": um.get("environment"), "restored": True}
            try:
                await db.orders.insert_one(dict(o))
            except DuplicateKeyError:
                continue
            if await credit_order(o):
                credited, coins = credited + 1, coins + o["coins"]
            # Keep the provider evidence until the order exists and is durably credited.
            done = await db.orders.find_one({"order_id": o["order_id"], "user_id": user["user_id"], "credited": True}, {"_id": 1})
            if done:
                await db.iap_unmatched.delete_one({"txn": txn, "product_id": pid, "app_user_id": user["user_id"]})
            continue
        if not o:
            try:
                await db.coin_claims.update_one({"txn": txn}, {"$setOnInsert": {"txn": txn, "user_id": user["user_id"], "product_id": pid,
                                                "purchase_date": str(t.get("purchase_date") or "")[:40], "status": "open", "created_at": now()}}, upsert=True)
            except DuplicateKeyError:
                pass  # concurrent restore already opened the same claim
            pending.append(pid)
    return {"credited": credited, "coins": coins, "already": already, "pending": len(pending)}


@api.get("/admin/coin-claims")
async def admin_coin_claims(user=Depends(admin_only)):
    cs = await db.coin_claims.find({"status": "open"}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    us = {u["user_id"]: u.get("username") async for u in db.users.find({"user_id": {"$in": [c["user_id"] for c in cs]}}, {"_id": 0, "user_id": 1, "username": 1})}
    return [{**c, "created_at": iso(c["created_at"]), "username": us.get(c["user_id"], "deleted"), "coins": (lambda p: p["coins"] + p["bonus"] if p else 0)(PACK_MAP.get(c["product_id"]))} for c in cs]


@api.post("/admin/coin-claims/{txn}/{action}")
async def admin_coin_claim_action(txn: str, action: str, user=Depends(admin_only)):
    """approve (after checking the transaction in the RevenueCat dashboard) or reject."""
    if action not in ("approve", "reject"):
        raise HTTPException(404, "Claim not found")
    # atomic open->closed transition: of two admins approving/rejecting at once, only one wins
    c = await db.coin_claims.find_one_and_update(
        {"txn": txn, "status": "open"},
        {"$set": {"status": "approved" if action == "approve" else "rejected", "by": user["user_id"], "closed_at": now()}},
        projection={"_id": 0}, return_document=ReturnDocument.BEFORE)
    if not c:
        raise HTTPException(404, "Claim not found")
    pack = PACK_MAP.get(c["product_id"])
    n = (pack["coins"] + pack["bonus"]) if pack else 0
    text = (f"🪙 VlBΞ Support: good news — we confirmed your store purchase and added {n:,} coins to your wallet." if action == "approve"
            else "🪙 VlBΞ Support: we checked your missing-coins request but couldn't find a matching paid purchase in the store, so no coins were added. "
                 "If you were charged, reply here with your store receipt and we'll look again.")
    if action == "approve" and pack:
        o = {"order_id": f"rc_{txn}", "user_id": c["user_id"], "pack_id": pack["id"], "coins": pack["coins"] + pack["bonus"], "usd": pack["usd"],
             "status": "pending", "credited": False, "created_at": now(), "provider": "store (manual check)", "approved_by": user["user_id"]}
        try:
            await db.orders.insert_one(dict(o))
        except DuplicateKeyError:
            return {"ok": True, "already": True}
        try:
            await credit_order(o)
        except Exception:
            # roll the claim back to open if the uncredited order can be removed, so the admin can retry
            r = await db.orders.delete_one({"order_id": o["order_id"], "credited": False})
            if r.deleted_count:
                await db.coin_claims.update_one({"txn": txn, "status": "approved"}, {"$set": {"status": "open"}, "$unset": {"by": "", "closed_at": ""}})
            raise
    await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(user["user_id"], c["user_id"]), "sender_id": user["user_id"],
                                  "recipient_id": c["user_id"], "kind": "report_update", "text": text, "created_at": now()})
    return {"ok": True}


@api.get("/admin/safety-digest")
async def admin_safety_digest(user=Depends(admin_only)):
    """Preview this week's numbers (sending is POST only)."""
    return await safety_digest_data()


@api.post("/admin/safety-digest")
async def admin_safety_digest_send(user=Depends(admin_only)):
    if not ig.email_ready():
        raise HTTPException(503, "Email isn't set up, so the digest can't be sent")
    return {"sent": await send_safety_digest(force=True)}


async def support_waiting_count() -> int:
    """People whose latest message to VlBΞ Admin hasn't been answered yet."""
    aids = await staff_admin_ids()
    ins = {r["_id"]: r["at"] async for r in db.messages.aggregate([{"$match": {"recipient_id": {"$in": aids}, "sender_id": {"$nin": aids}}},
                                                                    {"$group": {"_id": "$sender_id", "at": {"$max": "$created_at"}}}])}
    if not ins:
        return 0
    outs = {r["_id"]: r["at"] async for r in db.messages.aggregate([{"$match": {"sender_id": {"$in": aids}, "recipient_id": {"$in": list(ins)},
                                                                                "kind": {"$nin": ["post_hidden", "report_update"]}}},
                                                                     {"$group": {"_id": "$recipient_id", "at": {"$max": "$created_at"}}}])}
    return sum(1 for u, at in ins.items() if u not in outs or _aware(at) > _aware(outs[u]))


async def staff_admin_ids() -> list:
    return [a["user_id"] async for a in db.users.find({"role": "admin"}, {"_id": 0, "user_id": 1})]


SUPPORT_TAGS = ("billing", "safety", "bug")
_overdue_check = {"at": None}


async def send_support_overdue_alerts():
    """Overdue reminder: once per waiting stretch, ping every admin in the app when someone has waited 2+ hours for help."""
    t = now()
    if _overdue_check["at"] and t - _overdue_check["at"] < timedelta(minutes=5):
        return
    _overdue_check["at"] = t
    aids = await staff_admin_ids()
    for r in await admin_support(user={}):
        since = r.get("waiting_since")
        if not (r["needs_reply"] and since and _aware(datetime.fromisoformat(since)) < t - timedelta(hours=2)):
            continue
        uid = r["user"]["user_id"]
        res = await db.support_overdue_pings.update_one({"user_id": uid, "since": since}, {"$setOnInsert": {"created_at": t}}, upsert=True)
        if not res.upserted_id:
            continue  # already reminded for this wait
        await db.live_alerts.insert_many([{"alert_id": new_id("la"), "kind": "support_overdue", "user_id": a, "host_id": uid, "stream_id": None,
                                           "title": (r.get("last_text") or "")[:80], "created_at": t} for a in aids])


class TagsIn(BaseModel):
    tags: List[str] = []


@api.post("/admin/support/{uid}/tags")
async def set_support_tags(uid: str, body: TagsIn, user=Depends(admin_only)):
    tags = [x for x in SUPPORT_TAGS if x in {t.lower() for t in body.tags}]
    if len(tags) != len({t.lower() for t in body.tags}):
        raise HTTPException(400, "Tags must be billing, safety or bug")
    if not await db.users.find_one({"user_id": uid}, {"_id": 1}):
        raise HTTPException(404, "User not found")
    await db.support_tags.update_one({"user_id": uid}, {"$set": {"tags": tags, "updated_by": user["user_id"], "updated_at": now()}}, upsert=True)
    return {"ok": True, "tags": tags}


@api.get("/admin/support/trend")
async def support_rating_trend(user=Depends(admin_only)):
    """Satisfaction Trend: 👍 vs 👎 on admin answers for each of the last 8 weeks (Monday-start, UTC), oldest first."""
    t = now()
    this_week = (t - timedelta(days=t.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    weeks = [this_week - timedelta(weeks=i) for i in range(7, -1, -1)]
    out = [{"week": w.date().isoformat(), "up": 0, "down": 0} for w in weeks]
    async for m in db.messages.find({"sender_id": {"$in": await staff_admin_ids()}, "rating": {"$in": ["up", "down"]}, "rated_at": {"$gte": weeks[0]}},
                                    {"_id": 0, "rating": 1, "rated_at": 1}):
        i = (_aware(m["rated_at"]) - weeks[0]).days // 7
        if 0 <= i < 8:
            out[i][m["rating"]] += 1
    return out


@api.get("/admin/support/stats")
async def admin_support_stats(user=Depends(admin_only)):
    """Support Response Times: this week's (since Monday, UTC) average wait from a person's first unanswered
    message to an admin's reply — for the signed-in admin and for the whole team. Automatic Safety notices don't count."""
    aids = set(await staff_admin_ids())
    t = now()
    week = (t - timedelta(days=t.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    q = {"$or": [{"sender_id": {"$in": list(aids)}}, {"recipient_id": {"$in": list(aids)}}],
         "created_at": {"$gte": week - timedelta(days=30)}, "kind": {"$nin": ["post_hidden", "report_update"]}}
    pending, waits = {}, []  # person -> when they first wrote since the last admin reply
    async for m in db.messages.find(q, {"_id": 0, "sender_id": 1, "recipient_id": 1, "created_at": 1}).sort("created_at", 1):
        s_, r_ = m["sender_id"], m["recipient_id"]
        if s_ not in aids and r_ in aids:
            pending.setdefault(s_, _aware(m["created_at"]))
        elif s_ in aids and r_ not in aids and r_ in pending:
            at = _aware(m["created_at"])
            start = pending.pop(r_)
            if at >= week:
                waits.append((s_, (at - start).total_seconds() / 60))

    def summary(rows):
        return {"avg_minutes": round(sum(w for _, w in rows) / len(rows), 1) if rows else None, "count": len(rows)}
    ratings = {"mine": {"up": 0, "down": 0}, "team": {"up": 0, "down": 0}}
    async for m in db.messages.find({"sender_id": {"$in": list(aids)}, "rating": {"$in": ["up", "down"]}, "rated_at": {"$gte": week}},
                                    {"_id": 0, "sender_id": 1, "rating": 1}):
        ratings["team"][m["rating"]] += 1
        if m["sender_id"] == user["user_id"]:
            ratings["mine"][m["rating"]] += 1
    return {"mine": {**summary([w for w in waits if w[0] == user["user_id"]]), **ratings["mine"]}, "team": {**summary(waits), **ratings["team"]}}


@api.get("/admin/support")
async def admin_support(user=Depends(admin_only)):
    """One inbox for replies people send to "VlBΞ Admin" (any admin account)."""
    aids = await staff_admin_ids()
    rows = await db.messages.aggregate([
        {"$match": {"recipient_id": {"$in": aids}, "sender_id": {"$nin": aids}}}, {"$sort": {"created_at": -1}},
        {"$group": {"_id": "$sender_id", "text": {"$first": "$text"}, "at": {"$first": "$created_at"}, "n": {"$sum": 1}}},
        {"$sort": {"at": -1}}, {"$limit": 100}]).to_list(100)
    last_staff = {r["_id"]: r["at"] async for r in db.messages.aggregate([{"$match": {"sender_id": {"$in": aids}, "recipient_id": {"$in": [r["_id"] for r in rows]},
                                                                                     "kind": {"$nin": ["post_hidden", "report_update"]}}},
                                                                         {"$group": {"_id": "$recipient_id", "at": {"$max": "$created_at"}}}])}
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["_id"] for r in rows]}}, {"_id": 0})}
    out = []
    for r in rows:
        if r["_id"] not in us:
            continue
        needs = _aware(r["at"]) > _aware(last_staff[r["_id"]]) if r["_id"] in last_staff else True
        since = None
        if needs:  # Reply Goal Alerts: when their oldest unanswered message arrived
            fq = {"sender_id": r["_id"], "recipient_id": {"$in": aids}}
            if r["_id"] in last_staff:
                fq["created_at"] = {"$gt": last_staff[r["_id"]]}
            first = await db.messages.find_one(fq, {"_id": 0, "created_at": 1}, sort=[("created_at", 1)])
            since = iso(first["created_at"]) if first else iso(r["at"])
        out.append({"user": public_user(us[r["_id"]]), "last_text": r["text"], "last_at": iso(r["at"]), "needs_reply": needs, "waiting_since": since})
    # Low Rating Follow-Up: their latest admin answer got 👎, so another admin should step in (cleared by any new admin reply)
    if out:
        latest = {x["_id"]: x["rating"] async for x in db.messages.aggregate([
            {"$match": {"sender_id": {"$in": aids}, "recipient_id": {"$in": [o["user"]["user_id"] for o in out]}, "kind": {"$nin": list(AUTO_KINDS)}}},
            {"$sort": {"created_at": -1}}, {"$group": {"_id": "$recipient_id", "rating": {"$first": "$rating"}}}])}
        for o in out:
            o["low_rated"] = latest.get(o["user"]["user_id"]) == "down"
        tags = {t["user_id"]: t.get("tags", []) async for t in db.support_tags.find({"user_id": {"$in": [o["user"]["user_id"] for o in out]}}, {"_id": 0})}
        for o in out:
            o["tags"] = tags.get(o["user"]["user_id"], [])
    # Overdue First: anyone waiting over an hour goes to the top, longest wait first; everything else stays newest first
    hour_ago = now() - timedelta(hours=1)
    overdue = sorted([o for o in out if o["needs_reply"] and o["waiting_since"] and _aware(datetime.fromisoformat(o["waiting_since"])) < hour_ago],
                     key=lambda o: o["waiting_since"])
    return overdue + [o for o in out if o not in overdue]


@api.get("/admin/support/{uid}")
async def admin_support_thread(uid: str, user=Depends(admin_only)):
    aids = await staff_admin_ids()
    ms = await db.messages.find({"$or": [{"sender_id": uid, "recipient_id": {"$in": aids}}, {"recipient_id": uid, "sender_id": {"$in": aids}}]},
                                {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    return [{"message_id": m["message_id"], "from_staff": m["sender_id"] in aids, "text": m.get("text", ""), "created_at": iso(m["created_at"]),
             "rating": m.get("rating")} for m in reversed(ms)]


class SupportReplyIn(BaseModel):
    text: str


DEFAULT_SAVED_REPLIES = [
    "Thanks for reaching out! We're looking into this and will get back to you shortly.",
    "Sorry about that! Please try closing and reopening the app, then let us know if it still happens.",
    "Your missing coins have been checked. Open Wallet › Missing coins? to see the update.",
    "Thanks for the report. Our team has reviewed it and taken action where needed.",
    "You can manage blocking and reporting anytime in Settings › Safety Center.",
]


@api.get("/admin/saved-replies")
async def saved_replies(user=Depends(admin_only)):
    if not await db.saved_replies.find_one({}):
        await db.saved_replies.insert_many([{"reply_id": new_id("sr"), "text": t, "deleted": False, "created_by": "system", "created_at": now()} for t in DEFAULT_SAVED_REPLIES])
    rows = await db.saved_replies.find({"deleted": {"$ne": True}}, {"_id": 0}).sort("created_at", 1).to_list(100)
    return [{"reply_id": r["reply_id"], "text": r["text"]} for r in rows]


@api.post("/admin/saved-replies")
async def add_saved_reply(body: SupportReplyIn, user=Depends(admin_only)):
    text = body.text.strip()[:500]
    if not text:
        raise HTTPException(400, "Write the reply first")
    if await db.saved_replies.find_one({"text": text, "deleted": {"$ne": True}}):
        raise HTTPException(400, "That reply is already saved")
    r = {"reply_id": new_id("sr"), "text": text, "deleted": False, "created_by": user["user_id"], "created_at": now()}
    await db.saved_replies.insert_one(r)
    return {"reply_id": r["reply_id"], "text": text}


@api.delete("/admin/saved-replies/{reply_id}")
async def remove_saved_reply(reply_id: str, user=Depends(admin_only)):
    res = await db.saved_replies.update_one({"reply_id": reply_id}, {"$set": {"deleted": True, "deleted_by": user["user_id"], "deleted_at": now()}})
    if not res.matched_count:
        raise HTTPException(404, "Saved reply not found")
    return {"ok": True}


@api.post("/admin/support/{uid}")
async def admin_support_reply(uid: str, body: SupportReplyIn, user=Depends(admin_only)):
    text = body.text.strip()[:2000]
    if not text or not await db.users.find_one({"user_id": uid}, {"_id": 1}):
        raise HTTPException(400, "Write a reply first")
    await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(user["user_id"], uid), "sender_id": user["user_id"], "recipient_id": uid,
                                  "kind": "support", "text": text, "created_at": now()})
    # answered: clear any "waited over 2 hours" reminders about this person for every admin
    await db.live_alerts.update_many({"kind": "support_overdue", "host_id": uid, "seen": {"$ne": True}}, {"$set": {"seen": True}})
    return {"ok": True}


RECEIPT_METHOD = {"app store": "App Store", "google play": "Google Play", "store (manual check)": "Store", "paypal": "PayPal", "razorpay": "UPI", "stripe": "Card"}


@api.get("/wallet/store-purchases")
async def store_purchases(user=Depends(current_user)):
    """Every App Store / Google Play coin purchase and missing-coin claim, newest first."""
    os_ = await db.orders.find({"user_id": user["user_id"], "$or": [{"order_id": {"$regex": "^rc_"}}, {"credited": True}, {"status": "refunded"}]},
                               {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    cs = await db.coin_claims.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
    out = [{"id": o["order_id"], "store": RECEIPT_METHOD.get(o.get("provider") or "", "Card"), "pack": o.get("pack_id"), "coins": o.get("coins", 0), "usd": o.get("usd"),
            "status": "Refunded" if o.get("status") == "refunded" else "Added to wallet" if o.get("credited") else "Waiting for the store",
            "ok": bool(o.get("credited")) and o.get("status") != "refunded", "restored": bool(o.get("restored") or o.get("approved_by")), "created_at": iso(o["created_at"])} for o in os_]
    seen = {o["id"] for o in out}
    for c in cs:
        if f"rc_{c['txn']}" in seen:
            continue
        p = PACK_MAP.get(c["product_id"])
        out.append({"id": f"claim_{c['txn']}", "store": "Store", "pack": c["product_id"], "coins": (p["coins"] + p["bonus"]) if p else 0, "usd": p["usd"] if p else None,
                    "status": {"open": "Being checked by our team", "rejected": "Not found in the store"}.get(c["status"], "Approved"),
                    "ok": c["status"] == "approved", "restored": True, "created_at": iso(c["created_at"])})
    return sorted(out, key=lambda x: x["created_at"], reverse=True)


REVIEW_OVERDUE_HOURS = 24  # second-look requests older than this are flagged for admins


async def review_eta_hours() -> int:
    """How long a second look usually takes: median of the last 50 reviews (24h until we have data)."""
    hs = sorted(r["hours"] for r in await db.review_times.find({}, {"_id": 0, "hours": 1}).sort("at", -1).limit(50).to_list(50))
    return max(1, round(hs[len(hs) // 2])) if hs else REVIEW_OVERDUE_HOURS


@api.get("/admin/reports")
async def admin_reports(status: str = "open", user=Depends(admin_only)):
    """One card per reported thing, with every reason and reporter combined."""
    rs = await db.reports.find({"status": status}, {"_id": 0}).sort("created_at", -1).limit(500).to_list(500)
    ids = list({r["owner_id"] for r in rs} | {r["reporter_id"] for r in rs})
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids}}, {"_id": 0, "user_id": 1, "username": 1, "name": 1, "email": 1})}
    # Repeat offenders: how many different people have reported this account (any report, last 90 days)
    people = {c["_id"]: len(c["r"]) async for c in db.reports.aggregate([{"$match": {"owner_id": {"$in": ids}, "created_at": {"$gte": now() - timedelta(days=90)}}},
                                                                          {"$group": {"_id": "$owner_id", "r": {"$addToSet": "$reporter_id"}}}])}
    post_ids = [r["target_id"] for r in rs if r["kind"] == "post"]
    hidden = {f"post:{p['post_id']}": p async for p in db.posts.find({"post_id": {"$in": post_ids}, "auto_hidden": True}, {"_id": 0, "post_id": 1, "review_requested": 1, "review_requested_at": 1})}
    hidden |= {f"comment:{i}": {} for i in await db.comments.distinct("comment_id", {"comment_id": {"$in": [r["target_id"] for r in rs if r["kind"] == "comment"]}, "auto_hidden": True})}
    hidden |= {f"stream_chat:{i}": {} for i in await db.stream_chat.distinct("id", {"id": {"$in": [r["target_id"] for r in rs if r["kind"] == "stream_chat"]}, "auto_hidden": True})}
    groups: dict = {}
    for r in rs:  # newest first, so the first report seen is the latest
        groups.setdefault(f"{r['kind']}:{r['target_id']}", []).append(r)
    out = []
    for key, g in groups.items():
        r, h = g[0], hidden.get(f"{g[0]['kind']}:{g[0]['target_id']}")
        reasons: dict = {}
        for x in g:
            reasons[x["reason"]] = reasons.get(x["reason"], 0) + 1
        top = sorted(reasons.items(), key=lambda kv: -kv[1])
        asked_at = (h or {}).get("review_requested_at")
        waiting = int((now() - _aware(asked_at)).total_seconds() // 3600) if asked_at else None
        out.append({"id": r["id"], "kind": r["kind"], "target_id": r["target_id"], "text": r.get("text", ""), "image": r.get("image"),
                    "created_at": iso(r["created_at"]), "first_at": iso(g[-1]["created_at"]),
                    "reason_label": REPORT_REASONS.get(top[0][0], top[0][0]), "reasons": [{"label": REPORT_REASONS.get(k, k), "count": n} for k, n in top],
                    "reporters": [us.get(x["reporter_id"], {}).get("username", "deleted") for x in g], "reporter": us.get(r["reporter_id"], {}).get("username", "deleted"),
                    "notes": [x["note"] for x in g if x.get("note")][:5], "note": next((x["note"] for x in g if x.get("note")), ""), "reports": len(g),
                    "owner": {"user_id": r["owner_id"], "username": us.get(r["owner_id"], {}).get("username", "deleted")},
                    "auto_hidden": h is not None, "review_requested": bool((h or {}).get("review_requested")),
                    "waiting_hours": waiting, "overdue": waiting is not None and waiting >= REVIEW_OVERDUE_HOURS,
                    "owner_reporters": people.get(r["owner_id"], 1), "repeat": people.get(r["owner_id"], 1) >= REPEAT_REPORTERS})
    # overdue second looks, then other second looks, then flagged accounts, then most-reported
    out.sort(key=lambda x: (not x["overdue"], not x["review_requested"], not x["repeat"], -x["reports"]))
    return out[:100]


@api.post("/admin/reports/{rid}/{action}")
async def admin_report_action(rid: str, action: str, user=Depends(admin_only)):
    """dismiss | remove (take the content down) | ban (ban the person who posted it)."""
    r = await db.reports.find_one({"id": rid}, {"_id": 0})
    if not r or action not in ("dismiss", "remove", "ban"):
        raise HTTPException(404, "Report not found")
    k, tid = r["kind"], r["target_id"]
    hp = await db.posts.find_one({"post_id": tid, "auto_hidden": True}, {"_id": 0, "review_requested_at": 1}) if k == "post" else None
    hidden_before = bool(hp)
    if hp and hp.get("review_requested_at"):  # feeds the "usually takes" estimate
        await db.review_times.insert_one({"post_id": tid, "hours": (now() - _aware(hp["review_requested_at"])).total_seconds() / 3600, "at": now()})
    if action == "ban":
        o = await db.users.find_one({"user_id": r["owner_id"]}, {"_id": 0, "email": 1, "role": 1})
        if not o or o.get("email") == OWNER_EMAIL or o.get("role") == "admin" or r["owner_id"] == user["user_id"]:
            raise HTTPException(400, "This account can't be banned")
        await ban_user(r["owner_id"], "admin", {"by": user["user_id"], "note": f"report {rid}: {REPORT_REASONS.get(r['reason'])}"})
    if action in ("remove", "ban"):
        if k == "post":
            if await db.posts.find_one({"post_id": tid}, {"_id": 1}):
                await db.posts.delete_one({"post_id": tid})
                await db.comments.delete_many({"post_id": tid})
        elif k == "comment":
            c = await db.comments.find_one({"comment_id": tid}, {"_id": 0, "auto_hidden": 1})
            if (await db.comments.delete_one({"comment_id": tid})).deleted_count and not (c or {}).get("auto_hidden"):  # already uncounted if hidden
                await db.posts.update_one({"post_id": r.get("post_id"), "comment_count": {"$gt": 0}}, {"$inc": {"comment_count": -1}})
        elif k == "stream_chat":
            await db.stream_chat.update_one({"id": tid}, {"$set": {"hidden": True}})
        elif k == "message":
            await db.messages.update_one({"message_id": tid}, {"$set": {"text": "Removed by VlBΞ moderation", "removed": True}, "$unset": {"image": "", "clip": "", "audio": ""}})
        elif k == "stream":
            await db.streams.update_one({"stream_id": tid}, {"$set": {"is_live": False, "ended_reason": "admin", "ended_at": now()}})
        elif k == "user" and action == "remove":
            await db.users.update_one({"user_id": tid}, {"$set": {"bio": "", "avatar": None}})
    status = "dismissed" if action == "dismiss" else "actioned"
    if action == "dismiss":  # reviewed and fine: back where it was
        if k == "post":
            await db.posts.update_one({"post_id": tid}, {"$unset": {"auto_hidden": "", "review_requested": ""}})
        elif k == "comment":
            if (await db.comments.update_one({"comment_id": tid, "auto_hidden": True}, {"$unset": {"auto_hidden": ""}})).modified_count:
                await db.posts.update_one({"post_id": r.get("post_id")}, {"$inc": {"comment_count": 1}})
        elif k == "stream_chat":
            await db.stream_chat.update_one({"id": tid, "auto_hidden": True}, {"$set": {"hidden": False}, "$unset": {"auto_hidden": ""}})
    reporters = await db.reports.distinct("reporter_id", {"kind": k, "target_id": tid, "status": "open"})
    await db.reports.update_many({"kind": k, "target_id": tid, "status": "open"}, {"$set": {"status": status, "action": action, "by": user["user_id"], "closed_at": now()}})
    # Report alerts: a short in-app message to everyone who reported it
    outcome = REPORT_OUTCOMES["dismissed" if action == "dismiss" else action].replace("Reviewed — ", "")
    outcome = outcome[0].upper() + outcome[1:]
    if k == "post":  # tell the poster how the review went (dismiss only matters if they were told it was hidden)
        if action != "dismiss" or hidden_before:
            msg = "🛡️ VlBΞ Safety: we took a second look at your post — it's fine and back in feeds. Thanks for your patience!" if action == "dismiss" \
                else "🛡️ VlBΞ Safety: we reviewed your reported post and removed it for breaking our community rules."
            await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(user["user_id"], r["owner_id"]), "sender_id": user["user_id"], "recipient_id": r["owner_id"],
                                          "kind": "report_update", "text": msg, "created_at": now()})
    for rid_ in reporters:
        if rid_ != user["user_id"]:
            await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(user["user_id"], rid_), "sender_id": user["user_id"], "recipient_id": rid_,
                                          "kind": "report_update", "text": f"🛡️ VlBΞ Safety: we reviewed your report about a {KIND_LABELS.get(k, k).lower()}. {outcome}. Thanks for helping keep VlBΞ safe — see Settings › My reports.",
                                          "created_at": now()})
    return {"ok": True, "status": status}


@api.delete("/posts/{pid}")
async def delete_post(pid: str, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "user_id": 1, "repost_of": 1})
    if not p:
        raise HTTPException(404, "Post not found")
    if p["user_id"] != user["user_id"] and user.get("role") != "admin":
        raise HTTPException(403, "You can't delete this post")
    await db.posts.delete_one({"post_id": pid})
    if p.get("repost_of"):
        await db.posts.update_one({"post_id": p["repost_of"], "repost_count": {"$gt": 0}}, {"$inc": {"repost_count": -1}, "$pull": {"reposters": p["user_id"]}})
    await db.comments.delete_many({"post_id": pid})
    return {"deleted": True}


@api.get("/admin/payouts")
async def admin_payouts(user=Depends(admin_only)):
    ps = await db.payouts.find({}, {"_id": 0}).sort([("priority", -1), ("created_at", -1)]).limit(100).to_list(100)
    names = {u["user_id"]: u.get("username") async for u in db.users.find({"user_id": {"$in": [p["user_id"] for p in ps]}}, {"user_id": 1, "username": 1})}
    return [{**p, "username": names.get(p["user_id"]), "created_at": iso(p["created_at"])} for p in ps]


@api.post("/admin/payouts/{pay_id}/{action}")
async def admin_payout_action(pay_id: str, action: str, user=Depends(admin_only)):
    if action not in ("paid", "rejected"):
        raise HTTPException(400, "Unknown action")
    p = await db.payouts.find_one_and_update({"payout_id": pay_id, "status": "pending"}, {"$set": {"status": "sending" if action == "paid" else action, "handled_at": now()}},
                                             projection={"_id": 0})
    if not p:
        raise HTTPException(404, "No pending payout")
    if action == "paid":
        ref = None
        try:  # automatic money transfer for PayPal / UPI cash-outs
            if p.get("method") == "paypal" and ig.paypal_ready():
                ref = await ig.paypal_payout(pay_id, p["destination"], p["usd"])
            elif p.get("method") == "upi" and ig.razorpayx_ready():
                u = await db.users.find_one({"user_id": p["user_id"]}, {"_id": 0, "name": 1})
                ref = await ig.razorpayx_upi_payout(pay_id, (u or {}).get("name", ""), p["destination"], ig.inr_paise(p["usd"]))
        except Exception as e:
            logger.error("payout send failed: %s", e)
            await db.payouts.update_one({"payout_id": pay_id}, {"$set": {"status": "pending"}})
            raise HTTPException(502, "The payout couldn't be sent. It's still pending, try again.")
        await db.payouts.update_one({"payout_id": pay_id}, {"$set": {"status": "paid", **({"provider_ref": ref} if ref else {})}})
    if action == "rejected":  # refund diamonds and take back the platform fee
        await db.users.update_one({"user_id": p["user_id"]}, {"$inc": {"diamonds_balance": p["diamonds"]}})
        fd = p.get("fee_diamonds") or 0
        if fd:  # the owner's 10% comes back out too
            owner = await db.users.find_one({"email": OWNER_EMAIL}, {"_id": 0, "user_id": 1})
            if owner:
                await db.users.update_one({"user_id": owner["user_id"]}, {"$inc": {"diamonds_balance": -fd, "platform_diamonds": -fd}})
                await db.transactions.insert_one({"tx_id": new_id("tx"), "user_id": owner["user_id"], "type": "platform_fee_reversed", "amount": -fd,
                                                  "ref": p["payout_id"], "created_at": now()})
        await db.admin_wallet.update_one({"_id": "platform"}, {"$inc": {"balance_usd": -p.get("platform_fee_usd", 0), "lifetime_usd": -p.get("platform_fee_usd", 0)}})
        await ledger(p["user_id"], "payout_refund", p["diamonds"], pay_id)
    return {"status": action}


# ---------------- Streamer subscriptions (paid in coins, 30 days) ----------------
SUB_DAYS = 30


class SubSetupIn(BaseModel):
    enabled: bool
    price_coins: int = 100
    perks: str = ""


@api.put("/me/subscription")
async def setup_subscription(body: SubSetupIn, user=Depends(adult_user)):
    if body.enabled and not 10 <= body.price_coins <= 100_000:
        raise HTTPException(400, "Set a monthly price between 10 and 100,000 coins")
    await check_text(user, body.perks, where="sub_perks")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"sub_enabled": body.enabled, "sub_price": body.price_coins, "sub_perks": body.perks.strip()[:200]}})
    return await sub_info(await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}), user["user_id"])


async def sub_info(u: dict, viewer: str) -> dict:
    mine = await db.subscriptions.find_one({"subscriber_id": viewer, "streamer_id": u["user_id"], "expires_at": {"$gt": now()}}, {"_id": 0})
    return {"sub_enabled": bool(u.get("sub_enabled")), "sub_price": u.get("sub_price", 100), "sub_perks": u.get("sub_perks", ""),
            "subscribers": await db.subscriptions.count_documents({"streamer_id": u["user_id"], "expires_at": {"$gt": now()}}),
            "is_subscribed": bool(mine), "sub_expires": iso(mine["expires_at"]) if mine else None, "sub_tier": sub_tier(mine) if mine else None}


@api.post("/users/{uid}/subscribe")
async def subscribe(uid: str, user=Depends(adult_user)):
    me = user["user_id"]
    s = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if not s or uid == me or (s.get("ghost") and user.get("role") != "admin"):
        raise HTTPException(404, "Streamer not found")
    if not s.get("sub_enabled"):
        raise HTTPException(400, "This streamer doesn't offer subscriptions yet")
    price = int(s.get("sub_price", 100))
    await ensure_wallet(me)
    r = await db.users.update_one({"user_id": me, "coins": {"$gte": price}}, {"$inc": {"coins": -price, "gifted_total": price}})
    if not r.modified_count:
        raise HTTPException(402, "Not enough coins")
    # streamer earns diamonds like gifts; VlBΞ's 10% is taken when they cash out
    await ensure_wallet(uid)
    await db.users.update_one({"user_id": uid}, {"$inc": {"diamonds_earned": price, "diamonds_balance": price}})
    cur = await db.subscriptions.find_one({"subscriber_id": me, "streamer_id": uid}, {"_id": 0})
    base = max(now(), _aware(cur["expires_at"])) if cur else now()
    active = bool(cur) and _aware(cur["expires_at"]) > now()
    since = _aware(cur.get("since") or cur.get("created_at") or now()) if active else now()  # unbroken run: drives bronze/silver/gold tiers
    await db.subscriptions.update_one({"subscriber_id": me, "streamer_id": uid}, {"$set": {"subscriber_id": me, "streamer_id": uid, "since": since,
                                      **({} if active else {"celebrated_tier": None}),
                                      "price": price, "expires_at": base + timedelta(days=SUB_DAYS), "updated_at": now()},
                                      "$setOnInsert": {"created_at": now()}}, upsert=True)
    ref = new_id("sub")
    await ledger(me, "subscription", -price, ref, {"streamer_id": uid})
    await ledger(uid, "subscription_received", price, ref, {"from": me})
    bal = await db.users.find_one({"user_id": me}, {"_id": 0, "coins": 1})
    return {**await sub_info(s, me), "balance": bal["coins"]}


class StreamSettingsIn(BaseModel):
    gift_sound: Optional[bool] = None
    gift_anim: Optional[bool] = None
    subs_only_chat: Optional[bool] = None


@api.post("/streams/{sid}/settings")
async def stream_settings(sid: str, body: StreamSettingsIn, user=Depends(current_user)):
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    if not upd:
        raise HTTPException(400, "Nothing to change")
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"]}, {"$set": upd})
    if not r.matched_count:
        raise HTTPException(404, "Stream not found")
    s = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    return {"gift_sound": s.get("gift_sound", True), "gift_anim": s.get("gift_anim", True), "subs_only_chat": s.get("subs_only_chat", False)}


class LikeIn(BaseModel):
    count: int = 1


_like_rate = SlidingWindowLimiter(10, 5000)


@api.post("/streams/{sid}/like")
async def like_stream(sid: str, body: LikeIn, user=Depends(current_user)):
    n = max(1, min(body.count, 60))
    if not _like_rate.allow(user["user_id"], 20):
        raise HTTPException(429, "Slow down on the likes!")
    r = await db.streams.find_one_and_update({"stream_id": sid, "is_live": True}, {"$inc": {"likes": n}}, projection={"likes": 1, "_id": 0}, return_document=True)
    if not r:
        raise HTTPException(404, "This stream is not live")
    return {"likes": r["likes"]}


# ---------------- Seed ----------------
U = "https://images.unsplash.com/"
SEED = [
    ("Maya Chen", "maya", "photo-1494790108377-be9c29b29330", "brb, golden hour shoot", [
        ("photo-1531603845872-e4a07041f521", "Fields of gold this evening"), ("photo-1500530855697-b586d89ba3ee", "Chasing horizons")], ("Sunset photo walk", "IRL", "photo-1469474968028-56623f02e42e")),
    ("Leo Park", "leo", "photo-1500648767791-00dcc994a43e", "Ranked grind tonight", [
        ("photo-1697507803481-5724f26a7b50", "City rhythm")], ("Ranked grind to Diamond", "Gaming", "photo-1542751371-adc38448a05e")),
    ("Ava Torres", "ava", "photo-1438761681033-6461ffad8d80", "Listening to vinyl", [
        ("photo-1506157786151-b8491531f063", "Live music never gets old"), ("photo-1470225620780-dba8ba36b745", "Studio night")], ("Lo-fi beats production", "Music", "photo-1511379938547-c1f69419868d")),
    ("Sam Rivera", "sam", "photo-1506794778202-cad84cf45f1d", "", [("photo-1504674900247-0877df9cc836", "Sunday brunch done right")], None),
]



# ---------------- Glimpses (24-hour stories) ----------------
GLIMPSE_HOURS = 24
GLIMPSE_REACTIONS = ("❤️", "🔥", "😂", "😮", "😢", "👏", "💎", "🎉")
GLIMPSE_BGS = ("obsidian", "gold", "aurora", "sunset", "ocean", "rose")


class GlimpseIn(BaseModel):
    media_path: Optional[str] = None
    text: str = Field("", max_length=300)
    bg: str = "obsidian"
    audience: str = "all"  # all | close (Close Friends only)
    revibe_post_id: Optional[str] = None  # ReVibe a Drop (post) or Rush (reel) into a Glimpse
    stickers: List[dict] = Field(default_factory=list, max_length=6)
    edit: Optional[dict] = None  # photo/video edit metadata rendered by the Glimpse viewer
    idempotency_key: Optional[str] = Field(None, max_length=120)  # retry guard: one key creates at most one Glimpse


GIPHY_MEDIA = re.compile(r"^https://media[0-9]?\.giphy\.com/[\w/\-.?=&%]+$")
GLIMPSE_FILTERS = {"none", "glow", "porcelain", "golden", "softfocus", "bubblegum", "vhs", "neon", "vapor", "dream", "aurora", "sparkle", "prism"}
GLIMPSE_EFFECTS = {"grain", "vignette", "glow", "lightleak", "bokeh", "flicker"}
GLIMPSE_TRANSITIONS = {"none", "fade", "zoom", "slide", "flash", "glitch"}
GLIMPSE_CROPS = {"original", "9:16", "1:1", "4:5", "16:9"}
GLIMPSE_OVERLAY_ANIMATIONS = {"none", "pop", "float", "pulse", "slide", "typewriter"}


def _clamp_num(v, lo: float, hi: float, default: float = 0.0) -> float:
    try:
        n = float(v)
    except (TypeError, ValueError):
        return default
    if n != n:  # NaN
        return default
    return max(lo, min(hi, n))


async def clean_glimpse_edit(user: dict, raw: Optional[dict], owner_ids: Optional[list] = None, inherited_urls: Optional[set] = None) -> Optional[dict]:
    """Validate and bound photo/video edit metadata so published Glimpses render safely."""
    if not isinstance(raw, dict):
        return None
    t = raw.get("transform") if isinstance(raw.get("transform"), dict) else {}
    a = raw.get("adjustments") if isinstance(raw.get("adjustments"), dict) else {}
    v = raw.get("video") if isinstance(raw.get("video"), dict) else {}
    overlays = []
    for o in (raw.get("overlays") if isinstance(raw.get("overlays"), list) else [])[:40]:
        if not isinstance(o, dict):
            continue
        kind = o.get("kind")
        if kind not in ("text", "emoji", "sticker", "gif", "drawing"):
            continue
        item = {
            "id": str(o.get("id") or new_id("ov"))[:40], "kind": kind,
            "x": _clamp_num(o.get("x"), -0.5, 1.5, 0.15), "y": _clamp_num(o.get("y"), -0.5, 1.5, 0.2),
            "scale": _clamp_num(o.get("scale"), 0.2, 5, 1), "rotation": _clamp_num(o.get("rotation"), -360, 360, 0),
        }
        if kind == "drawing":
            pts = []
            for p in (o.get("points") if isinstance(o.get("points"), list) else [])[:800]:
                if not isinstance(p, dict):
                    continue
                pts.append({"x": _clamp_num(p.get("x"), 0, 1, 0), "y": _clamp_num(p.get("y"), 0, 1, 0)})
            if len(pts) < 2:
                continue
            item["points"] = pts
            item["stroke"] = str(o.get("stroke") or "#D4AF37")[:24]
            item["strokeWidth"] = _clamp_num(o.get("strokeWidth"), 1, 80, 8)
        elif kind == "gif":
            url = str(o.get("url") or "")[:600].strip()
            is_external = bool(GIPHY_MEDIA.match(url)) or bool(re.match(r"^https://[\w.\-/?=&%+:#@]+$", url))
            is_local = bool(LOCAL_GIF_URL_RE.match(url))
            if not is_external and not is_local:
                continue
            if is_local:
                owners = [str(x) for x in (owner_ids if owner_ids is not None else [user["user_id"]]) if x]
                rec = await db.files.find_one({"storage_path": url, "is_deleted": {"$ne": True}}, {"_id": 0, "owner_id": 1})
                owner = rec.get("owner_id") if rec else None
                allowed = bool(owner) and (owner in owners or bool(inherited_urls and url in inherited_urls))
                if not allowed:
                    raise HTTPException(400, "Upload the GIF first")
            item["url"] = url
            item["aspect"] = _clamp_num(o.get("aspect"), 0.2, 5, 1)
        else:
            text = str(o.get("text") or "")[:200]
            if not text.strip():
                continue
            if kind == "text":
                await check_text(user, text, where="post")
            item["text"] = text
            for k, w in (("color", 24), ("bg", 32), ("fontWeight", 8), ("fontStyle", 10)):
                if o.get(k) is not None:
                    item[k] = str(o.get(k))[:w]
            if o.get("size") is not None:
                item["size"] = _clamp_num(o.get("size"), 8, 160, 24)
        anim = str(o.get("animation") or "none")
        if kind != "drawing" and anim in GLIMPSE_OVERLAY_ANIMATIONS:
            item["animation"] = anim
        for k in ("start", "end"):
            if o.get(k) is not None:
                try:
                    val = float(o.get(k))
                    if val >= 0 and val <= 3600:
                        item[k] = val
                except (TypeError, ValueError):
                    pass
        overlays.append(item)
    clips = []
    for c in (v.get("clips") if isinstance(v.get("clips"), list) else [])[:30]:
        if not isinstance(c, dict):
            continue
        start = _clamp_num(c.get("start"), 0, 3600, 0)
        end = _clamp_num(c.get("end"), 0, 3600, 0)
        if end > start + 0.02:
            clips.append({"id": str(c.get("id") or f"clip_{len(clips)}")[:40], "start": start, "end": end})
    effects = [str(x) for x in (raw.get("effects") if isinstance(raw.get("effects"), list) else []) if str(x) in GLIMPSE_EFFECTS][:8]
    flt = str(raw.get("filter") or "none")
    if flt not in GLIMPSE_FILTERS:
        flt = "none"
    crop = str(t.get("cropAspect") or "original")
    trans = str(v.get("transition") or "none")
    return {
        "version": 1,
        "transform": {
            "scale": _clamp_num(t.get("scale"), 0.2, 6, 1), "x": _clamp_num(t.get("x"), -1, 1, 0), "y": _clamp_num(t.get("y"), -1, 1, 0),
            "rotation": _clamp_num(t.get("rotation"), -360, 360, 0), "flipH": bool(t.get("flipH")), "flipV": bool(t.get("flipV")),
            "cropAspect": crop if crop in GLIMPSE_CROPS else "original",
        },
        "adjustments": {
            k: _clamp_num(a.get(k), -1, 1, 0) for k in ("brightness", "contrast", "saturation", "exposure", "warmth", "sharpness")
        },
        "filter": flt, "effects": effects, "overlays": overlays,
        "video": {
            "clips": clips, "speed": _clamp_num(v.get("speed"), 0.25, 4, 1),
            "transition": trans if trans in GLIMPSE_TRANSITIONS else "none",
            "originalVolume": _clamp_num(v.get("originalVolume"), 0, 1, 1),
        },
    }


async def clean_stickers(user: dict, raw: List[dict]) -> List[dict]:
    """Validate interactive stickers server-side: poll, question, mention, countdown, gif, music."""
    out, kinds = [], set()
    for s in raw:
        k, sid = s.get("type"), new_id("st")
        timing = {}
        for tk in ("show_start", "show_end"):
            if s.get(tk) is not None:
                try:
                    val = float(s.get(tk))
                    if 0 <= val <= 3600:
                        timing[tk] = val
                except (TypeError, ValueError):
                    pass
        if k in kinds and k in ("poll", "question", "music", "countdown"):
            raise HTTPException(400, f"Only one {k} sticker per Glimpse")
        kinds.add(k)
        if k == "poll":
            q = str(s.get("question", "")).strip()[:80]
            raw_opts = s.get("options")
            if not isinstance(raw_opts, list):
                raise HTTPException(400, "A poll needs a question and at least 2 options")
            opts = [str(o).strip()[:30] for o in raw_opts if str(o).strip()][:4]
            if not q or len(opts) < 2:
                raise HTTPException(400, "A poll needs a question and at least 2 options")
            await check_text(user, " ".join([q, *opts]), where="post")
            out.append({"id": sid, "type": k, "question": q, "options": opts, **timing})
        elif k == "question":
            q = str(s.get("prompt", "")).strip()[:80] or "Ask me anything"
            await check_text(user, q, where="post")
            out.append({"id": sid, "type": k, "prompt": q, **timing})
        elif k == "mention":
            u = await db.users.find_one({"username": str(s.get("username", "")).lstrip("@").lower()}, {"_id": 0})
            if not u or not await can_see(user, u["user_id"]) or await _glimpse_blocked(user["user_id"], u["user_id"]):
                raise HTTPException(400, "Couldn't find that person to mention")
            out.append({"id": sid, "type": k, "user_id": u["user_id"], "username": u.get("username") or u["name"], **timing})
        elif k == "countdown":
            title = str(s.get("title", "")).strip()[:40] or "Countdown"
            try:
                ends = datetime.fromisoformat(str(s.get("ends_at")).replace("Z", "+00:00"))
            except ValueError:
                raise HTTPException(400, "Pick when the countdown ends")
            ends = _aware(ends)
            if not (now() < ends < now() + timedelta(days=365)):
                raise HTTPException(400, "The countdown must end in the future (within a year)")
            await check_text(user, title, where="post")
            out.append({"id": sid, "type": k, "title": title, "ends_at": iso(ends), **timing})
        elif k == "gif":
            url = str(s.get("url", ""))
            if not GIPHY_MEDIA.match(url):
                raise HTTPException(400, "Pick a GIF from the GIF search")
            try:
                aspect = float(s.get("aspect") or 1)
            except (TypeError, ValueError):
                aspect = 1.0
            out.append({"id": sid, "type": k, "url": url, "aspect": max(0.3, min(3.0, aspect)), **timing})
        elif k == "music":
            raw_m = {**s, "title": s.get("title") or "", "cover": s.get("cover")}
            if s.get("deezer_id") and not s.get("ext_id"):
                raw_m["ext_id"] = s.get("deezer_id")
            raw_m.setdefault("source", "deezer" if raw_m.get("ext_id") else None)
            try:
                sel = await normalize_music_selection(raw_m, "glimpse", user)
            except HTTPException as e:
                if "available" in str(e.detail).lower():
                    raise HTTPException(400, "That song isn't available right now")
                raise
            out.append({"id": sid, "type": k, **sel, **timing})
        else:
            raise HTTPException(400, "Unknown sticker")
    return out


def sticker_out(g: dict, me: str) -> list:
    votes = g.get("poll_votes") or {}
    res = []
    for s in g.get("stickers") or []:
        if s["type"] == "poll":
            counts = [0] * len(s["options"])
            for v in votes.values():
                if 0 <= v < len(counts):
                    counts[v] += 1
            mine = votes.get(me)
            show = mine is not None or g["user_id"] == me  # results appear once you've voted
            res.append({**s, "my_vote": mine, "counts": counts if show else None, "total": sum(counts) if show else None})
        elif s["type"] == "question":
            res.append({**s, **({"answer_count": g.get("answer_count", 0)} if g["user_id"] == me else {})})
        else:
            res.append(s)
    return res


async def _glimpse_blocked(a: str, b: str) -> bool:
    return b in await blocked_pairs(a)


async def glimpse_can_view(viewer: dict, g: dict) -> bool:
    """Server-side audience check used by every Glimpse read, including its media file."""
    if not g or g.get("deleted"):
        return False
    if g["user_id"] == viewer["user_id"] or viewer.get("role") == "admin":
        return True
    if _aware(g["expires_at"]) <= now():
        return False
    if not await can_see(viewer, g["user_id"]) or await _glimpse_blocked(viewer["user_id"], g["user_id"]) or await private_locked(viewer, g["user_id"]):
        return False
    if g.get("audience") == "close":
        owner = await db.users.find_one({"user_id": g["user_id"]}, {"_id": 0, "close_friends": 1}) or {}
        return viewer["user_id"] in (owner.get("close_friends") or [])
    return True


async def _hydrate_music_stickers(stickers: list) -> list:
    out = list(stickers or [])
    for i, st in enumerate(out):
        if isinstance(st, dict) and st.get("type") == "music":
            fresh = await music_selection_out(st)
            if fresh:
                out[i] = {**st, **fresh}
    return out


async def glimpse_out_playable(g: dict, me: str) -> dict:
    out = glimpse_out(g, me)
    out["stickers"] = await _hydrate_music_stickers(out.get("stickers") or [])
    return out


def glimpse_out(g: dict, me: str) -> dict:
    mine = g["user_id"] == me
    return {"glimpse_id": g["glimpse_id"], "user_id": g["user_id"], "media_path": g.get("media_path"), "media_type": g.get("media_type", "text"),
            "text": g.get("text", ""), "bg": g.get("bg", "obsidian"), "audience": g.get("audience", "all"), "created_at": iso(g["created_at"]),
            "expires_at": iso(g["expires_at"]), "seen": me in (g.get("viewers") or []), "liked": me in (g.get("likes") or []),
            "my_reaction": (g.get("reacted") or {}).get(me), "revibe": g.get("revibe"), "stickers": sticker_out(g, me), "live_stream_id": g.get("live_stream_id"), "edit": g.get("edit"),
            **({"view_count": len(g.get("viewers") or []), "like_count": len(g.get("likes") or []), "reactions": g.get("reaction_counts") or {},
                "reply_count": g.get("reply_count", 0), "gift_count": g.get("gift_count", 0), "gift_coins": g.get("gift_coins", 0)} if mine else {})}


@api.post("/glimpses")
async def create_glimpse(body: GlimpseIn, user=Depends(current_user)):
    if body.idempotency_key:
        existing = await db.glimpses.find_one({"user_id": user["user_id"], "client_request_id": body.idempotency_key, "deleted": {"$ne": True}}, {"_id": 0})
        if existing:
            return await glimpse_out_playable(existing, user["user_id"])
    ai_limit(f"glimpse:{user['user_id']}", 60, "You've shared a lot of Glimpses this hour. Try again in a bit.")
    if user.get("suspended"):
        raise HTTPException(403, "Your account can't post right now")
    if body.audience not in ("all", "close") or body.bg not in GLIMPSE_BGS:
        raise HTTPException(400, "Pick who can see it and a background")
    text = body.text.strip()
    if text:
        await check_text(user, text, where="post")
    g = {"glimpse_id": new_id("gl"), "user_id": user["user_id"], "text": text, "bg": body.bg, "audience": body.audience,
         "created_at": now(), "expires_at": now() + timedelta(hours=GLIMPSE_HOURS), "viewers": [], "likes": [], "reacted": {}, "reaction_counts": {},
         "stickers": await clean_stickers(user, body.stickers), "poll_votes": {}}
    if body.idempotency_key:
        g["client_request_id"] = body.idempotency_key
    cleaned_edit = await clean_glimpse_edit(user, body.edit)
    if cleaned_edit is not None:
        g["edit"] = cleaned_edit
        has_visual_overlay = any(o.get("kind") in ("text", "emoji", "sticker", "gif", "drawing") for o in cleaned_edit.get("overlays") or [])
        if not body.media_path and not body.revibe_post_id and not text and not g["stickers"]:
            if not has_visual_overlay and not cleaned_edit.get("video", {}).get("clips"):
                raise HTTPException(400, "Add a photo, video or some text")
    if body.revibe_post_id:
        p = await db.posts.find_one({"post_id": body.revibe_post_id, "auto_hidden": {"$ne": True}}, {"_id": 0})
        if not p or not await can_see(user, p["user_id"]) or await _glimpse_blocked(user["user_id"], p["user_id"]):
            raise HTTPException(404, "Post not found")
        owner = await db.users.find_one({"user_id": p["user_id"]}, {"_id": 0}) or {}
        g["revibe"] = {"post_id": p["post_id"], "user_id": p["user_id"], "username": owner.get("username") or owner.get("name", ""), "kind": "rush" if p.get("media_type") == "video" else "drop"}
        g["media_path"] = p.get("thumbnail") or p.get("image")
        g["media_type"] = "image" if g["media_path"] else "text"
        if not g["media_path"] and not g["text"]:
            g["text"] = (p.get("caption") or f"ReVibed a Drop from @{g['revibe']['username']}")[:300]
    elif body.media_path:
        rec = await db.files.find_one({"storage_path": body.media_path, "owner_id": user["user_id"], "is_deleted": False}, {"_id": 0})
        ct = (rec or {}).get("content_type") or ""
        if not rec or not ct.startswith(("image/", "video/")):
            raise HTTPException(400, "Upload a photo or video first")
        g["media_path"], g["media_type"] = body.media_path, "video" if ct.startswith("video/") else "image"
    elif not text and not g["stickers"] and not g.get("edit"):
        raise HTTPException(400, "Add a photo, video or some text")
    else:
        g["media_type"] = "text"
    try:
        await db.glimpses.insert_one(dict(g))
    except DuplicateKeyError:
        # A concurrent retry won the insert race: return that Glimpse and skip duplicate alerts/file updates.
        if body.idempotency_key:
            existing = await db.glimpses.find_one({"user_id": user["user_id"], "client_request_id": body.idempotency_key,
                                                    "deleted": {"$ne": True}}, {"_id": 0})
            if existing:
                return await glimpse_out_playable(existing, user["user_id"])
        raise
    for s in g["stickers"]:
        if s["type"] == "mention" and s["user_id"] != user["user_id"]:
            await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "glimpse_mention", "user_id": s["user_id"], "host_id": user["user_id"],
                                             "stream_id": None, "glimpse_id": g["glimpse_id"], "title": f"@{user.get('username') or user['name']} mentioned you in their Glimpse", "created_at": now()})
    if g.get("media_path") and not body.revibe_post_id:  # the file now follows the Glimpse's audience and expiry
        await db.files.update_one({"storage_path": g["media_path"]}, {"$set": {"glimpse_id": g["glimpse_id"]}})
    return await glimpse_out_playable(g, user["user_id"])


async def _active_glimpses(q: dict) -> list:
    rows = await db.glimpses.find({**q, "deleted": {"$ne": True}, "expires_at": {"$gt": now()}}, {"_id": 0}).sort("created_at", 1).to_list(2000)
    lids = [g["live_stream_id"] for g in rows if g.get("live_stream_id")]
    if lids:  # Live Glimpses vanish once that live ends
        on = set(await db.streams.distinct("stream_id", {"stream_id": {"$in": lids}, "is_live": True}))
        rows = [g for g in rows if not g.get("live_stream_id") or g["live_stream_id"] in on]
    return rows


class GlimpseGiftIn(BaseModel):
    gift_id: str
    event_id: str = Field(..., min_length=8, max_length=64)  # client-made: a retried send is never charged twice
    note: Optional[str] = Field(None, max_length=60)


@api.post("/glimpses/{gid}/gift")
async def gift_glimpse(gid: str, body: GlimpseGiftIn, user=Depends(adult_user)):
    """Send a virtual gift to a Glimpse's creator, using the same coins → diamonds economy as live gifts."""
    g = await _glimpse_for(gid, user)
    if g["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't gift your own Glimpse")
    if user.get("suspended"):
        raise HTTPException(403, "Account suspended")
    gift = await find_gift(body.gift_id)
    if not gift:
        raise HTTPException(400, "Unknown gift")
    owner = await db.users.find_one({"user_id": g["user_id"]}, {"_id": 0, "user_id": 1, "birthdate": 1})
    if owner is None or not owner.get("birthdate") or is_minor(owner):
        raise HTTPException(403, "Gifts aren't available for this account")
    ai_limit(f"glgift:{user['user_id']}", 120, "Slow down! Too many gifts this hour.")
    note = (body.note or "").strip()[:60] or None
    await check_text(user, note, where="gift_note")
    ev = {"id": new_id("gg"), "glimpse_id": gid, "owner_id": g["user_id"], "sender_id": user["user_id"], "eid": body.event_id, "note": note,
          "gift_id": gift["id"], "coins": gift["coins"], "created_at": now()}
    try:  # claim first: duplicates (double taps, retries) stop here before any coins move
        await db.glimpse_gifts.insert_one(dict(ev))
    except DuplicateKeyError:
        bal = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "coins": 1}) or {}
        return {"ok": True, "duplicate": True, "balance": bal.get("coins", 0)}
    await ensure_wallet(user["user_id"])
    r = await db.users.update_one({"user_id": user["user_id"], "coins": {"$gte": gift["coins"]}}, {"$inc": {"coins": -gift["coins"], "gifted_total": gift["coins"]}})
    if not r.modified_count:
        await db.glimpse_gifts.delete_one({"id": ev["id"]})
        raise HTTPException(402, "Not enough coins")
    await ensure_wallet(g["user_id"])
    await db.users.update_one({"user_id": g["user_id"]}, {"$inc": {"diamonds_earned": gift["coins"], "diamonds_balance": gift["coins"]}})
    await ledger(user["user_id"], "gift_sent", -gift["coins"], ev["id"], {"gift_id": gift["id"], "glimpse_id": gid})
    await ledger(g["user_id"], "gift_received", gift["coins"], ev["id"], {"gift_id": gift["id"], "glimpse_id": gid, "from": user["user_id"]})
    await db.glimpses.update_one({"glimpse_id": gid}, {"$inc": {"gift_coins": gift["coins"], "gift_count": 1}})
    await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "glimpse_gift", "user_id": g["user_id"], "host_id": user["user_id"], "stream_id": None,
                                     "glimpse_id": gid, "title": f"🎁 @{user.get('username') or user['name']} sent you {gift.get('name', 'a gift')} on your Glimpse" + (f": “{note}”" if note else ""), "created_at": now()})
    bal = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "coins": 1}) or {}
    return {"ok": True, "gift_id": gift["id"], "coins": gift["coins"], "balance": bal.get("coins", 0)}


@api.get("/glimpses/feed")
async def glimpse_feed(user=Depends(current_user)):
    """Glimpses row for Home: you first, then people you follow with unseen ones first. Each ring says unseen/seen, live, close friends."""
    me = user["user_id"]
    following = await db.follows.distinct("following_id", {"follower_id": me})
    hid = set(await hidden_for(user)) | set(await blocked_pairs(me)) | set(user.get("glimpse_muted") or [])
    ids = [me] + [u for u in following if u not in hid]
    rows = await _active_glimpses({"user_id": {"$in": ids}})
    owners = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": list({g["user_id"] for g in rows} | {me})}}, {"_id": 0})}
    live_rows = {s["user_id"]: s["stream_id"] async for s in db.streams.find({"user_id": {"$in": ids}, "is_live": True}, {"_id": 0, "user_id": 1, "stream_id": 1})}
    live = set(live_rows)
    groups: dict = {}
    for g in rows:
        o = owners.get(g["user_id"])
        if not o:
            continue
        if g["user_id"] != me and g.get("audience") == "close" and me not in (o.get("close_friends") or []):
            continue
        groups.setdefault(g["user_id"], []).append(await glimpse_out_playable(g, me))
    out = []
    for uid in ids:
        gl = groups.get(uid, [])
        if not gl and uid != me and uid not in live:
            continue
        sid = live_rows.get(uid)
        out.append({"user": public_user(owners.get(uid) or user), "glimpses": gl, "has_unseen": uid != me and any(not x["seen"] for x in gl),
                    "close": any(x["audience"] == "close" for x in gl), "live_stream_id": sid, "is_me": uid == me})
    return [out[0], *sorted(out[1:], key=lambda r: (not r["live_stream_id"], not r["has_unseen"]))] if out else []


@api.get("/glimpses/user/{uid}")
async def user_glimpses(uid: str, user=Depends(current_user)):
    rows = [g for g in await _active_glimpses({"user_id": uid}) if await glimpse_can_view(user, g)]
    return [await glimpse_out_playable(g, user["user_id"]) for g in rows]


class VoteIn(BaseModel):
    sticker_id: str
    option: int


@api.post("/glimpses/{gid}/vote")
async def vote_glimpse(gid: str, body: VoteIn, user=Depends(current_user)):
    g = await _glimpse_for(gid, user)
    poll = next((s for s in g.get("stickers") or [] if s["id"] == body.sticker_id and s["type"] == "poll"), None)
    if not poll or not 0 <= body.option < len(poll["options"]):
        raise HTTPException(400, "Pick an option")
    if g["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't vote on your own poll")
    # one vote per person: only set if they haven't voted yet
    await db.glimpses.update_one({"glimpse_id": gid, f"poll_votes.{user['user_id']}": {"$exists": False}}, {"$set": {f"poll_votes.{user['user_id']}": body.option}})
    g = await db.glimpses.find_one({"glimpse_id": gid}, {"_id": 0})
    return next(s for s in sticker_out(g, user["user_id"]) if s["id"] == body.sticker_id)


@api.post("/glimpses/{gid}/answer")
async def answer_glimpse(gid: str, body: TextIn, user=Depends(current_user)):
    """Question sticker answers go privately to the creator."""
    g = await _glimpse_for(gid, user)
    if not any(s["type"] == "question" for s in g.get("stickers") or []):
        raise HTTPException(400, "This Glimpse has no question")
    if g["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't answer your own question")
    text = body.text.strip()[:200]
    if not text:
        raise HTTPException(400, "Write an answer")
    ai_limit(f"gl_answer:{user['user_id']}", 60, "You've sent a lot of answers this hour. Try again later.")
    await check_text(user, text, where="comment")
    await db.glimpse_answers.insert_one({"answer_id": new_id("ga"), "glimpse_id": gid, "owner_id": g["user_id"], "from_id": user["user_id"], "text": text, "created_at": now()})
    await db.glimpses.update_one({"glimpse_id": gid}, {"$inc": {"answer_count": 1}})
    return {"ok": True}


@api.get("/glimpses/{gid}/answers")
async def glimpse_answers(gid: str, user=Depends(current_user)):
    rows = await db.glimpse_answers.find({"glimpse_id": gid, "owner_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).to_list(500)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["from_id"] for r in rows]}}, {"_id": 0})}
    return [{"answer_id": r["answer_id"], "text": r["text"], "at": iso(r["created_at"]), "user": public_user(us[r["from_id"]])} for r in rows if r["from_id"] in us]


async def _glimpse_for(gid: str, user: dict) -> dict:
    g = await db.glimpses.find_one({"glimpse_id": gid}, {"_id": 0})
    if not await glimpse_can_view(user, g):
        raise HTTPException(404, "This Glimpse isn't available")
    return g


@api.post("/glimpses/{gid}/view")
async def view_glimpse(gid: str, user=Depends(current_user)):
    g = await _glimpse_for(gid, user)
    if g["user_id"] != user["user_id"]:
        await db.glimpses.update_one({"glimpse_id": gid}, {"$addToSet": {"viewers": user["user_id"]}})
        await db.glimpse_views.update_one({"glimpse_id": gid, "viewer_id": user["user_id"]}, {"$setOnInsert": {"at": now()}}, upsert=True)
    return {"ok": True}


@api.post("/glimpses/{gid}/like")
async def like_glimpse(gid: str, user=Depends(current_user)):
    g = await _glimpse_for(gid, user)
    on = user["user_id"] not in (g.get("likes") or [])
    await db.glimpses.update_one({"glimpse_id": gid}, {"$addToSet" if on else "$pull": {"likes": user["user_id"]}})
    return {"liked": on}


class ReactIn(BaseModel):
    emoji: str


@api.post("/glimpses/{gid}/react")
async def react_glimpse(gid: str, body: ReactIn, user=Depends(current_user)):
    if body.emoji not in GLIMPSE_REACTIONS:
        raise HTTPException(400, "Pick a reaction")
    g = await _glimpse_for(gid, user)
    me = user["user_id"]
    prev = (g.get("reacted") or {}).get(me)
    if prev == body.emoji:
        return {"emoji": prev}
    inc = {f"reaction_counts.{body.emoji}": 1, **({f"reaction_counts.{prev}": -1} if prev else {})}
    # only counts once per person: the update matches only if their stored reaction is still what we read
    r = await db.glimpses.update_one({"glimpse_id": gid, f"reacted.{me}": prev if prev else {"$exists": False}}, {"$set": {f"reacted.{me}": body.emoji}, "$inc": inc})
    return {"emoji": body.emoji if r.modified_count else prev}


@api.post("/glimpses/{gid}/reply")
async def reply_glimpse(gid: str, body: TextIn, user=Depends(current_user)):
    """Replies go to the creator's DMs through the normal messaging system (same safety checks and request rules)."""
    g = await _glimpse_for(gid, user)
    if g["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't reply to your own Glimpse")
    text = body.text.strip()[:500]
    if not text:
        raise HTTPException(400, "Message is empty")
    res = await send_message(g["user_id"], TextIn(text=f"↪ Replied to your Glimpse: {text}"), user)
    await db.glimpses.update_one({"glimpse_id": gid}, {"$inc": {"reply_count": 1}})
    return res


@api.get("/glimpses/{gid}/viewers")
async def glimpse_viewers(gid: str, user=Depends(current_user)):
    """Creator analytics: who watched, liked and reacted. Only the creator can see this."""
    g = await db.glimpses.find_one({"glimpse_id": gid, "user_id": user["user_id"], "deleted": {"$ne": True}}, {"_id": 0})
    if not g:
        raise HTTPException(404, "This Glimpse isn't available")
    views = await db.glimpse_views.find({"glimpse_id": gid}, {"_id": 0}).sort("at", -1).to_list(1000)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [v["viewer_id"] for v in views]}}, {"_id": 0})}
    likes, reacted = set(g.get("likes") or []), g.get("reacted") or {}
    gifters = await db.glimpse_gifts.aggregate([{"$match": {"glimpse_id": gid}}, {"$group": {"_id": "$sender_id", "coins": {"$sum": "$coins"}, "count": {"$sum": 1}}},
                                                {"$sort": {"coins": -1}}]).to_list(200)
    gu = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [x["_id"] for x in gifters]}}, {"_id": 0})}
    thanked = set(g.get("thanked") or [])
    return {"gifters": [{"user": public_user(gu[x["_id"]]), "coins": x["coins"], "count": x["count"], "thanked": x["_id"] in thanked} for x in gifters if x["_id"] in gu],
            "view_count": len(views), "like_count": len(likes), "reply_count": g.get("reply_count", 0), "reactions": g.get("reaction_counts") or {},
            "viewers": [{"user": public_user(us[v["viewer_id"]]), "at": iso(v["at"]), "liked": v["viewer_id"] in likes, "reaction": reacted.get(v["viewer_id"])}
                        for v in views if v["viewer_id"] in us]}


class GlimpseThanksIn(BaseModel):
    text: Optional[str] = Field(None, max_length=150)


@api.post("/glimpses/{gid}/thank")
async def thank_glimpse_gifters(gid: str, body: GlimpseThanksIn, user=Depends(current_user)):
    """One tap: the creator sends a thank-you message to everyone who gifted this Glimpse and hasn't been thanked yet."""
    g = await db.glimpses.find_one({"glimpse_id": gid, "user_id": user["user_id"], "deleted": {"$ne": True}}, {"_id": 0, "glimpse_id": 1, "thanked": 1})
    if not g:
        raise HTTPException(404, "This Glimpse isn't available")
    text = (body.text or "").strip()[:150] or "💖 Thank you so much for the gift on my Glimpse!"
    await check_text(user, text, where="glimpse_thanks")
    done = set(g.get("thanked") or [])
    blocked = set(await blocked_pairs(user["user_id"]))
    todo = [x for x in await db.glimpse_gifts.distinct("sender_id", {"glimpse_id": gid}) if x not in done and x not in blocked and x != user["user_id"]]
    if not todo:
        raise HTTPException(409, "Everyone who gifted this Glimpse has been thanked")
    me = user["user_id"]
    name = user.get("username") or user["name"]
    for rid in todo:
        await db.messages.insert_one({"message_id": new_id("msg"), "conv_id": conv_id(me, rid), "sender_id": me, "recipient_id": rid,
                                      "text": text, "glimpse_id": gid, "created_at": now()})
        await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "glimpse_thanks", "user_id": rid, "host_id": me, "stream_id": None,
                                         "title": f"💖 @{name} thanked you for your gift: {text[:80]}", "created_at": now()})
    await db.glimpses.update_one({"glimpse_id": gid}, {"$addToSet": {"thanked": {"$each": todo}}})
    return {"thanked": len(todo)}


@api.delete("/glimpses/{gid}")
async def delete_glimpse(gid: str, user=Depends(current_user)):
    r = await db.glimpses.update_one({"glimpse_id": gid, "user_id": user["user_id"]}, {"$set": {"deleted": True}})
    if not r.matched_count:
        raise HTTPException(404, "This Glimpse isn't available")
    return {"ok": True}


@api.post("/glimpses/mute/{uid}")
async def mute_glimpses(uid: str, user=Depends(current_user)):
    """Hide someone's Glimpses from your row (they aren't told). Tap again to unmute."""
    on = uid not in (user.get("glimpse_muted") or [])
    await db.users.update_one({"user_id": user["user_id"]}, {"$addToSet" if on else "$pull": {"glimpse_muted": uid}})
    return {"muted": on}


class CloseFriendsIn(BaseModel):
    user_ids: List[str] = Field(default_factory=list, max_length=500)


@api.get("/me/close-friends")
async def get_close_friends(user=Depends(current_user)):
    ids = user.get("close_friends") or []
    return [public_user(u) async for u in db.users.find({"user_id": {"$in": ids}}, {"_id": 0})]


@api.put("/me/close-friends")
async def set_close_friends(body: CloseFriendsIn, user=Depends(current_user)):
    ok = [u for u in dict.fromkeys(body.user_ids) if u != user["user_id"] and await can_see(user, u)]
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"close_friends": ok}})
    return {"user_ids": ok}


@app.on_event("startup")
async def startup():
    perf_runtime.sample_system(force=True)
    app.state.index_task = asyncio.create_task(ensure_indexes())
    app.state.perf_task = asyncio.create_task(perf_monitor_loop())
    app.state.digest_task = asyncio.create_task(digest_loop())
    app.state.reminder_task = asyncio.create_task(reminder_loop())
    app.state.changelog_task = asyncio.create_task(sync_changelog())
    # The green-screen segmentation model now loads lazily on first use, which keeps idle backend memory lower.
    with suppress(Exception):
        await db.payout_locks.create_index("user_id", unique=True)
        await db.coin_claims.create_index("txn", unique=True)
        await db.streak_rewards.create_index([("user_id", 1), ("weeks", 1)], unique=True)
        await db.streak_shields.create_index([("user_id", 1), ("week", 1)], unique=True)
        await db.streak_nudges.create_index([("user_id", 1), ("week", 1)], unique=True)
        await db.shoutout_locks.create_index([("host_id", 1), ("fan_id", 1)], unique=True)
        await db.gifter_awards.create_index([("host_id", 1), ("week", 1)], unique=True)
        await db.glimpses.create_index([("user_id", 1), ("expires_at", -1)])
        await db.glimpses.create_index("glimpse_id", unique=True)
        await db.posts.create_index("image")
        await db.posts.create_index("thumbnail")
        # Idempotency guard: concurrent retries with the same key cannot create a second document.
        await db.posts.create_index([("user_id", 1), ("idempotency_scope", 1), ("client_request_id", 1)], name="post_idempotency", unique=True,
                                    partialFilterExpression={"client_request_id": {"$type": "string"}})
        await db.glimpses.create_index([("user_id", 1), ("client_request_id", 1)], name="glimpse_idempotency", unique=True,
                                       partialFilterExpression={"client_request_id": {"$type": "string"}})
        await db.glimpse_gifts.create_index([("sender_id", 1), ("eid", 1)], unique=True)
        await db.glimpse_views.create_index([("glimpse_id", 1), ("viewer_id", 1)], unique=True)
    try:
        await run_in_threadpool(init_storage)
    except Exception as e:
        logger.error("storage init failed: %s", e)
    admin_email = os.environ["ADMIN_EMAIL"].lower()
    adm = await db.users.find_one({"email": admin_email})
    if not adm:
        await db.users.insert_one({"user_id": new_id("user"), "email": admin_email, "name": "VlBΞ Admin", "username": "arelmasin",
                                   "password_hash": pwd.hash(os.environ["ADMIN_PASSWORD"]), "role": "admin", "ghost": True, "avatar": None,
                                   "bio": "", "away_message": "", "last_seen": now(), "created_at": now()})
    elif not pwd.verify(os.environ["ADMIN_PASSWORD"], adm.get("password_hash", "")):
        await db.users.update_one({"email": admin_email}, {"$set": {"password_hash": pwd.hash(os.environ["ADMIN_PASSWORD"]), "role": "admin", "ghost": True}})
    await db.users.update_many({"username": "arelmasin", "email": {"$ne": admin_email}}, {"$set": {"username": f"user_{uuid.uuid4().hex[:6]}"}})
    await db.users.update_one({"email": admin_email}, {"$set": {"username": "arelmasin", "role": "admin", "ghost": True}})
    await db.users.update_one({"email": OWNER_EMAIL}, {"$set": {"role": "admin", "ghost": True}})  # owner is also a hidden admin
    await db.admin_wallet.update_one({"_id": "platform"}, {"$setOnInsert": {"balance_usd": 0, "lifetime_usd": 0}}, upsert=True)
    await db.users.update_many({"email": {"$regex": "@buddystream\\.app$"}, "birthdate": {"$exists": False}}, {"$set": {"birthdate": "1996-05-20"}})
    if IS_PROD or await db.users.find_one({"email": "maya@buddystream.app"}):  # demo accounts only in the preview
        return
    for i, (name, uname, avatar, away, posts, stream) in enumerate(SEED):
        uid = new_id("user")
        await db.users.insert_one({"user_id": uid, "email": f"{uname}@buddystream.app", "name": name, "username": uname,
                                   "password_hash": pwd.hash("demo1234"), "avatar": f"{U}{avatar}?w=200&q=80", "bio": f"Hi, I'm {name.split()[0]}!",
                                   "away_message": away, "birthdate": "1996-05-20", "last_seen": now() if i < 2 else now() - timedelta(hours=3), "created_at": now()})
        for j, (img, cap) in enumerate(posts):
            await db.posts.insert_one({"post_id": new_id("post"), "user_id": uid, "image": f"{U}{img}?w=1080&q=80", "caption": cap,
                                       "likes": [], "comment_count": 0, "created_at": now() - timedelta(hours=i * 3 + j)})
        if stream:
            await db.streams.insert_one({"stream_id": new_id("live"), "user_id": uid, "title": stream[0], "category": stream[1],
                                         "cover": f"{U}{stream[2]}?w=800&q=80", "is_live": True, "viewers": 120 + i * 431, "created_at": now()})
    logger.info("Seeded demo data")


# ---------------- Admin setup: LiveKit check + App Store reviewer login ----------------
REVIEWER_EMAIL = "appreview@vibelive.vip"


async def livekit_check() -> dict:
    """Ask LiveKit itself whether this environment's keys work."""
    cfg = livekit_cfg()
    if not cfg:
        return {"ready": False, "configured": False, "message": "LiveKit keys are missing or not in the right format (wss:// address and a key starting with API)."}
    from livekit import api as lk
    a = lk.LiveKitAPI(cfg[2].replace("wss://", "https://"), cfg[0], cfg[1])
    try:
        rooms = await asyncio.wait_for(a.room.list_rooms(lk.ListRoomsRequest()), timeout=10)
        return {"ready": True, "configured": True, "rooms": len(rooms.rooms), "message": "Live video ready — LiveKit accepted your keys."}
    except Exception as e:
        logger.warning("livekit check failed: %s", e)
        return {"ready": False, "configured": True, "message": "LiveKit rejected these keys or couldn't be reached. Check the address, key and secret match one LiveKit key."}
    finally:
        await a.aclose()


@api.get("/admin/livekit-status")
async def livekit_status(user=Depends(admin_only)):
    """Live Connection Check: are the LiveKit keys in this environment real, and does LiveKit accept them?"""
    return await livekit_check()


@api.get("/admin/livekit-history")
async def livekit_history(user=Depends(admin_only)):
    """Live Status History: the last 7 days of automatic live video checks, one row per day plus each outage."""
    t = now()
    rows = await db.livekit_checks.find({"at": {"$gte": t - timedelta(days=7)}}, {"_id": 0}).sort("at", 1).to_list(2000)
    days = {(t - timedelta(days=i)).date().isoformat(): {"checks": 0, "failed": 0} for i in range(7)}
    outages, cur = [], None
    for r in rows:
        d = days.get(_aware(r["at"]).date().isoformat())
        if d is not None:
            d["checks"] += 1
            d["failed"] += 0 if r["ready"] else 1
        if not r["ready"] and cur is None:
            cur = {"start": iso(r["at"]), "end": None, "message": r.get("message", "")}
        elif r["ready"] and cur is not None:
            cur["end"] = iso(r["at"])
            outages.append(cur)
            cur = None
    if cur:
        outages.append(cur)
    return {"days": [{"date": k, **v} for k, v in sorted(days.items(), reverse=True)], "outages": outages[::-1][:20],
            "last_check": iso(rows[-1]["at"]) if rows else None}


async def live_video_trouble() -> bool:
    if _lk_health["status"] == "unknown":
        st = await db.system_state.find_one({"key": "livekit_health"}, {"_id": 0, "status": 1})
        _lk_health["status"] = (st or {}).get("status") or "unknown"
    return _lk_health["status"] == "down"


LIVEKIT_HEALTH_EVERY = timedelta(minutes=10)
_lk_health = {"at": None, "status": "unknown"}


async def check_livekit_health():
    """Live Health Alert: every 10 min check LiveKit; message every admin in the app when live video stops (2 failed checks in a row) and when it recovers."""
    t = now()
    if _lk_health["at"] and t - _lk_health["at"] < LIVEKIT_HEALTH_EVERY:
        return
    _lk_health["at"] = t
    r = await livekit_check()
    await db.livekit_checks.insert_one({"at": t, "ready": r["ready"], "message": r["message"]})
    await db.livekit_checks.delete_many({"at": {"$lt": t - timedelta(days=8)}})
    st = await db.system_state.find_one({"key": "livekit_health"}, {"_id": 0}) or {"status": "unknown", "fails": 0}
    fails = 0 if r["ready"] else st.get("fails", 0) + 1
    status = "ok" if r["ready"] else ("down" if fails >= 2 else st.get("status", "unknown"))
    _lk_health["status"] = status
    await db.system_state.update_one({"key": "livekit_health"}, {"$set": {"status": status, "fails": fails, "checked_at": t, "message": r["message"]}}, upsert=True)
    if status == st.get("status") or (status == "ok" and st.get("status") != "down") or status == "unknown":
        return
    kind = "livekit_down" if status == "down" else "livekit_ok"
    aids = await staff_admin_ids()
    await db.live_alerts.update_many({"kind": {"$in": ["livekit_down", "livekit_ok"]}, "seen": {"$ne": True}}, {"$set": {"seen": True}})
    await db.live_alerts.insert_many([{"alert_id": new_id("la"), "kind": kind, "user_id": a, "host_id": a, "stream_id": None,
                                       "title": r["message"][:120], "created_at": t} for a in aids])


@api.get("/admin/reviewer-account")
async def reviewer_account(user=Depends(admin_only)):
    u = await db.users.find_one({"email": REVIEWER_EMAIL}, {"_id": 0, "user_id": 1, "created_at": 1})
    return {"email": REVIEWER_EMAIL, "exists": bool(u), "posts": await db.posts.count_documents({"user_id": u["user_id"]}) if u else 0}


@api.post("/admin/reviewer-account")
async def make_reviewer_account(user=Depends(admin_only)):
    """Reviewer Demo Account: creates (or resets the password of) a ready-to-use adult login for Apple's reviewers,
    with sample posts and an upcoming live. The new password is shown once, only to the admin who asked."""
    password = pysecrets.token_urlsafe(9)
    u = await db.users.find_one({"email": REVIEWER_EMAIL})
    if u:
        await db.users.update_one({"email": REVIEWER_EMAIL}, {"$set": {"password_hash": pwd.hash(password)}, "$inc": {"token_version": 1}})
        uid = u["user_id"]
    else:
        uid = new_id("user")
        await db.users.insert_one({"user_id": uid, "email": REVIEWER_EMAIL, "name": "App Review", "username": f"appreview_{uuid.uuid4().hex[:4]}",
                                   "password_hash": pwd.hash(password), "avatar": f"{U}photo-1535713875002-d1d0cf377fde?w=200&q=80",
                                   "bio": "Demo account for App Store review", "away_message": "", "birthdate": "1990-01-01", "reviewer": True,
                                   "safety_checkin_seen": True, "language": "English (US)", "language_set": True, "live_tutorial_done": True, "last_seen": now(), "created_at": now()})
    await db.login_attempts.delete_one({"email": REVIEWER_EMAIL})  # clear any wrong-password lockout
    await db.users.update_one({"user_id": uid}, {"$set": {"safety_checkin_seen": True, "language_set": True, "live_tutorial_done": True}})
    if await db.posts.count_documents({"user_id": uid}) < 3:
        for j, (img, cap) in enumerate([("photo-1511512578047-dfb367046420", "Game night with the squad 🎮"),
                                        ("photo-1493225457124-a3eb161ffa5f", "Sound check before tonight's live 🎤"),
                                        ("photo-1470225620780-dba8ba36b745", "Weekend vibes on VlBΞ ✨")]):
            await db.posts.insert_one({"post_id": new_id("post"), "user_id": uid, "image": f"{U}{img}?w=1080&q=80", "caption": cap,
                                       "likes": [], "comment_count": 0, "created_at": now() - timedelta(hours=j * 5)})
    if not await db.scheduled_lives.find_one({"user_id": uid, "status": "upcoming", "starts_at": {"$gte": now()}}):
        await db.scheduled_lives.update_many({"user_id": uid, "status": "upcoming", "starts_at": {"$lt": now()}}, {"$set": {"status": "expired"}})
        await db.scheduled_lives.insert_one({"schedule_id": new_id("sch"), "user_id": uid, "title": "Sample live: Q&A with the VlBΞ team", "category": "Just Chatting",
                                            "starts_at": now() + timedelta(days=2), "status": "upcoming", "created_at": now()})
    return {"email": REVIEWER_EMAIL, "password": password}


# ---------------- Privacy: media tokens, sharing choices, export, delete ----------------
@api.get("/auth/media-token")
async def media_token(user=Depends(current_user)):
    return {"token": issue_media_token(user["user_id"], user.get("token_version", 0)), "expires_in": MEDIA_TOKEN_HOURS * 3600}


class PrivacyIn(BaseModel):
    share_off: Optional[bool] = None
    ai: Optional[bool] = None
    voice: Optional[bool] = None
    alerts: Optional[bool] = None


@api.put("/me/privacy")
async def set_privacy(body: PrivacyIn, user=Depends(current_user)):
    upd = {f"privacy.{k}": v for k, v in body.model_dump().items() if v is not None}
    if upd:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": upd})
    return (await me(await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})))["privacy"]


def _clean(d: dict) -> dict:
    out = {}
    for k, v in d.items():
        if k in ("_id", "password_hash", "storage_path", "data", "session_token") or k.endswith("_hash"):
            continue
        out[k] = iso(v) if isinstance(v, datetime) else _clean(v) if isinstance(v, dict) else v
    return out


@api.get("/me/export")
async def export_my_data(user=Depends(current_user)):
    """Everything VlBΞ holds about you, as JSON. Never includes password hashes or tokens."""
    ai_limit(f"export:{user['user_id']}", 5)
    uid = user["user_id"]

    async def grab(coll, q, n=5000):
        return [_clean(x) async for x in db[coll].find(q, {"_id": 0}).sort("created_at", -1).limit(n)]
    return {
        "generated_at": iso(now()),
        "note": "This is all the data VlBΞ stores about your account. VlBΞ never sells your data or shares it for ads.",
        "profile": _clean({k: v for k, v in user.items() if k not in ("token_version",)}),
        "posts": await grab("posts", {"user_id": uid}),
        "comments": await grab("comments", {"user_id": uid}),
        "messages_sent": await grab("messages", {"sender_id": uid}),
        "messages_received": await grab("messages", {"recipient_id": uid}),
        "following": await grab("follows", {"follower_id": uid}),
        "followers": await grab("follows", {"following_id": uid}),
        "lives": await grab("streams", {"user_id": uid}, 1000),
        "payouts": await grab("payouts", {"user_id": uid}),
        "wallet_history": await grab("transactions", {"user_id": uid}),
        "sounds": await grab("user_sounds", {"user_id": uid}),
        "uploaded_files": await grab("files", {"owner_id": uid}),
    }


class AppealIn(BaseModel):
    text: str


@api.post("/appeal")
async def appeal(body: AppealIn, user=Depends(current_user)):
    """Banned users message the VlBΞ admin directly to appeal (the only thing a banned account can do)."""
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "Write a message first")
    ai_limit(f"appeal:{user['user_id']}", 10)
    admin = await db.users.find_one({"email": OWNER_EMAIL}, {"_id": 0, "user_id": 1}) or await db.users.find_one({"role": "admin"}, {"_id": 0, "user_id": 1})
    if not admin or admin["user_id"] == user["user_id"]:
        raise HTTPException(404, "Admin not available")
    me_id, aid = user["user_id"], admin["user_id"]
    await set_perm(aid, me_id, "chat", "accepted")
    await set_perm(me_id, aid, "chat", "accepted")
    m = {"message_id": new_id("msg"), "conv_id": conv_id(me_id, aid), "sender_id": me_id, "recipient_id": aid,
         "text": ("[Ban appeal] " + text)[:2000], "appeal": True, "created_at": now()}
    await db.messages.insert_one(dict(m))
    return {"sent": True, "admin_id": aid}


@api.post("/streams/{sid}/ingress")
async def stream_ingress(sid: str, user=Depends(adult_user)):
    """Game streaming: a stream URL + key for OBS / capture cards / PC Remote Play (RTMP into the live)."""
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can do this")
    if st.get("ingress_url"):
        return {"url": st["ingress_url"], "stream_key": st["ingress_key"]}
    cfg = livekit_cfg()
    if not cfg:
        raise HTTPException(503, "Game streaming needs live video set up (LiveKit keys)")
    from livekit import api as lk
    a = lk.LiveKitAPI(cfg[2].replace("wss://", "https://"), cfg[0], cfg[1])
    ident, pname = f"{user['user_id']}_game", f"{user.get('username') or 'streamer'} (game)"
    gi = (await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "game_ingress": 1}) or {}).get("game_ingress")
    info = None
    try:
        if gi:  # one reusable link per streamer (LiveKit limits how many ingresses an account may keep)
            with suppress(Exception):
                info = await a.ingress.update_ingress(lk.UpdateIngressRequest(ingress_id=gi["id"], name=f"game_{sid}", room_name=f"stream_{sid}",
                                                                              participant_identity=ident, participant_name=pname))
        if not info:
            req = lk.CreateIngressRequest(input_type=lk.IngressInput.RTMP_INPUT, name=f"game_{sid}", room_name=f"stream_{sid}",
                                          participant_identity=ident, participant_name=pname, enable_transcoding=True)
            try:
                info = await a.ingress.create_ingress(req)
            except Exception:
                # free up links nobody owns any more, then try once more
                keep = {u["game_ingress"]["id"] async for u in db.users.find({"game_ingress.id": {"$exists": True}}, {"_id": 0, "game_ingress": 1})}
                for x in (await a.ingress.list_ingress(lk.ListIngressRequest())).items:
                    if x.ingress_id not in keep:
                        with suppress(Exception):
                            await a.ingress.delete_ingress(lk.DeleteIngressRequest(ingress_id=x.ingress_id))
                info = await a.ingress.create_ingress(req)
    except Exception as e:
        logger.warning("ingress failed: %s", e)
        raise HTTPException(502, "Couldn't create a game stream link right now")
    finally:
        await a.aclose()
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"game_ingress": {"id": info.ingress_id, "url": info.url, "key": info.stream_key}}})
    await db.streams.update_one({"stream_id": sid}, {"$set": {"ingress_id": info.ingress_id, "ingress_url": info.url, "ingress_key": info.stream_key}})
    return {"url": info.url, "stream_key": info.stream_key}


# ---------------- Feedback + VlBΞ alerts (new features & events) ----------------
# Every update adds an entry here; on startup VlBΞ posts any new ones to everyone's Alerts automatically.
CHANGELOG = [
    ("2026-06-sounds", "update", "Custom gift sounds & sound board", "Pick any song or sound for your gifts and tap 8 sound board pads during your live."),
    ("2026-06-security", "update", "Gold security ribbons", "Your live security now wears a gold 3D ribbon in chat, with a banner when they arrive."),
    ("2026-06-replays", "update", "Replays & auto-clips", "Tap any live recap to watch it. VlBΞ now auto-clips the funniest and wildest moments of your lives."),
    ("2026-06-games", "update", "Game streaming & screen share", "Share your screen or connect OBS, a capture card or PS/Xbox Remote Play from the controller button on your live."),
    ("2026-06-feedback", "update", "Feedback & Alerts", "Tell the VlBΞ team what to build next with the feedback button, and catch every new feature and event here."),
    ("2026-06-discord", "update", "Discord go-live alerts", "Connect a Discord channel in Settings and VlBΞ posts there every time you go live."),
    ("2026-06-clip-editor", "update", "Clip as long as you want", "Viewer clips have no timer now. Tap clip again to stop, then post the part you want or VlBΞ's best highlights."),
    ("2026-06-name-colors", "update", "Color your @username", "Tap Edit profile to change your name and @username colors with the color wheel."),
    ("2026-06-idea-voting", "update", "Vote on ideas", "Open Feedback › Vote on ideas to upvote what you want VlBΞ to build next."),
    ("2026-06-explore", "update", "New Explore tab", "See what's trending on VlBΞ and YouTube, and jump to TikTok, Instagram and Facebook explore."),
    ("2026-06-top-gifters", "update", "Top gifter trophies", "The top 3 gifters in every live get a gold, silver or bronze trophy next to their name."),
    ("2026-06-fair-play", "update", "No fake viewers", "VlBΞ now detects fake viewers and bots. First time is a warning, the second time is a ban."),
    ("2026-06-contacts", "update", "Find friends from contacts", "Tap Contacts on the Interactions tab to find friends on VlBΞ and invite the rest."),
    ("2026-06-live-calls", "update", "Call followers from your live", "Tap the + person button while live to call a follower or send them a join alert. They pick on or off stream."),
    ("2026-06-live-recap", "update", "Live recap & scheduled lives", "See peak viewers, diamonds and new followers after every live, and schedule lives so followers get a join alert."),
    ("2026-06-remind-streaks", "update", "Remind me, recap pictures & streaks", "Tap Remind me on an upcoming live, share your recap as a picture, and earn the On Schedule badge for 3 weeks in a row."),
    ("2026-06-streak-coins", "update", "Streak coins & live calendar", "Earn bonus coins at 3, 6, 12, 26 and 52-week streaks, and see this week's lives from people you follow on Explore."),
    ("2026-06-shield-calendar", "update", "Streak shield, calendar & weekly highlights", "Protect a streak once with coins, add lives to your calendar, and see last week's highlights every Monday."),
    ("2026-06-shoutouts", "update", "Fan shoutouts & streak nudges", "Thank your top gifter with one tap, share your week as a picture, and get a Sunday nudge to keep your streak."),
]


async def sync_changelog():
    base = now()
    for i, (cid, kind, title, body) in enumerate(CHANGELOG):  # newest update last in the list = newest alert
        await db.app_alerts.update_one({"alert_id": cid}, {"$setOnInsert": {"alert_id": cid, "kind": kind, "title": title, "body": body,
                                                                            "created_at": base + timedelta(seconds=i), "auto": True}}, upsert=True)


class FeedbackIn(BaseModel):
    text: str
    topic: str = "idea"


@api.post("/feedback")
async def send_feedback(body: FeedbackIn, user=Depends(current_user)):
    text = body.text.strip()
    if len(text) < 3:
        raise HTTPException(400, "Write a little more")
    if body.topic not in ("idea", "live", "bug", "other"):
        raise HTTPException(400, "Pick a topic")
    try:
        ai_limit(f"feedback:{user['user_id']}", 10)
    except HTTPException:
        raise HTTPException(429, "Thanks for all your feedback! You can send more in an hour.")
    fb = {"feedback_id": new_id("fb"), "user_id": user["user_id"], "topic": body.topic[:20], "text": text[:2000], "status": "new", "created_at": now()}
    await db.feedback.insert_one(dict(fb))
    return {"ok": True}


@api.get("/feedback/ideas")
async def feedback_ideas(user=Depends(current_user)):
    """Everyone's ideas (not bug reports), most wanted first, so streamers can upvote each other."""
    fs = await db.feedback.find({"topic": {"$ne": "bug"}}, {"_id": 0}).sort([("votes", -1), ("created_at", -1)]).limit(200).to_list(200)
    us = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": list({f["user_id"] for f in fs})}}, {"_id": 0})}
    return [{"feedback_id": f["feedback_id"], "topic": f["topic"], "text": f["text"], "status": f.get("status"), "votes": f.get("votes", 0),
             "my_vote": user["user_id"] in (f.get("voters") or []), "mine": f["user_id"] == user["user_id"], "created_at": iso(f["created_at"]),
             "user": us.get(f["user_id"])} for f in fs]


@api.post("/feedback/{fid}/vote")
async def vote_feedback(fid: str, user=Depends(current_user)):
    f = await db.feedback.find_one({"feedback_id": fid, "topic": {"$ne": "bug"}}, {"_id": 0, "voters": 1, "user_id": 1})
    if not f:
        raise HTTPException(404, "Idea not found")
    if f["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't vote for your own idea")
    if user["user_id"] in (f.get("voters") or []):
        await db.feedback.update_one({"feedback_id": fid, "voters": user["user_id"]}, {"$pull": {"voters": user["user_id"]}, "$inc": {"votes": -1}})
        return {"voted": False}
    await db.feedback.update_one({"feedback_id": fid, "voters": {"$ne": user["user_id"]}}, {"$addToSet": {"voters": user["user_id"]}, "$inc": {"votes": 1}})
    return {"voted": True}


@api.get("/admin/feedback")
async def admin_feedback(user=Depends(admin_only)):
    fs = await db.feedback.find({}, {"_id": 0, "voters": 0}).sort([("votes", -1), ("created_at", -1)]).limit(300).to_list(300)
    us = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": list({f["user_id"] for f in fs})}}, {"_id": 0})}
    return [{**f, "created_at": iso(f["created_at"]), "user": us.get(f["user_id"])} for f in fs]


@api.post("/admin/feedback/{fid}/reviewed")
async def feedback_reviewed(fid: str, user=Depends(admin_only)):
    r = await db.feedback.update_one({"feedback_id": fid}, {"$set": {"status": "reviewed", "reviewed_at": now()}})
    if not r.matched_count:
        raise HTTPException(404, "Feedback not found")
    return {"ok": True}


@api.get("/alerts")
async def list_alerts(user=Depends(current_user)):
    al = await db.app_alerts.find({"is_deleted": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    seen = user.get("alerts_seen_at")
    return {"alerts": [{**a, "created_at": iso(a["created_at"]), "unread": not seen or _aware(a["created_at"]) > _aware(seen)} for a in al],
            "unread": sum(1 for a in al if not seen or _aware(a["created_at"]) > _aware(seen))}


@api.post("/alerts/seen")
async def alerts_seen(user=Depends(current_user)):
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"alerts_seen_at": now()}})
    return {"ok": True}


class AlertIn(BaseModel):
    title: str
    body: str
    kind: str = "event"


@api.delete("/admin/alerts/{aid}")
async def delete_alert(aid: str, user=Depends(admin_only)):
    r = await db.app_alerts.update_one({"alert_id": aid}, {"$set": {"is_deleted": True, "deleted_at": now()}})
    if not r.matched_count:
        raise HTTPException(404, "Alert not found")
    return {"ok": True}


@api.post("/admin/alerts")
async def post_alert(body: AlertIn, user=Depends(admin_only)):
    a = {"alert_id": new_id("al"), "kind": body.kind if body.kind in ("event", "update") else "event", "title": body.title.strip()[:80], "body": body.body.strip()[:1000], "created_at": now()}
    if not a["title"]:
        raise HTTPException(400, "Add a title")
    await db.app_alerts.insert_one(dict(a))
    return {"ok": True}


class DiscordIn(BaseModel):
    webhook: Optional[str] = None


@api.put("/me/discord")
async def set_discord(body: DiscordIn, user=Depends(adult_user)):
    """Streamer connects a Discord channel (webhook): VlBΞ posts there when they go live."""
    w = (body.webhook or "").strip()
    if w and not re.match(r"^https://(discord\.com|discordapp\.com|canary\.discord\.com|ptb\.discord\.com)/api/webhooks/\d+/[\w-]+$", w):
        raise HTTPException(400, "Paste a Discord webhook link (Server Settings › Integrations › Webhooks › Copy URL)")
    if w:
        try:
            async with httpx.AsyncClient(timeout=10) as c:
                r = await c.get(w)
        except httpx.HTTPError:
            raise HTTPException(502, "Couldn't reach Discord right now. Try again in a minute.")
        if r.status_code != 200:
            raise HTTPException(400, "That Discord webhook doesn't work. Copy it again from Discord.")
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"discord_webhook": w}})
    else:
        await db.users.update_one({"user_id": user["user_id"]}, {"$unset": {"discord_webhook": ""}})
    return {"connected": bool(w)}


async def discord_live_post(user: dict, s: dict):
    w = user.get("discord_webhook")
    if not w:
        return
    link = f"{os.environ.get('PUBLIC_APP_URL', '').rstrip('/')}/stream/{s['stream_id']}" if os.environ.get("PUBLIC_APP_URL") else "Open VlBΞ to watch"
    with suppress(Exception):
        async with httpx.AsyncClient(timeout=10) as c:
            await c.post(w, json={"username": "VlBΞ", "content": f"🔴 **{user.get('name')}** (@{user.get('username')}) is live on VlBΞ: **{s['title']}**\n{link}"})


@api.get("/admin/appeals")
async def admin_appeals(user=Depends(admin_only)):
    rows = await db.messages.aggregate([{"$match": {"appeal": True}}, {"$sort": {"created_at": -1}},
                                        {"$group": {"_id": "$sender_id", "last": {"$first": "$$ROOT"}, "count": {"$sum": 1}}}, {"$sort": {"last.created_at": -1}}, {"$limit": 100}]).to_list(100)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["_id"] for r in rows]}}, {"_id": 0})}
    return [{"user": public_user(us[r["_id"]]), "banned": bool(ban_message(us[r["_id"]])), "text": r["last"]["text"], "count": r["count"],
             "created_at": iso(r["last"]["created_at"])} for r in rows if r["_id"] in us]


@api.post("/me/live-tutorial-done")
async def live_tutorial_done(user=Depends(current_user)):
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"live_tutorial_done": True}})
    return {"ok": True}


@api.post("/me/signout-all")
async def signout_everywhere(user=Depends(current_user)):
    await db.users.update_one({"user_id": user["user_id"]}, {"$inc": {"token_version": 1}})
    await db.user_sessions.update_many({"user_id": user["user_id"]}, {"$set": {"expires_at": now()}})
    return {"ok": True}


# ---------------- Sounds: custom gift sounds + live sound board ----------------
BUILTIN_SOUNDS = {  # bundled in the app (frontend/assets/sounds/sb_*.wav)
    "airhorn": "Air horn", "applause": "Applause", "drumroll": "Drum roll", "rimshot": "Ba-dum-tss",
    "bell": "Ding", "laser": "Laser", "boing": "Boing", "siren": "Siren",
}
DEFAULT_PADS = list(BUILTIN_SOUNDS)
PAD_COUNT = 8
_deezer_cache: dict = {}
_pad_last: dict = {}
_gift_sound_cache: dict = {}


async def sound_is_clean(title: str, data: Optional[bytes] = None, ext: str = "mp3") -> bool:
    """AI listens to the words in the audio and checks the title: no racism, slurs or hate speech."""
    transcript = ""
    if data:
        try:
            transcript = await transcribe_bytes(data, ext)
        except Exception as e:
            logger.warning("sound transcribe failed: %s", e)
    text = f"Title: {title}\nWords heard in the audio: {transcript[:2000] or '(none)'}"
    out = await llm_ask(
        "You review audio clips streamers want to play on a live social app used by teens. Reply with exactly one word: OK or OFFENSIVE.\n"
        "OFFENSIVE: racism, racial or ethnic slurs, hate speech or attacks on people for race, ethnicity, nationality, religion, gender, "
        "sexuality or disability, extremist/nazi propaganda, or graphic sexual lyrics.\n"
        "OK: everything else, including normal songs with mild swearing, sound effects and jokes.", text)
    if out is None:
        return not HATE_RE.search(f"{title} {transcript}")
    return out.startswith("OK")


async def deezer_track(tid: str) -> Optional[dict]:
    hit = _deezer_cache.get(tid)
    if hit and hit[0] > time.time():
        return hit[1]
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(f"https://api.deezer.com/track/{int(tid)}")
        d = r.json()
    except Exception:
        return None
    if not isinstance(d, dict) or "error" in d or not d.get("preview"):
        return None
    alb = d.get("album") or {}
    genres = [g.get("name") for g in (alb.get("genres") or {}).get("data", []) if isinstance(g, dict) and g.get("name")] if isinstance(alb.get("genres"), dict) else []
    bpm = d.get("bpm")
    try:
        bpm = round(float(bpm), 2) if bpm and 30 <= float(bpm) <= 300 else None
    except (TypeError, ValueError):
        bpm = None
    # Deezer's public API provides licensed 30-second previews. Never expose its webpage URL as audio.
    cat_dur = max(1, min(int(d.get("duration") or 30), 3600))
    t = {"title": d.get("title", ""), "artist": (d.get("artist") or {}).get("name", ""), "preview": d["preview"], "full_url": None,
         "duration": cat_dur, "preview_duration": float(min(30, cat_dur)), "track_duration": cat_dur, "full_length": False,
         "album": alb.get("title", ""), "cover": alb.get("cover_medium") or alb.get("cover_small") or None,
         "genre": (genres[0] if genres else ""), "bpm": bpm, "release_date": d.get("release_date") or ""}
    if len(_deezer_cache) > 5000:
        _deezer_cache.clear()
    _deezer_cache[tid] = (time.time() + 600, t)
    return t


async def sound_out(sd: dict) -> Optional[dict]:
    """Playable form of a saved sound. Deezer previews are signed and expire, so they're refreshed on read."""
    out = {"sound_id": sd["sound_id"], "title": sd["title"], "artist": sd.get("artist", ""), "source": sd["source"], "duration": sd.get("duration")}
    if sd.get("selection"):
        out["selection"] = await music_selection_out(sd["selection"])
    if sd["source"] == "deezer":
        t = await deezer_track(sd["ext_id"])
        if not t:
            return None
        return {**out, "url": t["preview"]}
    return {**out, "path": sd["path"]}


async def resolve_sound(owner_id: str, ref: Optional[str]) -> Optional[dict]:
    if not ref:
        return None
    if ref.startswith("builtin:"):
        k = ref.split(":", 1)[1]
        return {"sound_id": ref, "title": BUILTIN_SOUNDS[k], "builtin": k} if k in BUILTIN_SOUNDS else None
    sd = await db.user_sounds.find_one({"sound_id": ref, "user_id": owner_id, "is_deleted": {"$ne": True}}, {"_id": 0})
    return await sound_out(sd) if sd else None


_sfx = {"at": None, "ok": False}


async def sfx_ready() -> bool:
    """Sound effects search shows only while the Freesound key really works (checked at most hourly)."""
    key = os.environ.get("FREESOUND_API_KEY")
    if not key:
        return False
    if _sfx["at"] and now() - _sfx["at"] < timedelta(hours=1):
        return _sfx["ok"]
    _sfx["at"] = now()
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            r = await c.get("https://freesound.org/apiv2/search/", headers={"Authorization": f"Token {key}"}, params={"query": "clap", "page_size": 1})
        _sfx["ok"] = r.status_code == 200
    except Exception:
        _sfx["ok"] = False
    return _sfx["ok"]


async def song_out(sg: Optional[dict]) -> Optional[dict]:
    """Profile theme song in playable form. Library songs get a fresh preview URL (Deezer's are signed and expire)."""
    if not sg:
        return None
    if "start_sec" in sg or "end_sec" in sg or "max_clip_sec" in sg:
        return await music_selection_out(sg)
    if sg.get("source") == "deezer":
        t = await deezer_track(sg["ext_id"])
        return {**sg, "url": t["preview"]} if t else None
    return sg


# ---------------- Universal music selection + audio editing policy ----------------
# Every song library (Deezer previews, Freesound, uploads, saved sounds, built-in tracks) uses this one
# policy + selection shape. The backend owns licensing, regional blocks, context permissions and clip lengths.
MUSIC_CONTEXTS = ("profile", "glimpse", "loopz", "post", "live")
MUSIC_CONTEXT_LABELS = {"profile": "profile music", "glimpse": "Glimpses", "loopz": "Loopz", "post": "posts", "live": "livestreams"}
# Strict published-selection cap: no context may publish more than 30 seconds of music.
MUSIC_PUBLISHED_MAX = 30.0
MUSIC_CONTEXT_MAX = {"profile": 30.0, "glimpse": 30.0, "loopz": 30.0, "post": 30.0, "live": 30.0}
MUSIC_SOURCE_MAX = {"deezer": 30.0, "jamendo": 30.0, "freesound": 30.0, "upload": 30.0, "builtin": 10.0}
MUSIC_SOURCE_CONTEXTS = {
    "deezer": ["profile", "glimpse", "loopz", "post"],  # licensed 30s previews: not for live broadcasts
    "jamendo": ["profile", "glimpse", "loopz", "post"],  # licensed full tracks streamed; non-live use
    "freesound": ["profile", "glimpse", "loopz", "post", "live"],
    "upload": ["profile", "glimpse", "loopz", "post", "live"],
    "builtin": ["profile", "glimpse", "loopz", "post", "live"],
}
MUSIC_SOURCE_LICENSE = {
    "deezer": "Deezer licensed 30-second preview (non-live use)",
    "jamendo": "Jamendo Creative Commons (follow the track license)",
    "freesound": "Freesound Creative Commons (attribution follows the sound's license)",
    "upload": "Your uploaded audio (you confirm you own the rights)",
    "builtin": "VlBΞ original built-in sound",
}
MUSIC_FRAME_RATE = 30
MUSIC_MIN_CLIP = 0.5
# Regional availability is enforced server-side. Operators can set e.g. MUSIC_DEEZER_BLOCKED_REGIONS=RU,KP.
def _music_env_regions(name: str) -> set:
    return {x.strip().upper() for x in os.environ.get(name, "").split(",") if x.strip()}
MUSIC_REGION_BLOCKS = {"deezer": _music_env_regions("MUSIC_DEEZER_BLOCKED_REGIONS"), "jamendo": _music_env_regions("MUSIC_JAMENDO_BLOCKED_REGIONS"),
                       "freesound": _music_env_regions("MUSIC_FREESOUND_BLOCKED_REGIONS"), "upload": set(), "builtin": set()}
FREESOUND_URL = re.compile(r"^https://(cdn\.)?freesound\.org/(previews/|data/previews/)", re.I)


def music_context_or_400(context: Optional[str]) -> str:
    ctx = (context or "post").strip().lower()
    if ctx not in MUSIC_CONTEXTS:
        raise HTTPException(400, "Unknown music context")
    return ctx


def music_policy(source: str, duration: float, context: Optional[str] = None, region: Optional[str] = None,
                 blocked_regions: Optional[list] = None, license_text: Optional[str] = None,
                 commercial_ok: bool = True) -> dict:
    src = source if source in MUSIC_SOURCE_CONTEXTS else "deezer"
    dur = max(0.0, float(duration or 0))
    ctx = (context or "").strip().lower()
    allowed = list(MUSIC_SOURCE_CONTEXTS[src])
    blocked = {str(r).strip().upper() for r in (blocked_regions or []) if str(r).strip()}
    reg = (region or "").strip().upper()
    region_allowed = not (reg and reg in blocked)
    if ctx:
        if ctx not in MUSIC_CONTEXTS:
            ctx = ""
        limit = min(dur, MUSIC_SOURCE_MAX[src], MUSIC_CONTEXT_MAX[ctx]) if dur else min(MUSIC_SOURCE_MAX[src], MUSIC_CONTEXT_MAX[ctx])
    else:
        limit = min(dur, MUSIC_SOURCE_MAX[src]) if dur else MUSIC_SOURCE_MAX[src]
    return {"source": src, "source_max_sec": MUSIC_SOURCE_MAX[src], "context": ctx or None, "context_max_sec": MUSIC_CONTEXT_MAX.get(ctx) if ctx else None,
            "max_clip_sec": round(max(0.0, min(limit, MUSIC_PUBLISHED_MAX)), 3), "max_preview_sec": round(dur, 3) if dur else None,
            "contexts": allowed, "license": license_text or MUSIC_SOURCE_LICENSE[src], "commercial_ok": bool(commercial_ok),
            "full_length": src in ("jamendo", "upload"), "region": reg or None,
            "region_allowed": region_allowed, "frame_rate": MUSIC_FRAME_RATE, "min_clip_sec": MUSIC_MIN_CLIP,
            "lyrics_allowed": src not in ("deezer", "jamendo")}


@api.get("/music/policy")
async def get_music_policy(source: str = "deezer", duration: float = 30, context: str = "", region: str = "", user=Depends(current_user)):
    """The single source of truth the editor asks for clip limits, allowed places and licensing."""
    src = source if source in MUSIC_SOURCE_CONTEXTS else "deezer"
    return music_policy(src, duration, context or None, region or user.get("region") or user.get("country") or None,
                        list(MUSIC_REGION_BLOCKS.get(src, set())))


JAMENDO_API = "https://api.jamendo.com/v3.0"
_jamendo_cache: dict = {}
_music_search_cache: dict = {}


def jamendo_configured() -> bool:
    return bool((os.environ.get("JAMENDO_CLIENT_ID") or "").strip())


def _jamendo_license(ccurl: str = "", lic: str = "") -> tuple[str, bool]:
    raw = f"{ccurl or ''} {lic or ''}".lower()
    nc = bool(re.search(r"(^|[^a-z])by-nc([^a-z]|$)|non[- ]?commercial|/by-nc|by_nc", raw))
    label = (lic or "Creative Commons").strip()[:48]
    for code, name in (("by-nc-nd", "CC BY-NC-ND"), ("by-nc-sa", "CC BY-NC-SA"), ("by-nc", "CC BY-NC"),
                       ("by-nd", "CC BY-ND"), ("by-sa", "CC BY-SA"), ("by", "CC BY"), ("cc0", "CC0"),
                       ("zero", "CC0"), ("publicdomain", "Public Domain")):
        if code in raw:
            label = name
            break
    return f"Jamendo Creative Commons ({label})", not nc


def _jamendo_tags(x: dict) -> tuple[str, str]:
    tags = ((x.get("musicinfo") or {}).get("tags") or {})
    genres = [str(g).strip()[:40] for g in (tags.get("genres") or []) if str(g).strip()]
    moods = [str(g).strip()[:40] for g in ((tags.get("vartags") or []) + (tags.get("instruments") or [])) if str(g).strip()]
    return (genres[0] if genres else ""), (moods[0] if moods else "")


def _jamendo_item(x: dict) -> Optional[dict]:
    try:
        tid = str(int(x.get("id")))
    except (TypeError, ValueError):
        return None
    audio = str(x.get("audio") or "").strip()
    if not audio.startswith("https://"):
        return None
    dur = max(1.0, min(float(x.get("duration") or 30), 3600.0))
    genre, mood = _jamendo_tags(x)
    lic, commercial = _jamendo_license(str(x.get("license_ccurl") or ""), str(x.get("license") or ""))
    pol = music_policy("jamendo", dur, None, None, None, lic, commercial)
    try:
        stats = x.get("stats") or {}
        pop = float(((stats.get("rate") or {}).get("total") if isinstance(stats.get("rate"), dict) else stats.get("rate")) or stats.get("listens") or 0)
    except (TypeError, ValueError):
        pop = 0.0
    return {"ext_id": tid, "source": "jamendo", "provider": "jamendo", "title": str(x.get("name") or "")[:120],
            "artist": str(x.get("artist_name") or "")[:80], "album": str(x.get("album_name") or "")[:100],
            "genre": genre, "mood": mood, "duration": round(dur, 3), "track_duration": round(dur, 3),
            "url": audio, "preview_url": audio, "cover": x.get("image") or x.get("album_image") or None,
            "license": lic, "license_ccurl": str(x.get("license_ccurl") or "")[:300], "commercial_ok": commercial,
            "contexts": pol["contexts"], "max_clip_sec": 30.0, "full_length": True, "popularity": pop,
            "lyrics_available": False, "bpm": None, "tag": str(x.get("name") or "")}


async def jamendo_request(path: str, params: dict) -> list:
    cid = (os.environ.get("JAMENDO_CLIENT_ID") or "").strip()
    if not cid:
        return []
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.get(f"{JAMENDO_API}{path}", params={"client_id": cid, "format": "json", **params})
        d = r.json() if r.status_code == 200 else {}
    except (httpx.HTTPError, ValueError):
        return []
    if not isinstance(d, dict) or (d.get("headers") or {}).get("status") == "failed":
        return []
    res = d.get("results")
    return res if isinstance(res, list) else []


async def jamendo_search(q: str = "", genre: str = "", mood: str = "", limit: int = 25, trending: bool = False) -> list:
    if not jamendo_configured():
        return []
    params: dict = {"limit": max(1, min(limit, 50)), "include": "musicinfo", "audioformat": "mp32", "imagesize": 300}
    if q:
        params["search"] = q[:200]
    tags = " ".join(x for x in (genre, mood) if x).strip()
    if tags:
        params["fuzzytags"] = tags[:120]
    if trending:
        params["order"] = "popularity_total"
    rows = await jamendo_request("/tracks/", params)
    out = []
    for x in rows:
        it = _jamendo_item(x)
        if it and not HATE_RE.search(f"{it['title']} {it['artist']}"):
            out.append(it)
    return out


async def jamendo_track(tid: str) -> Optional[dict]:
    tid = str(tid or "").strip()
    if not re.fullmatch(r"\d{1,15}", tid) or not jamendo_configured():
        return None
    hit = _jamendo_cache.get(tid)
    if hit and hit[0] > time.time():
        return hit[1]
    rows = await jamendo_request("/tracks/", {"id": tid, "include": "musicinfo", "audioformat": "mp32", "imagesize": 300})
    item = next((it for it in (_jamendo_item(x) for x in rows) if it), None)
    if not item:
        return None
    if len(_jamendo_cache) > 1000:
        _jamendo_cache.clear()
    _jamendo_cache[tid] = (time.time() + 600, item)
    return item


def _music_num(v, name: str, lo: float, hi: float) -> float:
    try:
        n = float(v)
    except (TypeError, ValueError):
        raise HTTPException(400, f"{name} must be a number")
    if n != n or n < lo or n > hi:
        raise HTTPException(400, f"{name} must be between {lo:g} and {hi:g}")
    return round(n, 3)


async def normalize_music_selection(raw, context: str, user: dict) -> dict:
    """Validate any library selection against licensing, region, context and clip limits. Returns stored form."""
    data = raw.model_dump() if hasattr(raw, "model_dump") else dict(raw or {})
    ctx = music_context_or_400(context)
    src = str(data.get("source") or "").strip().lower()
    if src in ("library", "song", "song_library"):
        src = "deezer"
    if src in ("file", "recording", "user_upload"):
        src = "upload"
    if src in ("sound", "saved_sound", "user_sound"):
        src = "saved_sound"
    if not src:
        if data.get("builtin"):
            src = "builtin"
        elif data.get("sound_id"):
            src = "saved_sound"
        elif data.get("deezer_id") or data.get("ext_id"):
            src = "deezer"
        elif data.get("path"):
            src = "upload"
        elif data.get("url"):
            src = "freesound"
        else:
            raise HTTPException(400, "Pick a song or sound first")
    if src not in MUSIC_SOURCE_CONTEXTS and src != "saved_sound":
        raise HTTPException(400, "Unknown music source")

    sound_id = str(data.get("sound_id") or "").strip()[:80] or None
    ext_id = str(data.get("deezer_id") or data.get("ext_id") or "").strip()
    path = str(data.get("path") or "").strip()[:400] or None
    url = str(data.get("url") or "").strip()[:500] or None
    builtin_key = str(data.get("builtin") or "").strip()[:40] or None
    title = str(data.get("title") or "").strip()[:80]
    artist = str(data.get("artist") or "").strip()[:60]
    album = str(data.get("album") or "").strip()[:80]
    genre = str(data.get("genre") or "").strip()[:40]
    mood = str(data.get("mood") or "").strip()[:40]
    cover = str(data.get("cover") or "").strip()[:300] or None
    if cover and not cover.startswith(("https://", "http://")):
        cover = None
    duration: float
    t_bpm = None
    license_text = None
    commercial_ok = True
    track_duration = None
    stored_sound_id = None

    if src == "saved_sound":
        if sound_id and sound_id.startswith("builtin:"):
            builtin_key = sound_id.split(":", 1)[1]
            src = "builtin"
        else:
            if not sound_id:
                raise HTTPException(400, "Pick a saved sound first")
            sd = await db.user_sounds.find_one({"sound_id": sound_id, "user_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 0})
            if not sd:
                raise HTTPException(400, "That saved sound isn't available")
            stored_sound_id = sound_id
            if sd.get("source") == "deezer":
                src = "deezer"
                ext_id = str(sd.get("ext_id") or "")
            else:
                src = "upload"
                path = sd.get("path") or path
                url = None
            duration = float(sd.get("duration") or 30)
            title = title or str(sd.get("title") or "")[:80]
            artist = artist or str(sd.get("artist") or "")[:60]

    if src == "builtin":
        if not builtin_key and sound_id and ":" in sound_id:
            builtin_key = sound_id.split(":", 1)[1]
        if not builtin_key or builtin_key not in BUILTIN_SOUNDS:
            raise HTTPException(400, "Unknown built-in sound")
        title = BUILTIN_SOUNDS[builtin_key]
        artist = "VlBΞ"
        duration = 10.0
        sound_id = f"builtin:{builtin_key}"
        path = None
        url = None
    elif src == "deezer":
        if not re.fullmatch(r"\d{1,15}", ext_id):
            raise HTTPException(400, "Pick a song from the library")
        ext_id = str(int(ext_id))
        t = await deezer_track(ext_id)
        if not t:
            raise HTTPException(400, "That song isn't available right now. Pick another one.")
        title = str(t["title"])[:80]
        artist = str(t["artist"])[:60]
        album = str(t.get("album") or "")[:80]
        genre = str(t.get("genre") or "")[:40]
        cover = cover or t.get("cover")
        track_duration = max(MUSIC_MIN_CLIP, min(float(t.get("duration") or 30), 3600.0))
        # Deezer only serves licensed 30-second previews. The waveform and selection cover that preview.
        duration = max(MUSIC_MIN_CLIP, min(float(t.get("preview_duration") or 30), 30.0))
        t_bpm = t.get("bpm")
        license_text = MUSIC_SOURCE_LICENSE["deezer"]
        commercial_ok = True
        path = None
        url = None
    elif src == "jamendo":
        if not re.fullmatch(r"\d{1,15}", ext_id):
            raise HTTPException(400, "Pick a song from the library")
        ext_id = str(int(ext_id))
        t = await jamendo_track(ext_id)
        if not t:
            raise HTTPException(400, "That song isn't available right now. Pick another one.")
        title = str(t["title"])[:80]
        artist = str(t["artist"])[:60]
        album = str(t.get("album") or "")[:80]
        genre = str(t.get("genre") or "")[:40]
        mood = str(t.get("mood") or "")[:40]
        cover = cover or t.get("cover")
        track_duration = max(MUSIC_MIN_CLIP, min(float(t.get("duration") or 30), 3600.0))
        duration = track_duration
        license_text = str(t.get("license") or MUSIC_SOURCE_LICENSE["jamendo"])[:160]
        commercial_ok = bool(t.get("commercial_ok", True))
        t_bpm = t.get("bpm")
        path = None
        url = None
    elif src == "freesound":
        if not url or not FREESOUND_URL.match(url):
            raise HTTPException(400, "Pick a sound effect from the licensed library")
        if not title:
            raise HTTPException(400, "That sound has no title")
        duration = _music_num(data.get("duration") or 30, "Duration", MUSIC_MIN_CLIP, 60)
        license_text = str(data.get("license") or MUSIC_SOURCE_LICENSE["freesound"])[:160]
        license_text = re.sub(r"[\x00-\x1f]", "", license_text)
    else:  # upload (owned audio file)
        src = "upload"
        if not path:
            raise HTTPException(400, "Upload an audio file first")
        rec = await db.files.find_one({"storage_path": path, "owner_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 0, "content_type": 1})
        if not rec or not (rec.get("content_type") or "").startswith("audio/"):
            raise HTTPException(400, "Upload an audio file to use")
        await check_text(user, title, artist, where="music")
        duration = _music_num(data.get("duration") or 600, "Duration", MUSIC_MIN_CLIP, 3600)
        title = title or "My audio"
        license_text = MUSIC_SOURCE_LICENSE["upload"]
        url = None

    duration = max(MUSIC_MIN_CLIP, round(float(duration), 3))
    track_duration = max(duration, round(float(track_duration or duration), 3))
    # The account's stored region wins; a client-supplied region cannot lift a regional block.
    region = str(user.get("region") or user.get("country") or data.get("region") or "").strip()[:40] or None
    blocked = set(data.get("blocked_regions") if isinstance(data.get("blocked_regions"), list) else [])
    blocked |= MUSIC_REGION_BLOCKS.get(src, set())
    if src in ("deezer", "jamendo") and await db.music_blocks.find_one({"source": src, "ext_id": ext_id}, {"_id": 1}):
        raise HTTPException(403, "This track is muted for a copyright or licensing review")
    pol = music_policy(src, duration, ctx, region, list(blocked), license_text, commercial_ok)
    if not pol["region_allowed"]:
        raise HTTPException(403, "This song isn't available in your region")
    if not pol["commercial_ok"] and bool(data.get("commercial_use")):
        raise HTTPException(403, "This track's license does not allow commercial use")
    if ctx not in pol["contexts"]:
        raise HTTPException(403, f"This song's license does not allow use in {MUSIC_CONTEXT_LABELS.get(ctx, ctx)}")
    max_clip = float(pol["max_clip_sec"])
    start = _music_num(data.get("start_sec") if data.get("start_sec") is not None else 0, "Start time", 0, max(0, duration - MUSIC_MIN_CLIP))
    end_raw = data.get("end_sec")
    if end_raw is None:
        end = min(duration, start + max_clip)
    else:
        end = _music_num(end_raw, "End time", 0, duration)
    if end - start < MUSIC_MIN_CLIP - 1e-6:
        raise HTTPException(400, f"Pick at least {MUSIC_MIN_CLIP:g} second of music")
    if end - start > max_clip + 1e-6:
        raise HTTPException(400, f"Clips here can be at most {max_clip:g} seconds long")
    start, end = round(start, 3), round(end, 3)
    length = end - start

    volume = _music_num(data.get("volume") if data.get("volume") is not None else 0.7, "Music volume", 0, 1)
    original_volume = _music_num(data.get("original_volume") if data.get("original_volume") is not None else 1.0, "Original audio volume", 0, 1)
    fade_in = _music_num(data.get("fade_in") or 0, "Fade in", 0, 30)
    fade_out = _music_num(data.get("fade_out") or 0, "Fade out", 0, 30)
    if fade_in + fade_out > length + 1e-6:
        raise HTTPException(400, "Fade in plus fade out can't be longer than the clip")
    beat_sync = bool(data.get("beat_sync"))
    bpm = data.get("bpm")
    beat_source = None
    if bpm not in (None, ""):
        bpm = _music_num(bpm, "BPM", 30, 300)
        beat_source = "track" if (t_bpm and abs(bpm - float(t_bpm)) < 0.05) else "manual"
    elif t_bpm:
        bpm = t_bpm
        beat_source = "track"
    elif beat_sync:
        bpm = 120.0
        beat_source = "estimated"
    else:
        bpm = None
    if beat_sync and bpm:
        # Snap to the beat grid only when the user asks for beat sync; keep the clip in bounds.
        step = 60.0 / float(bpm)
        snapped = round(start / step) * step
        if snapped >= 0 and candidate_ok(start=snapped, end=min(end, snapped + max_clip), duration=duration, max_clip=max_clip, min_clip=MUSIC_MIN_CLIP):
            delta = snapped - start
            if end + delta <= duration + 1e-6 and end + delta - snapped <= max_clip + 1e-6:
                start, end = round(snapped, 3), round(end + delta, 3)

    raw_label = str(data.get("label") or "").strip()[:24] or None
    if raw_label and raw_label.lower() not in ("verse", "chorus", "hook", "instrumental", "outro", "intro", "bridge", "custom"):
        raw_label = re.sub(r"[\x00-\x1f]", "", raw_label)[:24] or None
    lyrics_out = []
    if pol["lyrics_allowed"] and isinstance(data.get("lyrics"), list):
        for line in data["lyrics"][:120]:
            if not isinstance(line, dict):
                continue
            txt = str(line.get("text") or "").strip()[:200]
            if not txt:
                continue
            try:
                at = round(float(line.get("t") or 0), 3)
            except (TypeError, ValueError):
                continue
            if 0 <= at <= duration:
                lyrics_out.append({"t": at, "text": txt})
        lyrics_out.sort(key=lambda x: x["t"])

    return {"source": src, "ext_id": ext_id or None, "sound_id": (stored_sound_id or sound_id) if (stored_sound_id or src == "builtin") else None,
            "path": path if src == "upload" else None, "url": url if src == "freesound" else None, "builtin": builtin_key if src == "builtin" else None,
            "title": title, "artist": artist, "album": album, "genre": genre, "mood": mood, "cover": cover,
            "start_sec": start, "end_sec": end, "duration": duration, "track_duration": track_duration, "max_clip_sec": max_clip,
            "full_length": pol.get("full_length", False), "commercial_ok": pol.get("commercial_ok", True),
            "volume": volume, "original_volume": original_volume, "fade_in": fade_in, "fade_out": fade_out,
            "loop": bool(data.get("loop")), "beat_sync": beat_sync, "bpm": bpm, "beat_source": beat_source,
            "label": raw_label, "lyrics": lyrics_out, "lyrics_available": bool(lyrics_out),
            "license": pol["license"], "contexts": pol["contexts"], "region": region,
            "frame_rate": MUSIC_FRAME_RATE, "min_clip_sec": MUSIC_MIN_CLIP, "context": ctx}


def candidate_ok(*, start: float, end: float, duration: float, max_clip: float, min_clip: float) -> bool:
    return start >= -1e-6 and end <= duration + 1e-6 and min_clip - 1e-6 <= (end - start) <= max_clip + 1e-6


def _deezer_library_item(t: dict, tid: str) -> dict:
    cat_dur = max(1.0, float(t.get("track_duration") or t.get("duration") or 30))
    dur = max(1.0, min(float(t.get("preview_duration") or 30), 30.0))
    pol = music_policy("deezer", dur, None)
    return {"ext_id": str(tid), "source": "deezer", "provider": "deezer", "title": t.get("title", ""), "artist": t.get("artist", ""),
            "album": t.get("album", ""), "genre": t.get("genre", ""), "mood": "", "duration": dur, "track_duration": cat_dur,
            "url": t["preview"], "preview_url": t["preview"], "cover": t.get("cover"), "license": pol["license"],
            "contexts": pol["contexts"], "max_clip_sec": 30.0, "full_length": False, "commercial_ok": True,
            "popularity": 0.0, "lyrics_available": False, "bpm": t.get("bpm"), "tag": t.get("title", "")}


async def _library_item_for_ref(source: str, ext_id: str) -> Optional[dict]:
    src = (source or "").strip().lower()
    ext = str(ext_id or "").strip()
    if src == "deezer":
        t = await deezer_track(ext)
        return _deezer_library_item(t, ext) if t else None
    if src == "jamendo":
        return await jamendo_track(ext)
    return None


def _selection_as_library_item(sel: dict) -> dict:
    return {"ext_id": str(sel.get("ext_id") or sel.get("sound_id") or sel.get("path") or ""), "source": sel.get("source"),
            "provider": sel.get("source"), "title": sel.get("title", ""), "artist": sel.get("artist", ""), "album": sel.get("album", ""),
            "genre": sel.get("genre", ""), "mood": sel.get("mood", ""), "duration": sel.get("duration") or 30,
            "track_duration": sel.get("track_duration") or sel.get("duration") or 30, "url": sel.get("url") or sel.get("preview_url"),
            "preview_url": sel.get("preview_url") or sel.get("url"), "path": sel.get("path"), "sound_id": sel.get("sound_id"),
            "builtin": sel.get("builtin"), "cover": sel.get("cover"), "license": sel.get("license"),
            "contexts": sel.get("contexts") or [], "max_clip_sec": 30.0, "full_length": bool(sel.get("full_length")),
            "commercial_ok": bool(sel.get("commercial_ok", True)), "popularity": 0.0,
            "lyrics_available": bool(sel.get("lyrics_available")), "bpm": sel.get("bpm"), "tag": sel.get("title", "")}


async def _music_output_context(posts: list) -> dict:
    """Batch the music lookups used by hydrate_posts so a feed of 50 posts is not 50+ queries."""
    sels = [p.get("music") for p in posts if isinstance(p.get("music"), dict)]
    ctx: dict = {"blocks": set(), "deezer": {}, "jamendo": {}, "sounds": {}}
    pairs = {(str(s.get("source")), str(s.get("ext_id"))) for s in sels
             if s.get("source") in ("deezer", "jamendo") and s.get("ext_id")}
    if pairs:
        groups: dict = {}
        for src, ext in pairs:
            groups.setdefault(src, set()).add(ext)
        q_parts = [{"source": src, "ext_id": {"$in": list(exts)}} for src, exts in groups.items()]
        rows = await db.music_blocks.find({"$or": q_parts}, {"_id": 0, "source": 1, "ext_id": 1}).to_list(len(pairs))
        ctx["blocks"] = {(str(r.get("source")), str(r.get("ext_id"))) for r in rows}
    d_ids = sorted({str(s.get("ext_id")) for s in sels if s.get("source") == "deezer" and s.get("ext_id")})
    if d_ids:
        now_ts = time.time()
        missing = []
        for tid in d_ids:
            hit = _deezer_cache.get(tid)
            if hit and hit[0] > now_ts:
                ctx["deezer"][tid] = hit[1]
            else:
                missing.append(tid)
        if missing:
            results = await asyncio.gather(*(deezer_track(t) for t in missing), return_exceptions=True)
            for tid, res in zip(missing, results):
                ctx["deezer"][tid] = res if isinstance(res, dict) else None
    j_ids = sorted({str(s.get("ext_id")) for s in sels if s.get("source") == "jamendo" and s.get("ext_id")})
    if j_ids:
        now_ts = time.time()
        missing = []
        for tid in j_ids:
            hit = _jamendo_cache.get(tid)
            if hit and hit[0] > now_ts:
                ctx["jamendo"][tid] = hit[1]
            else:
                missing.append(tid)
        if missing:
            results = await asyncio.gather(*(jamendo_track(t) for t in missing), return_exceptions=True)
            for tid, res in zip(missing, results):
                ctx["jamendo"][tid] = res if isinstance(res, dict) else None
    s_ids = sorted({str(s.get("sound_id")) for s in sels if s.get("source") in ("upload", "freesound") and s.get("sound_id") and not s.get("path")})
    if s_ids:
        rows = await db.user_sounds.find({"sound_id": {"$in": s_ids}}, {"_id": 0, "sound_id": 1, "path": 1}).to_list(len(s_ids))
        ctx["sounds"] = {str(r.get("sound_id")): r.get("path") for r in rows}
    return ctx


async def music_selection_out(sg: Optional[dict], ctx: Optional[dict] = None) -> Optional[dict]:
    """Playable form of a stored selection. Enforces the 30-second published cap on old and new records."""
    if not sg:
        return None
    out = {k: v for k, v in sg.items() if k not in ("_id", "user_id")}
    src = out.get("source")
    # Old records created before the universal cap could be up to 60s. Never return more than 30s.
    if out.get("start_sec") is not None and out.get("end_sec") is not None:
        start = max(0.0, float(out["start_sec"]))
        end = min(float(out["end_sec"]), start + MUSIC_PUBLISHED_MAX)
        out["start_sec"], out["end_sec"] = round(start, 3), round(end, 3)
    out["max_clip_sec"] = min(float(out.get("max_clip_sec") or 30), MUSIC_PUBLISHED_MAX)
    blocked = False
    if src in ("deezer", "jamendo") and out.get("ext_id"):
        if ctx is not None:
            blocked = (str(src), str(out["ext_id"])) in (ctx.get("blocks") or set())
        else:
            blocked = bool(await db.music_blocks.find_one({"source": src, "ext_id": str(out["ext_id"])}, {"_id": 1}))
    if blocked:
        out["url"] = None
        out["preview_url"] = None
        out["playable"] = False
        out["muted"] = True
        return out
    if src == "deezer":
        ext = str(out.get("ext_id") or "")
        t = (ctx.get("deezer") or {}).get(ext) if ctx is not None else await deezer_track(ext)
        stored_url = out.get("preview_url") or out.get("url")
        stored_url = stored_url if isinstance(stored_url, str) and stored_url.startswith("https://") and "deezer.com/" not in stored_url else None
        out["url"] = (t["preview"] if t else None) or stored_url
        out["preview_url"] = out["url"]
        if t:
            out["title"] = out.get("title") or t["title"]
            out["artist"] = out.get("artist") or t["artist"]
            out["album"] = out.get("album") or t.get("album")
            out["bpm"] = out.get("bpm") or t.get("bpm")
            out["cover"] = out.get("cover") or t.get("cover")
            out["track_duration"] = out.get("track_duration") or t.get("track_duration") or t.get("duration")
        out["playable"] = bool(out.get("url"))
    elif src == "jamendo":
        ext = str(out.get("ext_id") or "")
        t = (ctx.get("jamendo") or {}).get(ext) if ctx is not None else await jamendo_track(ext)
        stored_url = out.get("url") if isinstance(out.get("url"), str) and out.get("url", "").startswith("https://") else None
        out["url"] = (t.get("url") if t else None) or stored_url
        out["preview_url"] = out["url"]
        if t:
            out["title"] = out.get("title") or t["title"]
            out["artist"] = out.get("artist") or t["artist"]
            out["album"] = out.get("album") or t["album"]
            out["genre"] = out.get("genre") or t.get("genre")
            out["mood"] = out.get("mood") or t.get("mood")
            out["cover"] = out.get("cover") or t.get("cover")
            out["license"] = out.get("license") or t.get("license")
            out["commercial_ok"] = bool(t.get("commercial_ok", out.get("commercial_ok", True)))
            out["track_duration"] = out.get("track_duration") or t.get("track_duration")
        out["playable"] = bool(out.get("url"))
    elif src == "upload":
        if not out.get("path") and out.get("sound_id"):
            if ctx is not None:
                out["path"] = (ctx.get("sounds") or {}).get(str(out["sound_id"]))
            else:
                sd = await db.user_sounds.find_one({"sound_id": out["sound_id"]}, {"_id": 0})
                out["path"] = sd.get("path") if sd else None
        out["playable"] = bool(out.get("path"))
    elif src == "freesound":
        if not out.get("path") and out.get("sound_id"):
            if ctx is not None:
                out["path"] = (ctx.get("sounds") or {}).get(str(out["sound_id"]))
            else:
                sd = await db.user_sounds.find_one({"sound_id": out["sound_id"]}, {"_id": 0})
                out["path"] = sd.get("path") if sd else None
        out["playable"] = bool(out.get("url") or out.get("path"))
    else:
        out["playable"] = bool(out.get("builtin") or out.get("sound_id"))
    return out


async def _record_music_recent(user: dict, sel: dict) -> None:
    source = str(sel.get("source") or "")
    if source not in ("deezer", "jamendo", "upload", "builtin"):
        return
    item = await _library_item_for_ref(source, str(sel.get("ext_id") or "")) if source in ("deezer", "jamendo") else None
    item = item or _selection_as_library_item(sel)
    if source in ("deezer", "jamendo") and sel.get("ext_id") and not item.get("url"):
        item["url"] = sel.get("url") or sel.get("preview_url")
        item["preview_url"] = item["url"]
    track_key = str(item.get("ext_id") or item.get("sound_id") or item.get("path") or "")[:300]
    if not track_key:
        return
    await db.music_recent.update_one(
        {"user_id": user["user_id"], "source": source, "track_key": track_key},
        {"$set": {"item": item, "used_at": now()}, "$setOnInsert": {"created_at": now()}}, upsert=True)
    old = [d["_id"] async for d in db.music_recent.find({"user_id": user["user_id"]}, {"_id": 1}).sort("used_at", -1).skip(30)]
    if old:
        await db.music_recent.delete_many({"_id": {"$in": old}})


@api.post("/music/selection")
async def save_music_selection(body: MusicSelectionBody, user=Depends(current_user)):
    """Validate + optionally save a universal selection draft. Every consumer uses the same call."""
    ctx = music_context_or_400(body.context)
    sel = await normalize_music_selection(body.selection, ctx, user)
    draft_id = body.draft_id
    if body.save_draft:
        if draft_id:
            existing = await db.music_drafts.find_one({"draft_id": draft_id, "user_id": user["user_id"]}, {"_id": 0, "draft_id": 1})
            if not existing:
                raise HTTPException(404, "Draft not found")
            await db.music_drafts.update_one({"draft_id": draft_id, "user_id": user["user_id"]}, {"$set": {"selection": sel, "context": ctx, "updated_at": now()}})
        else:
            draft_id = new_id("mdraft")
            await db.music_drafts.insert_one({"draft_id": draft_id, "user_id": user["user_id"], "context": ctx, "selection": sel,
                                              "created_at": now(), "updated_at": now()})
            old = [d["draft_id"] async for d in db.music_drafts.find({"user_id": user["user_id"]}, {"draft_id": 1}).sort("updated_at", -1).skip(60)]
            if old:
                await db.music_drafts.delete_many({"user_id": user["user_id"], "draft_id": {"$in": old}})
    out = await music_selection_out(sel)
    await _record_music_recent(user, {**sel, **(out or {})})
    return {"selection": out, "draft_id": draft_id,
            "policy": music_policy(sel["source"], sel.get("duration", 0), ctx, sel.get("region"), [], sel.get("license"), sel.get("commercial_ok", True))}


@api.get("/music/drafts")
async def list_music_drafts(user=Depends(current_user)):
    rows = [d async for d in db.music_drafts.find({"user_id": user["user_id"]}, {"_id": 0}).sort("updated_at", -1).limit(60)]
    for d in rows:
        if d.get("selection"):
            d["selection"] = await music_selection_out(d["selection"])
        d["updated_at"] = iso(d["updated_at"]) if d.get("updated_at") else None
        d["created_at"] = iso(d["created_at"]) if d.get("created_at") else None
    return {"drafts": rows}


@api.get("/music/drafts/{draft_id}")
async def get_music_draft(draft_id: str, user=Depends(current_user)):
    d = await db.music_drafts.find_one({"draft_id": draft_id, "user_id": user["user_id"]}, {"_id": 0})
    if not d:
        raise HTTPException(404, "Draft not found")
    return {"draft_id": d["draft_id"], "context": d.get("context"), "selection": await music_selection_out(d.get("selection"))}


@api.delete("/music/drafts/{draft_id}")
async def delete_music_draft(draft_id: str, user=Depends(current_user)):
    r = await db.music_drafts.delete_one({"draft_id": draft_id, "user_id": user["user_id"]})
    return {"ok": r.deleted_count > 0}


def _music_query(q: str, artist: str, album: str, genre: str, mood: str) -> str:
    parts = [p.strip() for p in (q, artist, album, genre, mood) if p and p.strip()]
    return " ".join(dict.fromkeys(parts))[:200]


def _music_item(x: dict) -> Optional[dict]:
    alb = x.get("album") or {}
    preview = x.get("preview_url") or x.get("preview")
    if not preview or not x.get("readable", True):
        return None
    cat_dur = max(1.0, min(float(x.get("duration") or 30), 3600.0))
    dur = min(30.0, cat_dur)
    pol = music_policy("deezer", dur, None)
    try:
        pop = float(x.get("rank") or 0)
    except (TypeError, ValueError):
        pop = 0.0
    return {"ext_id": str(x["id"]), "source": "deezer", "provider": "deezer", "title": x.get("title", ""),
            "artist": (x.get("artist") or {}).get("name", ""), "album": alb.get("title", ""), "genre": "", "mood": "",
            "duration": dur, "track_duration": cat_dur, "url": preview, "preview_url": preview,
            "cover": alb.get("cover_medium") or alb.get("cover_small"), "license": pol["license"],
            "contexts": pol["contexts"], "max_clip_sec": 30.0, "full_length": False, "commercial_ok": True,
            "popularity": pop, "lyrics_available": False, "bpm": None, "tag": x.get("title", "")}


async def deezer_search(q: str) -> list:
    key = f"dz:{q.lower()}"
    hit = _music_search_cache.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get("https://api.deezer.com/search", params={"q": q, "limit": 25})
    raw = r.json() if r.status_code == 200 else {}
    items = [it for it in (_music_item(x) for x in raw.get("data", [])) if it]
    if len(_music_search_cache) > 300:
        _music_search_cache.clear()
    _music_search_cache[key] = (time.time() + 300, items)
    return items


async def deezer_chart() -> list:
    hit = _deezer_cache.get("__chart")
    if hit and hit[0] > time.time():
        return hit[1]
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get("https://api.deezer.com/chart/0/tracks", params={"limit": 25})
    raw = r.json() if r.status_code == 200 else {}
    items = [it for it in (_music_item(x) for x in raw.get("data", [])) if it]
    _deezer_cache["__chart"] = (time.time() + 600, items)
    return items


async def _music_blocked_set() -> set:
    return {(str(b.get("source") or ""), str(b.get("ext_id") or "")) async for b in db.music_blocks.find({}, {"_id": 0, "source": 1, "ext_id": 1})}


def _item_context_ok(it: dict, ctx: Optional[str], region: str, blocked: set) -> bool:
    src = str(it.get("source") or "")
    ext = str(it.get("ext_id") or "")
    if (src, ext) in blocked:
        return False
    if not ctx:
        return True
    if ctx not in (it.get("contexts") or MUSIC_SOURCE_CONTEXTS.get(src, [])):
        return False
    if region and region in MUSIC_REGION_BLOCKS.get(src, set()):
        return False
    return True


def _combine_library_items(items: list) -> list:
    seen, out = set(), []
    for it in items:
        if not it:
            continue
        key = (it.get("source"), str(it.get("ext_id") or ""))
        if key in seen:
            continue
        seen.add(key)
        out.append(it)
    return out


async def _combined_library_search(query: str, ctx: Optional[str] = None, region: str = "", blocked: Optional[set] = None,
                                    artist: str = "", album: str = "", genre: str = "", mood: str = "", sort: str = "popularity") -> tuple[list, bool]:
    deez_ok = True
    jam_ok = jamendo_configured()
    if query:
        try:
            deez = await deezer_search(query)
        except (httpx.HTTPError, ValueError):
            deez, deez_ok = [], False
        jam = await jamendo_search(query, genre=genre, mood=mood, limit=25)
    else:
        try:
            deez = await deezer_chart()
        except (httpx.HTTPError, ValueError):
            deez, deez_ok = [], False
        jam = await jamendo_search(genre=genre, mood=mood, limit=25, trending=True)
    items = _combine_library_items(deez + jam)
    terms = [t.strip().lower() for t in (artist, album) if t and t.strip()]
    if terms:
        items = [it for it in items if all(t in f"{it.get('title','')} {it.get('artist','')} {it.get('album','')}".lower() for t in terms)]
    filter_ctx = ctx if ctx in MUSIC_CONTEXTS else None
    blk = blocked if blocked is not None else await _music_blocked_set()
    items = [it for it in items if _item_context_ok(it, filter_ctx, region, blk)]
    if sort == "title":
        items.sort(key=lambda x: str(x.get("title") or "").lower())
    elif sort == "duration":
        items.sort(key=lambda x: float(x.get("track_duration") or x.get("duration") or 0))
    else:
        items.sort(key=lambda x: -float(x.get("popularity") or 0))
    return items[:40], bool(deez_ok or jam_ok)


async def _favorite_key_set(uid: str) -> set:
    return {(str(r.get("source") or ""), str(r.get("track_key") or "")) async for r in db.music_favorites.find({"user_id": uid}, {"_id": 0, "source": 1, "track_key": 1})}


def _annotate_favorites(items: list, favs: set) -> list:
    for it in items:
        it["favorite"] = (str(it.get("source") or ""), str(it.get("ext_id") or "")) in favs
    return items


async def _refresh_library_item(item: dict) -> dict:
    src = str(item.get("source") or "")
    ext = str(item.get("ext_id") or "")
    if src in ("deezer", "jamendo") and ext:
        fresh = await _library_item_for_ref(src, ext)
        if fresh:
            merged = {**item, **fresh}
            merged["popularity"] = item.get("popularity") or fresh.get("popularity") or 0
            return merged
    return item


@api.get("/music/search")
async def music_search(q: str = Query("", max_length=100), artist: str = Query("", max_length=80), album: str = Query("", max_length=80),
                       genre: str = Query("", max_length=40), mood: str = Query("", max_length=40),
                       context: str = Query("", max_length=20), sort: str = Query("popularity", max_length=20),
                       user=Depends(current_user)):
    """Universal song library: search title, artist, album, genre or mood; empty query shows trending."""
    ai_limit(f"musicsearch:{user['user_id']}", 60, "Too many song searches this hour. Try again in a bit.")
    query = _music_query(q, artist, album, genre, mood)
    ctx = context.strip().lower() if context and context.strip().lower() in MUSIC_CONTEXTS else None
    region = str(user.get("region") or user.get("country") or "").strip().upper()
    blocked = await _music_blocked_set()
    items, available = await _combined_library_search(query, ctx, region, blocked, artist, album, genre, mood, sort)
    if not available and not items:
        raise HTTPException(503, "The song library isn't responding. Try again in a moment.")
    favs = await _favorite_key_set(user["user_id"])
    return {"items": _annotate_favorites(items, favs),
            "providers": {"deezer": True, "jamendo": jamendo_configured(), "freesound": await sfx_ready()}}


@api.get("/music/home")
async def music_home(context: str = Query("", max_length=20), user=Depends(current_user)):
    """Song library home: trending, recently used, favorites and personalized recommendations."""
    ai_limit(f"musichome:{user['user_id']}", 120, "Too many music library visits this hour. Try again in a bit.")
    ctx = context.strip().lower() if context and context.strip().lower() in MUSIC_CONTEXTS else None
    region = str(user.get("region") or user.get("country") or "").strip().upper()
    blocked = await _music_blocked_set()
    fav_docs = [d async for d in db.music_favorites.find({"user_id": user["user_id"]}, {"_id": 0}).sort("created_at", -1).limit(12)]
    recent_docs = [d async for d in db.music_recent.find({"user_id": user["user_id"]}, {"_id": 0}).sort("used_at", -1).limit(12)]
    favs_raw = [d.get("item") or {} for d in fav_docs]
    recent_raw = [d.get("item") or {} for d in recent_docs]
    refreshed = await asyncio.gather(*(_refresh_library_item(it) for it in (recent_raw + favs_raw)))
    recent_items = [it for it in refreshed[:len(recent_raw)] if it and _item_context_ok(it, ctx, region, blocked)][:12]
    fav_items = [it for it in refreshed[len(recent_raw):] if it and _item_context_ok(it, ctx, region, blocked)][:12]
    favs = await _favorite_key_set(user["user_id"])
    trending, _ = await _combined_library_search("", ctx, region, blocked, sort="popularity")
    trending = _annotate_favorites(trending, favs)
    # Personalized picks come from the genres and artists this listener used or favorited most recently.
    seeds = recent_items + fav_items
    terms: list[str] = []
    for it in seeds:
        for val in (it.get("genre"), it.get("artist")):
            v = str(val or "").strip()
            if v and v.lower() not in (t.lower() for t in terms):
                terms.append(v)
    exclude = {(str(it.get("source") or ""), str(it.get("ext_id") or "")) for it in seeds + trending[:10]}
    recommended: list = []
    for term in terms[:2]:
        rec, _ = await _combined_library_search(term, ctx, region, blocked, sort="popularity")
        for it in rec:
            if (str(it.get("source") or ""), str(it.get("ext_id") or "")) not in exclude:
                recommended.append(it)
            if len(recommended) >= 10:
                break
        if len(recommended) >= 10:
            break
    if not recommended:
        recent_keys = {(str(it.get("source") or ""), str(it.get("ext_id") or "")) for it in recent_items}
        recommended = [it for it in trending if (str(it.get("source") or ""), str(it.get("ext_id") or "")) not in recent_keys][:10]
    recommended = _annotate_favorites(_combine_library_items(recommended), favs)[:12]
    return {"trending": trending, "recent": _annotate_favorites(recent_items, favs), "favorites": _annotate_favorites(fav_items, favs),
            "recommended": recommended,
            "providers": {"deezer": True, "jamendo": jamendo_configured(), "freesound": await sfx_ready()}}


@api.post("/music/favorites")
async def toggle_music_favorite(body: MusicSelectionIn, user=Depends(current_user)):
    source = str(body.source or "").strip().lower()
    ext_id = str(body.ext_id or "").strip()
    if source not in ("deezer", "jamendo") or not ext_id:
        raise HTTPException(400, "Pick a library song first")
    if await db.music_blocks.find_one({"source": source, "ext_id": ext_id}, {"_id": 1}):
        raise HTTPException(403, "This track is muted for a copyright or licensing review")
    item = await _library_item_for_ref(source, ext_id)
    if not item:
        raise HTTPException(404, "That song isn't available right now")
    q = {"user_id": user["user_id"], "source": source, "track_key": ext_id}
    existing = await db.music_favorites.find_one(q, {"_id": 1})
    if existing:
        await db.music_favorites.delete_one(q)
        return {"favorited": False, "item": item}
    await db.music_favorites.insert_one({**q, "item": item, "created_at": now()})
    return {"favorited": True, "item": item}


@api.delete("/music/favorites/{source}/{ext_id}")
async def remove_music_favorite(source: str, ext_id: str, user=Depends(current_user)):
    r = await db.music_favorites.delete_one({"user_id": user["user_id"], "source": source.strip().lower(), "track_key": ext_id.strip()})
    return {"ok": True, "favorited": False, "removed": r.deleted_count > 0}


class MusicReportIn(BaseModel):
    source: str = ""
    ext_id: str = ""
    title: str = ""
    artist: str = ""
    reason: str = "copyright"
    note: str = ""


@api.post("/music/report")
async def report_music(body: MusicReportIn, user=Depends(current_user)):
    """Report a library track for copyright or licensing review."""
    source = str(body.source or "").strip().lower()
    ext_id = str(body.ext_id or "").strip()[:120]
    if source not in MUSIC_SOURCE_CONTEXTS:
        raise HTTPException(400, "Unknown music source")
    if not ext_id and not body.title.strip():
        raise HTTPException(400, "Pick a track to report")
    reason = body.reason if body.reason in REPORT_REASONS else "copyright"
    target_id = f"{source}:{ext_id or body.title.strip()[:80]}"
    q = {"kind": "music_track", "target_id": target_id, "reporter_id": user["user_id"], "status": "open"}
    if await db.music_reports.find_one(q, {"_id": 1}):
        return {"ok": True, "already": True}
    await db.music_reports.insert_one({**q, "report_id": new_id("mrep"), "source": source, "ext_id": ext_id,
                                       "title": body.title.strip()[:120], "artist": body.artist.strip()[:80],
                                       "reason": reason, "note": body.note.strip()[:300], "created_at": now()})
    return {"ok": True, "already": False}


class MusicMuteIn(BaseModel):
    source: str = ""
    ext_id: str = ""
    muted: bool = True
    reason: str = ""


@api.get("/admin/music/reports")
async def admin_music_reports(status: str = "open", user=Depends(admin_only)):
    rows = [r async for r in db.music_reports.find({"status": status}, {"_id": 0}).sort("created_at", -1).limit(200)]
    for r in rows:
        r["created_at"] = iso(r["created_at"]) if r.get("created_at") else None
    return {"reports": rows}


@api.post("/admin/music/mute")
async def admin_music_mute(body: MusicMuteIn, user=Depends(admin_only)):
    """Admin mute/unmute a library track. Muted tracks disappear from search and selections are rejected."""
    source = str(body.source or "").strip().lower()
    ext_id = str(body.ext_id or "").strip()
    if source not in ("deezer", "jamendo") or not ext_id:
        raise HTTPException(400, "Pick a library track")
    if body.muted:
        await db.music_blocks.update_one({"source": source, "ext_id": ext_id},
                                         {"$set": {"reason": body.reason.strip()[:200], "muted_by": user["user_id"], "muted_at": now()}}, upsert=True)
        await db.music_reports.update_many({"source": source, "ext_id": ext_id, "status": "open"}, {"$set": {"status": "actioned", "actioned_at": now()}})
    else:
        await db.music_blocks.delete_one({"source": source, "ext_id": ext_id})
    return {"ok": True, "muted": bool(body.muted)}


@api.get("/sounds/search")
async def sound_search(q: str = Query(min_length=1, max_length=100), kind: str = "sounds", context: str = Query("", max_length=20), user=Depends(adult_user)):
    """Instagram-style audio search: free sound effects (Freesound) or 30-second song previews (Deezer)."""
    ai_limit(f"sndsearch:{user['user_id']}", 60)
    ctx = (context or "").strip().lower()
    if ctx and ctx not in MUSIC_CONTEXTS:
        ctx = ""
    async with httpx.AsyncClient(timeout=10) as c:
        if kind == "songs":
            if ctx == "live":
                # Deezer's licensed previews are not cleared for live broadcasts.
                items = []
            else:
                r = await c.get("https://api.deezer.com/search", params={"q": q, "limit": 25})
                raw = r.json() if r.status_code == 200 else {}
                items = []
                blocked = await _music_blocked_set()
                for x in raw.get("data", []):
                    preview = x.get("preview_url") or x.get("preview")
                    if not (preview and x.get("readable", True)) or ("deezer", str(x.get("id"))) in blocked:
                        continue
                    cat_dur = max(1, min(int(x.get("duration") or 30), 3600))
                    dur = min(30, cat_dur)
                    pol = music_policy("deezer", dur, ctx or None)
                    items.append({"ext_id": str(x["id"]), "source": "deezer", "provider": "deezer", "title": x.get("title", ""), "artist": (x.get("artist") or {}).get("name", ""),
                                  "album": (x.get("album") or {}).get("title", ""), "duration": dur, "track_duration": cat_dur, "url": preview, "preview_url": preview,
                                  "cover": (x.get("album") or {}).get("cover_small"), "license": pol["license"], "contexts": pol["contexts"],
                                  "max_clip_sec": pol["max_clip_sec"], "full_length": False, "lyrics_available": False})
        else:
            key = os.environ.get("FREESOUND_API_KEY")
            if not key:
                raise HTTPException(503, "Sound effects search isn't set up yet — try Songs")
            r = await c.get("https://freesound.org/apiv2/search/", headers={"Authorization": f"Token {key}"},
                            params={"query": q, "page_size": 25, "filter": "duration:[0 TO 30]", "fields": "id,name,username,duration,previews,license"})
            if r.status_code in (401, 403):
                raise HTTPException(503, "Sound effects search isn't working right now — try Songs")
            raw = r.json() if r.status_code == 200 else {}
            items = []
            for x in raw.get("results", []):
                pv = (x.get("previews") or {}).get("preview-hq-mp3")
                if not pv:
                    continue
                dur = round(min(float(x.get("duration") or 0), 30), 1)
                pol = music_policy("freesound", dur, ctx or None, None, None, x.get("license"))
                items.append({"ext_id": str(x["id"]), "source": "freesound", "title": x.get("name", ""), "artist": x.get("username", ""),
                              "duration": dur, "preview_url": pv, "license": x.get("license") or pol["license"],
                              "contexts": pol["contexts"], "max_clip_sec": pol["max_clip_sec"], "lyrics_available": False})
    # title check on every result; the full AI listen happens when a streamer picks a sound
    return {"results": [i for i in items if not HATE_RE.search(f"{i['title']} {i['artist']}")], "live_songs_blocked": ctx == "live" and kind == "songs"}


class SoundPickIn(BaseModel):
    source: str  # freesound | deezer
    ext_id: str
    selection: Optional[MusicSelectionIn] = None


class SoundSelectionIn(BaseModel):
    selection: MusicSelectionIn


async def store_sound(user: dict, data: bytes, ext: str, ctype: str) -> str:
    path = f"{APP_NAME}/sounds/{user['user_id']}/{uuid.uuid4().hex}.{ext}"
    try:
        res = await run_in_threadpool(put_object, path, data, ctype)
    except requests.HTTPError:
        raise HTTPException(502, "Couldn't save that sound, try again")
    await db.files.insert_one({"storage_path": res["path"], "owner_id": user["user_id"], "content_type": ctype,
                               "original_name": path.rsplit("/", 1)[-1], "created_at": now(), "is_deleted": False})
    return res["path"]


async def save_sound(user: dict, doc: dict) -> dict:
    if await db.user_sounds.count_documents({"user_id": user["user_id"], "is_deleted": {"$ne": True}}) >= 100:
        raise HTTPException(409, "You can save up to 100 sounds — remove some first")
    doc = {"sound_id": new_id("snd"), "user_id": user["user_id"], "created_at": now(), **doc}
    await db.user_sounds.insert_one(dict(doc))
    return await sound_out(doc) or {}


@api.post("/sounds/pick")
async def sound_pick(body: SoundPickIn, user=Depends(adult_user)):
    ai_limit(f"sndpick:{user['user_id']}", 30)
    live_sel = None
    if body.selection is not None:
        # Live sound board / gift sounds: licensing enforced for broadcasts (Deezer previews are not live-licensed).
        raw_sel = {**body.selection.model_dump(), "source": body.source, "ext_id": body.ext_id}
        live_sel = await normalize_music_selection(raw_sel, "live", user)
    if body.source == "deezer":
        if live_sel is not None:
            raise HTTPException(403, "This song's license does not allow use in livestreams")
        t = await deezer_track(body.ext_id)
        if not t:
            raise HTTPException(404, "That song isn't available")
        async with httpx.AsyncClient(timeout=15) as c:
            audio = (await c.get(t["preview"])).content
        if not await sound_is_clean(f"{t['title']} — {t['artist']}", audio, "mp3"):
            raise HTTPException(422, "That sound can't be used on VlBΞ (offensive content)")
        return await save_sound(user, {"source": "deezer", "ext_id": body.ext_id, "title": t["title"][:80], "artist": t["artist"][:60], "duration": t["duration"]})
    if body.source != "freesound":
        raise HTTPException(400, "Unknown sound source")
    key = os.environ.get("FREESOUND_API_KEY")
    if not key:
        raise HTTPException(503, "Sound effects search isn't set up yet")
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.get(f"https://freesound.org/apiv2/sounds/{int(body.ext_id)}/", headers={"Authorization": f"Token {key}"},
                        params={"fields": "id,name,username,duration,previews"})
        if r.status_code != 200:
            raise HTTPException(404, "That sound isn't available")
        x = r.json()
        url = (x.get("previews") or {}).get("preview-hq-mp3")
        audio = (await c.get(url)).content if url else b""
    if not audio or len(audio) > 5 * 1024 * 1024:
        raise HTTPException(422, "That sound is too long — pick something under 30 seconds")
    if not await sound_is_clean(x.get("name", ""), audio, "mp3"):
        raise HTTPException(422, "That sound can't be used on VlBΞ (offensive content)")
    path = await store_sound(user, audio, "mp3", "audio/mpeg")
    doc = {"source": "freesound", "ext_id": body.ext_id, "title": (x.get("name") or "Sound")[:80],
           "artist": (x.get("username") or "")[:60], "duration": round(min(x.get("duration") or 0, 30), 1), "path": path}
    if live_sel:
        doc["selection"] = live_sel
    return await save_sound(user, doc)


@api.patch("/sounds/{sid}/selection")
async def update_sound_selection(sid: str, body: SoundSelectionIn, user=Depends(adult_user)):
    """Save a live-legal clip selection on one of your saved sounds (trim once, reuse on pads and gifts)."""
    sd = await db.user_sounds.find_one({"sound_id": sid, "user_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 0})
    if not sd:
        raise HTTPException(404, "Sound not found")
    src = "deezer" if sd.get("source") == "deezer" else "upload"
    raw = {**body.selection.model_dump(), "source": src, "sound_id": sid, "ext_id": sd.get("ext_id"), "path": sd.get("path"),
           "title": body.selection.title or sd.get("title"), "artist": body.selection.artist or sd.get("artist"), "duration": body.selection.duration or sd.get("duration") or 30}
    sel = await normalize_music_selection(raw, "live", user)
    await db.user_sounds.update_one({"sound_id": sid, "user_id": user["user_id"]}, {"$set": {"selection": sel}})
    return await sound_out({**sd, "selection": sel})


@api.post("/sounds/upload")
async def sound_upload(file: UploadFile = File(...), title: str = Form("My sound"), user=Depends(adult_user)):
    """Streamer uploads or records their own audio. AI listens to the words and checks the title first."""
    ai_limit(f"sndpick:{user['user_id']}", 30)
    data = await bounded_upload(file, 6 * 1024 * 1024, "Sound too long — keep it under 30 seconds (max 6MB)")
    if len(data) < 1000:
        raise HTTPException(400, "That recording is empty")
    ext = (file.filename or "s.m4a").rsplit(".", 1)[-1].lower()
    if ext not in ("mp3", "m4a", "wav", "webm", "mp4", "aac", "ogg"):
        raise HTTPException(400, "Use an mp3, m4a, wav or webm audio file")
    title = (title or "My sound").strip()[:80] or "My sound"
    if not await sound_is_clean(title, data, ext if ext in ("mp3", "m4a", "wav", "webm", "mp4") else "m4a"):
        raise HTTPException(422, "That sound can't be used on VlBΞ (offensive content)")
    path = await store_sound(user, data, ext, file.content_type or "audio/mpeg")
    return await save_sound(user, {"source": "upload", "title": title, "artist": user.get("username") or "", "path": path})


@api.get("/sounds/mine")
async def my_sounds(user=Depends(adult_user)):
    sds = await db.user_sounds.find({"user_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).to_list(100)
    outs = await asyncio.gather(*(sound_out(s) for s in sds))
    return {"sounds": [o for o in outs if o], "sfx_ready": await sfx_ready(), "builtins": [{"sound_id": f"builtin:{k}", "title": v, "builtin": k} for k, v in BUILTIN_SOUNDS.items()]}


@api.delete("/sounds/{snd}")
async def delete_sound(snd: str, user=Depends(adult_user)):
    r = await db.user_sounds.update_one({"sound_id": snd, "user_id": user["user_id"]}, {"$set": {"is_deleted": True, "deleted_at": now()}})
    if not r.matched_count:
        raise HTTPException(404, "Sound not found")
    stale = {f"gift_sounds.{g}": "" for g, v in (user.get("gift_sounds") or {}).items() if v == snd}
    if stale:
        await db.users.update_one({"user_id": user["user_id"]}, {"$unset": stale})
    _gift_sound_cache.pop(user["user_id"], None)
    pads = [p if p != snd else None for p in (user.get("sound_pads") or DEFAULT_PADS_REFS())]
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"sound_pads": pads}})
    return {"ok": True}


def DEFAULT_PADS_REFS() -> list:
    return [f"builtin:{k}" for k in DEFAULT_PADS]


async def streamer_sound_setup(u: dict) -> dict:
    gs = u.get("gift_sounds") or {}
    pads = (u.get("sound_pads") or DEFAULT_PADS_REFS())[:PAD_COUNT]
    pads += [None] * (PAD_COUNT - len(pads))
    gift_out = {g: await resolve_sound(u["user_id"], ref) for g, ref in gs.items()}
    return {"gift_sounds": {g: v for g, v in gift_out.items() if v},
            "pads": [await resolve_sound(u["user_id"], ref) for ref in pads]}


@api.get("/streamer/sounds")
async def get_streamer_sounds(user=Depends(adult_user)):
    return await streamer_sound_setup(user)


class GiftSoundIn(BaseModel):
    gift_id: str
    sound_id: Optional[str] = None  # None = back to the default gift sound


@api.put("/streamer/gift-sound")
async def set_gift_sound(body: GiftSoundIn, user=Depends(adult_user)):
    if not any(g["id"] == body.gift_id for g in GIFTS):
        raise HTTPException(404, "Gift not found")
    if body.sound_id is None:
        await db.users.update_one({"user_id": user["user_id"]}, {"$unset": {f"gift_sounds.{body.gift_id}": ""}})
        _gift_sound_cache.pop(user["user_id"], None)
        return {"ok": True}
    if not await resolve_sound(user["user_id"], body.sound_id):
        raise HTTPException(404, "Sound not found")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {f"gift_sounds.{body.gift_id}": body.sound_id}})
    _gift_sound_cache.pop(user["user_id"], None)
    return {"ok": True}


class PadIn(BaseModel):
    pad: int
    sound_id: Optional[str] = None


@api.put("/streamer/pad")
async def set_pad(body: PadIn, user=Depends(adult_user)):
    if not 0 <= body.pad < PAD_COUNT:
        raise HTTPException(400, "Pick a pad from 1 to 8")
    if body.sound_id and not await resolve_sound(user["user_id"], body.sound_id):
        raise HTTPException(404, "Sound not found")
    pads = (user.get("sound_pads") or DEFAULT_PADS_REFS())[:PAD_COUNT]
    pads += [None] * (PAD_COUNT - len(pads))
    pads[body.pad] = body.sound_id
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"sound_pads": pads}})
    return {"ok": True}


@api.post("/streams/{sid}/pad/{pad}")
async def play_pad(sid: str, pad: int, user=Depends(current_user)):
    """Streamer taps a sound board pad: everyone watching the live hears it."""
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can use the sound board")
    if not 0 <= pad < PAD_COUNT:
        raise HTTPException(400, "Unknown pad")
    pads = (user.get("sound_pads") or DEFAULT_PADS_REFS())
    snd = await resolve_sound(user["user_id"], pads[pad] if pad < len(pads) else None)
    if not snd:
        raise HTTPException(404, "That pad is empty")
    t = time.time()
    if t - _pad_last.get(sid, 0) < 0.7:
        raise HTTPException(429, "Slow down a little")
    _pad_last[sid] = t
    ev = {"id": new_id("sfx"), "stream_id": sid, "pad": pad, "sound": snd, "created_at": now()}
    await db.stream_sounds.insert_one(dict(ev))
    return {"id": ev["id"], "sound": snd}


@api.post("/streams/{sid}/pad/{pad}/stop")
async def stop_pad(sid: str, pad: int, user=Depends(current_user)):
    """Streamer taps a playing pad again: it stops for everyone watching."""
    st = await live_stream_or_404(sid)
    if st["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the streamer can use the sound board")
    if not 0 <= pad < PAD_COUNT:
        raise HTTPException(400, "Unknown pad")
    t = time.time()
    if t - _pad_last.get(f"stop:{sid}", 0) < 0.3:
        raise HTTPException(429, "Slow down a little")
    _pad_last[f"stop:{sid}"] = t
    ev = {"id": new_id("sfx"), "stream_id": sid, "pad": pad, "stop": True, "sound": None, "created_at": now()}
    await db.stream_sounds.insert_one(dict(ev))
    return {"id": ev["id"]}


@api.post("/streams/{sid}/guests/cancel")
async def guest_cancel(sid: str, user=Depends(current_user)):
    """Viewer takes back their request to join as a guest."""
    await live_stream_or_404(sid)
    await db.streams.update_one({"stream_id": sid}, {"$pull": {"guest_requests": user["user_id"]}})
    return {"requested": False}


# ---------------- Gamer Match: swipe to meet gamers, hashtag tribes ----------------
GAMER_PLATFORMS = ("PC", "PlayStation", "Xbox", "Switch", "Mobile", "VR", "Retro")
GAMER_STYLES = ("Casual", "Competitive", "Chill", "Streamer", "Pro", "Co-op")
TAG_RE = re.compile(r"^[a-z0-9_]{2,30}$")


def clean_tag(t: str) -> str:
    return re.sub(r"[^a-z0-9_]", "", (t or "").strip().lstrip("#").lower())[:30]


class GamerProfileIn(BaseModel):
    games: List[str] = []
    platforms: List[str] = []
    styles: List[str] = []
    bio: str = ""
    looking_for: str = ""


def gamer_out(gp: dict) -> dict:
    return {**{k: gp.get(k, [] if k in ("games", "platforms", "styles") else "") for k in ("games", "platforms", "styles", "bio", "looking_for")},
            "clip_post_id": gp.get("clip_post_id")}


def clip_query(uid: str) -> dict:
    """Posts that can be pinned as a gamer clip: your own videos and live clips."""
    return {"user_id": uid, "removed": {"$ne": True}, "$or": [{"media_type": "video"}, {"live.clip": True}]}


def _video_still(path: str) -> Optional[bytes]:
    """A still frame (~1s in) from an uploaded video, as a 480px-wide JPEG."""
    import subprocess
    import tempfile
    import imageio_ffmpeg
    data, _ = get_object(path)
    with tempfile.TemporaryDirectory() as d:
        src, out = os.path.join(d, "in"), os.path.join(d, "out.jpg")
        with open(src, "wb") as f:
            f.write(data)
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        for ss in ("1", "0"):  # very short videos: fall back to the first frame
            subprocess.run([exe, "-y", "-loglevel", "error", "-ss", ss, "-i", src, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", out], timeout=60, check=False)
            if os.path.exists(out) and os.path.getsize(out) > 0:
                with open(out, "rb") as f:
                    return f.read()
    return None


async def video_thumb(p: dict) -> Optional[str]:
    """Clip previews: make (once) and cache a still picture for a video post."""
    if p.get("thumb") or p.get("thumb_failed"):
        return p.get("thumb")
    src = p.get("image") or ""
    if src.startswith("http"):
        return None
    try:
        jpg = await run_in_threadpool(_video_still, src)
        if not jpg:
            raise ValueError("no frame")
        path = f"{APP_NAME}/uploads/{p['user_id']}/{uuid.uuid4().hex}.jpg"
        res = await run_in_threadpool(put_object, path, jpg, "image/jpeg")
        with suppress(DuplicateKeyError):
            await db.files.insert_one({"storage_path": res["path"], "owner_id": p["user_id"], "content_type": "image/jpeg", "size": len(jpg), "created_at": now(), "is_deleted": False})
        await db.posts.update_one({"post_id": p["post_id"]}, {"$set": {"thumb": res["path"]}})
        return res["path"]
    except Exception as e:
        logger.warning("video thumb failed for %s: %s", p.get("post_id"), e)
        await db.posts.update_one({"post_id": p["post_id"]}, {"$set": {"thumb_failed": True}})
        return None


_thumbs_busy: set = set()


def thumb_later(p: dict) -> Optional[str]:
    """Return the cached still, or start making it in the background (never blocks a list load)."""
    if p.get("thumb") or p.get("thumb_failed") or p["post_id"] in _thumbs_busy:
        return p.get("thumb")
    _thumbs_busy.add(p["post_id"])

    async def run():
        try:
            await video_thumb(p)
        finally:
            _thumbs_busy.discard(p["post_id"])
    bg(run())
    return None


async def clip_out(post_id: Optional[str], uid: str) -> Optional[dict]:
    if not post_id:
        return None
    p = await db.posts.find_one({"post_id": post_id, **clip_query(uid)}, {"_id": 0})
    if not p:
        return None
    frames = (p.get("live") or {}).get("frames") or []
    thumb = frames[0] if frames else (thumb_later(p) if p.get("media_type") == "video" else p.get("image"))
    return {"post_id": p["post_id"], "media_type": p.get("media_type", "image"), "image": p.get("image"), "thumb": thumb,
            "caption": (p.get("caption") or "")[:120], "title": (p.get("live") or {}).get("title")}


@api.get("/gamer/my-clips")
async def gamer_my_clips(user=Depends(current_user)):
    ps = await db.posts.find(clip_query(user["user_id"]), {"_id": 0, "post_id": 1}).sort("created_at", -1).limit(30).to_list(30)
    return [await clip_out(p["post_id"], user["user_id"]) for p in ps]


class GamerClipIn(BaseModel):
    post_id: Optional[str] = None


@api.put("/gamer/me/clip")
async def gamer_pin_clip(body: GamerClipIn, user=Depends(current_user)):
    """Pin your best clip to your gamer card (null to unpin)."""
    if body.post_id and not await clip_out(body.post_id, user["user_id"]):
        raise HTTPException(400, "Pick one of your own videos or live clips")
    r = await db.gamer_profiles.update_one({"user_id": user["user_id"]}, {"$set": {"clip_post_id": body.post_id or None}})
    if not r.matched_count:
        raise HTTPException(400, "Set up your gamer card first")
    return {"clip": await clip_out(body.post_id, user["user_id"])}


@api.get("/gamer/me")
async def gamer_me(user=Depends(current_user)):
    gp = await db.gamer_profiles.find_one({"user_id": user["user_id"]}, {"_id": 0})
    tags = [t["tag"] async for t in db.tribe_members.find({"user_id": user["user_id"]}, {"_id": 0, "tag": 1}).limit(50)]
    return {"profile": {**gamer_out(gp), "clip": await clip_out(gp.get("clip_post_id"), user["user_id"])} if gp else None, "tribes": tags}


@api.put("/gamer/me")
async def gamer_save(body: GamerProfileIn, user=Depends(current_user)):
    games = list(dict.fromkeys(re.sub(r"\s+", " ", g).strip()[:40] for g in body.games if g.strip()))[:15]
    if not games:
        raise HTTPException(400, "Add at least one game you play")
    plats = [p for p in dict.fromkeys(body.platforms) if p in GAMER_PLATFORMS]
    styles = [p for p in dict.fromkeys(body.styles) if p in GAMER_STYLES]
    bio, lf = body.bio.strip()[:200], body.looking_for.strip()[:100]
    await check_text(user, bio, lf, *games, where="profile", gaming=True)
    doc = {"user_id": user["user_id"], "games": games, "games_key": [g.lower() for g in games], "platforms": plats, "styles": styles,
           "bio": bio, "looking_for": lf, "updated_at": now()}
    await db.gamer_profiles.update_one({"user_id": user["user_id"]}, {"$set": doc, "$setOnInsert": {"created_at": now()}}, upsert=True)
    return {"profile": gamer_out(doc)}


async def blocked_pairs(uid: str) -> list:
    return [b["blocked_id"] if b["blocker_id"] == uid else b["blocker_id"]
            async for b in db.blocks.find({"$or": [{"blocker_id": uid}, {"blocked_id": uid}]}, {"_id": 0, "blocker_id": 1, "blocked_id": 1})]


_champs: dict = {"at": 0.0, "top": {}}


async def tribe_champions() -> dict:
    """This week's top 3 tribes (rolling 7 days, refreshed hourly): tag -> rank."""
    if time.time() - _champs["at"] > 3600:
        rows = await tribes_leaderboard({"user_id": ""})
        _champs.update(at=time.time(), top={r["tag"]: r["rank"] for r in rows[:3] if r["active_members"] or r["game_nights"]})
    return _champs["top"]


async def gamer_card(gp: dict, u: dict, mine: dict, my_tags: set) -> dict:
    tags = [t["tag"] async for t in db.tribe_members.find({"user_id": u["user_id"]}, {"_id": 0, "tag": 1}).limit(20)]
    mk = set(mine.get("games_key") or [])
    champs = await tribe_champions()
    return {"user": public_user(u), **gamer_out(gp), "tribes": tags,
            "tribe_badges": sorted([{"tag": t, "rank": champs[t]} for t in tags if t in champs], key=lambda b: b["rank"]), "clip": await clip_out(gp.get("clip_post_id"), u["user_id"]),
            "shared_games": [g for g in gp.get("games", []) if g.lower() in mk], "shared_tribes": [t for t in tags if t in my_tags]}


@api.get("/gamer/deck")
async def gamer_deck(game: Optional[str] = None, tribe: Optional[str] = None, platform: Optional[str] = None, style: Optional[str] = None,
                     user=Depends(current_user)):
    """Gamers to swipe on, best matches first (shared games + shared tribes). Never shows people you blocked or already swiped."""
    me = user["user_id"]
    mine = await db.gamer_profiles.find_one({"user_id": me}, {"_id": 0})
    if not mine:
        raise HTTPException(400, "Set up your gamer card first")
    seen = await db.gamer_swipes.distinct("to_id", {"from_id": me})
    skip = list(set(seen + await hidden_for(user) + await blocked_pairs(me) + [me]))
    q: dict = {"user_id": {"$nin": skip}}
    if game:
        q["games_key"] = game.strip().lower()
    if platform:
        q["platforms"] = platform
    if style:
        q["styles"] = style
    if tribe:
        q["user_id"]["$in"] = await db.tribe_members.distinct("user_id", {"tag": clean_tag(tribe)})
    gps = await db.gamer_profiles.find(q, {"_id": 0}).sort("updated_at", -1).limit(200).to_list(200)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [g["user_id"] for g in gps]}, "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    my_tags = set(await db.tribe_members.distinct("tag", {"user_id": me}))
    cards = [await gamer_card(g, us[g["user_id"]], mine, my_tags) for g in gps if g["user_id"] in us]
    cards.sort(key=lambda c: (len(c["shared_games"]) * 2 + len(c["shared_tribes"]), c["user"]["online"]), reverse=True)
    return cards[:30]


class SwipeIn(BaseModel):
    user_id: str
    like: bool


@api.post("/gamer/swipe")
async def gamer_swipe(body: SwipeIn, user=Depends(current_user)):
    """Right = like, left = pass. Two likes make a match."""
    me, other = user["user_id"], body.user_id
    if other == me or not await can_see(user, other) or other in await blocked_pairs(me) or not await db.gamer_profiles.find_one({"user_id": other}, {"_id": 1}):
        raise HTTPException(404, "Gamer not found")
    await db.gamer_swipes.update_one({"from_id": me, "to_id": other}, {"$set": {"like": body.like, "created_at": now()}}, upsert=True)
    match = body.like and bool(await db.gamer_swipes.find_one({"from_id": other, "to_id": me, "like": True}, {"_id": 1}))
    u = await db.users.find_one({"user_id": other}, {"_id": 0})
    if match:
        for a, b in ((other, me),):  # the swiper already sees the match screen
            if await db.live_alerts.find_one({"kind": "gamer_match", "user_id": a, "host_id": b, "seen": {"$ne": True}}, {"_id": 1}):
                continue
            await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "gamer_match", "user_id": a, "host_id": b, "stream_id": None,
                                             "title": "You matched with a gamer!", "created_at": now()})
    return {"match": match, "user": public_user(u) if u else None}


@api.get("/gamer/matches")
async def gamer_matches(user=Depends(current_user)):
    me = user["user_id"]
    liked = await db.gamer_swipes.distinct("to_id", {"from_id": me, "like": True})
    back = await db.gamer_swipes.find({"from_id": {"$in": liked}, "to_id": me, "like": True}, {"_id": 0}).sort("created_at", -1).to_list(500)
    skip = set(await hidden_for(user) + await blocked_pairs(me))
    ids = [b["from_id"] for b in back if b["from_id"] not in skip]
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids}, "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    gps = {g["user_id"]: g async for g in db.gamer_profiles.find({"user_id": {"$in": ids}}, {"_id": 0})}
    mine = await db.gamer_profiles.find_one({"user_id": me}, {"_id": 0}) or {}
    my_tags = set(await db.tribe_members.distinct("tag", {"user_id": me}))
    lives = {s["user_id"]: s["stream_id"] async for s in db.streams.find({"user_id": {"$in": ids}, "is_live": True}, {"_id": 0, "user_id": 1, "stream_id": 1})}
    return [{**await gamer_card(gps.get(i, {}), us[i], mine, my_tags), "live_stream_id": lives.get(i)} for i in ids if i in us]


async def is_gamer_match(a: str, b: str) -> bool:
    return await db.gamer_swipes.count_documents({"$or": [{"from_id": a, "to_id": b, "like": True}, {"from_id": b, "to_id": a, "like": True}]}) == 2


@api.post("/gamer/squad/{uid}")
async def gamer_squad(uid: str, user=Depends(adult_user)):
    """Squad up with a match: hop straight into their live as a guest, or invite them into yours."""
    me = user["user_id"]
    if not await is_gamer_match(me, uid) or uid in await blocked_pairs(me) or not await can_see(user, uid):
        raise HTTPException(404, "You can only squad up with your matches")
    theirs = await db.streams.find_one({"user_id": uid, "is_live": True}, {"_id": 0})
    if theirs:
        check_not_kicked(theirs, me)
        if any(g["user_id"] == me for g in theirs.get("guests", [])):
            return {"joined": True, "stream_id": theirs["stream_id"]}
        await db.streams.update_one({"stream_id": theirs["stream_id"]}, {"$addToSet": {"guest_invites": me}})
        try:
            await guest_join(theirs["stream_id"], user)
        except HTTPException:
            await db.streams.update_one({"stream_id": theirs["stream_id"]}, {"$pull": {"guest_invites": me}})
            raise
        await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": theirs["stream_id"], "user_id": me, "name": user.get("username") or user["name"],
                                         "kind": "join", "text": "squadded up as your Gamer Match guest 🎮 (the host can remove guests any time)", "created_at": now()})
        return {"joined": True, "stream_id": theirs["stream_id"]}
    mine = await db.streams.find_one({"user_id": me, "is_live": True}, {"_id": 0})
    if mine:
        target = await db.users.find_one({"user_id": uid}, {"_id": 0})
        if not target or is_minor(target):
            raise HTTPException(403, "Users under 18 can't join guest boxes")
        await db.streams.update_one({"stream_id": mine["stream_id"]}, {"$addToSet": {"guest_invites": uid}})
        await db.live_alerts.insert_one({"alert_id": new_id("la"), "kind": "squad", "user_id": uid, "host_id": me, "stream_id": mine["stream_id"],
                                         "title": mine.get("title", ""), "created_at": now()})
        return {"invited": True, "stream_id": mine["stream_id"]}
    raise HTTPException(409, "Neither of you is live — go live first, then squad up")


CLIP_REACTIONS = ("🔥", "😂", "😮", "👏", "❤️", "🎯")


class ClipReactIn(BaseModel):
    user_id: str
    emoji: str


@api.post("/gamer/clip-react")
async def gamer_clip_react(body: ClipReactIn, user=Depends(current_user)):
    """React to a match's pinned clip: sends the reaction as a chat message and opens the chat."""
    me, other = user["user_id"], body.user_id
    if body.emoji not in CLIP_REACTIONS:
        raise HTTPException(400, "Pick one of the reactions")
    if not await is_gamer_match(me, other) or other in await blocked_pairs(me) or not await can_see(user, other):
        raise HTTPException(404, "You can react to your matches' clips")
    gp = await db.gamer_profiles.find_one({"user_id": other}, {"_id": 0, "clip_post_id": 1}) or {}
    clip = await clip_out(gp.get("clip_post_id"), other)
    if not clip:
        raise HTTPException(404, "They haven't pinned a clip")
    for a, b in ((me, other), (other, me)):  # a match means both already said yes to chatting
        if await perm(a, b, "chat") is None:
            await set_perm(a, b, "chat", "accepted")
    label = (clip.get("title") or clip.get("caption") or "").strip()[:60]
    m = {"message_id": new_id("msg"), "conv_id": conv_id(me, other), "sender_id": me, "recipient_id": other, "kind": "clip_react", "clip": clip,
         "text": f"{body.emoji} reacted to your pinned clip{f' “{label}”' if label else ''}", "post_id": clip["post_id"], "created_at": now()}
    await db.messages.insert_one(dict(m))
    return msg_out(m)


class ClipReplyIn(BaseModel):
    user_id: str


@api.post("/gamer/clip-reply")
async def gamer_clip_reply(body: ClipReplyIn, user=Depends(current_user)):
    """One tap: answer a clip reaction with your own pinned clip."""
    me, other = user["user_id"], body.user_id
    if not await is_gamer_match(me, other) or other in await blocked_pairs(me) or not await can_see(user, other):
        raise HTTPException(404, "You can reply to your matches")
    gp = await db.gamer_profiles.find_one({"user_id": me}, {"_id": 0, "clip_post_id": 1}) or {}
    clip = await clip_out(gp.get("clip_post_id"), me)
    if not clip:
        raise HTTPException(400, "Pin a clip to your gamer card first")
    if await db.messages.count_documents({"sender_id": me, "recipient_id": other, "kind": "clip_reply", "created_at": {"$gte": now() - timedelta(minutes=1)}}) >= 3:
        raise HTTPException(429, "Slow down a little")
    m = {"message_id": new_id("msg"), "conv_id": conv_id(me, other), "sender_id": me, "recipient_id": other, "kind": "clip_reply", "clip": clip,
         "text": "🎬 Replied with my clip — your turn!", "post_id": clip["post_id"], "created_at": now()}
    await db.messages.insert_one(dict(m))
    return msg_out(m)


@api.post("/gamer/reset-passes")
async def gamer_reset(user=Depends(current_user)):
    """Bring back everyone you swiped left on."""
    r = await db.gamer_swipes.delete_many({"from_id": user["user_id"], "like": False})
    return {"restored": r.deleted_count}


class TribeIn(BaseModel):
    tag: str
    description: str = ""
    game: str = ""


def tribe_out(t: dict, joined: bool = False) -> dict:
    return {"tag": t["tag"], "description": t.get("description", ""), "game": t.get("game", ""), "members": t.get("members", 0),
            "joined": joined, "is_owner": False}


@api.get("/tribes")
async def list_tribes(q: str = "", user=Depends(current_user)):
    mine = set(await db.tribe_members.distinct("tag", {"user_id": user["user_id"]}))
    cq = clean_tag(q)
    f = {"tag": {"$regex": f"^{re.escape(cq)}"}} if cq else {}
    ts = await db.tribes.find({**f, "removed": {"$ne": True}}, {"_id": 0}).sort("members", -1).limit(40).to_list(40)
    out = [tribe_out(t, t["tag"] in mine) for t in ts]
    out.sort(key=lambda t: not t["joined"])
    return out


@api.post("/tribes")
async def create_tribe(body: TribeIn, user=Depends(current_user)):
    tag = clean_tag(body.tag)
    if not TAG_RE.match(tag):
        raise HTTPException(400, "Use 2–30 letters, numbers or _ for your hashtag")
    desc, game = body.description.strip()[:160], body.game.strip()[:40]
    await check_text(user, tag, desc, game, where="profile", gaming=True)
    try:
        await db.tribes.insert_one({"tag": tag, "description": desc, "game": game, "owner_id": user["user_id"], "members": 0, "created_at": now()})
    except DuplicateKeyError:
        raise HTTPException(409, f"#{tag} already exists — join it instead")
    return await join_tribe(tag, user)


@api.post("/tribes/{tag}/join")
async def join_tribe(tag: str, user=Depends(current_user)):
    t = await db.tribes.find_one({"tag": clean_tag(tag), "removed": {"$ne": True}}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tribe not found")
    if await db.tribe_members.count_documents({"user_id": user["user_id"]}) >= 50:
        raise HTTPException(400, "You can be in up to 50 tribes")
    try:
        await db.tribe_members.insert_one({"tag": t["tag"], "user_id": user["user_id"], "created_at": now()})
        await db.tribes.update_one({"tag": t["tag"]}, {"$inc": {"members": 1}})
    except DuplicateKeyError:
        pass
    return await get_tribe(t["tag"], user)


@api.post("/tribes/{tag}/leave")
async def leave_tribe(tag: str, user=Depends(current_user)):
    r = await db.tribe_members.delete_one({"tag": clean_tag(tag), "user_id": user["user_id"]})
    if r.deleted_count:
        await db.tribes.update_one({"tag": clean_tag(tag)}, {"$inc": {"members": -1}})
    return {"ok": True}


@api.get("/tribes-leaderboard")
async def tribes_leaderboard(user=Depends(current_user)):
    """Liveliest tribes: members active in the last 7 days (chatting or RSVPing) and game nights planned, plus size."""
    since = now() - timedelta(days=7)
    talk = {r["_id"]: set(r["u"]) for r in await db.tribe_messages.aggregate([{"$match": {"created_at": {"$gte": since}}},
                                                                            {"$group": {"_id": "$tag", "u": {"$addToSet": "$user_id"}}}]).to_list(500)}
    nights: dict = {}
    for e in await db.tribe_events.find({"cancelled": {"$ne": True}, "starts_at": {"$gte": since, "$lte": now() + timedelta(days=14)}}, {"_id": 0, "tag": 1, "going": 1}).to_list(2000):
        n = nights.setdefault(e["tag"], 0)
        nights[e["tag"]] = n + 1
        talk.setdefault(e["tag"], set()).update(e.get("going", []))
    tags = set(talk) | set(nights)
    ts = {t["tag"]: t async for t in db.tribes.find({"$or": [{"tag": {"$in": list(tags)}}, {"members": {"$gt": 0}}], "removed": {"$ne": True}}, {"_id": 0}).sort("members", -1).limit(200)}
    mine = set(await db.tribe_members.distinct("tag", {"user_id": user["user_id"]}))
    members = {}
    async for m in db.tribe_members.find({"tag": {"$in": list(ts)}}, {"_id": 0, "tag": 1, "user_id": 1}):
        members.setdefault(m["tag"], set()).add(m["user_id"])
    hidden = set(await db.users.distinct("user_id", {"$or": [{"suspended": True}, {"ghost": True}]}))
    rows = []
    for tag, t in ts.items():
        active, gn = len((talk.get(tag, set()) & members.get(tag, set())) - hidden), nights.get(tag, 0)
        rows.append({**tribe_out(t, tag in mine), "active_members": active, "game_nights": gn, "score": active * 3 + gn * 5 + t.get("members", 0)})
    rows.sort(key=lambda r: (r["score"], r["members"]), reverse=True)
    return [{**r, "rank": i + 1} for i, r in enumerate(rows[:20])]


@api.get("/tribes/{tag}")
async def get_tribe(tag: str, user=Depends(current_user)):
    t = await db.tribes.find_one({"tag": clean_tag(tag), "removed": {"$ne": True}}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Tribe not found")
    skip = await hidden_for(user) + await blocked_pairs(user["user_id"])
    ids = [m["user_id"] async for m in db.tribe_members.find({"tag": t["tag"], "user_id": {"$nin": skip}}, {"_id": 0}).sort("created_at", -1).limit(100)]
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": ids}, "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    joined = bool(await db.tribe_members.find_one({"tag": t["tag"], "user_id": user["user_id"]}, {"_id": 1}))
    trophies = await db.tribe_trophies.find({"tag": t["tag"], "rank": {"$gte": 1}}, {"_id": 0, "week": 1, "rank": 1, "active_members": 1, "game_nights": 1}).sort("week", -1).limit(52).to_list(52)
    return {**tribe_out(t, joined), "is_owner": t.get("owner_id") == user["user_id"], "member_list": [public_user(us[i]) for i in ids if i in us],
            "trophies": trophies, "trophy_counts": {r: sum(1 for x in trophies if x["rank"] == r) for r in (1, 2, 3)}}


class TribeMsgIn(BaseModel):
    text: str


async def tribe_member_or_403(tag: str, user: dict) -> str:
    tag = clean_tag(tag)
    if not await db.tribes.find_one({"tag": tag, "removed": {"$ne": True}}, {"_id": 1}):
        raise HTTPException(404, "Tribe not found")
    if not await db.tribe_members.find_one({"tag": tag, "user_id": user["user_id"]}, {"_id": 1}):
        raise HTTPException(403, "Join the tribe to see and send messages")
    return tag


@api.get("/tribes/{tag}/messages")
async def tribe_messages(tag: str, user=Depends(current_user)):
    """The tribe's group chat (last 100 messages), for planning matches together."""
    tag = await tribe_member_or_403(tag, user)
    skip = set(await hidden_for(user) + await blocked_pairs(user["user_id"]))
    rows = await db.tribe_messages.find({"tag": tag, "user_id": {"$nin": list(skip)}}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": list({r["user_id"] for r in rows})}, "suspended": {"$ne": True}}, {"_id": 0})}
    return [{"message_id": r["message_id"], "text": r["text"], "user": public_user(us[r["user_id"]]), "created_at": iso(r["created_at"])}
            for r in reversed(rows) if r["user_id"] in us]


@api.post("/tribes/{tag}/messages")
async def tribe_send(tag: str, body: TribeMsgIn, user=Depends(current_user)):
    tag = await tribe_member_or_403(tag, user)
    text = body.text.strip()[:500]
    if not text:
        raise HTTPException(400, "Write a message")
    if await db.tribe_messages.count_documents({"tag": tag, "user_id": user["user_id"], "created_at": {"$gte": now() - timedelta(seconds=10)}}) >= 5:
        raise HTTPException(429, "Slow down a little")
    await check_text(user, text, where="chat", gaming=True)
    doc = {"message_id": new_id("tm"), "tag": tag, "user_id": user["user_id"], "text": text, "created_at": now()}
    await db.tribe_messages.insert_one(doc)
    return {"message_id": doc["message_id"], "text": text, "user": public_user(user), "created_at": iso(doc["created_at"])}


class TribeEventIn(BaseModel):
    title: str
    game: str = ""
    starts_at: datetime


def tribe_event_out(e: dict, uid: str, users: dict) -> dict:
    going = e.get("going", [])
    return {"event_id": e["event_id"], "tag": e["tag"], "title": e["title"], "game": e.get("game", ""), "starts_at": iso(e["starts_at"]),
            "going_count": len(going), "going": uid in going, "is_creator": e["created_by"] == uid,
            "going_users": [public_user(users[g]) for g in going[:8] if g in users]}


@api.get("/tribes/{tag}/events")
async def tribe_events(tag: str, user=Depends(current_user)):
    """Upcoming game nights for a tribe."""
    tag = await tribe_member_or_403(tag, user)
    evs = await db.tribe_events.find({"tag": tag, "cancelled": {"$ne": True}, "starts_at": {"$gte": now() - timedelta(hours=3)}}, {"_id": 0}).sort("starts_at", 1).limit(20).to_list(20)
    ids = list({g for e in evs for g in e.get("going", [])[:8]})
    skip = set(await hidden_for(user))
    users = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [i for i in ids if i not in skip]}, "suspended": {"$ne": True}}, {"_id": 0})}
    return [tribe_event_out(e, user["user_id"], users) for e in evs]


@api.post("/tribes/{tag}/events")
async def create_tribe_event(tag: str, body: TribeEventIn, user=Depends(current_user)):
    tag = await tribe_member_or_403(tag, user)
    t = _aware(body.starts_at)
    if t < now() + timedelta(minutes=5) or t > now() + timedelta(days=60):
        raise HTTPException(400, "Pick a time from 5 minutes to 60 days from now")
    title, game = body.title.strip()[:80], body.game.strip()[:40]
    if not title:
        raise HTTPException(400, "Give your game night a name")
    if await db.tribe_events.count_documents({"tag": tag, "created_by": user["user_id"], "cancelled": {"$ne": True}, "starts_at": {"$gte": now()}}) >= 5:
        raise HTTPException(400, "You can plan up to 5 upcoming game nights per tribe")
    await check_text(user, title, game, where="chat", gaming=True)
    e = {"event_id": new_id("te"), "tag": tag, "title": title, "game": game, "starts_at": t, "created_by": user["user_id"], "going": [user["user_id"]], "created_at": now()}
    await db.tribe_events.insert_one(dict(e))
    await db.tribe_messages.insert_one({"message_id": new_id("tm"), "tag": tag, "user_id": user["user_id"], "created_at": now(), "event_id": e["event_id"],
                                        "text": f"📅 New game night: {title}{f' ({game})' if game else ''} — RSVP in the events bar"})
    return tribe_event_out(e, user["user_id"], {user["user_id"]: user})


@api.post("/tribes/events/{eid}/rsvp")
async def rsvp_tribe_event(eid: str, user=Depends(current_user)):
    e = await db.tribe_events.find_one({"event_id": eid, "cancelled": {"$ne": True}}, {"_id": 0})
    if not e:
        raise HTTPException(404, "Game night not found")
    await tribe_member_or_403(e["tag"], user)
    going = user["user_id"] in e.get("going", [])
    await db.tribe_events.update_one({"event_id": eid}, {"$pull" if going else "$addToSet": {"going": user["user_id"]}})
    e = await db.tribe_events.find_one({"event_id": eid}, {"_id": 0})
    users = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": e.get("going", [])[:8]}}, {"_id": 0})}
    return tribe_event_out(e, user["user_id"], users)


@api.delete("/tribes/events/{eid}")
async def cancel_tribe_event(eid: str, user=Depends(current_user)):
    r = await db.tribe_events.update_one({"event_id": eid, "created_by": user["user_id"]}, {"$set": {"cancelled": True}})
    if not r.matched_count:
        raise HTTPException(404, "Only the person who planned it can cancel")
    await db.tribe_messages.update_many({"event_id": eid}, {"$set": {"text": "📅 A game night was canceled"}})
    return {"ok": True}


@api.get("/tribes/events/{eid}.ics")
async def tribe_event_ics(eid: str):
    """Calendar file for browsers (phones add the game night to the calendar directly)."""
    e = await db.tribe_events.find_one({"event_id": eid, "cancelled": {"$ne": True}}, {"_id": 0})
    if not e:
        raise HTTPException(404, "Game night not found")
    t0 = _aware(e["starts_at"])
    f = lambda d: d.strftime("%Y%m%dT%H%M%SZ")
    esc = lambda v: re.sub(r"([,;\\])", r"\\\1", v).replace("\n", " ")
    ics = "\r\n".join(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//VlBΞ//Tribes//EN", "BEGIN:VEVENT", f"UID:{eid}@vlbe",
                        f"DTSTAMP:{f(now())}", f"DTSTART:{f(t0)}", f"DTEND:{f(t0 + timedelta(hours=2))}",
                        f"SUMMARY:{esc('#' + e['tag'] + ' game night: ' + e['title'])}", "DESCRIPTION:Plan it in the tribe chat on VlBΞ",
                        "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", "DESCRIPTION:Game night starts soon", "END:VALARM", "END:VEVENT", "END:VCALENDAR", ""])
    return Response(content=ics, media_type="text/calendar", headers={"Content-Disposition": f'attachment; filename="vlbe-game-night-{eid}.ics"'})


# ---------------- Shared colour schemes ----------------
class SchemeIn(BaseModel):
    label: str = ""
    colors: List[str] = []
    clear: bool = False


@api.put("/me/scheme")
async def share_scheme(body: SchemeIn, user=Depends(current_user)):
    """Show your colour scheme on your profile so fans can apply it in one tap."""
    if body.clear:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"shared_scheme": None, "shared_scheme_uses": 0}})
        await db.scheme_applies.delete_many({"owner_id": user["user_id"]})
        return {"shared_scheme": None}
    if len(body.colors) != 5 or not all(HEX_RE.match(c or "") for c in body.colors):
        raise HTTPException(400, "A scheme needs five colors")
    label = re.sub(r"\s+", " ", body.label).strip()[:30] or f"{user.get('username') or 'My'} scheme"
    await check_text(user, label, where="profile")
    sc = {"label": label, "colors": [c.upper() for c in body.colors], "updated_at": iso(now())}
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"shared_scheme": sc}})
    return {"shared_scheme": sc}


@api.get("/schemes/gallery")
async def scheme_gallery(user=Depends(current_user)):
    """Explore: the most-used shared colour schemes."""
    skip = await hidden_for(user) + await blocked_pairs(user["user_id"])
    us = await db.users.find({"shared_scheme": {"$ne": None}, "user_id": {"$nin": skip}, "suspended": {"$ne": True}, "ghost": {"$ne": True},
                              "$or": [{"banned_until": None}, {"banned_until": {"$lt": now()}}]}, {"_id": 0}) \
        .sort([("shared_scheme_uses", -1), ("shared_scheme.updated_at", -1)]).limit(24).to_list(24)
    w = await crown_last_month()  # last month's winner gets the top spot
    wid = (w or {}).get("user_id")
    if wid and wid not in skip and not any(u["user_id"] == wid for u in us):
        wu = await db.users.find_one({"user_id": wid, "shared_scheme": {"$ne": None}, "suspended": {"$ne": True}, "ghost": {"$ne": True}}, {"_id": 0})
        if wu and not ban_message(wu):
            us.insert(0, wu)
    us.sort(key=lambda u: u["user_id"] != wid)
    return [{"user": public_user(u), "scheme": u["shared_scheme"], "uses": u.get("shared_scheme_uses", 0), "crowned": crowned(u)} for u in us]


@api.post("/users/{uid}/scheme/applied")
async def scheme_applied(uid: str, user=Depends(current_user)):
    """Count fans who applied a streamer's scheme (shown to the streamer)."""
    if not await db.users.find_one({"user_id": uid, "shared_scheme": {"$ne": None}}, {"_id": 1}):
        raise HTTPException(404, "No shared scheme")
    if uid != user["user_id"]:
        r = await db.scheme_applies.update_one({"owner_id": uid, "fan_id": user["user_id"]}, {"$setOnInsert": {"created_at": now()}}, upsert=True)
        if r.upserted_id:  # count each fan once
            await db.users.update_one({"user_id": uid}, {"$inc": {"shared_scheme_uses": 1}})
    return {"ok": True}


# ---------------- Seasonal scheme gifts (free, during a live) ----------------
SEASONS = {"lunar": ("Lunar New Year", (1, 15), (2, 20)), "valentine": ("Valentine's", (2, 1), (2, 21)), "spring": ("Spring bloom", (3, 20), (4, 25)),
           "summer": ("Summer fireworks", (6, 20), (7, 15)), "halloween": ("Halloween", (10, 10), (11, 7)), "harvest": ("Autumn harvest", (11, 1), (11, 30)),
           "winter": ("Winter holidays", (12, 1), (1, 7))}  # same windows as the app (src/theme.ts SEASONAL)


def season_active(sid: str) -> bool:
    """Open somewhere in the world right now (phones use their local date, so allow ±14h around UTC)."""
    _, f, t = SEASONS[sid]
    a, b = f[0] * 100 + f[1], t[0] * 100 + t[1]
    for d in (now() - timedelta(hours=14), now(), now() + timedelta(hours=14)):
        md = d.month * 100 + d.day
        if (a <= md <= b) if a <= b else (md >= a or md <= b):
            return True
    return False


class SchemeGiftIn(BaseModel):
    scheme_id: str


@api.post("/streams/{sid}/scheme-gift")
async def gift_scheme(sid: str, body: SchemeGiftIn, user=Depends(current_user)):
    """A fan gifts the streamer a seasonal scheme: free, and the streamer keeps it unlocked all year."""
    st = await live_stream_or_404(sid)
    if st["user_id"] == user["user_id"]:
        raise HTTPException(400, "You can't gift a scheme to yourself")
    if not await can_see(user, st["user_id"]):
        raise HTTPException(404, "Live stream not found")
    check_not_kicked(st, user["user_id"])
    if body.scheme_id not in SEASONS or not season_active(body.scheme_id):
        raise HTTPException(400, "That seasonal scheme isn't available right now")
    label = SEASONS[body.scheme_id][0]
    host = await db.users.find_one({"user_id": st["user_id"]}, {"_id": 0, "username": 1, "name": 1})
    hname = host.get("username") or host.get("name") or "the streamer"
    fname = user.get("username") or user["name"]
    r = await db.users.update_one({"user_id": st["user_id"], "gifted_schemes.id": {"$ne": body.scheme_id}},
                                  {"$push": {"gifted_schemes": {"id": body.scheme_id, "from_id": user["user_id"], "from_name": fname, "at": iso(now())}}})
    if not r.modified_count:
        raise HTTPException(409, f"@{hname} already has the {label} scheme")
    await db.stream_chat.insert_one({"id": new_id("sc"), "stream_id": sid, "user_id": user["user_id"], "kind": "scheme_gift", "scheme": body.scheme_id,
                                     "name": fname, "ns": name_style(user), "text": f"gifted @{hname} the {label} scheme 🎨 — theirs to keep all year!", "created_at": now()})
    return {"ok": True, "label": label}


# ---------------- Scheme of the month contest ----------------
SCHEME_PRIZE_COINS = 500


def month_key(d: Optional[datetime] = None) -> str:
    d = d or now()
    return f"{d.year}-{d.month:02d}"


def prev_month_key() -> str:
    return month_key(now().replace(day=1) - timedelta(days=1))


def crowned(u: dict) -> bool:
    """Wears the 👑 for the month after winning."""
    return u.get("scheme_crown") == prev_month_key()


async def crown_last_month() -> Optional[dict]:
    """Crown last month's most-voted scheme once (500 bonus coins + crown + top spot in the gallery)."""
    pm = prev_month_key()
    w = await db.scheme_winners.find_one({"month": pm}, {"_id": 0})
    if w:
        return w
    top = await db.scheme_votes.aggregate([{"$match": {"month": pm}}, {"$group": {"_id": "$owner_id", "n": {"$sum": 1}, "first": {"$min": "$created_at"}}},
                                           {"$sort": {"n": -1, "first": 1}}, {"$limit": 5}]).to_list(5)
    win = None
    for t in top:
        u = await db.users.find_one({"user_id": t["_id"], "suspended": {"$ne": True}}, {"_id": 0})
        if u:
            win = (u, t["n"])
            break
    w = {"month": pm, "user_id": win[0]["user_id"] if win else None, "votes": win[1] if win else 0,
         "scheme": win[0].get("shared_scheme") if win else None, "created_at": now()}
    try:
        await db.scheme_winners.insert_one(dict(w))
    except DuplicateKeyError:
        return await db.scheme_winners.find_one({"month": pm}, {"_id": 0})
    if win:
        uid = win[0]["user_id"]
        await ensure_wallet(uid)
        await db.users.update_one({"user_id": uid}, {"$inc": {"coins": SCHEME_PRIZE_COINS}, "$set": {"scheme_crown": pm}})
        await ledger(uid, "scheme_contest_prize", SCHEME_PRIZE_COINS, f"scc_{pm}", {"month": pm})
    return w


# ---------- Comment game leaderboard (weekly, Monday 00:00 UTC) ----------
# Points: 5 for each game you win (most 👑 votes on a post), 1 per 👑 vote your entries get, 2 per song you guess right.
GAME_WIN_PTS, GAME_CROWN_PTS, GAME_SOLVE_PTS = 5, 1, 2
_champ_checked: dict = {}


def week_start(d: Optional[datetime] = None) -> datetime:
    d = d or now()
    return (d - timedelta(days=d.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)


def week_label(d: datetime) -> str:
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"


async def game_scores(start: datetime, end: datetime) -> list:
    """Each player's comment-game points for game posts made in [start, end), best first."""
    ps = await db.posts.find({"interactive.kind": {"$in": list(GAME_KINDS)}, "created_at": {"$gte": start, "$lt": end}, "auto_hidden": {"$ne": True}},
                             {"_id": 0, "post_id": 1, "user_id": 1, "interactive.game_votes": 1, "interactive.solved": 1}).to_list(5000)
    cids = list({c for p in ps for c in ((p.get("interactive") or {}).get("game_votes") or {}).values()})
    authors = {c["comment_id"]: c["user_id"] async for c in db.comments.find({"comment_id": {"$in": cids}, "hidden": {"$ne": True}}, {"_id": 0, "comment_id": 1, "user_id": 1})}
    rows: dict = defaultdict(lambda: {"wins": 0, "crowns": 0, "solves": 0})
    for p in ps:
        it = p.get("interactive") or {}
        cnt = Counter(c for c in (it.get("game_votes") or {}).values() if c in authors)
        for cid, n in cnt.items():
            rows[authors[cid]]["crowns"] += n
        if cnt:
            best = max(cnt.values())
            tops = [c for c, n in cnt.items() if n == best]
            if len(tops) == 1:  # a tie for the top spot means no winner on that post
                rows[authors[tops[0]]]["wins"] += 1
        for uid in it.get("solved") or []:
            if uid != p["user_id"]:
                rows[uid]["solves"] += 1
    out = [{"user_id": u, **r, "points": r["wins"] * GAME_WIN_PTS + r["crowns"] * GAME_CROWN_PTS + r["solves"] * GAME_SOLVE_PTS} for u, r in rows.items()]
    return sorted([r for r in out if r["points"] > 0], key=lambda r: (-r["points"], -r["wins"], -r["crowns"]))


async def crown_last_week() -> Optional[dict]:
    """Award last week's top comment-game player the 🏆 Game Champ badge (once)."""
    ws = week_start() - timedelta(days=7)
    wk = week_label(ws)
    if _champ_checked.get(wk):
        return _champ_checked[wk]
    c = await db.game_champs.find_one({"week": wk}, {"_id": 0})
    if not c:
        win = None
        for r in await game_scores(ws, ws + timedelta(days=7)):
            if await db.users.find_one({"user_id": r["user_id"], "suspended": {"$ne": True}, "ghost": {"$ne": True}}, {"_id": 1}):
                win = r
                break
        c = {"week": wk, "user_id": win["user_id"] if win else None, "points": win["points"] if win else 0, "wins": win["wins"] if win else 0, "created_at": now()}
        try:
            await db.game_champs.insert_one(dict(c))
            if win:
                await db.users.update_one({"user_id": win["user_id"]}, {"$set": {"game_champ_week": wk}, "$inc": {"game_champ_count": 1}})
        except DuplicateKeyError:
            c = await db.game_champs.find_one({"week": wk}, {"_id": 0})
    c.pop("_id", None)
    _champ_checked.clear()
    _champ_checked[wk] = c
    return c


async def is_game_champ(u: dict) -> bool:
    """Wears 🏆 Game Champ for the week after topping the comment-game leaderboard."""
    c = await crown_last_week()
    return bool(c and c.get("user_id") == u.get("user_id"))


@api.get("/games/leaderboard")
async def games_leaderboard(user=Depends(current_user)):
    champ = await crown_last_week()
    ws = week_start()
    hidden = set(await hidden_for(user))
    rows = [r for r in await game_scores(ws, ws + timedelta(days=7)) if r["user_id"] not in hidden]
    us = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["user_id"] for r in rows[:50]] + ([champ["user_id"]] if champ and champ.get("user_id") else [])},
                                                        "ghost": {"$ne": True}, "suspended": {"$ne": True}}, {"_id": 0})}
    rows = [r for r in rows if r["user_id"] in us or r["user_id"] == user["user_id"]]
    mine = next(({**r, "rank": i + 1} for i, r in enumerate(rows) if r["user_id"] == user["user_id"]), None)
    top = [{"rank": i + 1, "user": public_user(us[r["user_id"]]), **{k: r[k] for k in ("points", "wins", "crowns", "solves")}}
           for i, r in enumerate(rows[:50]) if r["user_id"] in us]
    ch = None
    if champ and champ.get("user_id") in us and champ["user_id"] not in hidden:
        ch = {"user": public_user(us[champ["user_id"]]), "points": champ["points"], "wins": champ["wins"], "week": champ["week"]}
    return {"week_start": iso(ws), "resets_at": iso(ws + timedelta(days=7)), "rows": top, "me": mine and {k: mine[k] for k in ("rank", "points", "wins", "crowns", "solves")},
            "champion": ch, "points": {"win": GAME_WIN_PTS, "crown": GAME_CROWN_PTS, "solve": GAME_SOLVE_PTS}}


@api.get("/schemes/contest")
async def scheme_contest(user=Depends(current_user)):
    w = await crown_last_month()
    mk = month_key()
    votes = {v["_id"]: v["n"] async for v in db.scheme_votes.aggregate([{"$match": {"month": mk}}, {"$group": {"_id": "$owner_id", "n": {"$sum": 1}}}])}
    mine = await db.scheme_votes.find_one({"month": mk, "voter_id": user["user_id"]}, {"_id": 0, "owner_id": 1})
    nxt = (now().replace(day=1) + timedelta(days=32)).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    winner = None
    if w and w.get("user_id") and await can_see(user, w["user_id"]):
        wu = await db.users.find_one({"user_id": w["user_id"]}, {"_id": 0})
        if wu:
            winner = {"user": public_user(wu), "scheme": w.get("scheme"), "votes": w["votes"], "month": w["month"]}
    return {"month": mk, "ends_at": iso(nxt), "votes": votes, "my_vote": (mine or {}).get("owner_id"), "winner": winner, "prize": SCHEME_PRIZE_COINS}


class SchemeVoteIn(BaseModel):
    owner_id: str


@api.post("/schemes/contest/vote")
async def scheme_vote(body: SchemeVoteIn, user=Depends(current_user)):
    """One vote a month for your favourite shared colour scheme."""
    if body.owner_id == user["user_id"]:
        raise HTTPException(400, "You can't vote for your own scheme")
    u = await db.users.find_one({"user_id": body.owner_id, "shared_scheme": {"$ne": None}, "suspended": {"$ne": True}, "ghost": {"$ne": True}}, {"_id": 0, "user_id": 1})
    if not u or not await can_see(user, body.owner_id) or body.owner_id in await blocked_pairs(user["user_id"]):
        raise HTTPException(404, "Scheme not found")
    try:
        await db.scheme_votes.insert_one({"month": month_key(), "voter_id": user["user_id"], "owner_id": body.owner_id, "created_at": now()})
    except DuplicateKeyError:
        raise HTTPException(409, "You've already used your vote this month")
    return {"ok": True}


# ---------------- Family emblem & emoji (set with subscriptions) ----------------
EMBLEM_SHAPES = ("shield", "circle", "diamond", "hex")
ANNIVERSARY_GIFTS = ("rose", "heart", "fire", "balloons", "star", "diamond", "music", "rocket", "trophy")


class EmblemIn(BaseModel):
    type: str  # "image" | "custom"
    path: Optional[str] = None
    text: str = ""
    bg: str = "#FF6A00"
    fg: str = "#FFFFFF"
    shape: str = "shield"


class FamilyIn(BaseModel):
    family_name: Optional[str] = None
    family_emoji: Optional[str] = None
    chat_color: Optional[str] = None  # subscribers' exclusive chat bubble colour on your lives ("" = off)
    gold_gift: Optional[str] = None  # gift id sent automatically when a subscriber reaches gold ("" = off)
    silver_gift: Optional[str] = None  # smaller gift for reaching silver ("" = off)
    emblem: Optional[EmblemIn] = None
    clear_emblem: bool = False


@api.put("/me/family")
async def set_family(body: FamilyIn, user=Depends(adult_user)):
    """Streamer's subscriber family: name, emoji and an uploaded or custom-made emblem shown next to names on their lives."""
    upd: dict = {}
    if body.family_name is not None:
        upd["family_name"] = re.sub(r"\s+", " ", body.family_name).strip()[:24]
    if body.family_emoji is not None:
        em = body.family_emoji.strip()
        bare = re.sub(r"[0-9#*]\ufe0f?\u20e3", "", em)  # keycap emoji like 1️⃣ are fine
        try:
            em.encode("utf-8")
        except UnicodeEncodeError:
            raise HTTPException(400, "Use emoji only for your family emoji")
        if len(em) > 24 or any(ord(ch) < 128 or unicodedata.category(ch).startswith(("L", "N", "Z")) for ch in bare):
            raise HTTPException(400, "Use emoji only for your family emoji")
        upd["family_emoji"] = em
    for tier in ("gold", "silver"):
        v = getattr(body, f"{tier}_gift")
        if v is not None:
            if v and v not in ANNIVERSARY_GIFTS:
                raise HTTPException(400, "Pick one of the thank-you gifts")
            upd[f"family_{tier}_gift"] = v or None
    price = {g["id"]: g["coins"] for g in GIFTS}
    cur = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "family_gold_gift": 1, "family_silver_gift": 1}) or {}
    sg, gg = upd.get("family_silver_gift", cur.get("family_silver_gift")), upd.get("family_gold_gift", cur.get("family_gold_gift"))
    if sg and gg and price[sg] >= price[gg]:
        raise HTTPException(400, "Make the silver gift smaller than the gold gift")
    if body.chat_color is not None:
        if body.chat_color and not HEX_RE.match(body.chat_color):
            raise HTTPException(400, "Pick a chat color")
        upd["family_chat_color"] = body.chat_color.upper() or None
    if body.clear_emblem:
        upd["family_emblem"] = None
    elif body.emblem:
        e = body.emblem
        if e.type == "image":
            rec = e.path and await db.files.find_one({"storage_path": e.path, "owner_id": user["user_id"]}, {"_id": 0, "content_type": 1})
            if not rec or not (rec.get("content_type") or "image/").startswith("image/"):
                raise HTTPException(400, "Upload an emblem picture first")
            upd["family_emblem"] = {"type": "image", "path": e.path}
        elif e.type == "custom":
            txt = e.text.strip()[:3]
            if not txt:
                raise HTTPException(400, "Add 1–3 letters or an emoji for your emblem")
            if not (HEX_RE.match(e.bg) and HEX_RE.match(e.fg)) or e.shape not in EMBLEM_SHAPES:
                raise HTTPException(400, "Pick a shape and colors for your emblem")
            upd["family_emblem"] = {"type": "custom", "text": txt, "bg": e.bg.upper(), "fg": e.fg.upper(), "shape": e.shape}
        else:
            raise HTTPException(400, "Unknown emblem type")
    await check_text(user, upd.get("family_name"), (upd.get("family_emblem") or {}).get("text"), where="profile")
    if upd:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": upd})
    u = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0, "family_name": 1, "family_emoji": 1, "family_emblem": 1, "family_chat_color": 1, "family_gold_gift": 1, "family_silver_gift": 1})
    return {"family_name": u.get("family_name") or "", "family_emoji": u.get("family_emoji") or "", "family_emblem": u.get("family_emblem"),
            "family_chat_color": u.get("family_chat_color") or "", "family_gold_gift": u.get("family_gold_gift") or "", "family_silver_gift": u.get("family_silver_gift") or ""}



# ---------------- App language: AI translates the app's own text once per language, shared by everyone ----------------
TR_MODEL = ("openai", "gpt-5.4-mini")
_tr_locks: dict = {}


def is_english(lang: str) -> bool:
    return not lang or lang.strip().lower().startswith("english")


async def llm_translate(lang: str, items: list, ui: bool):
    """Translate a list of strings; returns (same-length list, ok). On failure returns the originals and ok=False (never cached)."""
    system = (f"You translate a mobile live-streaming social app called VlBΞ into {lang}. "
              + ("These are short UI labels, buttons and messages. Keep them short and natural for app UI. " if ui else "This is a user's post or chat message. ")
              + "Keep placeholders like {0} {1}, emoji, @handles, #hashtags, URLs and the brand name VlBΞ unchanged. "
              "Reply with ONLY a JSON array of strings, same order and length as the input.")
    try:
        chat = LlmChat(api_key=os.environ["EMERGENT_LLM_KEY"], session_id=new_id("tr"), system_message=system).with_model(*TR_MODEL)
        out = str(await asyncio.wait_for(chat.send_message(UserMessage(text=json.dumps(items, ensure_ascii=False))), timeout=45)).strip()
        out = out[out.find("["): out.rfind("]") + 1]
        arr = json.loads(out)
        if isinstance(arr, list) and len(arr) == len(items):
            return [str(x) if isinstance(x, (str, int, float)) and str(x).strip() else items[i] for i, x in enumerate(arr)], True
    except Exception as e:
        logger.error("translate failed: %s", e)
    return items, False


class UiTrIn(BaseModel):
    lang: str
    strings: List[str]


_tr_hits = SlidingWindowLimiter(60, 10000)


@api.post("/i18n/translate")
async def translate_ui(body: UiTrIn, request: Request):
    """App text (menus, buttons, labels). Open before login so the sign up screen can switch language; rate limited per device."""
    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    if not _tr_hits.allow(ip, 40):
        raise HTTPException(429, "Too many translation requests, try again in a minute")
    lang = body.lang.strip()[:40]
    if is_english(lang):
        return {"map": {}}
    lk = lang.lower()
    src = list(dict.fromkeys(x for x in body.strings if isinstance(x, str) and 0 < len(x) <= 300))[:80]
    have = {d["src"]: d["out"] async for d in db.ui_translations.find({"lang": lk, "src": {"$in": src}}, {"_id": 0})}
    missing = [x for x in src if x not in have]
    lock = _tr_locks.setdefault(lk, asyncio.Lock())
    if missing:
        async with lock:  # one language at a time per worker, so the same text isn't paid for twice
            have.update({d["src"]: d["out"] async for d in db.ui_translations.find({"lang": lk, "src": {"$in": missing}}, {"_id": 0})})
            missing = [x for x in missing if x not in have]
            for i in range(0, len(missing), 40):
                chunk = missing[i:i + 40]
                res, ok = await llm_translate(lang, chunk, ui=True)
                for a, b in zip(chunk, res):
                    if not ok:
                        continue  # retry next time instead of saving English as the "translation"
                    have[a] = b
                    with suppress(DuplicateKeyError):
                        await db.ui_translations.insert_one({"lang": lk, "src": a, "out": b, "created_at": now()})
    return {"map": have}


class ContentTrIn(BaseModel):
    text: str
    lang: Optional[str] = None


@api.post("/translate")
async def translate_content(body: ContentTrIn, user=Depends(current_user)):
    """'Translate' button on posts and chats: into the reader's app language."""
    lang = (body.lang or user.get("language") or "English (US)").strip()[:40]
    text = body.text.strip()[:2000]
    if not text:
        raise HTTPException(400, "Nothing to translate")
    key = hashlib.sha256(f"{lang.lower()}|{text}".encode()).hexdigest()
    hit = await db.content_translations.find_one({"key": key}, {"_id": 0, "out": 1})
    if hit:
        return {"text": hit["out"], "lang": lang}
    res, ok = await llm_translate(lang, [text], ui=False)
    out = res[0]
    if not ok:
        raise HTTPException(503, "Translation is busy, try again")
    with suppress(DuplicateKeyError):
        await db.content_translations.insert_one({"key": key, "out": out, "created_at": now()})
    return {"text": out, "lang": lang}


# ---------------- Vibe XP: levels 1–100, ranks, badges, weekly challenges ----------------
# Rewards meaningful participation only: every action has a small daily cap, the same thing never pays twice,
# your own likes/comments on your own posts earn nothing, and there are no streaks to keep up.
XP_RULES = {  # action: (xp, daily cap)
    "post": (10, 3), "comment": (2, 15), "vote": (1, 20), "live": (15, 2),
    "got_like": (1, 40), "got_comment": (2, 20), "challenge": (25, 3),
}
RANKS = [(100, "Legend"), (75, "Icon"), (50, "Nova"), (25, "Pulse"), (10, "Glow"), (1, "Spark")]
BADGE_LEVELS = {5: "Rising Vibe", 10: "Glow Up", 25: "Pulse Maker", 50: "Nova Star", 75: "Icon Status", 100: "VlBΞ Legend"}
WEEKLY_CHALLENGES = [
    {"id": "create", "title": "Share 2 posts", "action": "post", "goal": 2},
    {"id": "voice", "title": "Vote on 5 polls or quizzes", "action": "vote", "goal": 5},
    {"id": "talk", "title": "Leave 5 comments", "action": "comment", "goal": 5},
]


def xp_for_level(n: int) -> int:
    return int(40 * (n - 1) ** 1.6)


def level_of(xp: int) -> int:
    n = 1
    while n < 100 and xp >= xp_for_level(n + 1):
        n += 1
    return n


def week_key(t=None) -> str:
    y, w, _ = (t or now()).isocalendar()
    return f"{y}-W{w:02d}"


async def award_xp(uid: str, action: str, ref: str):
    """Give XP once per (action, ref), within the action's daily cap. Never raises."""
    with suppress(Exception):
        pts, cap = XP_RULES[action]
        day = now().date().isoformat()
        if await db.xp_events.count_documents({"user_id": uid, "action": action, "day": day}) >= cap:
            return
        await db.xp_events.insert_one({"user_id": uid, "action": action, "ref": ref, "day": day, "week": week_key(), "xp": pts, "created_at": now()})
        await db.users.update_one({"user_id": uid}, {"$inc": {"vibe_xp": pts}})
        if action != "challenge":
            await check_challenges(uid)


async def check_challenges(uid: str):
    wk = week_key()
    for ch in WEEKLY_CHALLENGES:
        n = await db.xp_events.count_documents({"user_id": uid, "action": ch["action"], "week": wk})
        if n >= ch["goal"]:
            await award_xp(uid, "challenge", f"{wk}:{ch['id']}")


def rank_of(level: int) -> str:
    return next(r for lv, r in RANKS if level >= lv)


async def xp_summary(u: dict) -> dict:
    xp = int(u.get("vibe_xp", 0))
    lvl = level_of(xp)
    cur, nxt = xp_for_level(lvl), xp_for_level(min(100, lvl + 1))
    return {"xp": xp, "level": lvl, "rank": rank_of(lvl), "level_start": cur, "next_level_at": nxt if lvl < 100 else None,
            "progress": 1.0 if lvl >= 100 else round((xp - cur) / max(1, nxt - cur), 3),
            "badges": [{"level": k, "name": v} for k, v in BADGE_LEVELS.items() if lvl >= k]}


@api.get("/me/xp")
async def my_xp(user=Depends(current_user)):
    u = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0}) or user
    wk, day = week_key(), now().date().isoformat()
    today = {a: 0 for a in XP_RULES}
    async for e in db.xp_events.find({"user_id": user["user_id"], "day": day}, {"_id": 0, "action": 1}):
        today[e["action"]] += 1
    chs = []
    for ch in WEEKLY_CHALLENGES:
        n = await db.xp_events.count_documents({"user_id": user["user_id"], "action": ch["action"], "week": wk})
        done = bool(await db.xp_events.find_one({"user_id": user["user_id"], "action": "challenge", "ref": f"{wk}:{ch['id']}"}, {"_id": 1}))
        chs.append({"id": ch["id"], "title": ch["title"], "progress": min(n, ch["goal"]), "goal": ch["goal"], "done": done, "reward": XP_RULES["challenge"][0]})
    week_xp = sum([e["xp"] async for e in db.xp_events.find({"user_id": user["user_id"], "week": wk}, {"_id": 0, "xp": 1})])
    return {**(await xp_summary(u)), "week_xp": week_xp, "challenges": chs,
            "today": [{"action": a, "done": today[a], "cap": XP_RULES[a][1], "xp": XP_RULES[a][0]} for a in XP_RULES if a != "challenge"]}


@api.get("/xp/leaderboard")
async def xp_leaderboard(user=Depends(current_user)):
    """This week's top 20 by Vibe XP (only people in your own age group; resets every Monday)."""
    hid = set(await hidden_for(user))
    rows = await db.xp_events.aggregate([{"$match": {"week": week_key()}}, {"$group": {"_id": "$user_id", "xp": {"$sum": "$xp"}}},
                                         {"$match": {"_id": {"$nin": list(hid)}}}, {"$sort": {"xp": -1}}, {"$limit": 40}]).to_list(40)
    users = {u["user_id"]: u async for u in db.users.find({"user_id": {"$in": [r["_id"] for r in rows]}}, {"_id": 0}) if not ban_message(u)}
    rows = [r for r in rows if r["_id"] in users][:20]
    return [{"user": public_user(users[r["_id"]]), "week_xp": r["xp"], "level": level_of(int(users[r["_id"]].get("vibe_xp", 0)))}
            for r in rows if r["_id"] in users]


from loopz_screencast import screencast_out  # noqa: E402  (registers LOOPZ + ScreenCast routes; needs helpers above)

app.include_router(api)
# Middleware order (last added = outermost): CORS, then lightweight request timing, then selective gzip.
app.add_middleware(SelectiveGZipMiddleware, runtime=perf_runtime)
app.add_middleware(PerfMiddleware, runtime=perf_runtime)
# Only VlBΞ's own web pages may call the API from a browser (the phone apps don't send an Origin, so they're unaffected).
app.add_middleware(CORSMiddleware, allow_credentials=False, allow_methods=["*"], allow_headers=["*"],
                   allow_origin_regex=r"https://([a-z0-9-]+\.)*(emergent\.host|emergentagent\.com|emergent\.sh|exp\.direct|vibelive\.vip)|http://(localhost|127\.0\.0\.1)(:\d+)?")  # vibelive.vip: the planned VlBΞ website


@app.on_event("shutdown")
async def shutdown():
    tasks = [getattr(app.state, name, None) for name in ("index_task", "perf_task", "digest_task", "reminder_task", "changelog_task")]
    for t in tasks:
        if t is not None:
            t.cancel()
    for t in tasks:
        if t is not None:
            with suppress(asyncio.CancelledError, Exception):
                await t
    pending = [t for t in list(_bg_tasks) if not t.done()]
    if pending:
        _, still = await asyncio.wait(pending, timeout=3)
        for t in still:
            t.cancel()
        for t in still:
            with suppress(asyncio.CancelledError, Exception):
                await t
    client.close()
