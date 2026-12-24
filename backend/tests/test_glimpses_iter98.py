# Glimpses (24-hour stories) API tests - iteration 98
# Covers create/validation, audience (close friends), media security, feed, view/like/react/reply, viewers, mute, report, block, teen, expiry, delete, ReVibe.
# Cleanup: everything is deleted by the ids created here; ava's close_friends / glimpse_muted restored.
import io
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
CREATED = {"glimpses": [], "files": [], "users": [], "messages": [], "reports": []}
PNG = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5f1d2a10000000049454e44ae426082")


def _login(email, pw="demo1234"):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {email}: {r.status_code}")
    d = r.json()
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {d['token']}"})
    s.uid = d["user"]["user_id"]
    s.mt = s.get(f"{API}/auth/media-token", timeout=30).json()["token"]
    return s


def _register(name, birthdate):
    email = f"test_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate}, timeout=30)
    assert r.status_code == 200, r.text
    CREATED["users"].append(r.json()["user"]["user_id"])
    return _login(email, "test1234")


@pytest.fixture(scope="module")
def U():
    ava, maya, leo = _login("ava@buddystream.app"), _login("maya@buddystream.app"), _login("leo@buddystream.app")
    orig = DB.users.find_one({"user_id": ava.uid}, {"_id": 0, "close_friends": 1})
    orig_m = DB.users.find_one({"user_id": maya.uid}, {"_id": 0, "glimpse_muted": 1})
    yield {"ava": ava, "maya": maya, "leo": leo}
    DB.users.update_one({"user_id": ava.uid}, {"$set": {"close_friends": orig.get("close_friends") or []}})
    DB.users.update_one({"user_id": maya.uid}, {"$set": {"glimpse_muted": orig_m.get("glimpse_muted") or []}})
    if CREATED["glimpses"]:
        DB.glimpses.delete_many({"glimpse_id": {"$in": CREATED["glimpses"]}})
        DB.glimpse_views.delete_many({"glimpse_id": {"$in": CREATED["glimpses"]}})
    if CREATED["files"]:
        DB.files.delete_many({"storage_path": {"$in": CREATED["files"]}})
    for mid in CREATED["messages"]:
        DB.messages.delete_one({"$or": [{"message_id": mid}, {"id": mid}]})
    for rid in CREATED["reports"]:
        DB.reports.delete_one({"id": rid})
    for uid in CREATED["users"]:
        DB.users.delete_one({"user_id": uid})
        DB.blocks.delete_many({"$or": [{"blocker_id": uid}, {"blocked_id": uid}]})
        DB.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        DB.sessions.delete_many({"user_id": uid})
        DB.contact_perms.delete_many({"$or": [{"owner_id": uid}, {"other_id": uid}]})
        DB.messages.delete_many({"$or": [{"sender_id": uid}, {"recipient_id": uid}]})


def _upload(s, ctype="image/png", name="g.png", data=PNG):
    r = s.post(f"{API}/upload", files={"file": (name, io.BytesIO(data), ctype)}, timeout=60)
    assert r.status_code == 200, r.text
    CREATED["files"].append(r.json()["path"])
    return r.json()["path"]


def _create(s, **body):
    r = s.post(f"{API}/glimpses", json=body, timeout=30)
    if r.status_code == 200:
        CREATED["glimpses"].append(r.json()["glimpse_id"])
    return r


def _file(s, path):
    return requests.get(f"{API}/files/{path}", params={"token": s.mt}, timeout=60)


S = {}


