# Iteration 6: ghost admin login, admin wallet (10% of payouts), stream gift_sound settings, nudity resume 409
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
ADMIN = {"email": "aremasin@gmail.com", "password": "8643543188"}
CREATED_USERS, CREATED_STREAMS, CREATED_PAYOUTS = [], [], []


def _register(prefix):
    sfx = uuid.uuid4().hex[:6]
    r = requests.post(f"{API}/auth/register", json={"email": f"test_{prefix}_{sfx}@example.com", "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    return {"user": d["user"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _login(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return {"user": r.json()["user"], "h": {"Authorization": f"Bearer {r.json()['token']}"}}


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid in CREATED_STREAMS:
        for c in ("streams",):
            mdb[c].delete_one({"stream_id": sid})
        for c in ("stream_gifts", "stream_frames", "stream_chat"):
            mdb[c].delete_many({"stream_id": sid})
    for pid in CREATED_PAYOUTS:
        mdb.payouts.delete_one({"payout_id": pid})
        mdb.admin_ledger.delete_one({"payout_id": pid})
    for uid in CREATED_USERS:
        mdb.users.delete_one({"user_id": uid})
        mdb.transactions.delete_many({"user_id": uid})
        for p in mdb.payouts.find({"user_id": uid}):
            mdb.admin_ledger.delete_one({"payout_id": p["payout_id"]})
        mdb.payouts.delete_many({"user_id": uid})
    mdb.admin_wallet.update_one({"_id": "platform"}, {"$set": {"balance_usd": 0, "lifetime_usd": 0}})


@pytest.fixture(scope="module")
def admin():
    return _login(ADMIN["email"], ADMIN["password"])


@pytest.fixture(scope="module")
def streamer():
    return _register("streamer")


@pytest.fixture(scope="module")
def viewer():
    return _register("viewer")


# Admin auth / ghost
class TestAdmin:
    def test_admin_me_role(self, admin):
        r = requests.get(f"{API}/auth/me", headers=admin["h"])
        assert r.status_code == 200
        assert r.json()["role"] == "admin"
        assert r.json()["email"] == ADMIN["email"]

    def test_admin_hidden_from_users(self, viewer, admin):
        users = requests.get(f"{API}/users", headers=viewer["h"]).json()
        assert admin["user"]["user_id"] not in [u["user_id"] for u in users]
        users_q = requests.get(f"{API}/users", params={"q": "tapin"}, headers=viewer["h"]).json()
        assert admin["user"]["user_id"] not in [u["user_id"] for u in users_q]
        users_q2 = requests.get(f"{API}/users", params={"q": "admin"}, headers=viewer["h"]).json()
        assert admin["user"]["user_id"] not in [u["user_id"] for u in users_q2]

    def test_admin_wallet_forbidden_non_admin(self, viewer):
        assert requests.get(f"{API}/admin/wallet", headers=viewer["h"]).status_code == 403

    def test_admin_wallet_ok(self, admin):
        r = requests.get(f"{API}/admin/wallet", headers=admin["h"])
        assert r.status_code == 200
        d = r.json()
        assert d["fee_percent"] == 10 and isinstance(d["balance_usd"], (int, float)) and isinstance(d["entries"], list)


# Payout fee -> admin wallet
class TestPayoutFee:
    def test_gift_does_not_credit_admin(self, admin, streamer, viewer):
        before = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()["balance_usd"]
        r = requests.post(f"{API}/streams", headers=streamer["h"], json={"title": "TEST_fee stream"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        CREATED_STREAMS.append(sid)
        mdb.users.update_one({"user_id": viewer["user"]["user_id"]}, {"$set": {"coins": 500}})
        g = requests.post(f"{API}/streams/{sid}/gift", headers=viewer["h"], json={"gift_id": "fire"})
        assert g.status_code == 200, g.text
        after = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()["balance_usd"]
        assert after == before

    def test_payout_fee_split(self, admin, streamer):
        before = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()
        mdb.users.update_one({"user_id": streamer["user"]["user_id"]}, {"$set": {"diamonds_balance": 20000}})
        r = requests.post(f"{API}/wallet/payout", headers=streamer["h"], json={"diamonds": 20000, "destination": "$test"})
        assert r.status_code == 200, r.text
        d = r.json()
        CREATED_PAYOUTS.append(d["payout_id"])
        assert d["gross_usd"] == 100.0 and d["platform_fee_usd"] == 10.0 and d["usd"] == 90.0 and d["status"] == "pending"
        after = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()
        assert round(after["balance_usd"] - before["balance_usd"], 2) == 10.0
        assert round(after["lifetime_usd"] - before["lifetime_usd"], 2) == 10.0
        e = [x for x in after["entries"] if x["payout_id"] == d["payout_id"]]
        assert len(e) == 1 and e[0]["fee_usd"] == 10.0 and e[0]["gross_usd"] == 100.0
        assert after["pending_payouts"] >= 1
        u = mdb.users.find_one({"user_id": streamer["user"]["user_id"]})
        assert u["diamonds_balance"] == 0

    def test_payout_validation(self, streamer):
        assert requests.post(f"{API}/wallet/payout", headers=streamer["h"], json={"diamonds": 20000, "destination": "$"}).status_code == 400
        assert requests.post(f"{API}/wallet/payout", headers=streamer["h"], json={"diamonds": 100, "destination": "$test"}).status_code == 400
        # second payout while one pending
        mdb.users.update_one({"user_id": streamer["user"]["user_id"]}, {"$set": {"diamonds_balance": 20000}})
        assert requests.post(f"{API}/wallet/payout", headers=streamer["h"], json={"diamonds": 20000, "destination": "$test"}).status_code == 409

    def test_wallet_shows_payout(self, streamer):
        r = requests.get(f"{API}/wallet", headers=streamer["h"])
        assert r.status_code == 200
        assert any(p["usd"] == 90.0 for p in r.json().get("payouts", []))


# Stream gift_sound settings + nudity resume
class TestStreamSettings:
    @pytest.fixture(scope="class")
    def sid(self, streamer):
        r = requests.post(f"{API}/streams", headers=streamer["h"], json={"title": "TEST_sound stream"})
        assert r.status_code == 200, r.text
        CREATED_STREAMS.append(r.json()["stream_id"])
        return r.json()["stream_id"]

    def test_default_gift_sound_true(self, sid, viewer):
        assert requests.get(f"{API}/streams/{sid}/live", headers=viewer["h"]).json()["gift_sound"] is True

    def test_non_host_cannot_change(self, sid, viewer):
        r = requests.post(f"{API}/streams/{sid}/settings", headers=viewer["h"], json={"gift_sound": False})
        assert r.status_code in (403, 404)
        assert requests.get(f"{API}/streams/{sid}/live", headers=viewer["h"]).json()["gift_sound"] is True

    def test_host_turns_off(self, sid, streamer, viewer):
        r = requests.post(f"{API}/streams/{sid}/settings", headers=streamer["h"], json={"gift_sound": False})
        assert r.status_code == 200 and r.json()["gift_sound"] is False
        assert requests.get(f"{API}/streams/{sid}/live", headers=viewer["h"]).json()["gift_sound"] is False
        r = requests.post(f"{API}/streams/{sid}/settings", headers=streamer["h"], json={"gift_sound": True})
        assert requests.get(f"{API}/streams/{sid}/live", headers=viewer["h"]).json()["gift_sound"] is True

    def test_settings_validation(self, sid, streamer):
        assert requests.post(f"{API}/streams/{sid}/settings", headers=streamer["h"], json={}).status_code == 422
        assert requests.post(f"{API}/streams/nope/settings", headers=streamer["h"], json={"gift_sound": False}).status_code == 404

    def test_resume_nudity_409(self, sid, streamer):
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "nudity_warning"}})
        r = requests.post(f"{API}/streams/{sid}/resume", headers=streamer["h"])
        assert r.status_code == 409
        assert mdb.streams.find_one({"stream_id": sid})["paused_reason"] == "nudity_warning"
