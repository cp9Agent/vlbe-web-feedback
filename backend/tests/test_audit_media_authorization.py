# SEC-02 regression suite: media download authorization for posts, profiles, Glimpses, comments, DMs,
# streams, stream sounds, gift assets and LOOPZ. Local disposable backend + MongoDB only.
import os
import uuid
from datetime import datetime, timezone, timedelta

import pytest
import requests
from pymongo import MongoClient

BASE_URL = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "").rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL") or ""
DB_NAME = os.environ.get("DB_NAME") or ""
LOCAL = any(h in BASE_URL for h in ("127.0.0.1", "localhost")) and any(h in MONGO_URL for h in ("127.0.0.1", "localhost"))
if not BASE_URL or not MONGO_URL or not DB_NAME or (not LOCAL and os.environ.get("AUDIT_ALLOW_REMOTE") != "1"):
    pytest.skip("audit media tests need a disposable local backend + MongoDB", allow_module_level=True)

API = f"{BASE_URL}/api"
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
_created = {k: [] for k in ("users", "files", "posts", "comments", "messages", "streams", "glimpses", "user_sounds",
                            "gift_assets", "studio_gifts", "loopz_sounds", "blocks", "clip_jobs")}


@pytest.fixture(scope="module")
def db():
    c = MongoClient(MONGO_URL)
    yield c[DB_NAME]
    c.close()


@pytest.fixture(scope="module", autouse=True)
def cleanup(db):
    yield
    for b in _created["blocks"]:
        db.blocks.delete_one({"blocker_id": b[0], "blocked_id": b[1]})
    for uid in _created["users"]:
        db.users.delete_one({"user_id": uid})
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        db.messages.delete_many({"$or": [{"sender_id": uid}, {"recipient_id": uid}]})
        db.comments.delete_many({"user_id": uid})
        db.user_sounds.delete_many({"user_id": uid})
        db.user_sessions.delete_many({"user_id": uid})
    for p in _created["files"]:
        db.files.delete_many({"storage_path": p})
    for pid in _created["posts"]:
        db.posts.delete_one({"post_id": pid})
    for cid in _created["comments"]:
        db.comments.delete_one({"comment_id": cid})
    for mid in _created["messages"]:
        db.messages.delete_one({"message_id": mid})
    for sid in _created["streams"]:
        db.streams.delete_one({"stream_id": sid})
        db.glimpses.delete_many({"live_stream_id": sid})
    for gid in _created["glimpses"]:
        db.glimpses.delete_one({"glimpse_id": gid})
    for snd in _created["user_sounds"]:
        db.user_sounds.delete_one({"sound_id": snd})
    for gid in _created["gift_assets"]:
        db.gift_assets.delete_one({"gift_id": gid})
    for gid in _created["studio_gifts"]:
        db.studio_gifts.delete_one({"id": gid})
    for key in _created["loopz_sounds"]:
        db.loopz_sounds.delete_one({"sound_key": key})
    for jid in _created["clip_jobs"]:
        db.clip_jobs.delete_one({"job_id": jid})


def _register(prefix):
    email = f"audit_m_{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "AuditUser123!", "name": f"AUDIT {prefix}", "birthdate": "1990-01-01"}, timeout=20)
    assert r.status_code == 200, r.text
    d = r.json()
    _created["users"].append(d["user"]["user_id"])
    return {"uid": d["user"]["user_id"], "email": email, "token": d["token"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _admin_h():
    assert ADMIN_EMAIL and ADMIN_PASSWORD, "ADMIN_EMAIL / ADMIN_PASSWORD must be set for audit tests"
    r = requests.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD}, timeout=20)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _upload(h, ctype="image/png", filename="audit.png", data=b"\x89PNG\r\n\x1a\naudit-media-bytes"):
    r = requests.post(f"{API}/upload", headers=h, files={"file": (filename, data, ctype)}, timeout=20)
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    _created["files"].append(p)
    return p


def _get(path, h=None, params=None):
    return requests.get(f"{API}/files/{path}", headers=h or {}, params=params or {}, timeout=20)


