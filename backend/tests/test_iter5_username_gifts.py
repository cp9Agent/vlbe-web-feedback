# Iteration 5: gift catalog (14 gifts), PATCH /me username, nudity_warning pause persistence
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
mongo = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]


def _register(prefix):
    suffix = uuid.uuid4().hex[:6]
    r = requests.post(f"{BASE_URL}/api/auth/register", json={
        "email": f"test_{prefix}_{suffix}@example.com", "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "user": d["user"], "h": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module")
def u1():
    u = _register("un1")
    yield u
    mongo.users.delete_one({"user_id": u["user"]["user_id"]})


@pytest.fixture(scope="module")
def u2():
    u = _register("un2")
    yield u
    mongo.users.delete_one({"user_id": u["user"]["user_id"]})


# Gift catalog
class TestGiftCatalog:
    def test_catalog_14_gifts(self, u1):
        r = requests.get(f"{BASE_URL}/api/gifts/catalog", headers=u1["h"])
        assert r.status_code == 200
        gifts = r.json()["gifts"]
        assert len(gifts) == 14
        by = {g["id"]: g for g in gifts}
        for gid, coins in [("supercar", 2500), ("yacht", 5000), ("galaxy", 10000), ("universe", 25000), ("world", 50000)]:
            assert by[gid]["coins"] == coins
        for g in gifts:
            assert g.get("color2") and g.get("anim"), g


# PATCH /me username
class TestUsername:
    def test_valid_change(self, u1):
        new = f"test_{uuid.uuid4().hex[:8]}"
        r = requests.patch(f"{BASE_URL}/api/me", headers=u1["h"], json={"username": "@" + new.upper()})
        assert r.status_code == 200, r.text
        assert r.json()["username"] == new
        me = requests.get(f"{BASE_URL}/api/auth/me", headers=u1["h"]).json()
        assert me["username"] == new
        u1["new_username"] = new

    def test_taken_409(self, u1, u2):
        r = requests.patch(f"{BASE_URL}/api/me", headers=u2["h"], json={"username": "maya"})
        assert r.status_code == 409, r.text
        r2 = requests.patch(f"{BASE_URL}/api/me", headers=u2["h"], json={"username": u1.get("new_username", u1["user"]["username"])})
        assert r2.status_code == 409

    def test_same_own_username_ok(self, u1):
        me = requests.get(f"{BASE_URL}/api/auth/me", headers=u1["h"]).json()
        r = requests.patch(f"{BASE_URL}/api/me", headers=u1["h"], json={"username": me["username"]})
        assert r.status_code == 200

    @pytest.mark.parametrize("bad", ["ab", "bad name", "bad-name!", "x" * 21, "émoji"])
    def test_invalid_400(self, u2, bad):
        r = requests.patch(f"{BASE_URL}/api/me", headers=u2["h"], json={"username": bad})
        assert r.status_code == 400, f"{bad}: {r.status_code} {r.text}"

    def test_demo_unchanged(self):
        assert mongo.users.find_one({"email": "maya@buddystream.app"})["username"] == "maya"


# nudity_warning pause must persist
class TestNudityWarningPersist:
    @pytest.fixture(scope="class")
    def stream(self, u1):
        r = requests.post(f"{BASE_URL}/api/streams", headers=u1["h"], json={"title": "TEST_stream", "category": "Just Chatting"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        mongo.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "nudity_warning"}})
        yield sid
        mongo.streams.delete_one({"stream_id": sid})
        mongo.stream_frames.delete_many({"stream_id": sid})

    def _reason(self, sid):
        s = mongo.streams.find_one({"stream_id": sid})
        return s.get("paused_reason"), s.get("paused")

    def test_heartbeat(self, u1, stream):
        r = requests.post(f"{BASE_URL}/api/streams/{stream}/heartbeat", headers=u1["h"])
        assert r.status_code == 200
        assert self._reason(stream) == ("nudity_warning", True)

    def test_frame(self, u1, stream):
        r = requests.post(f"{BASE_URL}/api/streams/{stream}/frame", headers=u1["h"],
                          files={"file": ("f.jpg", b"\xff\xd8\xff\xe0" + b"0" * 100, "image/jpeg")})
        print("frame", r.status_code)
        assert self._reason(stream) == ("nudity_warning", True)

    def test_pause(self, u1, stream):
        r = requests.post(f"{BASE_URL}/api/streams/{stream}/pause", headers=u1["h"])
        assert r.status_code == 200
        assert self._reason(stream) == ("nudity_warning", True)

    def test_resume(self, u1, stream):
        r = requests.post(f"{BASE_URL}/api/streams/{stream}/resume", headers=u1["h"])
        print("resume", r.status_code, r.text)
        assert self._reason(stream) == ("nudity_warning", True)

    def test_live_reports_reason(self, u1, stream):
        r = requests.get(f"{BASE_URL}/api/streams/{stream}/live", headers=u1["h"])
        assert r.status_code == 200
        assert r.json().get("paused_reason") == "nudity_warning"
