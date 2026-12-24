# Iteration 102: post-media privacy on /files, upload type/limit, avatar cleanup, Glimpse gifts, Live Glimpse on go-live.
# Run with -n 0. Cleans up by id: test glimpses/posts/streams/users/blocks/files created here; restores ava's avatar.
import io
import os
import uuid
from datetime import datetime, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
C = {"files": [], "glimpses": [], "posts": [], "streams": [], "users": [], "blocks": [], "follows": []}


def _login(email, pw="demo1234"):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {email}: {r.status_code} {r.text[:100]}")
    d = r.json()
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {d['token']}"})
    s.uid = d["user"]["user_id"]
    s.mt = s.get(f"{API}/auth/media-token", timeout=30).json()["token"]
    return s


def _register(bd):
    em = f"test_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "demo1234", "name": "TEST_user", "birthdate": bd}, timeout=30)
    assert r.status_code == 200, r.text
    C["users"].append(r.json()["user"]["user_id"])
    return _login(em)


def _jpg(col=(200, 40, 90)):
    from PIL import Image
    b = io.BytesIO()
    Image.new("RGB", (64, 48), col).save(b, "JPEG")
    return b.getvalue()


def _upload(s, data=None, name="t.jpg", ctype="image/jpeg"):
    r = s.post(f"{API}/upload", files={"file": (name, data or _jpg(), ctype)}, timeout=60)
    if r.status_code == 200:
        C["files"].append(r.json()["path"])
    return r


def _file(s, path):
    return requests.get(f"{API}/files/{path}", params={"token": s.mt}, timeout=60)


def _glimpse(s, **body):
    r = s.post(f"{API}/glimpses", json=body, timeout=30)
    assert r.status_code == 200, r.text
    C["glimpses"].append(r.json()["glimpse_id"])
    return r.json()["glimpse_id"]


@pytest.fixture(scope="module")
def S():
    ava, maya, leo = _login("ava@buddystream.app"), _login("maya@buddystream.app"), _login("leo@buddystream.app")
    orig = DB.users.find_one({"user_id": ava.uid}, {"_id": 0, "avatar": 1}).get("avatar")
    for a, b in [(maya.uid, ava.uid), (leo.uid, maya.uid)]:
        if not DB.follows.find_one({"follower_id": a, "following_id": b}):
            DB.follows.insert_one({"follower_id": a, "following_id": b, "created_at": datetime.now(timezone.utc)})
            C["follows"].append((a, b))
    yield {"ava": ava, "maya": maya, "leo": leo, "orig": orig}
    DB.users.update_one({"user_id": ava.uid}, {"$set": {"avatar": orig}})
    for a, b in C["follows"]:
        DB.follows.delete_one({"follower_id": a, "following_id": b})
    for a, b in C["blocks"]:
        DB.blocks.delete_one({"blocker_id": a, "blocked_id": b})
    for p in C["files"]:
        DB.files.update_one({"storage_path": p}, {"$set": {"is_deleted": True}})
    if C["glimpses"]:
        DB.glimpses.update_many({"glimpse_id": {"$in": C["glimpses"]}}, {"$set": {"deleted": True}})
    if C["posts"]:
        DB.posts.delete_many({"post_id": {"$in": C["posts"]}})
    if C["streams"]:
        DB.streams.update_many({"stream_id": {"$in": C["streams"]}}, {"$set": {"is_live": False}})
        DB.glimpses.update_many({"live_stream_id": {"$in": C["streams"]}}, {"$set": {"deleted": True}})
    if C["users"]:
        DB.users.update_many({"user_id": {"$in": C["users"]}}, {"$set": {"deleted_at": datetime.now(timezone.utc)}})


# ---- Upload: normal OK, SVG/HTML 415 ----
class TestUpload:
    def test_jpg_ok(self, S):
        r = _upload(S["ava"])
        assert r.status_code == 200 and "/uploads/" in r.json()["path"]

    @pytest.mark.parametrize("name,ctype", [("x.svg", "image/svg+xml"), ("x.html", "text/html")])
    def test_script_types_415(self, S, name, ctype):
        r = _upload(S["ava"], b"<svg onload=alert(1)></svg>", name, ctype)
        assert r.status_code == 415, r.text


