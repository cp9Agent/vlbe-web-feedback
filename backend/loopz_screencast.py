"""VlBΞ LOOPZ + ScreenCast routes.

Imported at the end of server.py after all shared helpers exist. Uses `server`
module attributes at call time so test overrides of `server.db` keep working.
"""
from __future__ import annotations

import hashlib
import re
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field

import server as srv

api = srv.api
HTTPException = srv.HTTPException
Depends = srv.Depends

LOOPZ_MODES = ("standard", "quick", "remix", "continue", "chain", "together", "vibe_back")
LOOPZ_CATEGORIES = ("comedy", "gaming", "fashion", "sports", "education", "lifestyle", "music")
LOOPZ_AUDIENCES = ("all", "followers", "close", "private")
LOOPZ_DISCLOSURES = ("paid_partnership", "ai_generated", "sensitive", "none")
LOOPZ_LAYOUTS = ("full", "pip", "split", "guest_grid", "spotlight", "smart", "single", "side_by_side", "top_bottom", "green_screen", "picture_in_picture")
LOOPZ_REACTIONS = ("❤️", "🔥", "😂", "😮", "👏", "💯", "🥹", "💛")
LOOPZ_MAX_MS = 600_000

LOOPZ_BUILTIN_SOUNDS = [
    {"sound_key": "builtin:gold_rush", "title": "Gold Rush", "artist": "VlBΞ Sounds", "genre": "Electronic", "mood": "Hype", "duration": 6, "source": "builtin", "license": "VlBΞ licensed", "reuse_allowed": True, "original": False},
    {"sound_key": "builtin:velvet_night", "title": "Velvet Night", "artist": "VlBΞ Sounds", "genre": "Lo-Fi", "mood": "Chill", "duration": 15, "source": "builtin", "license": "VlBΞ licensed", "reuse_allowed": True, "original": False},
    {"sound_key": "builtin:starlight_pop", "title": "Starlight Pop", "artist": "VlBΞ Sounds", "genre": "Pop", "mood": "Happy", "duration": 15, "source": "builtin", "license": "VlBΞ licensed", "reuse_allowed": True, "original": False},
    {"sound_key": "builtin:arcade_heat", "title": "Arcade Heat", "artist": "VlBΞ Sounds", "genre": "Gaming", "mood": "Hype", "duration": 10, "source": "builtin", "license": "VlBΞ licensed", "reuse_allowed": True, "original": False},
    {"sound_key": "builtin:soft_focus", "title": "Soft Focus", "artist": "VlBΞ Sounds", "genre": "Ambient", "mood": "Romantic", "duration": 30, "source": "builtin", "license": "VlBΞ licensed", "reuse_allowed": True, "original": False},
    {"sound_key": "builtin:cinema_rise", "title": "Cinema Rise", "artist": "VlBΞ Sounds", "genre": "Cinematic", "mood": "Epic", "duration": 30, "source": "builtin", "license": "VlBΞ licensed", "reuse_allowed": True, "original": False},
]


def _clamp(v, lo, hi, default):
    return srv._clamp_num(v, lo, hi, default)


def _bool(v, default=False):
    return v if isinstance(v, bool) else default


async def _owned_media(user: dict, path: Optional[str], prefix: str) -> Optional[str]:
    if not path:
        return None
    if not isinstance(path, str) or len(path) > 500:
        raise HTTPException(400, "Invalid media file")
    rec = await srv.db.files.find_one({"storage_path": path, "owner_id": user["user_id"], "is_deleted": {"$ne": True}}, {"_id": 0, "content_type": 1})
    if not rec or not (rec.get("content_type") or "").startswith(prefix):
        raise HTTPException(400, "Upload your media first" if prefix != "audio/" else "Upload an audio file first")
    return path


def _clean_clips(raw) -> list:
    out = []
    for c in (raw if isinstance(raw, list) else [])[:30]:
        if not isinstance(c, dict) or not c.get("media_path"):
            continue
        out.append({
            "id": str(c.get("id") or f"clip_{len(out)}")[:40], "media_path": str(c["media_path"])[:500],
            "media_type": "video" if c.get("media_type") == "video" else "image",
            "duration_ms": int(_clamp(c.get("duration_ms"), 200, LOOPZ_MAX_MS, 6000)),
            "start": _clamp(c.get("start"), 0, 3600, 0), "end": _clamp(c.get("end"), 0, 3600, 0),
            "speed": _clamp(c.get("speed"), 0.25, 4, 1), "reverse": bool(c.get("reverse")), "freeze": bool(c.get("freeze")),
        })
    return out


async def clean_loopz_meta(user: dict, raw, base: Optional[dict] = None, owner_ids: Optional[list] = None, inherited_urls: Optional[set] = None) -> dict:
    r = raw if isinstance(raw, dict) else {}
    b = base if isinstance(base, dict) else {}
    perms = {"comments": True, "remix": True, "continue": True, "download": True, "sound_reuse": True, "gifts": True}
    if isinstance(b.get("permissions"), dict):
        perms.update({k: bool(v) for k, v in b["permissions"].items() if k in perms})
    if isinstance(r.get("permissions"), dict):
        perms.update({k: bool(v) for k, v in r["permissions"].items() if k in perms})
    aud = r.get("audience") if r.get("audience") in LOOPZ_AUDIENCES else b.get("audience", "all")
    cat = str(r.get("category") or b.get("category") or "lifestyle").lower()[:20]
    if cat not in LOOPZ_CATEGORIES:
        cat = "lifestyle"
    tags = []
    for h in (r.get("hashtags") if isinstance(r.get("hashtags"), list) else b.get("hashtags") or [])[:20]:
        t = re.sub(r"[^A-Za-z0-9_]", "", str(h).lstrip("#"))[:30]
        if t and t not in tags:
            tags.append(t)
    tagged = []
    for t in (r.get("tagged_users") if isinstance(r.get("tagged_users"), list) else b.get("tagged_users") or [])[:20]:
        if isinstance(t, dict):
            t = t.get("username") or ""
        name = str(t).strip().lstrip("@")[:40]
        if name and name not in tagged:
            tagged.append(name)
    disclosures = []
    for d in (r.get("disclosures") if isinstance(r.get("disclosures"), list) else b.get("disclosures") or [])[:6]:
        if d in LOOPZ_DISCLOSURES and d not in disclosures:
            disclosures.append(d)
    captions = []
    cap_src = r.get("captions") if isinstance(r.get("captions"), list) else b.get("captions") or []
    for c in cap_src[:200]:
        if not isinstance(c, dict) or not str(c.get("text") or "").strip():
            continue
        captions.append({"t": _clamp(c.get("t"), 0, 3600, 0), "text": str(c["text"]).strip()[:200]})
    if captions:
        await srv.check_text(user, "\n".join(c["text"] for c in captions), where="post")
    # Nondestructive Studio metadata: validated/bounded; original media is never modified.
    st = {}
    if isinstance(b.get("studio"), dict):
        st.update(b["studio"])
    if isinstance(r.get("studio"), dict):
        st.update(r["studio"])
    studio = {
        "speed": _clamp(st.get("speed"), 0.25, 4, 1), "speed_ramp": bool(st.get("speed_ramp")),
        "reverse": bool(st.get("reverse")), "freeze": bool(st.get("freeze")),
        "loop": _bool(st.get("loop"), True), "seamless_loop": bool(st.get("seamless_loop")),
        "transition": str(st.get("transition") or "none")[:20], "layout": str(st.get("layout") or "single")[:30],
        "aspect": st.get("aspect") if st.get("aspect") in ("9:16", "16:9", "1:1", "4:5") else "9:16",
        "stabilize": bool(st.get("stabilize")), "beat_sync": bool(st.get("beat_sync")),
        "green_screen": bool(st.get("green_screen")), "remove_bg": bool(st.get("remove_bg")),
        "pip": bool(st.get("pip")), "split_screen": bool(st.get("split_screen")),
        "beauty_filter": str(st.get("beauty_filter") or st.get("beauty") or "none")[:40] if (st.get("beauty_filter") or st.get("beauty")) else None,
        "lighting": str(st.get("lighting") or "")[:40] or None, "ar_effect": str(st.get("ar_effect") or "")[:40] or None,
        "animated_text": str(st.get("animated_text") or "")[:200] or None,
        "color_grade": st.get("color_grade") if isinstance(st.get("color_grade"), dict) else None,
        "captions": captions, "captions_enabled": bool(st.get("captions_enabled", bool(captions))),
        "voiceover_path": st.get("voiceover_path") if isinstance(st.get("voiceover_path"), str) else None,
        "voiceover_volume": _clamp(st.get("voiceover_volume"), 0, 1, 1), "music_volume": _clamp(st.get("music_volume"), 0, 1, 0.8),
        "original_volume": _clamp(st.get("original_volume"), 0, 1, 1), "noise_reduction": bool(st.get("noise_reduction")),
        "voice_effect": str(st.get("voice_effect") or "none")[:20], "fade_in": _clamp(st.get("fade_in"), 0, 30, 0), "fade_out": _clamp(st.get("fade_out"), 0, 30, 0),
        "vision": st.get("vision") if isinstance(st.get("vision"), dict) else None,
        "clips": _clean_clips(st.get("clips")), "edit": None,
    }
    if st.get("edit"):
        studio["edit"] = await srv.clean_glimpse_edit(user, st["edit"], owner_ids=owner_ids, inherited_urls=inherited_urls)
    clips = _clean_clips(r.get("clips") if r.get("clips") is not None else b.get("clips"))
    if clips:
        studio["clips"] = clips
    sched = b.get("scheduled_at")
    if "scheduled_at" in r:
        sval = r.get("scheduled_at")
        if not sval:
            sched = None
        else:
            try:
                t = datetime.fromisoformat(str(sval).replace("Z", "+00:00"))
                t = srv._aware(t)
                if t <= srv.now():
                    raise HTTPException(400, "Pick a future time to schedule this LOOPZ")
                sched = t
            except HTTPException:
                raise
            except Exception:
                raise HTTPException(400, "Invalid schedule time")
    mode = r.get("mode") if r.get("mode") in LOOPZ_MODES else b.get("mode", "standard")
    if mode not in LOOPZ_MODES:
        mode = "standard"
    out = {
        "mode": mode, "quick_loop": _bool(r.get("quick_loop"), bool(b.get("quick_loop"))) or mode == "quick",
        "category": cat, "hashtags": tags, "tagged_users": tagged, "audience": aud, "permissions": perms,
        "location": (str(r.get("location") or "").strip()[:80] or None) if "location" in r or "location" in b else b.get("location"),
        "cover": (str(r.get("cover") or "")[:500] or None) if "cover" in r else b.get("cover"),
        "disclosures": disclosures, "captions": captions, "captions_enabled": _bool(r.get("captions_enabled"), bool(captions) or bool(b.get("captions_enabled"))),
        "scheduled_at": sched, "archived": _bool(r.get("archived"), bool(b.get("archived"))), "pinned": _bool(r.get("pinned"), bool(b.get("pinned"))),
        "studio": studio, "clips": clips,
    }
    for key in ("remix_of", "continue_of", "reply_to", "chain", "together", "live_connect", "contributors"):
        val = r.get(key) if key in r else b.get(key)
        if val is not None:
            out[key] = val
    if isinstance(r.get("live_connect"), dict) and r["live_connect"].get("stream_id"):
        out["live_connect"] = r["live_connect"]
    return out


async def _sound_doc(key: str) -> Optional[dict]:
    for s in LOOPZ_BUILTIN_SOUNDS:
        if s["sound_key"] == key:
            return dict(s)
    return await srv.db.loopz_sounds.find_one({"sound_key": key}, {"_id": 0})


