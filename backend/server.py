import asyncio
import os
import logging
import uuid
import re
from contextlib import suppress
from pathlib import Path
from datetime import datetime, timezone, timedelta
from typing import Optional, Annotated

import httpx
import jwt
import requests
from dotenv import load_dotenv
from fastapi import FastAPI, APIRouter, HTTPException, Header, Query, UploadFile, File, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ASCENDING, DESCENDING, IndexModel
from pydantic import BaseModel, EmailStr
from pwdlib import PasswordHash

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

client = AsyncIOMotorClient(os.environ['MONGO_URL'])
db = client[os.environ['DB_NAME']]
JWT_SECRET = os.environ['JWT_SECRET']
JWT_ALG = "HS256"
JWT_DAYS = 7
pwd = PasswordHash.recommended()
logger = logging.getLogger("buddystream")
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


INDEXES: dict[str, list[IndexModel]] = {
    "users": [IndexModel([("email", ASCENDING)], name="email", unique=True),
              IndexModel([("user_id", ASCENDING)], name="user_id", unique=True)],
    "user_sessions": [IndexModel([("session_token", ASCENDING)], name="token", unique=True),
                      IndexModel([("expires_at", ASCENDING)], name="ttl", expireAfterSeconds=0)],
    "follows": [IndexModel([("follower_id", ASCENDING), ("following_id", ASCENDING)], name="pair", unique=True),
                IndexModel([("following_id", ASCENDING)], name="following")],
    "posts": [IndexModel([("post_id", ASCENDING)], name="post_id", unique=True),
              IndexModel([("created_at", DESCENDING)], name="created")],
    "comments": [IndexModel([("post_id", ASCENDING), ("created_at", ASCENDING)], name="post_created")],
    "messages": [IndexModel([("conv_id", ASCENDING), ("created_at", ASCENDING)], name="conv_created")],
    "streams": [IndexModel([("stream_id", ASCENDING)], name="stream_id", unique=True)],
    "stream_chat": [IndexModel([("stream_id", ASCENDING), ("created_at", ASCENDING)], name="stream_created")],
    "files": [IndexModel([("storage_path", ASCENDING)], name="path", unique=True)],
}


async def ensure_indexes():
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


def iso(dt):
    return dt.isoformat() if isinstance(dt, datetime) else dt


def new_id(prefix):
    return f"{prefix}_{uuid.uuid4().hex[:12]}"


ONLINE_WINDOW = timedelta(minutes=2)


def public_user(u: dict) -> dict:
    last = u.get("last_seen")
    if isinstance(last, datetime) and last.tzinfo is None:
        last = last.replace(tzinfo=timezone.utc)
    online = bool(last and now() - last < ONLINE_WINDOW)
    return {
        "user_id": u["user_id"], "name": u.get("name", ""), "username": u.get("username", ""),
        "avatar": u.get("avatar"), "bio": u.get("bio", ""), "away_message": u.get("away_message", ""),
        "online": online, "last_seen": iso(last),
    }


# ---------------- Auth ----------------
def issue_token(user_id: str) -> str:
    return jwt.encode({"sub": user_id, "exp": now() + timedelta(days=JWT_DAYS)}, JWT_SECRET, algorithm=JWT_ALG)


async def resolve_token(token: str) -> Optional[dict]:
    user_id = None
    try:
        user_id = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG]).get("sub")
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
    return await db.users.find_one({"user_id": user_id}, {"_id": 0})


async def current_user(authorization: Annotated[Optional[str], Header()] = None) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Not authenticated")
    user = await resolve_token(authorization[7:])
    if not user:
        raise HTTPException(401, "Invalid or expired token")
    await db.users.update_one({"user_id": user["user_id"]}, {"$set": {"last_seen": now()}})
    return user


async def unique_username(base: str) -> str:
    base = re.sub(r"[^a-z0-9_]", "", base.lower())[:16] or "buddy"
    name, i = base, 1
    while await db.users.find_one({"username": name}):
        i += 1
        name = f"{base}{i}"
    return name