# ---- Post media privacy ----
class TestPostMediaPrivacy:
    def test_block_and_age_group(self, S):
        ava, maya, leo = S["ava"], S["maya"], S["leo"]
        path = _upload(ava).json()["path"]
        r = ava.post(f"{API}/posts", json={"image": path, "caption": "TEST_privacy"}, timeout=30)
        assert r.status_code == 200, r.text
        C["posts"].append(r.json()["post_id"])
        assert _file(ava, path).status_code == 200  # owner
        assert _file(maya, path).status_code == 200  # follower, public
        assert _file(leo, path).status_code == 200  # non-follower, public
        teen = _register("2011-03-01")
        assert _file(teen, path).status_code == 404, "teen must not open adult post media"
        # ava blocks maya -> maya gets 404
        rb = ava.post(f"{API}/blocks/{maya.uid}", json={"chat": True, "call": True}, timeout=30)
        assert rb.status_code == 200, rb.text
        C["blocks"].append((ava.uid, maya.uid))
        blocked = _file(maya, path).status_code
        ava.delete(f"{API}/blocks/{maya.uid}", timeout=30)
        assert blocked == 404, f"blocked viewer got {blocked} for post media"


# ---- Avatar cleanup ----
class TestAvatarCleanup:
    def test_replace_then_remove(self, S):
        ava, maya = S["ava"], S["maya"]
        p1 = _upload(ava).json()["path"]
        assert ava.patch(f"{API}/me", json={"avatar": p1}, timeout=30).status_code == 200
        assert _file(maya, p1).status_code == 200
        p2 = _upload(ava, _jpg((10, 200, 30))).json()["path"]
        assert ava.patch(f"{API}/me", json={"avatar": p2}, timeout=30).status_code == 200
        assert _file(maya, p1).status_code == 404
        assert _file(ava, p1).status_code == 404
        assert DB.files.find_one({"storage_path": p1})["is_deleted"] is True
        assert _file(maya, p2).status_code == 200
        assert ava.patch(f"{API}/me", json={"avatar": ""}, timeout=30).status_code == 200
        assert _file(ava, p2).status_code == 404
        assert DB.users.find_one({"user_id": ava.uid})["avatar"] in (None, "")
        # restore
        DB.users.update_one({"user_id": ava.uid}, {"$set": {"avatar": S["orig"]}})

    def test_avatar_reused_in_post_kept(self, S):
        ava = S["ava"]
        p1 = _upload(ava).json()["path"]
        assert ava.patch(f"{API}/me", json={"avatar": p1}, timeout=30).status_code == 200
        r = ava.post(f"{API}/posts", json={"image": p1, "caption": "TEST_avatar_post"}, timeout=30)
        assert r.status_code == 200
        C["posts"].append(r.json()["post_id"])
        assert ava.patch(f"{API}/me", json={"avatar": ""}, timeout=30).status_code == 200
        assert _file(ava, p1).status_code == 200, "avatar still used by a post must not be deleted"
        DB.users.update_one({"user_id": ava.uid}, {"$set": {"avatar": S["orig"]}})