async def _register_sound(user: dict, data: dict) -> dict:
    key = "ls_" + srv.new_id("s")[2:]
    now = srv.now()
    doc = {
        "sound_key": key, "_id": key, "title": data.get("title", "Original sound")[:80], "artist": (data.get("artist") or user.get("username") or user.get("name") or "Creator")[:60],
        "cover": data.get("cover"), "path": data.get("path"), "url": data.get("url"), "duration": _clamp(data.get("duration"), 0.2, 3600, 10),
        "source": "original", "license": "Original sound — VlBΞ creator license", "reuse_allowed": _bool(data.get("reuse_allowed"), True),
        "original": True, "owner_id": user["user_id"], "genre": str(data.get("genre") or "")[:40], "mood": str(data.get("mood") or "")[:40],
        "region": str(user.get("region") or user.get("country") or "")[:40] or None,
        "blocked_regions": [str(x)[:40] for x in (data.get("blocked_regions") if isinstance(data.get("blocked_regions"), list) else [])][:30],
        "created_at": now,
    }
    await srv.db.loopz_sounds.update_one({"_id": key}, {"$set": doc}, upsert=True)
    return {k: v for k, v in doc.items() if k != "_id"}


async def _ensure_music_sound(music: Optional[dict]) -> Optional[dict]:
    if not music:
        return None
    music = await srv.music_selection_out(music) or music
    src = music.get("source") or "music"
    ident = music.get("ext_id") or music.get("sound_id") or music.get("path") or music.get("builtin") or f"{music.get('title')}:{music.get('artist')}"
    key = "lm_" + hashlib.sha1(f"{src}:{ident}".encode()).hexdigest()[:16]
    doc = await srv.db.loopz_sounds.find_one({"sound_key": key}, {"_id": 0})
    out = {
        "sound_key": key, "title": (music.get("title") or "Original sound")[:80], "artist": (music.get("artist") or "VlBΞ")[:60],
        "cover": music.get("cover"), "path": music.get("path"), "url": music.get("url"), "duration": _clamp(music.get("duration"), 0.2, 3600, 30),
        "source": src, "license": music.get("license") or "Licensed for VlBΞ", "reuse_allowed": True, "original": False,
        "owner_id": None, "genre": music.get("genre") or "", "mood": music.get("mood") or "",
        "region": music.get("region"), "blocked_regions": music.get("blocked_regions") if isinstance(music.get("blocked_regions"), list) else [],
    }
    if not doc:
        await srv.db.loopz_sounds.update_one({"_id": key}, {"$set": {**out, "_id": key, "created_at": srv.now()}}, upsert=True)
    return out


async def resolve_loopz_sound(user: dict, raw, music: Optional[dict]) -> Optional[dict]:
    r = raw if isinstance(raw, dict) else {}
    key = r.get("sound_key") or r.get("key") or r.get("id")
    if key:
        doc = await _sound_doc(str(key))
        if not doc:
            raise HTTPException(404, "That sound isn't available")
        region = user.get("region") or user.get("country")
        if region and region in (doc.get("blocked_regions") or []):
            raise HTTPException(403, "This sound isn't available in your region")
        if doc.get("owner_id") and doc["owner_id"] != user["user_id"] and doc.get("reuse_allowed") is False:
            raise HTTPException(403, "The creator hasn't allowed this sound to be reused")
        return {k: doc.get(k) for k in ("sound_key", "title", "artist", "cover", "path", "url", "duration", "source", "license", "reuse_allowed", "original", "owner_id", "genre", "mood", "region", "blocked_regions")}
    if r.get("original") or r.get("path"):
        path = await _owned_media(user, r.get("path"), "audio/")
        data = {**r, "path": path}
        await srv.check_text(user, str(data.get("title") or ""), str(data.get("artist") or ""), where="music")
        return await _register_sound(user, data)
    return await _ensure_music_sound(music)


def _sound_out(doc: dict, favs: Optional[set] = None) -> dict:
    out = {k: doc.get(k) for k in ("sound_key", "title", "artist", "cover", "path", "url", "duration", "source", "license", "reuse_allowed", "original", "owner_id", "genre", "mood", "region", "blocked_regions")}
    out["favorited"] = bool(doc.get("sound_key") in (favs or set()))
    out["usage_count"] = doc.get("usage_count", 0)
    return out


async def _resolve_users(items) -> list:
    out = []
    for it in (items if isinstance(items, list) else [])[:50]:
        if isinstance(it, dict):
            it = it.get("user_id") or it.get("username") or it.get("id")
        if not isinstance(it, str) or not it.strip():
            continue
        q = it.strip().lstrip("@")
        u = await srv.db.users.find_one({"$or": [{"user_id": q}, {"username": {"$regex": f"^{re.escape(q)}$", "$options": "i"}}]}, {"_id": 0, "password_hash": 0, "session_token": 0})
        if u and u["user_id"] not in {x["user_id"] for x in out}:
            out.append(u)
    return out


async def _existing_loopz_for_key(user_id: str, key: Optional[str]) -> Optional[dict]:
    """Return the LOOPZ created by an earlier attempt with this idempotency key, if any."""
    if not key:
        return None
    p = await srv.db.posts.find_one({"user_id": user_id, "kind": "loopz", "client_request_id": key, "deleted": {"$ne": True}}, {"_id": 0})
    if not p:
        return None
    return (await srv.hydrate_posts([p], user_id))[0]


async def _create_loopz_core(user: dict, body, extra_lz: Optional[dict] = None, mode: Optional[str] = None, trusted_paths: Optional[list] = None) -> dict:
    existing = await _existing_loopz_for_key(user["user_id"], getattr(body, "idempotency_key", None))
    if existing:
        return existing
    # trusted_paths: media already ownership-checked by the caller for this owner (e.g. Loop Together participant clips).
    trusted = set(trusted_paths or [])
    lz_raw = dict(body.loopz or {})
    if extra_lz:
        lz_raw.update(extra_lz)
    if mode:
        lz_raw["mode"] = mode
    raw_clips = body.clips or lz_raw.get("clips") or []
    clips = _clean_clips(raw_clips)
    for c in clips:
        if c["media_path"] not in trusted:
            await _owned_media(user, c["media_path"], "video/" if c["media_type"] == "video" else "image/")
    media = (body.image or body.media_path or "").strip()
    if not media and clips:
        media = clips[0]["media_path"]
    if not media:
        raise HTTPException(400, "Add a video or photo for your LOOPZ")
    mtype = "video" if body.media_type == "video" or any(c["media_type"] == "video" for c in clips) else "image"
    if media and media not in trusted:
        await _owned_media(user, media, "video/" if mtype == "video" else "image/")
    caption = (body.caption or "").strip()[:2200]
    lz_pre = await clean_loopz_meta(user, {**lz_raw, "clips": clips}, None)
    if lz_pre.get("cover"):
        await _owned_media(user, lz_pre["cover"], "image/")
    if lz_pre.get("studio", {}).get("voiceover_path"):
        await _owned_media(user, lz_pre["studio"]["voiceover_path"], "audio/")
    await srv.check_text(user, " ".join([caption, " ".join(lz_pre.get("hashtags") or []), " ".join(lz_pre.get("tagged_users") or [])]), where="post")
    music = await srv.normalize_music_selection(body.music.model_dump(), "loopz", user) if body.music is not None else None
    sound = await resolve_loopz_sound(user, lz_raw.get("sound"), music)
    lz = lz_pre
    lz["sound"] = sound
    lz["sound_key"] = (sound or {}).get("sound_key")
    if sound and not lz["studio"].get("clips") and clips:
        lz["studio"]["clips"] = clips
    extra = {"kind": "loopz", "loopz": lz, "saves": [], "saved": [], "view_count": 0, "unique_viewers": 0, "loopz_view_events": 0,
             "watch_total_ms": 0, "completions": 0, "replay_count": 0, "share_count": 0, "loopz_gift_coins": 0, "loopz_reaction_users": {}}
    if music:
        extra["music"] = music
    if getattr(body, "idempotency_key", None):
        extra["client_request_id"] = body.idempotency_key
        extra["idempotency_scope"] = "loopz"
    try:
        p = await srv.insert_post(user, media, caption, mtype, None, extra)
    except srv.DuplicateKeyError:
        # A concurrent retry won the insert race: return that LOOPZ and skip duplicate notifications/XP.
        existing = await _existing_loopz_for_key(user["user_id"], getattr(body, "idempotency_key", None))
        if existing:
            return existing
        raise
    srv.bg(srv.award_xp(user["user_id"], "post", p["post_id"]))
    # Mentions, credits and collaboration alerts.
    for tu in lz.get("tagged_users") or []:
        u = await srv.db.users.find_one({"username": {"$regex": f"^{re.escape(tu)}$", "$options": "i"}}, {"_id": 0, "user_id": 1})
        if u and u["user_id"] != user["user_id"]:
            srv.bg(srv.notify(u["user_id"], "loopz_mention", user, post_id=p["post_id"], text=f"@{user.get('username') or user.get('name')} mentioned you in a LOOPZ"))
    for key in ("remix_of", "continue_of", "reply_to"):
        src = lz.get(key) or {}
        if src.get("author_id") and src["author_id"] != user["user_id"]:
            label = "remixed" if key == "remix_of" else "continued" if key == "continue_of" else "replied to your comment with"
            srv.bg(srv.notify(src["author_id"], "loopz_" + key, user, post_id=p["post_id"], text=f"@{user.get('username') or user.get('name')} {label} your LOOPZ"))
    return (await srv.hydrate_posts([p], user["user_id"]))[0]


class LoopzIn(BaseModel):
    image: str = ""
    media_path: Optional[str] = None
    caption: str = ""
    media_type: str = "video"
    loopz: dict = Field(default_factory=dict)
    music: Optional[srv.MusicSelectionIn] = None
    clips: List[dict] = Field(default_factory=list)
    comment_id: Optional[str] = None
    idempotency_key: Optional[str] = Field(None, max_length=120)  # retry guard: one key creates at most one LOOPZ


class LoopzPatchIn(BaseModel):
    caption: Optional[str] = None
    loopz: Optional[dict] = None
    music: Optional[srv.MusicSelectionIn] = None
    image: Optional[str] = None
    media_type: Optional[str] = None
    clips: Optional[List[dict]] = None


async def _get_loopz(pid: str, user: dict, owner_ok: bool = False) -> dict:
    p = await srv.db.posts.find_one({"post_id": pid}, {"_id": 0})
    if not p or p.get("deleted") or p.get("kind") != "loopz":
        raise HTTPException(404, "LOOPZ not found")
    if owner_ok and p["user_id"] == user["user_id"]:
        return p
    if not await srv.loopz_can_view(user, p):
        raise HTTPException(404, "LOOPZ not found")
    return p


async def _prefs_doc(uid: str) -> dict:
    return await srv.db.loopz_preferences.find_one({"user_id": uid}, {"_id": 0}) or {"user_id": uid, "interests": [], "autoplay": True, "data_saver": False}


async def _prefs_out(user: dict) -> dict:
    uid = user["user_id"]
    pref = await _prefs_doc(uid)
    hidden = await srv.db.loopz_feedback.distinct("target_id", {"user_id": uid, "kind": "hidden_creator"})
    skipped = await srv.db.loopz_feedback.distinct("post_id", {"user_id": uid, "kind": "not_interested"})
    return {"interests": pref.get("interests") or [], "autoplay": pref.get("autoplay", True), "data_saver": bool(pref.get("data_saver")),
            "hidden_creators": hidden, "not_interested": skipped[:200], "reset_at": srv.iso(pref["reset_at"]) if pref.get("reset_at") else None}