class RegisterIn(BaseModel):
    email: EmailStr
    password: str
    name: str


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
    if await db.users.find_one({"email": email}):
        raise HTTPException(409, "Email is already registered")
    user = {"user_id": new_id("user"), "email": email, "name": body.name.strip(),
            "username": await unique_username(email.split("@")[0]), "password_hash": pwd.hash(body.password),
            "avatar": None, "bio": "", "away_message": "", "last_seen": now(), "created_at": now()}
    await db.users.insert_one(user)
    return {"token": issue_token(user["user_id"]), "user": public_user(user)}


@api.post("/auth/login")
async def login(body: LoginIn):
    user = await db.users.find_one({"email": body.email.strip().lower()}, {"_id": 0})
    if not user or not user.get("password_hash") or not pwd.verify(body.password, user["password_hash"]):
        raise HTTPException(401, "Incorrect email or password")
    return {"token": issue_token(user["user_id"]), "user": public_user(user)}


@api.post("/auth/session")
async def google_session(body: SessionIn):
    async with httpx.AsyncClient(timeout=20) as hc:
        r = await hc.get("https://demobackend.emergentagent.com/auth/v1/env/oauth/session-data", headers={"X-Session-ID": body.session_id})
    if r.status_code != 200:
        raise HTTPException(401, "Invalid session")
    data = r.json()
    email = data["email"].lower()
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if not user:
        user = {"user_id": new_id("user"), "email": email, "name": data.get("name") or email.split("@")[0],
                "username": await unique_username(email.split("@")[0]), "avatar": data.get("picture"),
                "bio": "", "away_message": "", "last_seen": now(), "created_at": now()}
        await db.users.insert_one(dict(user))
        user.pop("_id", None)
    token = data["session_token"]
    await db.user_sessions.update_one({"session_token": token}, {"$set": {
        "session_token": token, "user_id": user["user_id"], "expires_at": now() + timedelta(days=7), "created_at": now()}}, upsert=True)
    return {"token": token, "user": public_user(user)}


@api.get("/auth/me")
async def me(user=Depends(current_user)):
    return {**public_user(user), "email": user["email"]}


class ProfileIn(BaseModel):
    name: Optional[str] = None
    bio: Optional[str] = None
    away_message: Optional[str] = None
    avatar: Optional[str] = None


@api.patch("/me")
async def update_me(body: ProfileIn, user=Depends(current_user)):
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    if upd:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": upd})
    u = await db.users.find_one({"user_id": user["user_id"]}, {"_id": 0})
    return public_user(u)


# ---------------- Files ----------------
@api.post("/upload")
async def upload(file: UploadFile = File(...), user=Depends(current_user)):
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "File too large (max 10MB)")
    ext = (file.filename or "img.jpg").rsplit(".", 1)[-1].lower()[:5] or "jpg"
    path = f"{APP_NAME}/uploads/{user['user_id']}/{uuid.uuid4().hex}.{ext}"
    try:
        res = await run_in_threadpool(put_object, path, data, file.content_type or "image/jpeg")
    except requests.HTTPError as e:
        if e.response is not None and e.response.status_code == 402:
            raise HTTPException(402, "Storage credits exhausted")
        raise HTTPException(502, "Upload failed")
    await db.files.insert_one({"storage_path": res["path"], "owner_id": user["user_id"], "content_type": file.content_type,
                               "original_name": file.filename, "created_at": now(), "is_deleted": False})
    return {"path": res["path"]}


@api.get("/files/{path:path}")
async def download(path: str, token: Optional[str] = None, authorization: Annotated[Optional[str], Header()] = None):
    tok = authorization[7:] if authorization and authorization.startswith("Bearer ") else token
    if not tok or not await resolve_token(tok):
        raise HTTPException(401, "Not authenticated")
    rec = await db.files.find_one({"storage_path": path, "is_deleted": False}, {"_id": 0})
    if not rec:
        raise HTTPException(404, "Not found")
    content, ctype = await run_in_threadpool(get_object, path)
    return Response(content=content, media_type=rec.get("content_type") or ctype, headers={"Cache-Control": "private, max-age=86400"})


# ---------------- Users / follows ----------------
async def following_ids(uid: str) -> list:
    return [f["following_id"] async for f in db.follows.find({"follower_id": uid}, {"_id": 0})]


