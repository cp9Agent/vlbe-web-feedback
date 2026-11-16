# Iteration 13: retest iter12 bugs - Top 8 order + follow filter (save & read), non-audio song 400, profile_views throttle/ghost
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
CREATED = []
MP3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x64" + b"\x00" * 2048
PNG = bytes.fromhex("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")


def _register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _login(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}, "user": d["user"]}


def _follow_set(me, uid, want=True):
    st = requests.get(f"{API}/users/{uid}", headers=me["h"]).json()["is_following"]
    if st != want:
        requests.post(f"{API}/users/{uid}/follow", headers=me["h"])
    assert requests.get(f"{API}/users/{uid}", headers=me["h"]).json()["is_following"] == want


def _tf(me):
    return [u["user_id"] for u in requests.get(f"{API}/users/{me['id']}", headers=me["h"]).json()["top_friends"]]


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for uid in CREATED:
        for f in mdb.follows.find({"$or": [{"follower_id": uid}, {"following_id": uid}]}, {"_id": 1}):
            mdb.follows.delete_one({"_id": f["_id"]})
        for f in mdb.files.find({"owner_id": uid}, {"_id": 1}):
            mdb.files.delete_one({"_id": f["_id"]})
        for f in mdb.profile_views.find({"$or": [{"target": uid}, {"viewer": uid}]}, {"_id": 1}):
            mdb.profile_views.delete_one({"_id": f["_id"]})
        mdb.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def users():
    return {"a": _register("t8A"), "b": _register("t8B"), "c": _register("t8C"), "d": _register("t8D")}


class TestTop8:
    def test_order_preserved(self, users):
        a, b, c, d = users["a"], users["b"], users["c"], users["d"]
        for x in (b, c, d):
            _follow_set(a, x["id"], True)
        for order in ([d["id"], b["id"], c["id"]], [c["id"], d["id"], b["id"]], [b["id"], c["id"], d["id"]]):
            r = requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": order})
            assert r.status_code == 200, r.text
            assert _tf(a) == order

    def test_unfollowed_rejected_on_save(self, users):
        a, b, c = users["a"], users["b"], users["c"]
        e = _register("t8E")  # a doesn't follow e
        r = requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": [e["id"], c["id"], b["id"]]})
        assert r.status_code == 200
        assert _tf(a) == [c["id"], b["id"]]
        stored = mdb.users.find_one({"user_id": a["id"]}, {"top_friends": 1})["top_friends"]
        assert e["id"] not in stored

    def test_unfollow_drops_on_read(self, users):
        a, b, c, d = users["a"], users["b"], users["c"], users["d"]
        requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": [d["id"], c["id"], b["id"]]})
        _follow_set(a, c["id"], False)
        assert _tf(a) == [d["id"], b["id"]]
        # visitor view also filtered
        tfv = [u["user_id"] for u in requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()["top_friends"]]
        assert tfv == [d["id"], b["id"]]
        _follow_set(a, c["id"], True)


class TestSongAudioOnly:
    def test_image_as_song_400(self, users):
        a = users["a"]
        r = requests.post(f"{API}/upload", headers=a["h"], files={"file": ("pic.png", PNG, "image/png")})
        assert r.status_code == 200, r.text
        p = r.json()["path"]
        r = requests.patch(f"{API}/me", headers=a["h"], json={"song": {"path": p, "title": "TEST_x"}})
        assert r.status_code == 400 and "audio" in r.json()["detail"].lower(), r.text
        assert requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["song"] is None

    def test_audio_as_song_ok(self, users):
        a = users["a"]
        p = requests.post(f"{API}/upload", headers=a["h"], files={"file": ("s.mp3", MP3, "audio/mpeg")}).json()["path"]
        r = requests.patch(f"{API}/me", headers=a["h"], json={"song": {"path": p, "title": "TEST_song"}})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["song"]["path"] == p


class TestProfileViewsThrottle:
    def test_once_per_visitor(self, users):
        a = users["a"]
        b, c = _register("t8V1"), _register("t8V2")  # fresh visitors (b/c already viewed a earlier)
        v0 = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_views"]
        v1 = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()["profile_views"]
        v2 = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()["profile_views"]
        v3 = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()["profile_views"]
        assert v1 == v0 + 1 and v2 == v1 and v3 == v1, (v0, v1, v2, v3)
        v4 = requests.get(f"{API}/users/{a['id']}", headers=c["h"]).json()["profile_views"]
        assert v4 == v1 + 1

    def test_ghost_admin_not_counted(self, users):
        a = users["a"]
        adm = _login("aremasin@gmail.com", "8643543188")
        v0 = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_views"]
        v1 = requests.get(f"{API}/users/{a['id']}", headers=adm["h"]).json()["profile_views"]
        assert v1 == v0

    def test_expired_window_counts_again(self, users):
        a, b = users["a"], users["b"]
        from datetime import datetime, timedelta, timezone
        mdb.profile_views.update_many({"target": a["id"], "viewer": b["id"]}, {"$set": {"at": datetime.now(timezone.utc) - timedelta(hours=7)}})
        v0 = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_views"]
        v1 = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()["profile_views"]
        assert v1 == v0 + 1


class TestFeedRegression:
    def test_feed_streams_users(self, users):
        a = users["a"]
        for ep in ("/feed", "/streams", "/users"):
            r = requests.get(f"{API}{ep}", headers=a["h"])
            assert r.status_code == 200 and isinstance(r.json(), list), ep