@api.post("/loopz")
@api.post("/loopz/create")
async def create_loopz(body: LoopzIn, user=Depends(srv.current_user)):
    existing = await _existing_loopz_for_key(user["user_id"], getattr(body, "idempotency_key", None))
    if existing:
        return existing
    if body.loopz.get("mode") == "quick" or body.loopz.get("quick_loop"):
        body.loopz = {**body.loopz, "mode": "quick", "quick_loop": True, "studio": {**(body.loopz.get("studio") or {}), "loop": True, "seamless_loop": True}}
    mode = body.loopz.get("mode")
    if mode == "chain" and not (body.loopz.get("chain") or {}).get("chain_id"):
        raw_chain = body.loopz.get("chain") if isinstance(body.loopz.get("chain"), dict) else {}
        title = str(raw_chain.get("title") or "Loop Chain").strip()[:60] or "Loop Chain"
        invited = await _resolve_users(raw_chain.get("invited") or [])
        cid = srv.new_id("chain")
        contribs = [srv.public_user(user)]
        body.loopz = {**body.loopz, "chain": {"chain_id": cid, "owner_id": user["user_id"], "title": title, "open": True, "contributors": contribs}, "contributors": contribs}
        post = await _create_loopz_core(user, body, mode="chain")
        chain_doc = {"chain_id": cid, "owner_id": user["user_id"], "post_id": post["post_id"], "title": title, "open": True,
                     "contributors": contribs, "invited": [u["user_id"] for u in invited if u["user_id"] != user["user_id"]], "created_at": srv.now()}
        await srv.db.loopz_chains.insert_one(dict(chain_doc))
        for u in invited:
            if u["user_id"] != user["user_id"]:
                srv.bg(srv.notify(u["user_id"], "loopz_chain", user, post_id=post["post_id"], text=f"@{user.get('username') or user.get('name')} invited you to the Loop Chain “{title}”"))
        full = await srv.db.posts.find_one({"post_id": post["post_id"]}, {"_id": 0})
        return (await srv.hydrate_posts([full], user["user_id"]))[0]
    if mode == "together" and not (body.loopz.get("together") or {}).get("id"):
        raw_t = body.loopz.get("together") if isinstance(body.loopz.get("together"), dict) else {}
        title = str(raw_t.get("title") or "Loop Together").strip()[:60] or "Loop Together"
        invited = await _resolve_users(raw_t.get("invited") or [])
        tid = srv.new_id("tog")
        me_brief = srv.public_user(user)
        clip = {"user_id": user["user_id"], "username": user.get("username") or user.get("name") or "creator", "name": user.get("name") or "", "avatar": user.get("avatar"),
                "media_path": (body.image or body.media_path or "")[:500], "media_type": "video" if body.media_type == "video" else "image", "duration_ms": 6000, "at": srv.iso(srv.now())}
        tog = {"id": tid, "owner_id": user["user_id"], "title": title, "invited": [u["user_id"] for u in invited if u["user_id"] != user["user_id"]],
               "participants": [me_brief], "clips": [clip], "status": "open", "created_at": srv.now()}
        await srv.db.loopz_together.insert_one(dict(tog))
        body.loopz = {**body.loopz, "together": {"id": tid, "title": title, "clips": [{"user_id": user["user_id"], "username": user.get("username"), "media_path": clip["media_path"]}],
                                                  "invited": tog["invited"]}, "contributors": [me_brief]}
        post = await _create_loopz_core(user, body, mode="together")
        await srv.db.loopz_together.update_one({"id": tid}, {"$set": {"post_id": post["post_id"]}})
        for u in invited:
            if u["user_id"] != user["user_id"]:
                await srv.db.live_alerts.insert_one({"alert_id": srv.new_id("la"), "kind": "loopz_together", "user_id": u["user_id"], "host_id": user["user_id"], "stream_id": None,
                                                     "title": f"@{user.get('username') or user.get('name')} invited you to Loop Together “{title}”", "created_at": srv.now()})
        return post
    return await _create_loopz_core(user, body)