class TestCreate:
    def test_validation(self, U):
        a = U["ava"]
        assert _create(a, text="").status_code == 400
        assert _create(a, text="   ").status_code == 400
        assert _create(a, text="TEST_x", bg="neon").status_code == 400
        assert _create(a, text="TEST_x", audience="friends").status_code == 400
        assert _create(a, media_path="vybe/uploads/nobody/x.png").status_code == 400

    def test_media_must_be_own(self, U):
        p = _upload(U["maya"])
        assert _create(U["ava"], media_path=p).status_code == 400
        audio = _upload(U["ava"], "audio/mpeg", "a.mp3", b"ID3fake")
        assert _create(U["ava"], media_path=audio).status_code == 400

    def test_create_text_all(self, U):
        r = _create(U["ava"], text="TEST_hello glimpse", bg="aurora", audience="all")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["media_type"] == "text" and d["bg"] == "aurora" and d["audience"] == "all" and d["view_count"] == 0
        S["text"] = d["glimpse_id"]

    def test_create_close_photo(self, U):
        a = U["ava"]
        r = a.put(f"{API}/me/close-friends", json={"user_ids": [U["maya"].uid, a.uid]}, timeout=30)
        assert r.status_code == 200 and r.json()["user_ids"] == [U["maya"].uid]
        p = _upload(a)
        r = _create(a, media_path=p, text="TEST_close", audience="close", bg="gold")
        assert r.status_code == 200, r.text
        assert r.json()["media_type"] == "image" and r.json()["audience"] == "close"
        S["close"], S["close_path"] = r.json()["glimpse_id"], p


class TestAudience:
    def test_close_visible_only_to_close_friends(self, U):
        ava = U["ava"].uid
        m = [g["glimpse_id"] for g in U["maya"].get(f"{API}/glimpses/user/{ava}", timeout=30).json()]
        l = [g["glimpse_id"] for g in U["leo"].get(f"{API}/glimpses/user/{ava}", timeout=30).json()]
        assert S["close"] in m and S["text"] in m
        assert S["close"] not in l and S["text"] in l
        assert U["leo"].post(f"{API}/glimpses/{S['close']}/view", timeout=30).status_code == 404

    def test_others_dont_get_stats(self, U):
        g = next(g for g in U["leo"].get(f"{API}/glimpses/user/{U['ava'].uid}", timeout=30).json() if g["glimpse_id"] == S["text"])
        assert "view_count" not in g and "reactions" not in g

    def test_media_security(self, U):
        assert _file(U["maya"], S["close_path"]).status_code == 200
        assert _file(U["ava"], S["close_path"]).status_code == 200
        assert _file(U["leo"], S["close_path"]).status_code == 404

    def test_feed(self, U):
        rows = U["ava"].get(f"{API}/glimpses/feed", timeout=30).json()
        assert rows[0]["is_me"] is True and rows[0]["user"]["user_id"] == U["ava"].uid
        mine = {g["glimpse_id"] for g in rows[0]["glimpses"]}
        assert {S["text"], S["close"]} <= mine
        assert rows[0]["close"] is True
        for r in rows:
            assert "live_stream_id" in r and "has_unseen" in r

    def test_teen_cannot_see(self, U):
        teen = _register("TEST_teen", (datetime.now().date().replace(year=datetime.now().year - 15)).isoformat())
        r = teen.get(f"{API}/glimpses/user/{U['ava'].uid}", timeout=30)
        assert r.status_code in (200, 404)
        assert r.status_code == 404 or r.json() == []
        assert teen.post(f"{API}/glimpses/{S['text']}/view", timeout=30).status_code == 404


