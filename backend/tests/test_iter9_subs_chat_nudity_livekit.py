# Iteration 9: subscriber-only stream chat, persisted nudity warning + sweep-applied ban, login notice, LiveKit token 503, quick regression
import os
import sys
import uuid
import asyncio
from datetime import datetime, timedelta, timezone
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
ADMIN = {"email": "aremasin@gmail.com", "password": "demo"}
PW = "demo1234"
CREATED_USERS, CREATED_STREAMS, CREATED_CHAT = [], [], []

sys.path.insert(0, "/app/backend")
import server  # noqa: E402  (test helper access to nudity_strike)
LOOP = asyncio.new_event_loop()


def run(coro):
    return LOOP.run_until_complete(coro)


def utcnow():
    return datetime.now(timezone.utc)


def _register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    return {"email": email, "id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _login(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"user": d["user"], "id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _go_live(u):
    r = requests.post(f"{API}/streams", headers=u["h"], json={"title": "TEST_live", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    CREATED_STREAMS.append(sid)
    return sid


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for cid in CREATED_CHAT:
        mdb.stream_chat.delete_one({"id": cid})
    for sid in CREATED_STREAMS:
        mdb.streams.delete_one({"stream_id": sid})
        mdb.stream_frames.delete_one({"stream_id": sid})
    for uid in CREATED_USERS:
        mdb.users.delete_one({"user_id": uid})
        mdb.moderation_events.delete_many({"user_id": uid})
        mdb.user_sessions.delete_many({"user_id": uid})


@pytest.fixture(scope="module")
def leo():
    return _login("leo@buddystream.app", PW)


@pytest.fixture(scope="module")
def maya():
    return _login("maya@buddystream.app", PW)


@pytest.fixture(scope="module")
def sam():
    return _login("sam@buddystream.app", PW)


@pytest.fixture(scope="module")
def admin():
    return _login("aremasin@gmail.com", "8643543188")


@pytest.fixture(scope="module")
def leo_sid(leo):
    s = mdb.streams.find_one({"user_id": leo["id"], "is_live": True}, {"_id": 0, "stream_id": 1})
    if not s:
        pytest.skip("Leo has no live stream")
    yield s["stream_id"]
    mdb.streams.update_one({"stream_id": s["stream_id"]}, {"$set": {"subs_only_chat": False}})


# ---- Subscriber-only chat ----
class TestSubsOnlyChat:
    def test_host_enables_subs_only(self, leo, leo_sid):
        r = requests.post(f"{API}/streams/{leo_sid}/settings", headers=leo["h"], json={"subs_only_chat": True})
        assert r.status_code == 200, r.text
        assert r.json()["subs_only_chat"] is True
        lv = requests.get(f"{API}/streams/{leo_sid}/live", headers=leo["h"]).json()
        assert lv["subs_only_chat"] is True

    def test_non_host_cannot_change_setting(self, sam, leo_sid):
        r = requests.post(f"{API}/streams/{leo_sid}/settings", headers=sam["h"], json={"subs_only_chat": False})
        assert r.status_code == 404

    def test_non_subscriber_rejected(self, sam, leo_sid):
        r = requests.post(f"{API}/streams/{leo_sid}/chat", headers=sam["h"], json={"text": "TEST_hello from sam"})
        assert r.status_code == 403, r.text
        assert "subscribers only" in r.json()["detail"]

    @pytest.mark.parametrize("who", ["maya", "leo", "admin"])
    def test_allowed_chatters(self, who, request, leo_sid):
        u = request.getfixturevalue(who)
        r = requests.post(f"{API}/streams/{leo_sid}/chat", headers=u["h"], json={"text": f"TEST_hi from {who}"})
        assert r.status_code == 200, r.text
        CREATED_CHAT.append(r.json()["id"])
        assert r.json()["text"] == f"TEST_hi from {who}"

    def test_subscriber_chat_flagged_sub(self, maya, leo_sid):
        lv = requests.get(f"{API}/streams/{leo_sid}/live", headers=maya["h"]).json()
        mine = [c for c in lv["chat"] if c["text"] == "TEST_hi from maya"]
        assert mine and mine[-1]["sub"] is True

    def test_disable_reopens_chat(self, leo, sam, leo_sid):
        r = requests.post(f"{API}/streams/{leo_sid}/settings", headers=leo["h"], json={"subs_only_chat": False})
        assert r.status_code == 200 and r.json()["subs_only_chat"] is False
        r = requests.post(f"{API}/streams/{leo_sid}/chat", headers=sam["h"], json={"text": "TEST_sam open chat"})
        assert r.status_code == 200, r.text
        CREATED_CHAT.append(r.json()["id"])


# ---- Nudity warning persistence + sweep ban ----
class TestNudityStrikes:
    def test_first_strike_persisted_and_sticky(self):
        u = _register("nude1")
        sid = _go_live(u)
        run(server.nudity_strike(sid, u["id"]))
        s = mdb.streams.find_one({"stream_id": sid})
        assert s["paused_reason"] == "nudity_warning" and s["paused"] is True
        wu = s["warning_until"].replace(tzinfo=timezone.utc)
        assert 20 <= (wu - utcnow()).total_seconds() <= 31
        # heartbeat / pause / frame must not clear it; resume = 409
        assert requests.post(f"{API}/streams/{sid}/heartbeat", headers=u["h"]).status_code == 200
        assert requests.post(f"{API}/streams/{sid}/pause", headers=u["h"]).status_code == 200
        assert requests.post(f"{API}/streams/{sid}/resume", headers=u["h"]).status_code == 409
        assert mdb.streams.find_one({"stream_id": sid})["paused_reason"] == "nudity_warning"
        lv = requests.get(f"{API}/streams/{sid}/live", headers=u["h"]).json()
        assert lv["is_live"] is True and lv["paused_reason"] == "nudity_warning"
        # user not banned yet
        assert mdb.users.find_one({"user_id": u["id"]}).get("banned_until") is None
        TestNudityStrikes.u1, TestNudityStrikes.sid1 = u, sid

    def test_sweep_applies_ban_after_warning(self, sam):
        u, sid = TestNudityStrikes.u1, TestNudityStrikes.sid1
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"warning_until": utcnow() - timedelta(seconds=1)}})
        r = requests.get(f"{API}/streams", headers=sam["h"])
        assert r.status_code == 200
        assert sid not in [x["stream_id"] for x in r.json()]
        s = mdb.streams.find_one({"stream_id": sid})
        assert s["is_live"] is False and s["ended_reason"] == "nudity_ban"
        usr = mdb.users.find_one({"user_id": u["id"]})
        assert usr["nudity_strikes"] == 1 and usr["pending_notice"] == "nudity_final_warning"
        left = (usr["banned_until"].replace(tzinfo=timezone.utc) - utcnow()).total_seconds()
        assert 86000 < left <= 86400
        # banned user: token + login rejected
        assert requests.get(f"{API}/auth/me", headers=u["h"]).status_code == 403
        r = requests.post(f"{API}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert r.status_code == 403 and "banned until" in r.json()["detail"]

    def test_sweep_via_live_endpoint(self, sam):
        u = _register("nude2")
        sid = _go_live(u)
        run(server.nudity_strike(sid, u["id"]))
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"warning_until": utcnow() - timedelta(seconds=1)}})
        lv = requests.get(f"{API}/streams/{sid}/live", headers=sam["h"]).json()
        assert lv["is_live"] is False
        assert mdb.users.find_one({"user_id": u["id"]})["pending_notice"] == "nudity_final_warning"

    def test_login_returns_notice_after_ban_expires(self):
        u = TestNudityStrikes.u1
        mdb.users.update_one({"user_id": u["id"]}, {"$set": {"banned_until": utcnow() - timedelta(minutes=1)}})
        r = requests.post(f"{API}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert r.status_code == 200, r.text
        d = r.json()["user"]
        assert d["notice"] == "nudity_final_warning"
        for k in ("email", "role", "comments_enabled"):
            assert k in d
        h = {"Authorization": f"Bearer {r.json()['token']}"}
        assert requests.post(f"{API}/me/ack-notice", headers=h).status_code == 200
        assert requests.get(f"{API}/auth/me", headers=h).json()["notice"] is None
        TestNudityStrikes.h1 = h

    def test_second_strike_permanent_ban(self):
        u = TestNudityStrikes.u1
        h = TestNudityStrikes.h1
        r = requests.post(f"{API}/streams", headers=h, json={"title": "TEST_live2"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        CREATED_STREAMS.append(sid)
        run(server.nudity_strike(sid, u["id"]))
        usr = mdb.users.find_one({"user_id": u["id"]})
        assert usr.get("suspended") is True and usr.get("suspended_reason") == "nudity"
        assert mdb.streams.find_one({"stream_id": sid})["is_live"] is False
        r = requests.post(f"{API}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert r.status_code == 403


# ---- LiveKit token without keys ----
class TestLiveKit:
    def test_token_503_stream(self, maya, leo_sid):
        r = requests.post(f"{API}/livekit/token", headers=maya["h"], json={"room_type": "stream", "id": leo_sid})
        assert r.status_code == 503
        assert r.json()["detail"] == "Live audio/video isn't set up yet"

    def test_token_503_call(self, maya):
        r = requests.post(f"{API}/livekit/token", headers=maya["h"], json={"room_type": "call", "id": "call_x"})
        assert r.status_code == 503

    def test_token_requires_auth(self):
        assert requests.post(f"{API}/livekit/token", json={"room_type": "call", "id": "x"}).status_code == 401

    def test_media_ready_false(self, maya, leo_sid):
        r = requests.get(f"{API}/streams/{leo_sid}", headers=maya["h"])
        assert r.status_code == 200 and r.json()["media_ready"] is False


# ---- Quick regression ----
class TestRegression:
    def test_feed_and_post_comments(self, maya):
        r = requests.get(f"{API}/feed", headers=maya["h"])
        assert r.status_code == 200
        posts = r.json() if isinstance(r.json(), list) else r.json().get("posts", [])
        assert len(posts) > 0
        pid = posts[0]["post_id"]
        assert requests.get(f"{API}/posts/{pid}", headers=maya["h"]).status_code == 200
        assert requests.get(f"{API}/posts/{pid}/comments", headers=maya["h"]).status_code == 200