# ---- Glimpse gifts ----
class TestGlimpseGifts:
    def _coins(self, uid):
        return DB.users.find_one({"user_id": uid}, {"coins": 1}).get("coins", 0)

    def test_gift_flow(self, S):
        ava, maya = S["ava"], S["maya"]
        gid = _glimpse(ava, text="TEST_gift glimpse", bg="gold")
        c0, d0 = self._coins(maya.uid), DB.users.find_one({"user_id": ava.uid}).get("diamonds_earned", 0)
        eid = f"TEST_{uuid.uuid4().hex[:16]}"
        r = maya.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": eid}, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["ok"] and d["gift_id"] == "rose" and d["coins"] == 1 and d["balance"] == c0 - 1
        assert self._coins(maya.uid) == c0 - 1
        assert DB.users.find_one({"user_id": ava.uid}).get("diamonds_earned", 0) == d0 + 1
        ev = DB.glimpse_gifts.find_one({"eid": eid, "sender_id": maya.uid})
        assert ev
        # duplicate
        r2 = maya.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": eid}, timeout=30)
        assert r2.status_code == 200 and r2.json().get("duplicate") is True
        assert self._coins(maya.uid) == c0 - 1
        # owner sees counts
        mine = [g for g in ava.get(f"{API}/glimpses/user/{ava.uid}", timeout=30).json() if g["glimpse_id"] == gid][0]
        assert mine["gift_count"] == 1 and mine["gift_coins"] == 1
        theirs = [g for g in maya.get(f"{API}/glimpses/user/{ava.uid}", timeout=30).json() if g["glimpse_id"] == gid][0]
        assert "gift_count" not in theirs
        # own glimpse
        r3 = ava.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": f"TEST_{uuid.uuid4().hex[:12]}"}, timeout=30)
        assert r3.status_code == 400
        # bad gift / short event id
        assert maya.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "nope_x", "event_id": f"TEST_{uuid.uuid4().hex[:12]}"}, timeout=30).status_code == 400
        assert maya.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": "short"}, timeout=30).status_code == 422

    def test_ledger_entries(self, S):
        ev = DB.glimpse_gifts.find_one({"sender_id": S["maya"].uid, "eid": {"$regex": "^TEST_"}}, sort=[("created_at", -1)])
        assert ev
        rows = list(DB.transactions.find({"ref": ev["id"]}, {"_id": 0}))
        n = len(rows)
        assert {(r["type"], r["amount"]) for r in rows} == {("gift_sent", -1), ("gift_received", 1)}, rows
        assert n == 2, f"ledger rows for {ev['id']}: {n}"

    def test_not_enough_coins_402(self, S):
        ava = S["ava"]
        gid = _glimpse(ava, text="TEST_gift poor", bg="gold")
        poor = _register("1995-01-01")
        DB.users.update_one({"user_id": poor.uid}, {"$set": {"coins": 0}})
        r = poor.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": f"TEST_{uuid.uuid4().hex[:12]}"}, timeout=30)
        assert r.status_code == 402, r.text
        assert DB.glimpse_gifts.count_documents({"sender_id": poor.uid}) == 0

    def test_minor_blocked(self, S):
        gid = _glimpse(S["ava"], text="TEST_gift teen", bg="gold")
        teen = _register("2010-06-01")
        r = teen.post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": f"TEST_{uuid.uuid4().hex[:12]}"}, timeout=30)
        assert r.status_code == 403, r.text

    def test_close_friends_404(self, S):
        gid = _glimpse(S["ava"], text="TEST_gift close", bg="gold", audience="close")
        c0 = self._coins(S["maya"].uid)
        r = S["maya"].post(f"{API}/glimpses/{gid}/gift", json={"gift_id": "rose", "event_id": f"TEST_{uuid.uuid4().hex[:12]}"}, timeout=30)
        assert r.status_code == 404, r.text
        assert self._coins(S["maya"].uid) == c0


# ---- Live Glimpse ----
class TestLiveGlimpse:
    def test_go_live_creates_and_end_removes(self, S):
        maya, leo = S["maya"], S["leo"]
        r = maya.post(f"{API}/streams", json={"title": "TEST_live glimpse", "category": "Just Chatting"}, timeout=30)
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        C["streams"].append(sid)
        g = DB.glimpses.find_one({"live_stream_id": sid}, {"_id": 0})
        assert g and g["text"].startswith("🔴 LIVE now") and g["user_id"] == maya.uid
        feed = leo.get(f"{API}/glimpses/feed", timeout=30).json()
        row = next((x for x in feed if x["user"]["user_id"] == maya.uid), None)
        assert row and row["live_stream_id"] == sid
        assert any(x["glimpse_id"] == g["glimpse_id"] for x in row["glimpses"])
        for _ in range(4):
            lr = leo.get(f"{API}/streams/{sid}/live", timeout=30)
            assert lr.status_code == 200, lr.text
        assert maya.post(f"{API}/streams/{sid}/end", timeout=30).status_code == 200
        feed2 = leo.get(f"{API}/glimpses/feed", timeout=30).json()
        row2 = next((x for x in feed2 if x["user"]["user_id"] == maya.uid), None)
        assert not row2 or not any(x["glimpse_id"] == g["glimpse_id"] for x in row2["glimpses"])
        ug = maya.get(f"{API}/glimpses/user/{maya.uid}", timeout=30).json()
        assert not any(x["glimpse_id"] == g["glimpse_id"] for x in ug)
        ug2 = leo.get(f"{API}/glimpses/user/{maya.uid}", timeout=30).json()
        assert not any(x["glimpse_id"] == g["glimpse_id"] for x in ug2)