@api.get("/loopz/feed")
async def loopz_feed(tab: str = "foryou", q: Optional[str] = None, sound: Optional[str] = None, category: Optional[str] = None, offset: int = 0, limit: int = 30, user=Depends(srv.current_user)):
    uid = user["user_id"]
    tab = (tab or "foryou").lower()
    valid_tabs = {"foryou", "following", "friends", "trending", "new", "music", *LOOPZ_CATEGORIES}
    if tab not in valid_tabs:
        tab = "foryou"
    hidden = set(await srv.hidden_for(user)) | set(await srv.blocked_pairs(uid)) | set(await srv.locked_ids(user))
    following = set(await srv.following_ids(uid))
    followers = set(await srv.db.follows.distinct("follower_id", {"following_id": uid}))
    mutuals = following & followers
    pref = await _prefs_doc(uid)
    interests = set(pref.get("interests") or [])
    fb = await srv.db.loopz_feedback.find({"user_id": uid}, {"_id": 0}).to_list(1000)
    not_interested = {f.get("post_id") for f in fb if f.get("kind") == "not_interested" and f.get("post_id")}
    hidden_creators = {f.get("target_id") for f in fb if f.get("kind") == "hidden_creator" and f.get("target_id")}
    rows = await srv.db.posts.find({"kind": "loopz", "deleted": {"$ne": True}, "auto_hidden": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).limit(300).to_list(300)
    if category and category.lower() in LOOPZ_CATEGORIES:
        tab = category.lower()
    now = srv.now()
    candidates = []
    for p in rows:
        if p["post_id"] in not_interested or p["user_id"] in hidden or p["user_id"] in hidden_creators:
            continue
        lz = p.get("loopz") or {}
        if lz.get("archived"):
            continue
        sched = lz.get("scheduled_at")
        if sched and srv._aware(sched) > now:
            continue
        if not await srv.loopz_can_view(user, p):
            continue
        candidates.append(p)
    authors = list({p["user_id"] for p in candidates} | {uid})
    users = {u["user_id"]: u async for u in srv.db.users.find({"user_id": {"$in": authors}}, {"_id": 0})}
    follower_counts = {}
    for a in authors:
        if a == uid:
            follower_counts[a] = len(followers)
        else:
            follower_counts[a] = await srv.db.follows.count_documents({"following_id": a})
    ql = (q or "").strip().lower()
    out_candidates = []
    for p in candidates:
        lz = p.get("loopz") or {}
        sd = lz.get("sound") or {}
        if sound and sd.get("sound_key") != sound:
            continue
        if ql:
            au = users.get(p["user_id"]) or {}
            hay = f"{p.get('caption', '')} {au.get('username', '')} {au.get('name', '')} {sd.get('title', '')} {sd.get('artist', '')} {lz.get('category', '')}".lower()
            if ql not in hay:
                continue
        if tab == "following" and p["user_id"] not in following and p["user_id"] != uid:
            continue
        if tab == "friends" and p["user_id"] not in mutuals and p["user_id"] != uid:
            continue
        if tab in LOOPZ_CATEGORIES and lz.get("category") != tab:
            continue
        if tab == "music" and not sd:
            continue
        if tab == "new" and follower_counts.get(p["user_id"], 0) > 1000:
            continue
        created = srv._aware(p["created_at"])
        age_h = max(0.0, (now - created).total_seconds() / 3600.0)
        likes = len(p.get("likes") or [])
        saves = len(p.get("saves") or [])
        comments = p.get("comment_count", 0)
        shares = p.get("share_count", 0)
        reactions = sum(len(v) for v in (p.get("loopz_reaction_users") or {}).values() if isinstance(v, list))
        engagement = likes + comments * 1.5 + saves * 2.5 + shares * 2 + reactions * 0.8
        events = p.get("loopz_view_events", 0)
        satisfaction = (p.get("completions", 0) / events) if events else 0.5
        relevance = (1.5 if lz.get("category") in interests else 0) + (1.5 if p["user_id"] in following else 0) + (1.0 if p["user_id"] in mutuals else 0)
        originality = 0.25 if lz.get("mode") in ("quick", "remix", "continue", "chain", "together", "vibe_back") else 0.0
        originality += 0.2 if sd.get("original") else 0.0
        originality += 0.1 if (lz.get("captions") or lz.get("hashtags")) else 0.0
        followers_n = follower_counts.get(p["user_id"], 0)
        emerging = (0.65 if age_h < 72 else 0.4) if followers_n <= 1000 else 0.0
        recency = pow(2.718281828, -age_h / 96.0)
        jitter = (int(hashlib.sha1(f"{p['post_id']}:{uid}".encode()).hexdigest()[:6], 16) % 1000) / 1000.0 * 0.08
        score = 2.2 * recency + 0.8 * __import__("math").log1p(engagement) + 1.4 * relevance + 1.3 * satisfaction + originality + emerging + jitter
        if tab == "trending":
            score = 2.5 * __import__("math").log1p(engagement) + 3.0 * max(0.0, 1.0 - age_h / 336.0) + 0.3 * satisfaction
        elif tab == "new":
            score = emerging * 2 + recency + 0.2 * __import__("math").log1p(engagement)
        elif tab == "music":
            score += 0.4 if lz.get("mode") == "quick" else 0
        out_candidates.append((score, p))
    out_candidates.sort(key=lambda x: (-x[0], x[1]["post_id"]))
    total = len(out_candidates)
    offset = max(0, min(offset, 1000))
    page = [p for _, p in out_candidates[offset:offset + max(1, min(limit, 60))]]
    return {"items": await srv.hydrate_posts(page, uid), "total": total, "tab": tab}


@api.patch("/loopz/{pid}")
async def patch_loopz(pid: str, body: LoopzPatchIn, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user, owner_ok=True)
    if p["user_id"] != user["user_id"] and user.get("role") != "admin":
        raise HTTPException(403, "You can only edit your own LOOPZ")
    old_lz = p.get("loopz") or {}
    incoming = dict(body.loopz or {})
    merged = {**old_lz, **incoming}
    if isinstance(incoming.get("permissions"), dict):
        merged["permissions"] = {**(old_lz.get("permissions") or {}), **incoming["permissions"]}
    if isinstance(incoming.get("studio"), dict):
        merged["studio"] = {**(old_lz.get("studio") or {}), **incoming["studio"]}
    existing_urls = await srv._valid_loopz_overlay_urls(p)
    owner_ids = [p["user_id"]] if p.get("user_id") else []
    meta = await clean_loopz_meta(user, merged, old_lz, owner_ids=owner_ids, inherited_urls=existing_urls)
    upd = {"loopz": meta}
    if body.caption is not None:
        cap = body.caption.strip()[:2200]
        await srv.check_text(user, cap, where="post")
        upd["caption"] = cap
    if "music" in getattr(body, "model_fields_set", set()):
        if body.music is None:
            upd["music"] = None
            meta["sound"] = None
            meta["sound_key"] = None
        else:
            music = await srv.normalize_music_selection(body.music.model_dump(), "loopz", user)
            upd["music"] = music
            sound = await _ensure_music_sound(music)
            meta["sound"] = sound
            meta["sound_key"] = (sound or {}).get("sound_key")
    if body.loopz and "sound" in body.loopz and body.loopz.get("sound") is not None:
        sound = await resolve_loopz_sound(user, body.loopz.get("sound"), upd.get("music") or p.get("music"))
        meta["sound"] = sound
        meta["sound_key"] = (sound or {}).get("sound_key")
    if body.image is not None:
        await _owned_media(user, body.image, "video/" if (body.media_type or p.get("media_type")) == "video" else "image/")
        upd["image"] = body.image
    if body.media_type in ("video", "image"):
        upd["media_type"] = body.media_type
    if body.clips is not None:
        clips = _clean_clips(body.clips)
        for c in clips:
            await _owned_media(user, c["media_path"], "video/" if c["media_type"] == "video" else "image/")
        meta["clips"] = clips
        meta["studio"]["clips"] = clips
    await srv.db.posts.update_one({"post_id": pid}, {"$set": upd})
    full = await srv.db.posts.find_one({"post_id": pid}, {"_id": 0})
    return (await srv.hydrate_posts([full], user["user_id"]))[0]


@api.delete("/loopz/{pid}")
async def delete_loopz(pid: str, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user, owner_ok=True)
    if p["user_id"] != user["user_id"] and user.get("role") != "admin":
        raise HTTPException(403, "You can only delete your own LOOPZ")
    await srv.db.posts.update_one({"post_id": pid}, {"$set": {"deleted": True, "deleted_at": srv.now()}})
    return {"ok": True}


@api.post("/loopz/{pid}/archive")
async def archive_loopz(pid: str, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user, owner_ok=True)
    if p["user_id"] != user["user_id"]:
        raise HTTPException(403, "You can only archive your own LOOPZ")
    archived = not bool((p.get("loopz") or {}).get("archived"))
    upd = {"loopz.archived": archived}
    if archived:
        upd["loopz.pinned"] = False
    await srv.db.posts.update_one({"post_id": pid}, {"$set": upd})
    return {"ok": True, "archived": archived}


@api.post("/loopz/{pid}/pin")
async def pin_loopz(pid: str, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user, owner_ok=True)
    if p["user_id"] != user["user_id"]:
        raise HTTPException(403, "You can only pin your own LOOPZ")
    pinned = not bool((p.get("loopz") or {}).get("pinned"))
    if pinned:
        await srv.db.posts.update_many({"user_id": user["user_id"], "kind": "loopz", "loopz.pinned": True}, {"$set": {"loopz.pinned": False}})
    await srv.db.posts.update_one({"post_id": pid}, {"$set": {"loopz.pinned": pinned}})
    return {"ok": True, "pinned": pinned}


class LoopzViewIn(BaseModel):
    watch_ms: int = 0
    duration_ms: int = 0
    completed: bool = False
    replay: bool = False
    source: str = "feed"


@api.post("/loopz/{pid}/view")
async def view_loopz(pid: str, body: LoopzViewIn, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user)
    uid = user["user_id"]
    if p["user_id"] == uid:  # own views don't inflate analytics
        return {"ok": True, "counted": False}
    watch = max(0, min(int(body.watch_ms or 0), LOOPZ_MAX_MS + 5000))
    dur = max(1, min(int(body.duration_ms or 0) or 1000, LOOPZ_MAX_MS + 5000))
    if watch > dur + 3000:
        watch = dur
    replay = bool(body.replay)
    completed = bool(body.completed) or watch >= dur * 0.9
    source = re.sub(r"[^a-z_]", "", (body.source or "feed").lower())[:24] or "feed"
    await srv.db.loopz_views.insert_one({"view_id": srv.new_id("lv"), "post_id": pid, "owner_id": p["user_id"], "viewer_id": uid,
                                         "watch_ms": watch, "duration_ms": dur, "completed": completed, "replay": replay, "source": source, "created_at": srv.now()})
    first = uid not in (p.get("viewers_seen") or [])
    await srv.db.posts.update_one({"post_id": pid}, {"$addToSet": {"viewers_seen": uid}, "$inc": {"view_count": 1, "loopz_view_events": 1, "watch_total_ms": watch, "completions": 1 if completed else 0, "replay_count": 1 if replay else 0, **({"unique_viewers": 1} if first else {})}})
    return {"ok": True, "counted": True}


@api.post("/loopz/{pid}/save")
async def save_loopz(pid: str, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user)
    uid = user["user_id"]
    saved = uid in (p.get("saves") or [])
    if saved:
        await srv.db.posts.update_one({"post_id": pid}, {"$pull": {"saves": uid}})
    else:
        await srv.db.posts.update_one({"post_id": pid}, {"$addToSet": {"saves": uid}})
    full = await srv.db.posts.find_one({"post_id": pid}, {"_id": 0, "saves": 1}) or {}
    return {"ok": True, "saved": not saved, "save_count": len(full.get("saves") or [])}


class LoopzShareIn(BaseModel):
    channel: str = "link"


@api.post("/loopz/{pid}/share")
async def share_loopz(pid: str, body: LoopzShareIn, request: srv.Request, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user)
    channel = re.sub(r"[^a-z_]", "", (body.channel or "link").lower())[:20] or "link"
    await srv.db.posts.update_one({"post_id": pid}, {"$inc": {"share_count": 1}})
    await srv.db.loopz_shares.insert_one({"share_id": srv.new_id("lsh"), "post_id": pid, "user_id": user["user_id"], "channel": channel, "created_at": srv.now()})
    full = await srv.db.posts.find_one({"post_id": pid}, {"_id": 0, "share_count": 1}) or {}
    return {"ok": True, "channel": channel, "share_count": full.get("share_count", 0), "share_url": f"{srv.public_base(request)}/api/p/{pid}"}


class LoopzReactIn(BaseModel):
    emoji: str = "❤️"


@api.post("/loopz/{pid}/react")
async def react_loopz(pid: str, body: LoopzReactIn, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user)
    emoji = re.sub(r"[.$\x00-\x1f]", "", (body.emoji or "").strip())[:8]
    if emoji not in LOOPZ_REACTIONS:
        raise HTTPException(400, "Pick one of the LOOPZ reactions")
    uid = user["user_id"]
    rusers = p.get("loopz_reaction_users") or {}
    mine = uid in (rusers.get(emoji) or [])
    if mine:
        await srv.db.posts.update_one({"post_id": pid}, {"$pull": {f"loopz_reaction_users.{emoji}": uid}})
    else:
        for other in LOOPZ_REACTIONS:
            if other != emoji:
                await srv.db.posts.update_one({"post_id": pid}, {"$pull": {f"loopz_reaction_users.{other}": uid}})
        await srv.db.posts.update_one({"post_id": pid}, {"$addToSet": {f"loopz_reaction_users.{emoji}": uid}})
    full = await srv.db.posts.find_one({"post_id": pid}, {"_id": 0, "loopz_reaction_users": 1}) or {}
    rr = full.get("loopz_reaction_users") or {}
    return {"ok": True, "reactions": {k: len(v) for k, v in rr.items() if isinstance(v, list) and v}, "my_reaction": None if mine else emoji}


@api.post("/loopz/{pid}/not-interested")
async def loopz_not_interested(pid: str, user=Depends(srv.current_user)):
    await _get_loopz(pid, user)
    await srv.db.loopz_feedback.update_one({"user_id": user["user_id"], "kind": "not_interested", "post_id": pid},
                                          {"$set": {"target_id": None, "created_at": srv.now()}}, upsert=True)
    return {"ok": True}


class HideCreatorIn(BaseModel):
    user_id: str


@api.post("/loopz/hide-creator")
async def loopz_hide_creator(body: HideCreatorIn, user=Depends(srv.current_user)):
    if body.user_id == user["user_id"]:
        raise HTTPException(400, "You can't hide yourself")
    if not await srv.db.users.find_one({"user_id": body.user_id}, {"_id": 1}):
        raise HTTPException(404, "Creator not found")
    await srv.db.loopz_feedback.update_one({"user_id": user["user_id"], "kind": "hidden_creator", "target_id": body.user_id},
                                          {"$set": {"post_id": None, "created_at": srv.now()}}, upsert=True)
    return {"ok": True}


@api.get("/loopz/preferences")
async def get_loopz_preferences(user=Depends(srv.current_user)):
    return await _prefs_out(user)


@api.put("/loopz/preferences")
async def put_loopz_preferences(body: dict, user=Depends(srv.current_user)):
    upd = {}
    if isinstance(body.get("interests"), list):
        upd["interests"] = [x for x in body["interests"] if x in LOOPZ_CATEGORIES][:12]
    if isinstance(body.get("autoplay"), bool):
        upd["autoplay"] = body["autoplay"]
    if isinstance(body.get("data_saver"), bool):
        upd["data_saver"] = body["data_saver"]
    if isinstance(body.get("hidden_creators"), list):
        for uid in body["hidden_creators"][:200]:
            if isinstance(uid, str) and uid != user["user_id"]:
                await srv.db.loopz_feedback.update_one({"user_id": user["user_id"], "kind": "hidden_creator", "target_id": uid},
                                                      {"$set": {"created_at": srv.now()}}, upsert=True)
    if upd:
        await srv.db.loopz_preferences.update_one({"user_id": user["user_id"]}, {"$set": upd, "$setOnInsert": {"user_id": user["user_id"]}}, upsert=True)
    return await _prefs_out(user)


@api.post("/loopz/reset-recommendations")
async def reset_loopz_recommendations(user=Depends(srv.current_user)):
    await srv.db.loopz_feedback.delete_many({"user_id": user["user_id"]})
    await srv.db.loopz_preferences.update_one({"user_id": user["user_id"]}, {"$set": {"reset_at": srv.now()}, "$setOnInsert": {"user_id": user["user_id"], "interests": [], "autoplay": True, "data_saver": False}}, upsert=True)
    return {"ok": True, **(await _prefs_out(user))}


async def _video_stats(p: dict, events: list) -> dict:
    evs = [e for e in events if e.get("post_id") == p["post_id"]]
    n = len(evs)
    watch_total = sum(int(e.get("watch_ms") or 0) for e in evs)
    completions = sum(1 for e in evs if e.get("completed"))
    views = p.get("view_count", n)
    if not n and p.get("loopz_view_events"):
        n = p.get("loopz_view_events", 0)
        watch_total = p.get("watch_total_ms", 0)
        completions = p.get("completions", 0)
    unique = len({e.get("viewer_id") for e in evs if e.get("viewer_id")}) or p.get("unique_viewers", 0)
    rusers = p.get("loopz_reaction_users") or {}
    return {
        "views": views, "unique_viewers": unique, "event_count": n,
        "avg_watch_ms": round(watch_total / max(1, n)) if n else 0,
        "completion_rate": round((completions / max(1, n)) * 100, 1) if n else 0.0,
        "replays": p.get("replay_count", sum(1 for e in evs if e.get("replay"))),
        "likes": len(p.get("likes") or []), "reactions": sum(len(v) for v in rusers.values() if isinstance(v, list)),
        "comments": p.get("comment_count", 0), "shares": p.get("share_count", 0), "saves": len(p.get("saves") or []),
        "gift_earnings": p.get("loopz_gift_coins", 0),
    }


@api.get("/loopz/analytics")
async def loopz_analytics(uid: Optional[str] = None, user=Depends(srv.current_user)):
    target = uid or user["user_id"]
    if target != user["user_id"] and user.get("role") != "admin":
        raise HTTPException(403, "You can only see your own LOOPZ analytics")
    posts = await srv.db.posts.find({"user_id": target, "kind": "loopz", "deleted": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).limit(500).to_list(500)
    pids = [p["post_id"] for p in posts]
    events = await srv.db.loopz_views.find({"post_id": {"$in": pids}}, {"_id": 0}).sort("created_at", -1).limit(20000).to_list(20000) if pids else []
    videos = []
    rows = []
    for p in posts:
        st = await _video_stats(p, events)
        rows.append(st)
        lz = p.get("loopz") or {}
        videos.append({"post_id": p["post_id"], "thumbnail": p.get("thumbnail") or p.get("image"), "image": p.get("image"), "caption": p.get("caption", ""),
                       "created_at": srv.iso(p["created_at"]) if p.get("created_at") else None, **st})
    total_events = sum(r["event_count"] for r in rows)
    total_views = sum(r["views"] for r in rows)
    avg_watch = round(sum(r["avg_watch_ms"] * r["event_count"] for r in rows) / max(1, total_events)) if total_events else 0
    completion = round(sum(r["completion_rate"] * r["event_count"] for r in rows) / max(1, total_events), 1) if total_events else 0.0
    unique_all = len({e.get("viewer_id") for e in events if e.get("viewer_id")}) if events else sum(r["unique_viewers"] for r in rows)
    gifts = await srv.db.loopz_gifts.find({"owner_id": target}, {"_id": 0}).sort("created_at", -1).limit(200).to_list(200)
    gift_total = sum(int(g.get("coins") or 0) for g in gifts if not g.get("test"))
    totals = {
        "views": total_views, "unique_viewers": unique_all, "avg_watch_ms": avg_watch, "completion_rate": completion,
        "replays": sum(r["replays"] for r in rows), "likes": sum(r["likes"] for r in rows), "reactions": sum(r["reactions"] for r in rows),
        "comments": sum(r["comments"] for r in rows), "shares": sum(r["shares"] for r in rows), "saves": sum(r["saves"] for r in rows),
        "followers_gained": 0, "profile_visits": 0, "gift_earnings": gift_total, "videos": len(posts),
    }
    if posts:
        earliest = min(srv._aware(p["created_at"]) for p in posts if p.get("created_at"))
        totals["followers_gained"] = await srv.db.follows.count_documents({"following_id": target, "created_at": {"$gte": earliest}})
        totals["profile_visits"] = await srv.db.profile_views.count_documents({"target": target, "at": {"$gte": earliest}})
    # Audience retention: share of view events that reached each quarter of the video.
    retention = []
    if events:
        for pct in (0, 25, 50, 75, 100):
            if pct == 0:
                rate = 100.0 if events else 0.0
            else:
                reached = 0
                for e in events:
                    dur = max(1, int(e.get("duration_ms") or 1))
                    progress = (int(e.get("watch_ms") or 0) / dur) * 100
                    if progress >= pct or (pct == 100 and e.get("completed")):
                        reached += 1
                rate = round(reached / len(events) * 100, 1)
            retention.append({"bucket": f"{pct}%", "rate": rate})
    else:
        retention = [{"bucket": f"{pct}%", "rate": 0.0} for pct in (0, 25, 50, 75, 100)]
    src_counts = {}
    for e in events:
        src_counts[e.get("source") or "feed"] = src_counts.get(e.get("source") or "feed", 0) + 1
    traffic = [{"source": k, "views": v} for k, v in sorted(src_counts.items(), key=lambda kv: -kv[1])][:12] or [{"source": "feed", "views": 0}]
    tx = [{"id": g.get("id"), "post_id": g.get("post_id"), "sender_id": g.get("sender_id"), "sender_name": g.get("sender_name"), "gift_id": g.get("gift_id"),
           "coins": g.get("coins", 0), "note": g.get("note"), "created_at": srv.iso(g["created_at"]) if g.get("created_at") else None} for g in gifts]
    return {"totals": totals, "retention": retention, "traffic_sources": traffic, "videos": videos, "transactions": tx,
            "platform_fee_pct": 10, "net_gift_estimate": round(gift_total * 0.9), "currency": "diamonds",
            "compliance_note": "Gifts are for eligible adult creators. Cash-out fees and payment rules apply; self-gifting, duplicate events and artificial engagement are blocked."}


async def _sound_usage(key: str) -> int:
    return await srv.db.posts.count_documents({"kind": "loopz", "deleted": {"$ne": True}, "auto_hidden": {"$ne": True}, "loopz.sound_key": key})


@api.get("/loopz/sounds")
async def list_loopz_sounds(q: str = "", genre: str = "", mood: str = "", favorites: bool = False, user=Depends(srv.current_user)):
    docs = [dict(s) for s in LOOPZ_BUILTIN_SOUNDS]
    async for d in srv.db.loopz_sounds.find({}, {"_id": 0}).sort("created_at", -1).limit(200):
        docs.append(d)
    favs = set(await srv.db.loopz_sound_favorites.distinct("sound_key", {"user_id": user["user_id"]}))
    ql, gl, ml = q.strip().lower(), genre.strip().lower(), mood.strip().lower()
    region = user.get("region") or user.get("country")
    out = []
    seen = set()
    for d in docs:
        key = d.get("sound_key")
        if not key or key in seen:
            continue
        seen.add(key)
        if region and region in (d.get("blocked_regions") or []):
            continue
        if ql and ql not in f"{key} {d.get('title', '')} {d.get('artist', '')} {d.get('genre', '')} {d.get('mood', '')}".lower():
            continue
        if gl and gl not in ("all", "any") and gl not in (d.get("genre") or "").lower():
            continue
        if ml and ml not in ("all", "any") and ml not in (d.get("mood") or "").lower():
            continue
        if favorites and key not in favs:
            continue
        row = _sound_out(d, favs)
        row["usage_count"] = await _sound_usage(key)
        out.append(row)
    out.sort(key=lambda x: (-int(bool(x.get("favorited"))), -int(x.get("usage_count") or 0), 0 if x.get("original") else 1))
    return {"sounds": out[:120]}


class OriginalSoundIn(BaseModel):
    path: str
    title: str = "Original sound"
    artist: Optional[str] = None
    genre: str = ""
    mood: str = ""
    duration: float = 10
    allow_reuse: bool = True
    cover: Optional[str] = None


@api.post("/loopz/sounds/original")
async def add_original_sound(body: OriginalSoundIn, user=Depends(srv.current_user)):
    path = await _owned_media(user, body.path, "audio/")
    await srv.check_text(user, body.title, body.artist or "", where="music")
    if body.cover:
        await _owned_media(user, body.cover, "image/")
    doc = await _register_sound(user, {"path": path, "title": body.title.strip()[:80] or "Original sound", "artist": (body.artist or user.get("username") or user.get("name") or "Creator").strip(),
                                    "genre": body.genre, "mood": body.mood, "duration": body.duration, "cover": body.cover, "reuse_allowed": body.allow_reuse})
    return {"ok": True, "sound": _sound_out(doc)}


@api.post("/loopz/sounds/{sound_key}/favorite")
async def favorite_loopz_sound(sound_key: str, user=Depends(srv.current_user)):
    if not await _sound_doc(sound_key):
        raise HTTPException(404, "Sound not found")
    q = {"user_id": user["user_id"], "sound_key": sound_key}
    if await srv.db.loopz_sound_favorites.find_one(q, {"_id": 1}):
        await srv.db.loopz_sound_favorites.delete_one(q)
        return {"ok": True, "favorited": False}
    await srv.db.loopz_sound_favorites.insert_one({**q, "created_at": srv.now()})
    return {"ok": True, "favorited": True}


@api.get("/loopz/sounds/{sound_key}/videos")
async def loopz_sound_videos(sound_key: str, user=Depends(srv.current_user)):
    doc = await _sound_doc(sound_key)
    if not doc:
        raise HTTPException(404, "Sound not found")
    rows = await srv.db.posts.find({"kind": "loopz", "deleted": {"$ne": True}, "auto_hidden": {"$ne": True}, "loopz.sound_key": sound_key}, {"_id": 0}).sort("created_at", -1).limit(80).to_list(80)
    visible = [p for p in rows if await srv.loopz_can_view(user, p)]
    favs = set(await srv.db.loopz_sound_favorites.distinct("sound_key", {"user_id": user["user_id"]}))
    sd = _sound_out(doc, favs)
    sd["usage_count"] = await _sound_usage(sound_key)
    return {"sound": sd, "items": await srv.hydrate_posts(visible[:60], user["user_id"])}


class SoundReportIn(BaseModel):
    reason: str = "copyright"
    note: str = ""


@api.post("/loopz/sounds/{sound_key}/report")
@api.post("/loopz/sounds/{sound_key}/copyright")
async def report_loopz_sound(sound_key: str, body: SoundReportIn, user=Depends(srv.current_user)):
    doc = await _sound_doc(sound_key)
    if not doc:
        raise HTTPException(404, "Sound not found")
    reason = body.reason if body.reason in srv.REPORT_REASONS else "copyright"
    q = {"kind": "loopz_sound", "target_id": sound_key, "reporter_id": user["user_id"], "status": "open"}
    if await srv.db.reports.find_one(q, {"_id": 1}):
        return {"ok": True, "already": True}
    await srv.db.reports.insert_one({**q, "id": srv.new_id("rep"), "reason": reason, "note": (body.note or "").strip()[:300],
                                     "owner_id": doc.get("owner_id"), "text": f"Sound: {doc.get('title')} — {doc.get('artist')}",
                                     "image": doc.get("cover"), "sound_key": sound_key, "created_at": srv.now()})
    return {"ok": True}


class LoopzGiftIn(BaseModel):
    gift_id: str
    event_id: str = Field(..., min_length=8, max_length=64)
    note: Optional[str] = Field(None, max_length=60)


@api.post("/loopz/{pid}/gift")
async def gift_loopz(pid: str, body: LoopzGiftIn, user=Depends(srv.adult_user)):
    p = await _get_loopz(pid, user)
    owner_id = p["user_id"]
    uid = user["user_id"]
    if owner_id == uid:
        raise HTTPException(400, "You can't gift your own LOOPZ")
    if user.get("suspended"):
        raise HTTPException(403, "Account suspended")
    if (p.get("loopz") or {}).get("permissions", {}).get("gifts", True) is False:
        raise HTTPException(403, "The creator turned off gifts for this LOOPZ")
    owner = await srv.db.users.find_one({"user_id": owner_id}, {"_id": 0, "user_id": 1, "is_minor": 1, "is_suspended": 1, "suspended": 1})
    if not owner or owner.get("is_minor") or owner.get("suspended"):
        raise HTTPException(403, "Gifts aren't available for this account")
    gift = await srv.find_gift(body.gift_id)
    if not gift:
        raise HTTPException(400, "Unknown gift")
    srv.ai_limit(f"loopzgift:{uid}", 120, "Slow down! Too many gifts this hour.")
    note = (body.note or "").strip()[:60] or None
    await srv.check_text(user, note, where="gift_note")
    claim_id = f"{uid}:{body.event_id}"
    ev = {"id": srv.new_id("lg"), "post_id": pid, "owner_id": owner_id, "sender_id": uid, "sender_name": user.get("username") or user["name"],
          "sender_avatar": user.get("avatar"), "eid": body.event_id, "note": note, "gift_id": gift["id"], "coins": gift["coins"], "created_at": srv.now()}
    try:  # atomic idempotency claim: a retried or duplicated event never pays twice
        await srv.db.loopz_gift_claims.insert_one({"_id": claim_id, "created_at": srv.now()})
    except srv.DuplicateKeyError:
        bal = await srv.db.users.find_one({"user_id": uid}, {"_id": 0, "coins": 1}) or {}
        return {"ok": True, "duplicate": True, "balance": bal.get("coins", 0)}
    try:
        await srv.db.loopz_gifts.insert_one(dict(ev))
        await srv.ensure_wallet(uid)
        r = await srv.db.users.update_one({"user_id": uid, "coins": {"$gte": gift["coins"]}}, {"$inc": {"coins": -gift["coins"], "gifted_total": gift["coins"]}})
        if not r.modified_count:
            await srv.db.loopz_gifts.delete_one({"id": ev["id"]})
            await srv.db.loopz_gift_claims.delete_one({"_id": claim_id})
            raise HTTPException(402, "Not enough coins")
        await srv.ensure_wallet(owner_id)
        await srv.db.users.update_one({"user_id": owner_id}, {"$inc": {"diamonds_earned": gift["coins"], "diamonds_balance": gift["coins"]}})
        await srv.ledger(uid, "gift_sent", -gift["coins"], ev["id"], {"gift_id": gift["id"], "loopz_id": pid})
        await srv.ledger(owner_id, "gift_received", gift["coins"], ev["id"], {"gift_id": gift["id"], "loopz_id": pid, "from": uid})
        await srv.db.posts.update_one({"post_id": pid}, {"$inc": {"loopz_gift_coins": gift["coins"], "loopz_gift_count": 1}})
        await srv.db.live_alerts.insert_one({"alert_id": srv.new_id("la"), "kind": "loopz_gift", "user_id": owner_id, "host_id": uid, "stream_id": None,
                                             "post_id": pid, "title": f"🎁 @{ev['sender_name']} sent you {gift.get('name', 'a gift')} on your LOOPZ" + (f": “{note}”" if note else ""), "created_at": srv.now()})
    except HTTPException:
        raise
    except BaseException:
        await srv.db.loopz_gift_claims.delete_one({"_id": claim_id})
        raise
    bal = await srv.db.users.find_one({"user_id": uid}, {"_id": 0, "coins": 1}) or {}
    return {"ok": True, "id": ev["id"], "gift_id": gift["id"], "coins": gift["coins"], "balance": bal.get("coins", 0)}


class LiveConnectIn(BaseModel):
    stream_id: str


@api.post("/loopz/{pid}/live-connect")
async def loopz_live_connect(pid: str, body: LiveConnectIn, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user, owner_ok=True)
    if p["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the creator can connect a live to this LOOPZ")
    st = await srv.db.streams.find_one({"stream_id": body.stream_id, "user_id": user["user_id"]}, {"_id": 0})
    if not st:
        raise HTTPException(404, "Live not found")
    live = {"stream_id": st["stream_id"], "title": st.get("title", ""), "is_live": bool(st.get("is_live")), "host_id": user["user_id"],
            "scheduled_at": srv.iso(st["scheduled_at"]) if st.get("scheduled_at") else None}
    await srv.db.posts.update_one({"post_id": pid}, {"$set": {"loopz.live_connect": live}})
    full = await srv.db.posts.find_one({"post_id": pid}, {"_id": 0})
    return (await srv.hydrate_posts([full], user["user_id"]))[0]


class LoopzModerateIn(BaseModel):
    action: str
    reason: str = ""


@api.post("/loopz/{pid}/moderate")
async def moderate_loopz(pid: str, body: LoopzModerateIn, user=Depends(srv.current_user)):
    p = await srv.db.posts.find_one({"post_id": pid, "kind": "loopz"}, {"_id": 0})
    if not p:
        raise HTTPException(404, "LOOPZ not found")
    owner = await srv.db.users.find_one({"user_id": p["user_id"]}, {"_id": 0, "security_ids": 1}) or {}
    is_admin = user.get("role") == "admin"
    is_rif = user["user_id"] in (owner.get("security_ids") or [])
    if not (is_admin or is_rif):
        raise HTTPException(403, "Only authorized RΞFs and administrators can moderate LOOPZ")
    if body.action not in ("hide", "restore", "remove"):
        raise HTTPException(400, "Pick hide, restore or remove")
    upd = {}
    if body.action == "hide":
        upd = {"auto_hidden": True, "hidden_at": srv.now()}
    elif body.action == "restore":
        upd = {"auto_hidden": False, "review_requested": False}
    else:
        upd = {"deleted": True, "deleted_at": srv.now()}
    await srv.db.posts.update_one({"post_id": pid}, {"$set": upd})
    await srv.db.moderation_events.insert_one({"event_id": srv.new_id("me"), "type": "loopz_moderation", "post_id": pid, "actor_id": user["user_id"],
                                               "owner_id": p["user_id"], "action": body.action, "reason": (body.reason or "")[:300], "role": "admin" if is_admin else "rif", "created_at": srv.now()})
    return {"ok": True, "action": body.action}


@api.get("/loopz/drafts")
async def list_loopz_drafts(user=Depends(srv.current_user)):
    rows = await srv.db.loopz_drafts.find({"user_id": user["user_id"]}, {"_id": 0}).sort("updated_at", -1).limit(50).to_list(50)
    return {"items": [{**r, "updated_at": srv.iso(r["updated_at"]) if r.get("updated_at") else None} for r in rows]}


@api.post("/loopz/drafts")
async def save_loopz_draft(body: dict, user=Depends(srv.current_user)):
    did = str(body.get("id") or "")[:60]
    if not did:
        did = srv.new_id("lzd")
    existing = await srv.db.loopz_drafts.find_one({"id": did, "user_id": user["user_id"]}, {"_id": 1})
    if existing:
        await srv.db.loopz_drafts.update_one({"id": did, "user_id": user["user_id"]}, {"$set": {"caption": str(body.get("caption") or "")[:2200], "category": str(body.get("category") or "lifestyle")[:20], "data": body.get("data") if isinstance(body.get("data"), dict) else {}, "updated_at": srv.now()}})
    else:
        await srv.db.loopz_drafts.insert_one({"id": did, "user_id": user["user_id"], "caption": str(body.get("caption") or "")[:2200], "category": str(body.get("category") or "lifestyle")[:20], "data": body.get("data") if isinstance(body.get("data"), dict) else {}, "created_at": srv.now(), "updated_at": srv.now()})
    doc = await srv.db.loopz_drafts.find_one({"id": did, "user_id": user["user_id"]}, {"_id": 0})
    return {**doc, "updated_at": srv.iso(doc["updated_at"])}


@api.delete("/loopz/drafts/{did}")
async def delete_loopz_draft(did: str, user=Depends(srv.current_user)):
    await srv.db.loopz_drafts.delete_one({"id": did, "user_id": user["user_id"]})
    return {"ok": True}


async def _source_loopz(pid: str, user: dict) -> dict:
    p = await _get_loopz(pid, user)
    return p


@api.post("/loopz/{pid}/remix")
async def remix_loopz(pid: str, body: LoopzIn, user=Depends(srv.current_user)):
    src = await _source_loopz(pid, user)
    lz = src.get("loopz") or {}
    if lz.get("permissions", {}).get("remix", True) is False:
        raise HTTPException(403, "The creator hasn't allowed remixes of this LOOPZ")
    layout = str(body.loopz.get("layout") or (body.loopz.get("remix_of") or {}).get("layout") or body.loopz.get("remix_layout") or "side_by_side")
    if layout not in ("side_by_side", "top_bottom", "green_screen", "picture_in_picture", "pip"):
        raise HTTPException(400, "Pick a remix layout")
    author = await srv.db.users.find_one({"user_id": src["user_id"]}, {"_id": 0, "user_id": 1, "username": 1, "name": 1, "avatar": 1})
    src_credit = {"post_id": pid, "author_id": src["user_id"], "username": (author or {}).get("username") or "creator", "layout": layout}
    contributors = []
    if author:
        contributors.append(srv.public_user(author))
    me_brief = srv.public_user(user)
    contributors.append(me_brief)
    return await _create_loopz_core(user, body, {"mode": "remix", "remix_of": src_credit, "layout": layout, "contributors": contributors,
                                                 "studio": {**(body.loopz.get("studio") or {}), "layout": layout}}, mode="remix")


@api.post("/loopz/{pid}/continue")
async def continue_loopz(pid: str, body: LoopzIn, user=Depends(srv.current_user)):
    src = await _source_loopz(pid, user)
    lz = src.get("loopz") or {}
    if lz.get("permissions", {}).get("continue", True) is False:
        raise HTTPException(403, "The creator hasn't allowed this LOOPZ to be continued")
    cont = body.loopz.get("continue_of") if isinstance(body.loopz.get("continue_of"), dict) else {}
    from_sec = _clamp(body.loopz.get("from_sec", cont.get("from_sec")), 0, 3600, 0)
    to_sec = _clamp(body.loopz.get("to_sec", cont.get("to_sec")), 0, 3600, from_sec + 6)
    if to_sec <= from_sec:
        raise HTTPException(400, "Pick an authorized portion with an end after the start")
    if to_sec - from_sec > 60:
        raise HTTPException(400, "You can continue at most 60 seconds of another creator's LOOPZ")
    author = await srv.db.users.find_one({"user_id": src["user_id"]}, {"_id": 0, "user_id": 1, "username": 1, "name": 1, "avatar": 1})
    credit = {"post_id": pid, "author_id": src["user_id"], "username": (author or {}).get("username") or "creator", "from_sec": from_sec, "to_sec": to_sec}
    contributors = [srv.public_user(author), srv.public_user(user)] if author else [srv.public_user(user)]
    return await _create_loopz_core(user, body, {"mode": "continue", "continue_of": credit, "contributors": contributors}, mode="continue")


@api.post("/loopz/{pid}/vibe-back")
async def vibe_back(pid: str, body: LoopzIn, user=Depends(srv.current_user)):
    src = await _source_loopz(pid, user)
    comment_id = body.comment_id or body.loopz.get("comment_id")
    reply = {"post_id": pid, "comment_id": None, "author_id": src["user_id"], "username": ""}
    if comment_id:
        c = await srv.db.comments.find_one({"comment_id": comment_id, "post_id": pid}, {"_id": 0})
        if not c:
            raise HTTPException(404, "That comment is gone")
        cu = await srv.db.users.find_one({"user_id": c["user_id"]}, {"_id": 0, "user_id": 1, "username": 1, "name": 1})
        reply = {"post_id": pid, "comment_id": comment_id, "author_id": c["user_id"], "username": (cu or {}).get("username") or "", "comment_text": (c.get("text") or "")[:200]}
    src_author = await srv.db.users.find_one({"user_id": src["user_id"]}, {"_id": 0, "user_id": 1})
    contributors = [srv.public_user(u) for u in (src_author, user) if u]
    extra = {"mode": "vibe_back", "reply_to": reply, "vibe_back": True, "contributors": contributors}
    if comment_id:
        extra["comment_id"] = comment_id
    return await _create_loopz_core(user, body, extra, mode="vibe_back")


def _chain_out(c: dict) -> dict:
    return {"chain_id": c["chain_id"], "owner_id": c["owner_id"], "post_id": c.get("post_id"), "title": c.get("title", "Loop Chain"),
            "open": bool(c.get("open", True)), "contributors": c.get("contributors") or [], "invited": c.get("invited") or [],
            "created_at": srv.iso(c["created_at"]) if c.get("created_at") else None}


async def _chain_doc(cid: str) -> dict:
    c = await srv.db.loopz_chains.find_one({"chain_id": cid}, {"_id": 0})
    if not c:
        raise HTTPException(404, "Loop Chain not found")
    return c


class ChainIn(BaseModel):
    title: str = "Loop Chain"
    invited: List[str] = Field(default_factory=list)


@api.post("/loopz/{pid}/chain")
async def start_chain(pid: str, body: ChainIn, user=Depends(srv.current_user)):
    src = await _get_loopz(pid, user, owner_ok=True)
    if src["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the creator can start a Loop Chain on this LOOPZ")
    title = (body.title or "Loop Chain").strip()[:60] or "Loop Chain"
    await srv.check_text(user, title, where="post")
    invited = [u for u in await _resolve_users(body.invited) if u["user_id"] != user["user_id"]]
    cid = srv.new_id("chain")
    c = {"chain_id": cid, "owner_id": user["user_id"], "post_id": pid, "title": title, "open": True,
         "contributors": [srv.public_user(user)], "invited": [u["user_id"] for u in invited], "created_at": srv.now()}
    await srv.db.loopz_chains.insert_one(dict(c))
    await srv.db.posts.update_one({"post_id": pid}, {"$set": {"loopz.chain": {"chain_id": cid, "owner_id": user["user_id"], "title": title, "open": True, "contributors": c["contributors"]}}})
    for u in invited:
        srv.bg(srv.notify(u["user_id"], "loopz_chain", user, post_id=pid, text=f"@{user.get('username') or user.get('name')} invited you to the Loop Chain “{title}”"))
    return {"ok": True, "chain": _chain_out(c)}


@api.get("/loopz/chains")
async def list_chains(user=Depends(srv.current_user)):
    uid = user["user_id"]
    rows = await srv.db.loopz_chains.find({"$or": [{"owner_id": uid}, {"invited": uid}, {"contributors.user_id": uid}]}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    return {"items": [_chain_out(c) for c in rows]}


@api.get("/loopz/chains/{cid}")
async def get_chain(cid: str, user=Depends(srv.current_user)):
    c = await _chain_doc(cid)
    if user["user_id"] not in (c.get("contributors") or []) and user["user_id"] not in (c.get("invited") or []) and c["owner_id"] != user["user_id"] and user.get("role") != "admin":
        c_user_ids = {x.get("user_id") for x in c.get("contributors") or []}
        if user["user_id"] not in c_user_ids:
            raise HTTPException(403, "This Loop Chain is private")
    posts = await srv.db.posts.find({"kind": "loopz", "deleted": {"$ne": True}, "auto_hidden": {"$ne": True}, "loopz.chain.chain_id": cid}, {"_id": 0}).sort("created_at", 1).to_list(100)
    return {"chain": _chain_out(c), "posts": await srv.hydrate_posts(posts, user["user_id"])}


@api.post("/loopz/chains/{cid}/join")
async def join_chain(cid: str, body: LoopzIn, user=Depends(srv.current_user)):
    c = await _chain_doc(cid)
    uid = user["user_id"]
    if not c.get("open", True) and uid not in (c.get("invited") or []) and uid != c["owner_id"]:
        raise HTTPException(403, "This Loop Chain is invite-only")
    if any(x.get("user_id") == uid for x in c.get("contributors") or []):
        raise HTTPException(409, "You already contributed to this Loop Chain")
    me_brief = srv.public_user(user)
    contribs = (c.get("contributors") or []) + [me_brief]
    extra = {"mode": "chain", "chain": {"chain_id": cid, "owner_id": c["owner_id"], "title": c.get("title"), "open": c.get("open", True), "contributors": contribs},
             "contributors": contribs}
    post = await _create_loopz_core(user, body, extra, mode="chain")
    await srv.db.loopz_chains.update_one({"chain_id": cid}, {"$addToSet": {"contributors": me_brief}, "$pull": {"invited": uid}})
    if c["owner_id"] != uid:
        owner = await srv.db.users.find_one({"user_id": c["owner_id"]}, {"_id": 0})
        if owner:
            srv.bg(srv.notify(c["owner_id"], "loopz_chain_join", user, post_id=post["post_id"], text=f"@{user.get('username') or user.get('name')} joined your Loop Chain “{c.get('title', 'Loop Chain')}”"))
    return post


class ChainManageIn(BaseModel):
    open: Optional[bool] = None
    invited: Optional[List[str]] = None
    remove_user_id: Optional[str] = None


@api.post("/loopz/chains/{cid}/manage")
async def manage_chain(cid: str, body: ChainManageIn, user=Depends(srv.current_user)):
    c = await _chain_doc(cid)
    if c["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Only the owner can manage this Loop Chain")
    upd = {}
    if isinstance(body.open, bool):
        upd["open"] = body.open
    if body.invited is not None:
        users = [u for u in await _resolve_users(body.invited) if u["user_id"] not in {x.get("user_id") for x in c.get("contributors") or []}]
        upd["invited"] = [u["user_id"] for u in users]
        for u in users:
            srv.bg(srv.notify(u["user_id"], "loopz_chain", user, post_id=c.get("post_id"), text=f"@{user.get('username') or user.get('name')} invited you to the Loop Chain “{c.get('title', 'Loop Chain')}”"))
    if body.remove_user_id:
        if body.remove_user_id == c["owner_id"]:
            raise HTTPException(400, "The owner can't be removed")
        await srv.db.loopz_chains.update_one({"chain_id": cid}, {"$pull": {"contributors": {"user_id": body.remove_user_id}, "invited": body.remove_user_id}})
        await srv.db.posts.update_many({"loopz.chain.chain_id": cid}, {"$pull": {"loopz.chain.contributors": {"user_id": body.remove_user_id}, "loopz.contributors": {"user_id": body.remove_user_id}}})
        srv.bg(srv.notify(body.remove_user_id, "loopz_chain_removed", user, post_id=c.get("post_id"), text=f"Your contribution to the Loop Chain “{c.get('title', 'Loop Chain')}” was removed by its owner"))
    if upd:
        await srv.db.loopz_chains.update_one({"chain_id": cid}, {"$set": {**upd, "updated_at": srv.now()}})
        if "open" in upd:
            await srv.db.posts.update_one({"post_id": c.get("post_id")}, {"$set": {"loopz.chain.open": upd["open"]}})
    return {"ok": True, "chain": _chain_out(await _chain_doc(cid))}


def _together_out(t: dict) -> dict:
    return {"id": t["id"], "owner_id": t["owner_id"], "title": t.get("title", "Loop Together"), "invited": t.get("invited") or [],
            "participants": t.get("participants") or [], "clips": t.get("clips") or [], "status": t.get("status", "open"),
            "created_at": srv.iso(t["created_at"]) if t.get("created_at") else None}


async def _together_doc(tid: str) -> dict:
    t = await srv.db.loopz_together.find_one({"id": tid}, {"_id": 0})
    if not t:
        raise HTTPException(404, "Loop Together invite not found")
    return t


class TogetherIn(BaseModel):
    title: str = "Loop Together"
    invited: List[str] = Field(default_factory=list)


@api.post("/loopz/together")
async def start_together(body: TogetherIn, user=Depends(srv.current_user)):
    title = (body.title or "Loop Together").strip()[:60] or "Loop Together"
    await srv.check_text(user, title, where="post")
    invited = [u for u in await _resolve_users(body.invited) if u["user_id"] != user["user_id"]]
    tid = srv.new_id("tog")
    t = {"id": tid, "owner_id": user["user_id"], "title": title, "invited": [u["user_id"] for u in invited],
         "participants": [srv.public_user(user)], "clips": [], "status": "open", "created_at": srv.now()}
    await srv.db.loopz_together.insert_one(dict(t))
    for u in invited:
        await srv.db.live_alerts.insert_one({"alert_id": srv.new_id("la"), "kind": "loopz_together", "user_id": u["user_id"], "host_id": user["user_id"], "stream_id": None,
                                           "title": f"@{user.get('username') or user.get('name')} invited you to Loop Together “{title}”", "created_at": srv.now()})
    return {"ok": True, "together": _together_out(t)}


@api.get("/loopz/together")
async def list_together(user=Depends(srv.current_user)):
    uid = user["user_id"]
    rows = await srv.db.loopz_together.find({"$or": [{"owner_id": uid}, {"invited": uid}, {"participants.user_id": uid}]}, {"_id": 0}).sort("created_at", -1).limit(100).to_list(100)
    return {"items": [_together_out(t) for t in rows]}


@api.get("/loopz/together/{tid}")
async def get_together(tid: str, user=Depends(srv.current_user)):
    t = await _together_doc(tid)
    uid = user["user_id"]
    if uid not in (t.get("invited") or []) and t["owner_id"] != uid and not any(p.get("user_id") == uid for p in t.get("participants") or []) and user.get("role") != "admin":
        raise HTTPException(403, "This Loop Together is private")
    return {"together": _together_out(t)}


class TogetherClipIn(BaseModel):
    image: str = ""
    media_path: Optional[str] = None
    media_type: str = "video"
    duration_ms: int = 6000


@api.post("/loopz/together/{tid}/clip")
async def add_together_clip(tid: str, body: TogetherClipIn, user=Depends(srv.current_user)):
    t = await _together_doc(tid)
    uid = user["user_id"]
    if uid not in (t.get("invited") or []) and t["owner_id"] != uid and not any(p.get("user_id") == uid for p in t.get("participants") or []):
        raise HTTPException(403, "You're not invited to this Loop Together")
    if t.get("status") == "published":
        raise HTTPException(409, "This Loop Together was already published")
    path = (body.image or body.media_path or "").strip()
    if not path:
        raise HTTPException(400, "Record or upload a clip first")
    mtype = "video" if body.media_type == "video" else "image"
    await _owned_media(user, path, "video/" if mtype == "video" else "image/")
    clip = {"user_id": uid, "username": user.get("username") or user.get("name") or "creator", "name": user.get("name") or "", "avatar": user.get("avatar"),
            "media_path": path, "media_type": mtype, "duration_ms": int(_clamp(body.duration_ms, 200, LOOPZ_MAX_MS, 6000)), "at": srv.iso(srv.now())}
    me_brief = srv.public_user(user)
    await srv.db.loopz_together.update_one({"id": tid}, {"$push": {"clips": clip}, "$addToSet": {"participants": me_brief}})
    if uid != t["owner_id"]:
        await srv.db.live_alerts.insert_one({"alert_id": srv.new_id("la"), "kind": "loopz_together_clip", "user_id": t["owner_id"], "host_id": uid, "stream_id": None,
                                           "title": f"@{user.get('username') or user.get('name')} added their clip to Loop Together “{t.get('title', '')}”", "created_at": srv.now()})
    return {"ok": True, "together": _together_out(await _together_doc(tid))}


@api.post("/loopz/together/{tid}/publish")
async def publish_together(tid: str, body: LoopzIn, user=Depends(srv.current_user)):
    t = await _together_doc(tid)
    if t["owner_id"] != user["user_id"]:
        raise HTTPException(403, "Only the owner can publish this Loop Together")
    clips = [c for c in (t.get("clips") or []) if c.get("media_path")]
    if not clips and not (body.image or body.media_path or body.clips):
        raise HTTPException(400, "Add at least one clip first")
    if clips and not body.clips:
        body.clips = [{"media_path": c["media_path"], "media_type": c.get("media_type", "video"), "duration_ms": c.get("duration_ms", 6000)} for c in clips]
    if not body.image and not body.media_path:
        body.image = clips[0]["media_path"]
        body.media_type = clips[0].get("media_type", "video")
    extra = {"mode": "together", "together": {"id": tid, "title": t.get("title"), "clips": [{"user_id": c["user_id"], "username": c.get("username"), "media_path": c["media_path"]} for c in clips], "invited": t.get("invited") or []},
             "contributors": t.get("participants") or []}
    trusted = []
    for c in clips:
        rec = await srv.db.files.find_one({"storage_path": c["media_path"], "owner_id": c.get("user_id"), "is_deleted": {"$ne": True}}, {"_id": 1})
        if rec:
            trusted.append(c["media_path"])
    post = await _create_loopz_core(user, body, extra, mode="together", trusted_paths=trusted)
    await srv.db.loopz_together.update_one({"id": tid}, {"$set": {"status": "published", "post_id": post["post_id"], "published_at": srv.now()}})
    return post


# ============================ VlBΞ ScreenCast ============================
SC_LAYOUTS = ("full", "pip", "split", "guest_grid", "spotlight", "smart")
SC_DEFAULT_SETTINGS = {"layout": "smart", "audio": True, "keep_camera": True, "microphone": True}


def _sc_raw(s: dict) -> dict:
    raw = s.get("screencast") or {}
    return {
        "layout": raw.get("layout") if raw.get("layout") in SC_LAYOUTS else "smart",
        "spotlight": raw.get("spotlight"),
        "shares": {k: dict(v) for k, v in (raw.get("shares") or {}).items() if isinstance(v, dict)},
        "requests": list(raw.get("requests") or []),
        "approved": list(raw.get("approved") or []),
        "settings": {**SC_DEFAULT_SETTINGS, **(raw.get("settings") or {})},
    }


async def screencast_out(s: dict, user: Optional[dict] = None) -> dict:
    raw = _sc_raw(s)
    shares_raw = raw["shares"]
    active_uids = [uid for uid, sh in shares_raw.items() if sh.get("active")]
    req_uids = [uid for uid in raw["requests"] if uid not in active_uids]
    uids = list(set(active_uids) | set(req_uids) | set(raw["approved"]))
    users = {u["user_id"]: srv.public_user(u) async for u in srv.db.users.find({"user_id": {"$in": uids}}, {"_id": 0})} if uids else {}
    shares = []
    for uid in active_uids:
        sh = shares_raw[uid]
        pub = users.get(uid) or {"user_id": uid, "username": uid, "name": "Guest", "avatar": None}
        shares.append({**pub, "user_id": uid, "active": True, "audio": bool(sh.get("audio", True)), "keep_camera": bool(sh.get("keep_camera", True)),
                       "microphone": bool(sh.get("microphone", True)), "resolution": sh.get("resolution", "1080p"), "fps": int(sh.get("fps", 30)),
                       "layout": sh.get("layout"), "is_host": uid == s["user_id"], "at": srv.iso(sh["started_at"]) if sh.get("started_at") else None})
    requests = []
    for uid in req_uids:
        pub = users.get(uid) or {"user_id": uid, "username": uid, "name": "Guest", "avatar": None}
        requests.append({**pub, "user_id": uid})
    return {"active": bool(shares), "layout": raw["layout"], "spotlight": raw["spotlight"], "shares": shares, "requests": requests,
            "approved": raw["approved"], "settings": raw["settings"], "consent_required": True}


async def _sc_live_stream(sid: str) -> dict:
    s = await srv.db.streams.find_one({"stream_id": sid, "is_live": True}, {"_id": 0})
    if not s:
        raise HTTPException(404, "Live stream not found")
    return s


async def _sc_save(sid: str, raw: dict) -> dict:
    await srv.db.streams.update_one({"stream_id": sid}, {"$set": {"screencast": raw}})
    fresh = await srv.db.streams.find_one({"stream_id": sid}, {"_id": 0}) or {}
    return await screencast_out(fresh)


async def _sc_notify(uid: str, host_id: str, sid: str, kind: str, title: str):
    await srv.db.live_alerts.insert_one({"alert_id": srv.new_id("la"), "kind": kind, "user_id": uid, "host_id": host_id, "stream_id": sid,
                                         "title": title[:160], "created_at": srv.now()})


async def _sc_is_mod(s: dict, user: dict) -> bool:
    return user.get("role") == "admin" or await srv.is_stream_security(s["user_id"], user)


class SCStartIn(BaseModel):
    consent: bool = False
    audio: Optional[bool] = None
    keep_camera: Optional[bool] = None
    microphone: Optional[bool] = None
    layout: Optional[str] = None
    resolution: str = "1080p"
    fps: int = 30


class SCUserIn(BaseModel):
    user_id: str


class SCStopIn(BaseModel):
    user_id: Optional[str] = None


class SCSettingsIn(BaseModel):
    layout: Optional[str] = None
    spotlight: Optional[str] = None
    audio: Optional[bool] = None
    keep_camera: Optional[bool] = None
    microphone: Optional[bool] = None


class SCTerminateIn(BaseModel):
    user_id: str
    reason: str = ""


@api.post("/streams/{sid}/screencast/start")
async def screencast_start(sid: str, body: SCStartIn, user=Depends(srv.current_user)):
    if body.consent is not True:
        raise HTTPException(400, "Explicit consent is required before screen capture starts")
    s = await _sc_live_stream(sid)
    uid = user["user_id"]
    role = await srv.stream_role(s, user)
    if role not in ("host", "guest"):
        raise HTTPException(403, "Only the host or an approved guest can start ScreenCast")
    raw = _sc_raw(s)
    if role == "guest" and uid not in raw["approved"]:
        raise HTTPException(403, "Ask the host for ScreenCast permission first")
    layout = body.layout if body.layout in SC_LAYOUTS else None
    if body.layout and not layout and role == "host":
        raise HTTPException(400, "Pick a valid ScreenCast layout")
    if role == "host":
        if layout:
            raw["layout"] = layout
            raw["settings"]["layout"] = layout
        if body.audio is not None:
            raw["settings"]["audio"] = bool(body.audio)
        if body.keep_camera is not None:
            raw["settings"]["keep_camera"] = bool(body.keep_camera)
        if body.microphone is not None:
            raw["settings"]["microphone"] = bool(body.microphone)
        if body.resolution:
            raw["settings"]["resolution"] = str(body.resolution)[:20]
        raw["settings"]["fps"] = int(_clamp(body.fps, 15, 60, 30))
    share = dict(raw["shares"].get(uid) or {})
    share.update({"active": True, "audio": bool(body.audio if body.audio is not None else raw["settings"]["audio"]),
                  "keep_camera": bool(body.keep_camera if body.keep_camera is not None else raw["settings"]["keep_camera"]),
                  "microphone": bool(body.microphone if body.microphone is not None else raw["settings"]["microphone"]),
                  "resolution": str(body.resolution or raw["settings"].get("resolution", "1080p"))[:20], "fps": int(_clamp(body.fps, 15, 60, 30)),
                  "layout": raw["layout"] if role == "host" else share.get("layout"), "started_at": srv.now()})
    raw["shares"][uid] = share
    raw["requests"] = [x for x in raw["requests"] if x != uid]
    if role == "guest" and uid not in raw["approved"]:
        raw["approved"].append(uid)
    out = await _sc_save(sid, raw)
    if role == "guest":
        await srv.lk_sync_guest(sid, uid)  # server-side LiveKit publish grant: screen share + screen audio
    if role == "host":
        for g in s.get("guests") or []:
            with srv.suppress(Exception):
                await srv.lk_sync_guest(sid, g["user_id"])
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/stop")
async def screencast_stop(sid: str, body: Optional[SCStopIn] = None, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    uid = user["user_id"]
    target = (body.user_id if body and body.user_id else None) or uid
    is_mod = await _sc_is_mod(s, user)
    if target != uid and not (s["user_id"] == uid or is_mod):
        raise HTTPException(403, "Only the host, a moderator or the sharer can stop this ScreenCast")
    raw = _sc_raw(s)
    if target not in raw["shares"] and target not in raw["approved"] and target != uid:
        raise HTTPException(404, "That person is not sharing their screen")
    sh = raw["shares"].get(target)
    if sh:
        sh["active"] = False
        sh["stopped_at"] = srv.now()
    if target != uid:
        raw["approved"] = [x for x in raw["approved"] if x != target]
        raw["requests"] = [x for x in raw["requests"] if x != target]
        if raw.get("spotlight") == target:
            raw["spotlight"] = None
        with srv.suppress(Exception):
            await srv.lk_sync_guest(sid, target)
    out = await _sc_save(sid, raw)
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/request")
async def screencast_request(sid: str, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    uid = user["user_id"]
    if not any(g.get("user_id") == uid for g in s.get("guests") or []):
        raise HTTPException(403, "Join as a guest first to request ScreenCast")
    raw = _sc_raw(s)
    if uid not in raw["approved"] and not (raw["shares"].get(uid) or {}).get("active"):
        if uid not in raw["requests"]:
            raw["requests"].append(uid)
            await _sc_notify(s["user_id"], uid, sid, "screencast_request", f"@{user.get('username') or user.get('name')} wants to share their screen")
    out = await _sc_save(sid, raw)
    return {"ok": True, "requested": True, "screencast": out}


@api.post("/streams/{sid}/screencast/approve")
async def screencast_approve(sid: str, body: SCUserIn, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    if s["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the host can approve ScreenCast requests")
    if not any(g.get("user_id") == body.user_id for g in s.get("guests") or []):
        raise HTTPException(404, "That person is not a guest in this live")
    raw = _sc_raw(s)
    raw["requests"] = [x for x in raw["requests"] if x != body.user_id]
    if body.user_id not in raw["approved"]:
        raw["approved"].append(body.user_id)
    out = await _sc_save(sid, raw)
    with srv.suppress(Exception):
        await srv.lk_sync_guest(sid, body.user_id)
    await _sc_notify(body.user_id, user["user_id"], sid, "screencast_approved", "The host approved your ScreenCast request — tap Start ScreenCast when ready")
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/decline")
async def screencast_decline(sid: str, body: SCUserIn, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    if s["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the host can decline ScreenCast requests")
    raw = _sc_raw(s)
    raw["requests"] = [x for x in raw["requests"] if x != body.user_id]
    out = await _sc_save(sid, raw)
    await _sc_notify(body.user_id, user["user_id"], sid, "screencast_declined", "The host declined your ScreenCast request")
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/revoke")
async def screencast_revoke(sid: str, body: SCUserIn, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    if s["user_id"] != user["user_id"]:
        raise HTTPException(403, "Only the host can revoke ScreenCast permission")
    raw = _sc_raw(s)
    raw["approved"] = [x for x in raw["approved"] if x != body.user_id]
    raw["requests"] = [x for x in raw["requests"] if x != body.user_id]
    sh = raw["shares"].get(body.user_id)
    if sh:
        sh["active"] = False
        sh["revoked_at"] = srv.now()
    if raw.get("spotlight") == body.user_id:
        raw["spotlight"] = None
    out = await _sc_save(sid, raw)
    with srv.suppress(Exception):
        await srv.lk_sync_guest(sid, body.user_id)
    await _sc_notify(body.user_id, user["user_id"], sid, "screencast_revoked", "The host revoked your ScreenCast permission")
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/settings")
async def screencast_settings(sid: str, body: SCSettingsIn, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    uid = user["user_id"]
    host = s["user_id"] == uid
    is_mod = await _sc_is_mod(s, user)
    raw = _sc_raw(s)
    if body.layout is not None:
        if not (host or is_mod):
            raise HTTPException(403, "Only the host can change the ScreenCast layout")
        if body.layout not in SC_LAYOUTS:
            raise HTTPException(400, "Pick a valid ScreenCast layout")
        raw["layout"] = body.layout
        raw["settings"]["layout"] = body.layout
        sh = raw["shares"].get(uid)
        if sh and sh.get("active"):
            sh["layout"] = body.layout
    if body.spotlight is not None:
        if not (host or is_mod):
            raise HTTPException(403, "Only the host can spotlight a shared screen")
        spot = body.spotlight or None
        if spot and not (raw["shares"].get(spot) or {}).get("active"):
            raise HTTPException(400, "That person is not sharing their screen right now")
        raw["spotlight"] = spot
    for field in ("audio", "keep_camera", "microphone"):
        val = getattr(body, field)
        if val is None:
            continue
        sh = raw["shares"].get(uid)
        if host or (sh and sh.get("active")):
            if sh:
                sh[field] = bool(val)
            if host:
                raw["settings"][field] = bool(val)
        else:
            raise HTTPException(403, "Only an active sharer or the host can change that audio setting")
    out = await _sc_save(sid, raw)
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/terminate")
async def screencast_terminate(sid: str, body: SCTerminateIn, user=Depends(srv.current_user)):
    s = await _sc_live_stream(sid)
    uid = user["user_id"]
    host = s["user_id"] == uid
    is_mod = await _sc_is_mod(s, user)
    if not (host or is_mod):
        raise HTTPException(403, "Only the host, an authorized RΞF or an administrator can terminate a ScreenCast")
    target = body.user_id
    if target == s["user_id"] and not is_mod:
        raise HTTPException(403, "Only a moderator can terminate the host's ScreenCast")
    raw = _sc_raw(s)
    sh = raw["shares"].get(target)
    if not sh and target not in raw["approved"] and target not in raw["requests"]:
        raise HTTPException(404, "That person has no ScreenCast to terminate")
    if sh:
        sh["active"] = False
        sh["terminated_at"] = srv.now()
        sh["terminated_by"] = uid
    raw["approved"] = [x for x in raw["approved"] if x != target]
    raw["requests"] = [x for x in raw["requests"] if x != target]
    if raw.get("spotlight") == target:
        raw["spotlight"] = None
    out = await _sc_save(sid, raw)
    if target != s["user_id"] or not sh:
        with srv.suppress(Exception):
            await srv.lk_sync_guest(sid, target)
    await srv.db.moderation_events.insert_one({"event_id": srv.new_id("me"), "type": "screencast_terminated", "stream_id": sid, "target_id": target,
                                               "actor_id": uid, "host_id": s["user_id"], "reason": (body.reason or "")[:300],
                                               "role": "admin" if user.get("role") == "admin" else ("host" if host else "rif"), "created_at": srv.now()})
    await _sc_notify(target, uid, sid, "screencast_terminated", "Your ScreenCast was stopped" + (f": {body.reason}" if body.reason else ""))
    return {"ok": True, "screencast": out}


@api.post("/streams/{sid}/screencast/layout")
async def screencast_layout(sid: str, body: SCSettingsIn, user=Depends(srv.current_user)):
    return await screencast_settings(sid, body, user)


# Dynamic LOOPZ route is registered LAST so static routes (/preferences, /sounds,
# /analytics, /chains, /together, /drafts) always win route matching.
@api.get("/loopz/{pid}")
async def get_loopz(pid: str, request: srv.Request, user=Depends(srv.current_user)):
    p = await _get_loopz(pid, user)
    owner = await srv.db.users.find_one({"user_id": p["user_id"]}, {"_id": 0}) or {}
    opts = {k: owner.get(f"{k}_comments", True) is not False for k in ("photo", "gif", "voice")}
    lz_comments = (p.get("loopz") or {}).get("permissions", {}).get("comments", True) is not False
    row = (await srv.hydrate_posts([p], user["user_id"]))[0]
    row["comment_opts"] = {"comments": lz_comments and owner.get("comments_enabled", True) is not False and p.get("comments_disabled") is not True, **opts}
    row["share_url"] = f"{srv.public_base(request)}/api/p/{pid}"
    return row
