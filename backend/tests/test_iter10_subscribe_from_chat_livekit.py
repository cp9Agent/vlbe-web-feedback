# Iteration 10: subscribe-from-chat (subs-only chat -> subscribe -> chat allowed), LiveKit not configured (503 / media_ready false), regression
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
PW = "demo1234"
LEO_SID = "live_d31f2d824102"
STATE = {"users": [], "chat": [], "subs_made": 0}


def _register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    STATE["users"].append(d["user"]["user_id"])
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _login(email):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": PW})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module")
def leo():
    return _login("leo@buddystream.app")


@pytest.fixture(scope="module")
def viewer():
    return _register("iter10v")


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    leo_id = mdb.users.find_one({"email": "leo@buddystream.app"}, {"user_id": 1})["user_id"]
    mdb.streams.update_one({"stream_id": LEO_SID}, {"$set": {"subs_only_chat": False}})
    for cid in STATE["chat"]:
        mdb.stream_chat.delete_one({"id": cid})
    for uid in STATE["users"]:
        for sub in mdb.subscriptions.find({"subscriber_id": uid}, {"_id": 1}):
            mdb.subscriptions.delete_one({"_id": sub["_id"]})
        for tx in mdb.transactions.find({"$or": [{"user_id": uid}, {"user_id": leo_id, "from": uid}]}, {"_id": 1}):
            mdb.transactions.delete_one({"_id": tx["_id"]})
        mdb.users.delete_one({"user_id": uid})
    if STATE["subs_made"]:
        amt = 20 * STATE["subs_made"]
        mdb.users.update_one({"user_id": leo_id}, {"$inc": {"diamonds_earned": -amt, "diamonds_balance": -amt}})


# --- LiveKit not configured ---
class TestLiveKitNotConfigured:
    def test_token_stream_503(self, viewer):
        r = requests.post(f"{API}/livekit/token", headers=viewer["h"], json={"room_type": "stream", "id": LEO_SID})
        assert r.status_code == 503
        assert "set up" in r.json()["detail"]

    def test_token_host_503(self, leo):
        r = requests.post(f"{API}/livekit/token", headers=leo["h"], json={"room_type": "stream", "id": LEO_SID})
        assert r.status_code == 503

    def test_token_requires_auth(self):
        r = requests.post(f"{API}/livekit/token", json={"room_type": "stream", "id": LEO_SID})
        assert r.status_code == 401

    def test_stream_media_ready_false(self, viewer):
        r = requests.get(f"{API}/streams/{LEO_SID}", headers=viewer["h"])
        assert r.status_code == 200
        d = r.json()
        assert d["media_ready"] is False
        assert d["is_live"] is True

    def test_streams_list_media_ready_false(self, viewer):
        r = requests.get(f"{API}/streams", headers=viewer["h"])
        assert r.status_code == 200
        items = r.json() if isinstance(r.json(), list) else r.json().get("streams", [])
        assert all(s.get("media_ready") is False for s in items if "media_ready" in s)


# --- Subscribe from subs-only chat ---
class TestSubscribeFromChat:
    def test_new_user_has_enough_coins(self, viewer):
        r = requests.get(f"{API}/wallet", headers=viewer["h"])
        assert r.status_code == 200
        assert r.json()["coins"] >= 20

    def test_host_enables_subs_only(self, leo):
        r = requests.post(f"{API}/streams/{LEO_SID}/settings", headers=leo["h"], json={"subs_only_chat": True})
        assert r.status_code == 200
        assert r.json()["subs_only_chat"] is True
        lv = requests.get(f"{API}/streams/{LEO_SID}/live", headers=leo["h"]).json()
        assert lv["subs_only_chat"] is True

    def test_unsubscribed_viewer_blocked(self, viewer, leo):
        prof = requests.get(f"{API}/users/{leo['id']}", headers=viewer["h"]).json()
        assert prof["sub_enabled"] is True and prof["is_subscribed"] is False and prof["sub_price"] == 20
        r = requests.post(f"{API}/streams/{LEO_SID}/chat", headers=viewer["h"], json={"text": "TEST_hello before sub"})
        assert r.status_code == 403
        assert "subscribers only" in r.json()["detail"]

    def test_subscribe_then_chat(self, viewer, leo):
        before = requests.get(f"{API}/wallet", headers=viewer["h"]).json()["coins"]
        r = requests.post(f"{API}/users/{leo['id']}/subscribe", headers=viewer["h"])
        assert r.status_code == 200, r.text
        STATE["subs_made"] += 1
        d = r.json()
        assert d["is_subscribed"] is True and d["balance"] == before - 20
        prof = requests.get(f"{API}/users/{leo['id']}", headers=viewer["h"]).json()
        assert prof["is_subscribed"] is True
        r = requests.post(f"{API}/streams/{LEO_SID}/chat", headers=viewer["h"], json={"text": "TEST_hello after sub"})
        assert r.status_code == 200, r.text
        msg = r.json()
        STATE["chat"].append(msg["id"])
        lv = requests.get(f"{API}/streams/{LEO_SID}/live", headers=viewer["h"]).json()
        m = [c for c in lv["chat"] if c["id"] == msg["id"]]
        assert m and m[0]["sub"] is True

    def test_poor_viewer_402(self, leo):
        poor = _register("iter10p")
        mdb.users.update_one({"user_id": poor["id"]}, {"$set": {"coins": 5}})
        r = requests.post(f"{API}/users/{leo['id']}/subscribe", headers=poor["h"])
        assert r.status_code == 402

    def test_host_disables_subs_only(self, leo):
        r = requests.post(f"{API}/streams/{LEO_SID}/settings", headers=leo["h"], json={"subs_only_chat": False})
        assert r.status_code == 200 and r.json()["subs_only_chat"] is False


# --- Regression ---
class TestRegression:
    def test_feed(self, viewer):
        r = requests.get(f"{API}/feed", headers=viewer["h"])
        assert r.status_code == 200
        posts = r.json() if isinstance(r.json(), list) else r.json().get("posts", r.json().get("items", []))
        assert len(posts) > 0
        pid = posts[0].get("post_id") or posts[0].get("id")
        assert requests.get(f"{API}/posts/{pid}", headers=viewer["h"]).status_code == 200
        assert requests.get(f"{API}/posts/{pid}/comments", headers=viewer["h"]).status_code == 200

    def test_gift_catalog(self, viewer):
        r = requests.get(f"{API}/gifts/catalog", headers=viewer["h"])
        assert r.status_code == 200 and len(r.json()["gifts"]) > 0

    def test_stripe_checkout_fails_gracefully(self, viewer):
        r = requests.post(f"{API}/payments/checkout", headers=viewer["h"], json={"pack_id": "coins_100", "return_url": BASE_URL + "/wallet", "accept_terms": True})
        print("checkout:", r.status_code, r.text[:200])
        assert r.status_code in (400, 502, 503) and "detail" in r.json()