class TestInteractions:
    def test_view_and_seen(self, U):
        m = U["maya"]
        assert m.post(f"{API}/glimpses/{S['text']}/view", timeout=30).status_code == 200
        assert m.post(f"{API}/glimpses/{S['text']}/view", timeout=30).status_code == 200
        g = next(g for g in m.get(f"{API}/glimpses/user/{U['ava'].uid}", timeout=30).json() if g["glimpse_id"] == S["text"])
        assert g["seen"] is True
        v = U["ava"].get(f"{API}/glimpses/{S['text']}/viewers", timeout=30).json()
        assert v["view_count"] == 1 and v["viewers"][0]["user"]["user_id"] == m.uid

    def test_viewers_owner_only(self, U):
        assert U["maya"].get(f"{API}/glimpses/{S['text']}/viewers", timeout=30).status_code == 404

    def test_like_toggle(self, U):
        m = U["maya"]
        assert m.post(f"{API}/glimpses/{S['text']}/like", timeout=30).json()["liked"] is True
        assert U["ava"].get(f"{API}/glimpses/{S['text']}/viewers", timeout=30).json()["like_count"] == 1
        assert m.post(f"{API}/glimpses/{S['text']}/like", timeout=30).json()["liked"] is False
        assert U["ava"].get(f"{API}/glimpses/{S['text']}/viewers", timeout=30).json()["like_count"] == 0
        m.post(f"{API}/glimpses/{S['text']}/like", timeout=30)

    def test_react_once_per_person(self, U):
        m, gid = U["maya"], S["text"]
        assert m.post(f"{API}/glimpses/{gid}/react", json={"emoji": "👍"}, timeout=30).status_code == 400
        for _ in range(2):
            assert m.post(f"{API}/glimpses/{gid}/react", json={"emoji": "🔥"}, timeout=30).json()["emoji"] == "🔥"
        assert U["ava"].get(f"{API}/glimpses/{gid}/viewers", timeout=30).json()["reactions"].get("🔥") == 1
        assert m.post(f"{API}/glimpses/{gid}/react", json={"emoji": "❤️"}, timeout=30).json()["emoji"] == "❤️"
        U["leo"].post(f"{API}/glimpses/{gid}/react", json={"emoji": "❤️"}, timeout=30)
        rx = U["ava"].get(f"{API}/glimpses/{gid}/viewers", timeout=30).json()["reactions"]
        assert rx.get("🔥", 0) == 0 and rx.get("❤️") == 2

    def test_reply_goes_to_dm(self, U):
        m, gid = _register("TEST_replier", "1994-02-02"), S["text"]
        assert m.post(f"{API}/glimpses/{gid}/reply", json={"text": "  "}, timeout=30).status_code == 400
        assert U["ava"].post(f"{API}/glimpses/{gid}/reply", json={"text": "hi"}, timeout=30).status_code == 400
        r = m.post(f"{API}/glimpses/{gid}/reply", json={"text": "TEST_nice glimpse"}, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        CREATED["messages"].append(d.get("message_id") or d.get("id"))
        assert "Replied to your Glimpse" in d.get("text", "")
        assert U["ava"].get(f"{API}/glimpses/{gid}/viewers", timeout=30).json()["reply_count"] == 1
        msg = DB.messages.find_one({"sender_id": m.uid, "text": {"$regex": "TEST_nice glimpse"}}) or DB.messages.find_one({"text": {"$regex": "TEST_nice glimpse"}})
        assert msg is not None and msg["recipient_id"] == U["ava"].uid
        # 2nd reply while the request is pending is refused (DM request rules)
        r2 = m.post(f"{API}/glimpses/{gid}/reply", json={"text": "TEST_again"}, timeout=30)
        print("second reply:", r2.status_code, r2.text[:120])

    def test_report_glimpse(self, U):
        r = U["leo"].post(f"{API}/reports", json={"kind": "glimpse", "target_id": S["text"], "reason": "spam", "note": "TEST_"}, timeout=30)
        assert r.status_code == 200, r.text
        rep = DB.reports.find_one({"kind": "glimpse", "target_id": S["text"], "reporter_id": U["leo"].uid})
        assert rep and rep["owner_id"] == U["ava"].uid
        CREATED["reports"].append(rep["id"])
        assert U["leo"].post(f"{API}/reports", json={"kind": "glimpse", "target_id": S["close"], "reason": "spam"}, timeout=30).status_code == 404

    def test_mute_toggle(self, U):
        m, ava = U["maya"], U["ava"].uid
        ids = lambda: [r["user"]["user_id"] for r in m.get(f"{API}/glimpses/feed", timeout=30).json()]
        follows = DB.follows.find_one({"follower_id": m.uid, "following_id": ava})
        if follows:
            assert ava in ids()
        assert m.post(f"{API}/glimpses/mute/{ava}", timeout=30).json()["muted"] is True
        assert ava not in ids()
        assert m.post(f"{API}/glimpses/mute/{ava}", timeout=30).json()["muted"] is False
        if follows:
            assert ava in ids()

    def test_block_hides(self, U):
        t = _register("TEST_blocker", "1995-01-01")
        assert S["text"] in [g["glimpse_id"] for g in t.get(f"{API}/glimpses/user/{U['ava'].uid}", timeout=30).json()]
        assert t.post(f"{API}/blocks/{U['ava'].uid}", json={"chat": True, "call": True}, timeout=30).status_code == 200
        r = t.get(f"{API}/glimpses/user/{U['ava'].uid}", timeout=30)
        assert r.status_code == 404 or r.json() == []
        assert t.post(f"{API}/glimpses/{S['text']}/view", timeout=30).status_code == 404
        # blocked owner side: ava can't see the blocker's glimpses either
        r2 = _create(t, text="TEST_blocker glimpse")
        assert r2.status_code == 200
        assert U["ava"].post(f"{API}/glimpses/{r2.json()['glimpse_id']}/view", timeout=30).status_code == 404


class TestRevibe:
    def test_revibe_post(self, U):
        a = U["ava"]
        assert _create(a, revibe_post_id="post_doesnotexist").status_code == 404
        p = DB.posts.find_one({"user_id": {"$ne": a.uid}, "auto_hidden": {"$ne": True}, "image": {"$nin": [None, ""]}}, {"_id": 0, "post_id": 1, "user_id": 1})
        if not p:
            pytest.skip("no post to revibe")
        r = _create(a, revibe_post_id=p["post_id"], text="TEST_revibe")
        assert r.status_code == 200, r.text
        rv = r.json()["revibe"]
        assert rv["post_id"] == p["post_id"] and rv["user_id"] == p["user_id"] and rv["kind"] in ("drop", "rush")
        assert r.json()["media_type"] == "image" and r.json()["media_path"]
        # text-only post (no image) ReVibe -> what media_type do we get?
        tp = DB.posts.find_one({"user_id": {"$ne": a.uid}, "image": "", "auto_hidden": {"$ne": True}}, {"_id": 0, "post_id": 1})
        if tp:
            r3 = _create(a, revibe_post_id=tp["post_id"])
            print("text-only revibe:", r3.status_code, {k: r3.json().get(k) for k in ("media_type", "media_path", "text")} if r3.ok else r3.text)


class TestExpiryDelete:
    def test_expired_hidden(self, U):
        DB.glimpses.update_one({"glimpse_id": S["close"]}, {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(minutes=1)}})
        assert _file(U["maya"], S["close_path"]).status_code == 404
        m = [g["glimpse_id"] for g in U["maya"].get(f"{API}/glimpses/user/{U['ava'].uid}", timeout=30).json()]
        assert S["close"] not in m
        own = [g["glimpse_id"] for g in U["ava"].get(f"{API}/glimpses/feed", timeout=30).json()[0]["glimpses"]]
        assert S["close"] not in own

    def test_delete_owner_only(self, U):
        gid = S["text"]
        assert U["maya"].delete(f"{API}/glimpses/{gid}", timeout=30).status_code == 404
        assert U["ava"].delete(f"{API}/glimpses/{gid}", timeout=30).status_code == 200
        assert U["ava"].get(f"{API}/glimpses/{gid}/viewers", timeout=30).status_code == 404
        assert U["maya"].post(f"{API}/glimpses/{gid}/view", timeout=30).status_code == 404

    def test_deleted_media_404(self, U):
        a = U["ava"]
        p = _upload(a)
        r = _create(a, media_path=p, audience="all")
        assert r.status_code == 200
        assert _file(U["leo"], p).status_code == 200
        a.delete(f"{API}/glimpses/{r.json()['glimpse_id']}", timeout=30)
        assert _file(U["leo"], p).status_code == 404


class TestMediaEdge:
    def test_video_glimpse(self, U):
        p = _upload(U["ava"], "video/mp4", "v.mp4", b"\x00\x00\x00\x18ftypmp42fakevideo")
        r = _create(U["ava"], media_path=p)
        assert r.status_code == 200 and r.json()["media_type"] == "video"

    def test_post_image_reused_in_close_glimpse(self, U):
        """Same upload used for a public Drop and a Close Friends Glimpse: the Drop image must stay visible to everyone."""
        a = U["ava"]
        p = _upload(a)
        pr = a.post(f"{API}/posts", json={"image": p, "caption": "TEST_reuse"}, timeout=30)
        assert pr.status_code == 200, pr.text
        pid = pr.json().get("post_id")
        try:
            assert _file(U["leo"], p).status_code == 200
            r = _create(a, media_path=p, audience="close")
            assert r.status_code == 200
            code = _file(U["leo"], p).status_code
            print("public post image after close-glimpse reuse ->", code)
            assert code == 200, "public Drop image now 404s for non close friends (file locked to the Glimpse audience)"
        finally:
            DB.posts.delete_one({"post_id": pid})