@api.get("/users")
async def list_users(q: str = "", user=Depends(current_user)):
    filt = {"user_id": {"$ne": user["user_id"]}}
    if q:
        filt["$or"] = [{"name": {"$regex": re.escape(q), "$options": "i"}}, {"username": {"$regex": re.escape(q), "$options": "i"}}]
    users = await db.users.find(filt, {"_id": 0}).limit(100).to_list(100)
    fids = set(await following_ids(user["user_id"]))
    return [{**public_user(u), "is_following": u["user_id"] in fids} for u in users]


@api.get("/users/{uid}")
async def get_user(uid: str, user=Depends(current_user)):
    u = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if not u:
        raise HTTPException(404, "User not found")
    return {**public_user(u),
            "followers": await db.follows.count_documents({"following_id": uid}),
            "following": await db.follows.count_documents({"follower_id": uid}),
            "posts_count": await db.posts.count_documents({"user_id": uid}),
            "is_following": bool(await db.follows.find_one({"follower_id": user["user_id"], "following_id": uid})),
            "is_me": uid == user["user_id"]}


@api.post("/users/{uid}/follow")
async def toggle_follow(uid: str, user=Depends(current_user)):
    if uid == user["user_id"]:
        raise HTTPException(400, "Cannot follow yourself")
    if not await db.users.find_one({"user_id": uid}):
        raise HTTPException(404, "User not found")
    q = {"follower_id": user["user_id"], "following_id": uid}
    if await db.follows.find_one(q):
        await db.follows.delete_one(q)
        return {"is_following": False}
    await db.follows.insert_one({**q, "created_at": now()})
    return {"is_following": True}


# ---------------- Posts ----------------
class PostIn(BaseModel):
    image: str
    caption: str = ""


async def hydrate_posts(posts: list, me_id: str) -> list:
    uids = list({p["user_id"] for p in posts})
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": uids}}, {"_id": 0})}
    return [{"post_id": p["post_id"], "image": p["image"], "caption": p.get("caption", ""), "created_at": iso(p["created_at"]),
             "like_count": len(p.get("likes", [])), "liked": me_id in p.get("likes", []),
             "comment_count": p.get("comment_count", 0), "author": users.get(p["user_id"])} for p in posts]


@api.post("/posts")
async def create_post(body: PostIn, user=Depends(current_user)):
    if not body.image:
        raise HTTPException(400, "Image is required")
    p = {"post_id": new_id("post"), "user_id": user["user_id"], "image": body.image, "caption": body.caption.strip(),
         "likes": [], "comment_count": 0, "created_at": now()}
    await db.posts.insert_one(dict(p))
    return (await hydrate_posts([p], user["user_id"]))[0]


@api.get("/feed")
async def feed(user=Depends(current_user)):
    ids = await following_ids(user["user_id"]) + [user["user_id"]]
    posts = await db.posts.find({"user_id": {"$in": ids}}, {"_id": 0}).sort("created_at", -1).limit(50).to_list(50)
    if len(posts) < 5:  # discover: fill with recent posts from everyone
        seen = {p["post_id"] for p in posts}
        more = await db.posts.find({"post_id": {"$nin": list(seen)}}, {"_id": 0}).sort("created_at", -1).limit(30).to_list(30)
        posts += more
    return await hydrate_posts(posts, user["user_id"])


@api.get("/users/{uid}/posts")
async def user_posts(uid: str, user=Depends(current_user)):
    posts = await db.posts.find({"user_id": uid}, {"_id": 0}).sort("created_at", -1).limit(60).to_list(60)
    return await hydrate_posts(posts, user["user_id"])