def _media_token(h):
    r = requests.get(f"{API}/auth/media-token", headers=h, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _gif_overlay(ov_id, url):
    return {"id": ov_id, "kind": "gif", "url": url, "x": 0.2, "y": 0.2, "scale": 1, "rotation": 0, "aspect": 1}


def test_private_unshared_upload_and_path_bypass_blocked(db):
    a, b, c = _register("owner"), _register("other"), _register("innocent")
    admin = _admin_h()
    p = _upload(a["h"])
    assert _get(p, a["h"]).status_code == 200
    assert _get(p, b["h"]).status_code == 404
    assert _get(p).status_code == 401
    assert _get(p, admin).status_code == 200
    # media-token query auth still works for the owner, and still denies others
    mt = _media_token(a["h"])
    assert _get(p, params={"token": mt}).status_code == 200
    assert _get(p, params={"token": _media_token(b["h"])}).status_code == 404
    # a user cannot re-expose someone else's file by attaching its path to a post or stream cover
    r = requests.post(f"{API}/posts", headers=b["h"], json={"image": p, "caption": "stolen"}, timeout=20)
    assert r.status_code == 400, r.text
    r2 = requests.post(f"{API}/streams", headers=b["h"], json={"title": "Audit live", "category": "Just Chatting", "cover": p}, timeout=20)
    assert r2.status_code == 400, r2.text
    assert _get(p, c["h"]).status_code == 404


def test_post_media_visibility_delete_block_private_and_frames(db):
    author, viewer = _register("postauthor"), _register("postviewer")
    p = _upload(author["h"])
    r = requests.post(f"{API}/posts", headers=author["h"], json={"image": p, "caption": "audit post"}, timeout=20)
    assert r.status_code == 200, r.text
    pid = r.json()["post_id"]
    _created["posts"].append(pid)
    assert _get(p, viewer["h"]).status_code == 200
    assert _get(p, author["h"]).status_code == 200
    # block: author blocks viewer -> viewer cannot fetch post media
    assert requests.post(f"{API}/blocks/{viewer['uid']}", headers=author["h"], json={"chat": True, "call": True}, timeout=20).status_code == 200
    _created["blocks"].append((author["uid"], viewer["uid"]))
    assert _get(p, viewer["h"]).status_code == 404
    assert _get(p, author["h"]).status_code == 200
    assert requests.delete(f"{API}/blocks/{viewer['uid']}", headers=author["h"], timeout=20).status_code == 200
    assert _get(p, viewer["h"]).status_code == 200
    # deleted post media is owner/admin-only
    assert requests.delete(f"{API}/posts/{pid}", headers=author["h"], timeout=20).status_code == 200
    assert _get(p, viewer["h"]).status_code == 404
    assert _get(p, author["h"]).status_code == 200
    assert _get(p, _admin_h()).status_code == 200

    # private account: only followers can fetch its post media
    priv = _register("private")
    pp = _upload(priv["h"])
    r = requests.post(f"{API}/posts", headers=priv["h"], json={"image": pp, "caption": "private audit"}, timeout=20)
    assert r.status_code == 200
    _created["posts"].append(r.json()["post_id"])
    assert requests.patch(f"{API}/me", headers=priv["h"], json={"is_private": True}, timeout=20).status_code == 200
    assert _get(pp, viewer["h"]).status_code == 404
    db.follows.insert_one({"follower_id": viewer["uid"], "following_id": priv["uid"], "created_at": datetime.now(timezone.utc)})
    assert _get(pp, viewer["h"]).status_code == 200

    # live clip / saved-live frame arrays and post music paths follow the post's visibility
    frame = _upload(author["h"])
    p2 = requests.post(f"{API}/posts", headers=author["h"], json={"image": frame, "caption": "frames"}, timeout=20).json()["post_id"]
    _created["posts"].append(p2)
    db.posts.update_one({"post_id": p2}, {"$set": {"live": {"stream_id": "s", "frames": [frame]}}})
    assert _get(frame, viewer["h"]).status_code == 200
    db.posts.update_one({"post_id": p2}, {"$set": {"auto_hidden": True}})
    assert _get(frame, viewer["h"]).status_code == 404
    assert _get(frame, author["h"]).status_code == 200


def test_profile_avatar_banner_background_emblem_and_song_are_visible(db):
    a, b = _register("profileA"), _register("profileB")
    av = _upload(a["h"])
    assert requests.patch(f"{API}/me", headers=a["h"], json={"avatar": av}, timeout=20).status_code == 200
    assert _get(av, b["h"]).status_code == 200

    banner = _upload(a["h"])
    assert requests.patch(f"{API}/me", headers=a["h"], json={"banner": banner}, timeout=20).status_code == 200
    assert _get(banner, b["h"]).status_code == 200

    bg = _upload(a["h"])
    r = requests.patch(f"{API}/me", headers=a["h"], json={"style": {"bg_type": "photo", "bg_image": bg}}, timeout=20)
    assert r.status_code == 200, r.text
    assert _get(bg, b["h"]).status_code == 200

    emblem = _upload(a["h"])
    r = requests.put(f"{API}/me/family", headers=a["h"], json={"emblem": {"type": "image", "path": emblem}}, timeout=20)
    assert r.status_code == 200, r.text
    assert _get(emblem, b["h"]).status_code == 200

    song = _upload(a["h"], "audio/mpeg", "song.mp3", b"ID3audit-audio")
    r = requests.patch(f"{API}/me", headers=a["h"], json={"song": {"path": song, "title": "Audit Song", "artist": "Audit", "duration": 30}}, timeout=20)
    assert r.status_code == 200, r.text
    assert _get(song, b["h"]).status_code == 200

    # legacy profile selection that stores only a saved sound_id still loads for visible profiles (owner-sound only)
    legacy_audio = _upload(a["h"], "audio/mpeg", "legacy.mp3", b"ID3audit-legacy")
    legacy_snd = f"snd_audit_legacy_{uuid.uuid4().hex[:6]}"
    other_snd = f"snd_audit_other_{uuid.uuid4().hex[:6]}"
    _created["user_sounds"].extend([legacy_snd, other_snd])
    db.user_sounds.insert_one({"sound_id": legacy_snd, "user_id": a["uid"], "source": "upload", "title": "Legacy",
                               "artist": "Audit", "duration": 10, "path": legacy_audio, "created_at": datetime.now(timezone.utc)})
    other_audio = _upload(a["h"], "audio/mpeg", "unused.mp3", b"ID3audit-unused")
    db.user_sounds.insert_one({"sound_id": other_snd, "user_id": a["uid"], "source": "upload", "title": "Unused",
                               "artist": "Audit", "duration": 10, "path": other_audio, "created_at": datetime.now(timezone.utc)})
    db.users.update_one({"user_id": a["uid"]}, {"$set": {"song": {"source": "upload", "sound_id": legacy_snd, "title": "Legacy"}}})
    assert _get(legacy_audio, b["h"]).status_code == 200
    # another user's post cannot reference this unassigned sound to expose it
    b_img = _upload(b["h"])
    bp = requests.post(f"{API}/posts", headers=b["h"], json={"image": b_img, "caption": "borrow sound"}, timeout=20).json()["post_id"]
    _created["posts"].append(bp)
    db.posts.update_one({"post_id": bp}, {"$set": {"music": {"source": "upload", "sound_id": other_snd, "title": "Borrowed"}}})
    assert _get(other_audio, b["h"]).status_code == 404
    assert _get(other_audio, a["h"]).status_code == 200


def test_comment_media_follows_post_visibility_and_moderation(db):
    author, commenter, viewer = _register("cmtpost"), _register("cmtuser"), _register("cmtview")
    post_img = _upload(author["h"])
    pid = requests.post(f"{API}/posts", headers=author["h"], json={"image": post_img, "caption": "comments audit"}, timeout=20).json()["post_id"]
    _created["posts"].append(pid)
    cimg = _upload(commenter["h"])
    r = requests.post(f"{API}/posts/{pid}/comments", headers=commenter["h"], json={"text": "", "image": cimg}, timeout=20)
    assert r.status_code == 200, r.text
    cid = r.json()["comment_id"]
    _created["comments"].append(cid)
    assert _get(cimg, viewer["h"]).status_code == 200
    assert _get(cimg, commenter["h"]).status_code == 200
    db.comments.update_one({"comment_id": cid}, {"$set": {"hidden": True}})
    assert _get(cimg, viewer["h"]).status_code == 404
    assert _get(cimg, author["h"]).status_code == 200  # post owner can still moderate/view it
    db.comments.update_one({"comment_id": cid}, {"$set": {"hidden": False, "deleted": True}})
    assert _get(cimg, viewer["h"]).status_code == 404
    assert _get(cimg, commenter["h"]).status_code == 200

    audio = _upload(commenter["h"], "audio/mpeg", "voice.mp3", b"ID3audit-voice")
    r = requests.post(f"{API}/posts/{pid}/comments", headers=commenter["h"], json={"text": "", "audio": audio, "audio_ms": 1200}, timeout=20)
    assert r.status_code == 200, r.text
    _created["comments"].append(r.json()["comment_id"])
    assert _get(audio, viewer["h"]).status_code == 200


def test_dm_message_media_is_participant_only(db):
    sender, recipient, stranger = _register("dmsender"), _register("dmrecipient"), _register("dmstranger")
    img = _upload(sender["h"])
    audio = _upload(sender["h"], "audio/mpeg", "dm.mp3", b"ID3audit-dm")
    clipimg = _upload(sender["h"])
    now = datetime.now(timezone.utc)
    for i, extra in enumerate(({"image": img}, {"audio": audio}, {"clip": {"image": clipimg, "thumb": clipimg}})):
        mid = f"msg_audit_{uuid.uuid4().hex[:10]}"
        _created["messages"].append(mid)
        db.messages.insert_one({"message_id": mid, "conv_id": "_".join(sorted([sender["uid"], recipient["uid"]])), "sender_id": sender["uid"],
                                "recipient_id": recipient["uid"], "text": "", "created_at": now, **extra})
    for p in (img, audio, clipimg):
        assert _get(p, sender["h"]).status_code == 200
        assert _get(p, recipient["h"]).status_code == 200
        assert _get(p, stranger["h"]).status_code == 404
    # removed message media no longer loads for the recipient (owner still has their upload)
    db.messages.update_one({"sender_id": sender["uid"], "recipient_id": recipient["uid"], "image": img}, {"$unset": {"image": ""}})
    assert _get(img, recipient["h"]).status_code == 404
    assert _get(img, sender["h"]).status_code == 200


def test_gift_assets_are_public_only_when_published(db):
    admin = _admin_h()
    viewer = _register("giftviewer")
    gid = "audit_gift_media_" + uuid.uuid4().hex[:6]
    _created["gift_assets"].append(gid)
    video = _upload(admin, "video/mp4", "gift.mp4", b"fake-mp4-audit")
    sound = _upload(admin, "audio/mpeg", "gift.mp3", b"ID3audit-gift")
    db.gift_assets.insert_one({"gift_id": gid, "published": True, "video_path": video, "sound_path": sound,
                               "cues": [{"sound_path": sound}], "version": 1})
    assert _get(video, viewer["h"]).status_code == 200
    assert _get(sound, viewer["h"]).status_code == 200
    db.gift_assets.update_one({"gift_id": gid}, {"$set": {"published": False}})
    assert _get(video, viewer["h"]).status_code == 404
    assert _get(sound, viewer["h"]).status_code == 404
    assert _get(video, admin).status_code == 200

    sgid = "audit_studio_" + uuid.uuid4().hex[:6]
    _created["studio_gifts"].append(sgid)
    svideo = _upload(admin, "video/mp4", "studio.mp4", b"fake-mp4-studio")
    db.studio_gifts.insert_one({"id": sgid, "name": "Audit Studio", "coins": 5, "published": True, "video_path": svideo})
    assert _get(svideo, viewer["h"]).status_code == 200
    db.studio_gifts.update_one({"id": sgid}, {"$set": {"published": False}})
    assert _get(svideo, viewer["h"]).status_code == 404


def test_stream_cover_wallpaper_replay_and_stream_sounds(db):
    host, viewer, other = _register("streamhost"), _register("streamview"), _register("streamother")
    cover = _upload(host["h"])
    r = requests.post(f"{API}/streams", headers=host["h"], json={"title": "Audit media live", "category": "Just Chatting", "cover": cover}, timeout=20)
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    _created["streams"].append(sid)
    wallpaper = _upload(host["h"])
    replay = _upload(host["h"])
    db.streams.update_one({"stream_id": sid}, {"$set": {"wallpaper": wallpaper}, "$push": {"replay_frames": replay}})
    for p in (cover, wallpaper, replay):
        assert _get(p, viewer["h"]).status_code == 200
        assert _get(p, host["h"]).status_code == 200
    # kicked viewers cannot fetch stream media
    db.streams.update_one({"stream_id": sid}, {"$push": {"kicked": viewer["uid"]}})
    for p in (cover, wallpaper, replay):
        assert _get(p, viewer["h"]).status_code == 404
        assert _get(p, host["h"]).status_code == 200
    db.streams.update_one({"stream_id": sid}, {"$pull": {"kicked": viewer["uid"]}})
    assert _get(cover, viewer["h"]).status_code == 200
    # a stream cannot use another user's uploaded image as its cover
    r2 = requests.post(f"{API}/streams", headers=other["h"], json={"title": "Bad cover", "category": "Just Chatting", "cover": cover}, timeout=20)
    assert r2.status_code == 400
    assert requests.post(f"{API}/streams/{sid}/end", headers=host["h"], timeout=20).status_code == 200
    assert _get(cover, viewer["h"]).status_code == 200

    # a viewer's in-progress clip job frames are visible to that viewer (not strangers)
    clipframe = _upload(host["h"])
    job = "clip_audit_" + uuid.uuid4().hex[:8]
    _created["clip_jobs"].append(job)
    db.clip_jobs.insert_one({"job_id": job, "stream_id": sid, "user_id": viewer["uid"], "frames": [clipframe], "status": "ready",
                             "created_at": datetime.now(timezone.utc)})
    assert _get(clipframe, viewer["h"]).status_code == 200
    assert _get(clipframe, other["h"]).status_code == 404
    assert _get(clipframe, host["h"]).status_code == 200

    # streamer custom sounds: only sounds assigned to pads/gift sounds are public to viewers
    sounds = []
    for i in range(3):
        path = _upload(host["h"], "audio/mpeg", f"s{i}.mp3", b"ID3audit-sound")
        snd = f"snd_audit_{uuid.uuid4().hex[:8]}"
        _created["user_sounds"].append(snd)
        db.user_sounds.insert_one({"sound_id": snd, "user_id": host["uid"], "source": "upload", "title": f"Audit {i}",
                                   "artist": "host", "duration": 5, "path": path, "created_at": datetime.now(timezone.utc)})
        sounds.append((snd, path))
    db.users.update_one({"user_id": host["uid"]}, {"$set": {"sound_pads": [sounds[0][0], None, None, None, None, None, None, None],
                                                             "gift_sounds": {"rose": sounds[1][0]}}})
    assert _get(sounds[0][1], viewer["h"]).status_code == 200
    assert _get(sounds[1][1], viewer["h"]).status_code == 200
    assert _get(sounds[2][1], viewer["h"]).status_code == 404  # unassigned sound stays private
    assert _get(sounds[2][1], host["h"]).status_code == 200
    # blocked viewer cannot fetch the streamer's custom sounds
    assert requests.post(f"{API}/blocks/{viewer['uid']}", headers=host["h"], json={"chat": True, "call": True}, timeout=20).status_code == 200
    _created["blocks"].append((host["uid"], viewer["uid"]))
    assert _get(sounds[1][1], viewer["h"]).status_code == 404
    db.users.update_one({"user_id": host["uid"]}, {"$set": {"sound_pads": [], "gift_sounds": {}}})
    assert _get(sounds[0][1], viewer["h"]).status_code == 404
    assert _get(sounds[0][1], host["h"]).status_code == 200


def test_loopz_media_follows_loopz_visibility_and_sound_library(db):
    owner, viewer = _register("loopzowner"), _register("loopzview")
    img = _upload(owner["h"])
    pid = f"post_audit_loopz_{uuid.uuid4().hex[:8]}"
    _created["posts"].append(pid)
    db.posts.insert_one({"post_id": pid, "user_id": owner["uid"], "image": img, "caption": "loopz", "created_at": datetime.now(timezone.utc),
                         "loopz": {"audience": "all", "cover": img, "clips": [{"media_path": img, "media_type": "image"}]}})
    assert _get(img, viewer["h"]).status_code == 200
    db.posts.update_one({"post_id": pid}, {"$set": {"loopz.audience": "private"}})
    assert _get(img, viewer["h"]).status_code == 404
    assert _get(img, owner["h"]).status_code == 200
    db.posts.update_one({"post_id": pid}, {"$set": {"loopz.audience": "all", "deleted": True}})
    assert _get(img, viewer["h"]).status_code == 404
    assert _get(img, owner["h"]).status_code == 200

    audio = _upload(owner["h"], "audio/mpeg", "loopz.mp3", b"ID3audit-loopz")
    cover = _upload(owner["h"])
    key = "ls_audit_" + uuid.uuid4().hex[:8]
    _created["loopz_sounds"].append(key)
    db.loopz_sounds.insert_one({"sound_key": key, "path": audio, "cover": cover, "title": "Audit sound", "owner_id": owner["uid"]})
    assert _get(audio, viewer["h"]).status_code == 200
    assert _get(cover, viewer["h"]).status_code == 200


def test_local_gif_overlays_load_only_for_author_or_repost_author(db):
    author, viewer, reposter, stranger = _register("gifauthor"), _register("gifview"), _register("gifrepost"), _register("gifstranger")
    main = _upload(author["h"])
    gif = _upload(author["h"], "image/gif", "overlay.gif", b"GIF89a-audit-overlay")
    viewer_main = _upload(viewer["h"])
    viewer_gif = _upload(viewer["h"], "image/gif", "viewer.gif", b"GIF89a-viewer-overlay")
    edit = {"overlays": [{"id": "ov_gif", "kind": "gif", "url": gif, "x": 0.2, "y": 0.2, "scale": 1, "rotation": 0, "aspect": 1}]}

    # A Glimpse may save and show a local GIF uploaded by its author.
    r = requests.post(f"{API}/glimpses", headers=author["h"], json={"media_path": main, "bg": "rose", "audience": "all", "edit": edit}, timeout=20)
    assert r.status_code == 200, r.text
    gid = r.json()["glimpse_id"]
    _created["glimpses"].append(gid)
    assert _get(gif, viewer["h"]).status_code == 200
    assert _get(gif, stranger["h"]).status_code == 200
    # Glimpse visibility still controls the overlay.
    assert requests.post(f"{API}/blocks/{viewer['uid']}", headers=author["h"], json={"chat": True, "call": True}, timeout=20).status_code == 200
    _created["blocks"].append((author["uid"], viewer["uid"]))
    assert _get(gif, viewer["h"]).status_code == 404
    assert _get(gif, author["h"]).status_code == 200
    assert requests.delete(f"{API}/blocks/{viewer['uid']}", headers=author["h"], timeout=20).status_code == 200

    # Another user cannot save someone else's local GIF on a Glimpse or LOOPZ.
    r = requests.post(f"{API}/glimpses", headers=viewer["h"], json={"media_path": viewer_main, "bg": "rose", "audience": "all", "edit": edit}, timeout=20)
    assert r.status_code == 400, r.text
    loopz_body = {"image": viewer_main, "media_type": "image", "caption": "stolen gif",
                  "loopz": {"audience": "all", "category": "lifestyle", "studio": {"edit": edit}}}
    r = requests.post(f"{API}/loopz", headers=viewer["h"], json=loopz_body, timeout=20)
    assert r.status_code == 400, r.text

    # A LOOPZ author can save their own GIF, viewers can load it, and a repost keeps it visible.
    loopz_body["image"] = main
    r = requests.post(f"{API}/loopz", headers=author["h"], json=loopz_body, timeout=20)
    assert r.status_code == 200, r.text
    pid = r.json()["post_id"]
    _created["posts"].append(pid)
    assert _get(gif, viewer["h"]).status_code == 200
    r = requests.post(f"{API}/posts/{pid}/repost", headers=reposter["h"], json={}, timeout=20)
    assert r.status_code == 200, r.text
    repost_pid = r.json()["post_id"]
    _created["posts"].append(repost_pid)
    assert _get(gif, viewer["h"]).status_code == 200
    # Reposter can edit the caption while old author-owned overlays stay valid, but cannot add a foreign GIF.
    r = requests.patch(f"{API}/loopz/{repost_pid}", headers=reposter["h"], json={"caption": "repost caption"}, timeout=20)
    assert r.status_code == 200, r.text
    bad_edit = {"overlays": [{"id": "ov_bad", "kind": "gif", "url": viewer_gif, "x": 0.2, "y": 0.2, "scale": 1, "rotation": 0, "aspect": 1}]}
    r = requests.patch(f"{API}/loopz/{repost_pid}", headers=reposter["h"], json={"loopz": {"studio": {"edit": bad_edit}}}, timeout=20)
    assert r.status_code == 400, r.text

    # Old forged Glimpse documents cannot expose another user's local GIF.
    unused_gif = _upload(author["h"], "image/gif", "unused.gif", b"GIF89a-audit-unused-overlay")
    forged_edit = {"overlays": [{"id": "ov_forged", "kind": "gif", "url": unused_gif, "x": 0.2, "y": 0.2, "scale": 1, "rotation": 0, "aspect": 1}]}
    forged_gid = f"gl_audit_forged_{uuid.uuid4().hex[:8]}"
    _created["glimpses"].append(forged_gid)
    db.glimpses.insert_one({"glimpse_id": forged_gid, "user_id": viewer["uid"], "media_path": viewer_main, "media_type": "image",
                            "audience": "all", "bg": "rose", "created_at": datetime.now(timezone.utc),
                            "expires_at": datetime.now(timezone.utc) + timedelta(hours=24), "stickers": [], "edit": forged_edit})
    assert _get(unused_gif, viewer["h"]).status_code == 404
    assert _get(unused_gif, stranger["h"]).status_code == 404
    assert _get(unused_gif, author["h"]).status_code == 200


def test_loopz_repost_gif_rules_nested_repost_and_legacy_docs(db):
    author, reposter, second, viewer = _register("gifrulea"), _register("gifruleb"), _register("gifrulec"), _register("gifrulev")
    main = _upload(author["h"])
    gif_a = _upload(author["h"], "image/gif", "a.gif", b"GIF89a-rule-a")
    secret_a = _upload(author["h"], "image/gif", "secret.gif", b"GIF89a-rule-secret")
    gif_b = _upload(reposter["h"], "image/gif", "b.gif", b"GIF89a-rule-b")
    secret_b = _upload(reposter["h"], "image/gif", "b-secret.gif", b"GIF89a-rule-b-secret")
    gif_c = _upload(second["h"], "image/gif", "c.gif", b"GIF89a-rule-c")
    edit_a = {"overlays": [_gif_overlay("ov_a", gif_a)]}
    body = {"image": main, "media_type": "image", "caption": "orig gif",
            "loopz": {"audience": "all", "category": "lifestyle", "studio": {"edit": edit_a}}}
    r = requests.post(f"{API}/loopz", headers=author["h"], json=body, timeout=20)
    assert r.status_code == 200, r.text
    root_pid = r.json()["post_id"]
    _created["posts"].append(root_pid)
    assert _get(gif_a, viewer["h"]).status_code == 200

    # B reposts A's LOOPZ, keeps A's GIF, and can add only B's own GIF.
    r = requests.post(f"{API}/posts/{root_pid}/repost", headers=reposter["h"], json={}, timeout=20)
    assert r.status_code == 200, r.text
    repost_b = r.json()["post_id"]
    _created["posts"].append(repost_b)
    assert _get(gif_a, viewer["h"]).status_code == 200
    edit_b = {"overlays": [_gif_overlay("ov_a", gif_a), _gif_overlay("ov_b", gif_b)]}
    r = requests.patch(f"{API}/loopz/{repost_b}", headers=reposter["h"], json={"loopz": {"studio": {"edit": edit_b}}}, timeout=20)
    assert r.status_code == 200, r.text
    assert _get(gif_a, viewer["h"]).status_code == 200
    assert _get(gif_b, viewer["h"]).status_code == 200
    assert _get(secret_a, viewer["h"]).status_code == 404
    bad_b = {"overlays": [_gif_overlay("ov_a", gif_a), _gif_overlay("ov_b", gif_b), _gif_overlay("ov_secret_a", secret_a)]}
    r = requests.patch(f"{API}/loopz/{repost_b}", headers=reposter["h"], json={"loopz": {"studio": {"edit": bad_b}}}, timeout=20)
    assert r.status_code == 400, r.text
    # A caption-only edit keeps both overlays.
    r = requests.patch(f"{API}/loopz/{repost_b}", headers=reposter["h"], json={"caption": "repost caption"}, timeout=20)
    assert r.status_code == 200, r.text
    doc_b = db.posts.find_one({"post_id": repost_b})
    assert {o["url"] for o in doc_b["loopz"]["studio"]["edit"]["overlays"]} == {gif_a, gif_b}
    assert _get(gif_a, viewer["h"]).status_code == 200
    assert _get(gif_b, viewer["h"]).status_code == 200

    # Legacy reposts without the stored inherited list still keep valid overlays for viewers and edits.
    db.posts.update_one({"post_id": repost_b}, {"$unset": {"loopz_inherited_overlay_urls": ""}})
    assert _get(gif_a, viewer["h"]).status_code == 200
    assert _get(gif_b, viewer["h"]).status_code == 200
    r = requests.patch(f"{API}/loopz/{repost_b}", headers=reposter["h"], json={"caption": "legacy caption"}, timeout=20)
    assert r.status_code == 200, r.text

    # Nested repost: C gets both copied overlays, can edit the caption, and adds only C's own GIF.
    r = requests.post(f"{API}/posts/{repost_b}/repost", headers=second["h"], json={}, timeout=20)
    assert r.status_code == 200, r.text
    repost_c = r.json()["post_id"]
    _created["posts"].append(repost_c)
    assert _get(gif_a, viewer["h"]).status_code == 200
    assert _get(gif_b, viewer["h"]).status_code == 200
    assert _get(gif_c, viewer["h"]).status_code == 404
    edit_c = {"overlays": [_gif_overlay("ov_a", gif_a), _gif_overlay("ov_b", gif_b), _gif_overlay("ov_c", gif_c)]}
    r = requests.patch(f"{API}/loopz/{repost_c}", headers=second["h"], json={"loopz": {"studio": {"edit": edit_c}}}, timeout=20)
    assert r.status_code == 200, r.text
    assert _get(gif_c, viewer["h"]).status_code == 200
    for bad in (secret_a, secret_b):
        bad_c = {"overlays": [*edit_c["overlays"], _gif_overlay("ov_bad", bad)]}
        r = requests.patch(f"{API}/loopz/{repost_c}", headers=second["h"], json={"loopz": {"studio": {"edit": bad_c}}}, timeout=20)
        assert r.status_code == 400, r.text
    r = requests.patch(f"{API}/loopz/{repost_c}", headers=second["h"], json={"caption": "nested caption"}, timeout=20)
    assert r.status_code == 200, r.text
    doc_c = db.posts.find_one({"post_id": repost_c})
    assert {o["url"] for o in doc_c["loopz"]["studio"]["edit"]["overlays"]} == {gif_a, gif_b, gif_c}

    # LOOPZ visibility controls overlays too.
    db.posts.update_one({"post_id": repost_c}, {"$set": {"loopz.audience": "private"}})
    assert _get(gif_c, viewer["h"]).status_code == 404
    assert _get(gif_c, second["h"]).status_code == 200
    db.posts.update_one({"post_id": repost_c}, {"$set": {"loopz.audience": "all"}})
    assert _get(gif_c, viewer["h"]).status_code == 200
    assert requests.post(f"{API}/blocks/{viewer['uid']}", headers=author["h"], json={"chat": True, "call": True}, timeout=20).status_code == 200
    _created["blocks"].append((author["uid"], viewer["uid"]))
    assert _get(gif_c, viewer["h"]).status_code == 404
    assert requests.delete(f"{API}/blocks/{viewer['uid']}", headers=author["h"], timeout=20).status_code == 200
    assert _get(gif_c, viewer["h"]).status_code == 200
    # Blocking the intermediate reposter hides that reposter's GIF on the nested repost too.
    assert requests.post(f"{API}/blocks/{viewer['uid']}", headers=reposter["h"], json={"chat": True, "call": True}, timeout=20).status_code == 200
    _created["blocks"].append((reposter["uid"], viewer["uid"]))
    assert _get(gif_b, viewer["h"]).status_code == 404
    assert _get(gif_c, viewer["h"]).status_code == 200
    assert requests.delete(f"{API}/blocks/{viewer['uid']}", headers=reposter["h"], timeout=20).status_code == 200
    assert _get(gif_b, viewer["h"]).status_code == 200

    # Old forged repost documents cannot expose another owner's files.
    forged_pid = f"post_audit_forged_{uuid.uuid4().hex[:8]}"
    _created["posts"].append(forged_pid)
    forged_edit = {"overlays": [_gif_overlay("ov_forged_a", secret_a), _gif_overlay("ov_forged_b", secret_b)]}
    db.posts.insert_one({"post_id": forged_pid, "user_id": second["uid"], "repost_of": root_pid, "repost_author_id": author["uid"],
                         "image": main, "caption": "forged", "created_at": datetime.now(timezone.utc),
                         "loopz": {"audience": "all", "original_author_id": author["uid"], "studio": {"edit": forged_edit}}})
    assert _get(secret_a, viewer["h"]).status_code == 404
    assert _get(secret_b, viewer["h"]).status_code == 404
    assert _get(secret_a, second["h"]).status_code == 404
    assert _get(secret_b, second["h"]).status_code == 404
    assert _get(secret_a, author["h"]).status_code == 200
    assert _get(secret_b, reposter["h"]).status_code == 200


def test_local_gif_overlay_rejects_deleted_and_ownerless_files(db):
    author = _register("gifdead")
    main = _upload(author["h"])
    deleted_gif = _upload(author["h"], "image/gif", "deleted.gif", b"GIF89a-deleted")
    db.files.update_one({"storage_path": deleted_gif}, {"$set": {"is_deleted": True}})
    ownerless_gif = _upload(author["h"], "image/gif", "ownerless.gif", b"GIF89a-ownerless")
    db.files.update_one({"storage_path": ownerless_gif}, {"$unset": {"owner_id": ""}})
    for bad in (deleted_gif, ownerless_gif):
        edit = {"overlays": [_gif_overlay("ov_bad", bad)]}
        r = requests.post(f"{API}/glimpses", headers=author["h"], json={"media_path": main, "bg": "rose", "audience": "all", "edit": edit}, timeout=20)
        assert r.status_code == 400, r.text
        body = {"image": main, "media_type": "image", "caption": "bad gif",
                "loopz": {"audience": "all", "category": "lifestyle", "studio": {"edit": edit}}}
        r = requests.post(f"{API}/loopz", headers=author["h"], json=body, timeout=20)
        assert r.status_code == 400, r.text


def test_overlay_media_checks_skip_many_invisible_matches(db):
    author, viewer = _register("gifmany"), _register("gifmanyview")
    main = _upload(author["h"])
    gif = _upload(author["h"], "image/gif", "many.gif", b"GIF89a-many")
    edit = {"overlays": [_gif_overlay("ov_many", gif)]}
    for i in range(25):
        pid = f"post_audit_many_{uuid.uuid4().hex[:8]}_{i}"
        _created["posts"].append(pid)
        db.posts.insert_one({"post_id": pid, "user_id": author["uid"], "image": main, "caption": f"hidden {i}",
                             "deleted": True, "created_at": datetime.now(timezone.utc),
                             "loopz": {"audience": "all", "studio": {"edit": edit}}})
    body = {"image": main, "media_type": "image", "caption": "visible loopz",
            "loopz": {"audience": "all", "category": "lifestyle", "studio": {"edit": edit}}}
    r = requests.post(f"{API}/loopz", headers=author["h"], json=body, timeout=20)
    assert r.status_code == 200, r.text
    _created["posts"].append(r.json()["post_id"])
    assert _get(gif, viewer["h"]).status_code == 200

    main2 = _upload(author["h"])
    gif2 = _upload(author["h"], "image/gif", "many-glimpse.gif", b"GIF89a-many-glimpse")
    edit2 = {"overlays": [_gif_overlay("ov_many2", gif2)]}
    for i in range(25):
        gid = f"gl_audit_many_{uuid.uuid4().hex[:8]}_{i}"
        _created["glimpses"].append(gid)
        db.glimpses.insert_one({"glimpse_id": gid, "user_id": author["uid"], "media_path": main2, "media_type": "image",
                                "audience": "all", "bg": "rose", "created_at": datetime.now(timezone.utc),
                                "expires_at": datetime.now(timezone.utc) - timedelta(hours=1), "stickers": [], "edit": edit2})
    r = requests.post(f"{API}/glimpses", headers=author["h"], json={"media_path": main2, "bg": "rose", "audience": "all", "edit": edit2}, timeout=20)
    assert r.status_code == 200, r.text
    _created["glimpses"].append(r.json()["glimpse_id"])
    assert _get(gif2, viewer["h"]).status_code == 200


def test_dead_allowlist_fields_no_longer_grant_media_access(db):
    owner, viewer = _register("deadowner"), _register("deadview")
    main = _upload(owner["h"])
    pid = f"post_audit_deadfields_{uuid.uuid4().hex[:8]}"
    _created["posts"].append(pid)
    vo = _upload(owner["h"], "audio/mpeg", "vo.mp3", b"ID3audit-dead-vo")
    orig = _upload(owner["h"], "audio/mpeg", "orig.mp3", b"ID3audit-dead-orig")
    clip_thumb = _upload(owner["h"])
    song_path = _upload(owner["h"], "audio/mpeg", "dead-selection.mp3", b"ID3audit-dead-song")
    song_snd_audio = _upload(owner["h"], "audio/mpeg", "dead-selection-snd.mp3", b"ID3audit-dead-snd")
    db.posts.insert_one({"post_id": pid, "user_id": owner["uid"], "image": main, "caption": "dead refs", "created_at": datetime.now(timezone.utc),
                         "loopz": {"audience": "all", "voiceover_path": vo, "original_sound": {"path": orig}}})
    assert _get(main, viewer["h"]).status_code == 200
    assert _get(vo, viewer["h"]).status_code == 404
    assert _get(orig, viewer["h"]).status_code == 404

    mid = f"msg_audit_dead_{uuid.uuid4().hex[:8]}"
    _created["messages"].append(mid)
    db.messages.insert_one({"message_id": mid, "conv_id": "_".join(sorted([owner["uid"], viewer["uid"]])), "sender_id": owner["uid"],
                            "recipient_id": viewer["uid"], "text": "", "created_at": datetime.now(timezone.utc),
                            "clip": {"thumbnail": clip_thumb}})
    assert _get(clip_thumb, viewer["h"]).status_code == 404

    db.users.update_one({"user_id": owner["uid"]}, {"$set": {"song": {"selection": {"path": song_path, "title": "Dead"}}}})
    assert _get(song_path, viewer["h"]).status_code == 404
    snd = f"snd_audit_dead_{uuid.uuid4().hex[:8]}"
    _created["user_sounds"].append(snd)
    db.user_sounds.insert_one({"sound_id": snd, "user_id": owner["uid"], "source": "upload", "title": "Dead sound",
                               "artist": "Audit", "duration": 5, "path": song_snd_audio, "created_at": datetime.now(timezone.utc)})
    db.users.update_one({"user_id": owner["uid"]}, {"$set": {"song": {"source": "upload", "selection": {"sound_id": snd}, "title": "Dead"}}})
    assert _get(song_snd_audio, viewer["h"]).status_code == 404
    assert _get(song_snd_audio, owner["h"]).status_code == 200