@api.get("/posts/{pid}")
async def get_post(pid: str, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Post not found")
    return (await hydrate_posts([p], user["user_id"]))[0]


@api.post("/posts/{pid}/like")
async def like(pid: str, user=Depends(current_user)):
    p = await db.posts.find_one({"post_id": pid}, {"_id": 0, "likes": 1})
    if not p:
        raise HTTPException(404, "Post not found")
    liked = user["user_id"] in p.get("likes", [])
    await db.posts.update_one({"post_id": pid}, {"$pull" if liked else "$addToSet": {"likes": user["user_id"]}})
    return {"liked": not liked, "like_count": len(p.get("likes", [])) + (-1 if liked else 1)}


class TextIn(BaseModel):
    text: str


@api.get("/posts/{pid}/comments")
async def comments(pid: str, user=Depends(current_user)):
    cs = await db.comments.find({"post_id": pid}, {"_id": 0}).sort("created_at", 1).limit(200).to_list(200)
    uids = list({c["user_id"] for c in cs})
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": uids}}, {"_id": 0})}
    return [{"comment_id": c["comment_id"], "text": c["text"], "created_at": iso(c["created_at"]), "author": users.get(c["user_id"])} for c in cs]


@api.post("/posts/{pid}/comments")
async def add_comment(pid: str, body: TextIn, user=Depends(current_user)):
    if not body.text.strip():
        raise HTTPException(400, "Comment is empty")
    if not await db.posts.find_one({"post_id": pid}):
        raise HTTPException(404, "Post not found")
    c = {"comment_id": new_id("cmt"), "post_id": pid, "user_id": user["user_id"], "text": body.text.strip()[:500], "created_at": now()}
    await db.comments.insert_one(dict(c))
    await db.posts.update_one({"post_id": pid}, {"$inc": {"comment_count": 1}})
    return {"comment_id": c["comment_id"], "text": c["text"], "created_at": iso(c["created_at"]), "author": public_user(user)}


# ---------------- Chat ----------------
def conv_id(a, b):
    return "_".join(sorted([a, b]))


def msg_out(m):
    return {"message_id": m["message_id"], "sender_id": m["sender_id"], "text": m["text"], "created_at": iso(m["created_at"])}


@api.get("/conversations")
async def conversations(user=Depends(current_user)):
    uid = user["user_id"]
    pipeline = [{"$match": {"$or": [{"sender_id": uid}, {"recipient_id": uid}]}}, {"$sort": {"created_at": -1}},
                {"$group": {"_id": "$conv_id", "last": {"$first": "$$ROOT"}}}, {"$sort": {"last.created_at": -1}}, {"$limit": 50}]
    rows = await db.messages.aggregate(pipeline).to_list(50)
    other_ids = [r["last"]["recipient_id"] if r["last"]["sender_id"] == uid else r["last"]["sender_id"] for r in rows]
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": other_ids}}, {"_id": 0})}
    return [{"user": users.get(oid), "last_message": msg_out(r["last"])} for r, oid in zip(rows, other_ids) if users.get(oid)]


@api.get("/messages/{other_id}")
async def get_messages(other_id: str, after: Optional[str] = None, user=Depends(current_user)):
    q = {"conv_id": conv_id(user["user_id"], other_id)}
    if after:
        q["created_at"] = {"$gt": datetime.fromisoformat(after)}
    ms = await db.messages.find(q, {"_id": 0}).sort("created_at", 1).limit(300).to_list(300)
    return [msg_out(m) for m in ms]


@api.post("/messages/{other_id}")
async def send_message(other_id: str, body: TextIn, user=Depends(current_user)):
    if not body.text.strip():
        raise HTTPException(400, "Message is empty")
    if not await db.users.find_one({"user_id": other_id}):
        raise HTTPException(404, "User not found")
    m = {"message_id": new_id("msg"), "conv_id": conv_id(user["user_id"], other_id), "sender_id": user["user_id"],
         "recipient_id": other_id, "text": body.text.strip()[:2000], "created_at": now()}
    await db.messages.insert_one(dict(m))
    return msg_out(m)


# ---------------- Live streams ----------------
class StreamIn(BaseModel):
    title: str
    category: str = "Just Chatting"
    cover: Optional[str] = None


async def stream_out(s, users=None):
    host = (users or {}).get(s["user_id"]) or public_user(await db.users.find_one({"user_id": s["user_id"]}, {"_id": 0}))
    return {"stream_id": s["stream_id"], "title": s["title"], "category": s.get("category", ""), "cover": s.get("cover"),
            "is_live": s["is_live"], "viewers": s.get("viewers", 0), "started_at": iso(s["created_at"]), "host": host}


@api.get("/streams")
async def list_streams(user=Depends(current_user)):
    ss = await db.streams.find({"is_live": True}, {"_id": 0}).sort("viewers", -1).limit(50).to_list(50)
    users = {u["user_id"]: public_user(u) async for u in db.users.find({"user_id": {"$in": [s["user_id"] for s in ss]}}, {"_id": 0})}
    return [await stream_out(s, users) for s in ss]


@api.post("/streams")
async def go_live(body: StreamIn, user=Depends(current_user)):
    if not body.title.strip():
        raise HTTPException(400, "Title is required")
    await db.streams.update_many({"user_id": user["user_id"], "is_live": True}, {"$set": {"is_live": False}})
    s = {"stream_id": new_id("live"), "user_id": user["user_id"], "title": body.title.strip()[:80], "category": body.category,
         "cover": body.cover, "is_live": True, "viewers": 0, "created_at": now()}
    await db.streams.insert_one(dict(s))
    return await stream_out(s)


@api.get("/streams/{sid}")
async def get_stream(sid: str, join: bool = False, user=Depends(current_user)):
    if join:
        await db.streams.update_one({"stream_id": sid, "user_id": {"$ne": user["user_id"]}}, {"$inc": {"viewers": 1}})
    s = await db.streams.find_one({"stream_id": sid}, {"_id": 0})
    if not s:
        raise HTTPException(404, "Stream not found")
    return await stream_out(s)


@api.post("/streams/{sid}/leave")
async def leave_stream(sid: str, user=Depends(current_user)):
    await db.streams.update_one({"stream_id": sid, "viewers": {"$gt": 0}, "user_id": {"$ne": user["user_id"]}}, {"$inc": {"viewers": -1}})
    return {"ok": True}


@api.post("/streams/{sid}/end")
async def end_stream(sid: str, user=Depends(current_user)):
    r = await db.streams.update_one({"stream_id": sid, "user_id": user["user_id"]}, {"$set": {"is_live": False}})
    if not r.matched_count:
        raise HTTPException(404, "Stream not found")
    return {"ok": True}


@api.get("/streams/{sid}/chat")
async def stream_chat(sid: str, user=Depends(current_user)):
    cs = await db.stream_chat.find({"stream_id": sid}, {"_id": 0}).sort("created_at", -1).limit(60).to_list(60)
    return [{"id": c["id"], "name": c["name"], "text": c["text"], "created_at": iso(c["created_at"])} for c in reversed(cs)]


@api.post("/streams/{sid}/chat")
async def post_stream_chat(sid: str, body: TextIn, user=Depends(current_user)):
    if not body.text.strip():
        raise HTTPException(400, "Message is empty")
    c = {"id": new_id("sc"), "stream_id": sid, "user_id": user["user_id"], "name": user.get("username") or user["name"],
         "text": body.text.strip()[:300], "created_at": now()}
    await db.stream_chat.insert_one(dict(c))
    return {"id": c["id"], "name": c["name"], "text": c["text"], "created_at": iso(c["created_at"])}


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


@app.on_event("startup")
async def startup():
    app.state.index_task = asyncio.create_task(ensure_indexes())
    try:
        await run_in_threadpool(init_storage)
    except Exception as e:
        logger.error("storage init failed: %s", e)
    if await db.users.find_one({"email": "maya@buddystream.app"}):
        return
    for i, (name, uname, avatar, away, posts, stream) in enumerate(SEED):
        uid = new_id("user")
        await db.users.insert_one({"user_id": uid, "email": f"{uname}@buddystream.app", "name": name, "username": uname,
                                   "password_hash": pwd.hash("demo1234"), "avatar": f"{U}{avatar}?w=200&q=80", "bio": f"Hi, I'm {name.split()[0]}!",
                                   "away_message": away, "last_seen": now() if i < 2 else now() - timedelta(hours=3), "created_at": now()})
        for j, (img, cap) in enumerate(posts):
            await db.posts.insert_one({"post_id": new_id("post"), "user_id": uid, "image": f"{U}{img}?w=1080&q=80", "caption": cap,
                                       "likes": [], "comment_count": 0, "created_at": now() - timedelta(hours=i * 3 + j)})
        if stream:
            await db.streams.insert_one({"stream_id": new_id("live"), "user_id": uid, "title": stream[0], "category": stream[1],
                                         "cover": f"{U}{stream[2]}?w=800&q=80", "is_live": True, "viewers": 120 + i * 431, "created_at": now()})
    logger.info("Seeded demo data")


app.include_router(api)
app.add_middleware(CORSMiddleware, allow_credentials=True, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.on_event("shutdown")
async def shutdown():
    app.state.index_task.cancel()
    with suppress(asyncio.CancelledError):
        await app.state.index_task
    client.close()
