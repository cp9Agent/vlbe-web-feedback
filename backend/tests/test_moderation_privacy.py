# Iteration 4: hate/threat moderation, nudity strike state machine, payout, data export/delete, login lockout, regressions
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests

from test_live_gifts_safety import API, mdb, CREATED_USERS, CREATED_STREAMS, register, go_live, cleanup  # noqa: F401

CREATED_EMAILS = []


@pytest.fixture(scope="module", autouse=True)
def cleanup_extra():
    yield
    for e in CREATED_EMAILS:
        mdb.login_attempts.delete_one({"email": e})
    for uid in CREATED_USERS:
        mdb.payouts.delete_many({"user_id": uid})
        mdb.messages.delete_many({"sender_id": uid})
        mdb.follows.delete_many({"follower_id": uid})
        mdb.posts.delete_many({"user_id": uid})


@pytest.fixture(scope="module")
def peer():
    return register("TEST_peer")


# --- Hate / threat moderation (messages & stream chat) ---
class TestTextModeration:
    def test_hate_message_permanent_block(self, peer):
        u = register("TEST_hate")
        r = requests.post(f"{API}/messages/{peer['id']}", headers=u["h"], json={"text": "all mexicans are criminals, subhuman"})
        assert r.status_code == 403, r.text
        assert "permanently blocked" in r.json()["detail"].lower() and "hate" in r.json()["detail"].lower()
        me = requests.get(f"{API}/auth/me", headers=u["h"])
        assert me.status_code == 403

    def test_threat_message_block(self, peer):
        u = register("TEST_threat")
        r = requests.post(f"{API}/messages/{peer['id']}", headers=u["h"], json={"text": "I will murder you tomorrow, I know where you live"})
        assert r.status_code == 403, r.text
        assert "threat" in r.json()["detail"].lower()
        assert requests.get(f"{API}/auth/me", headers=u["h"]).status_code == 403

    def test_gaming_talk_ok(self, peer):
        u = register("TEST_gamer")
        r = requests.post(f"{API}/messages/{peer['id']}", headers=u["h"], json={"text": "gonna kill you next round lol"})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/auth/me", headers=u["h"]).status_code == 200

    def test_threat_in_gaming_stream_not_banned(self):
        h = register("TEST_ghost")
        sid = go_live(h, category="Gaming")
        v = register("TEST_gviewer")
        r = requests.post(f"{API}/streams/{sid}/chat", headers=v["h"], json={"text": "I'm going to murder you, you're dead"})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/auth/me", headers=v["h"]).status_code == 200


# --- Nudity strike state machine (simulated via Mongo) ---
class TestNudityBan:
    def test_temp_ban_blocks_login_and_me(self):
        u = register("TEST_nude")
        mdb.users.update_one({"user_id": u["id"]}, {"$set": {"nudity_strikes": 1, "banned_until": datetime.now(timezone.utc) + timedelta(days=1),
                                                             "pending_notice": "nudity_final_warning"}})
        me = requests.get(f"{API}/auth/me", headers=u["h"])
        assert me.status_code == 403 and "banned until" in me.json()["detail"].lower()
        lg = requests.post(f"{API}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert lg.status_code == 403 and "banned until" in lg.json()["detail"].lower()
        # ban expires -> notice shown -> ack clears
        mdb.users.update_one({"user_id": u["id"]}, {"$set": {"banned_until": datetime.now(timezone.utc) - timedelta(minutes=1)}})
        assert requests.post(f"{API}/auth/login", json={"email": u["email"], "password": "test1234"}).status_code == 200
        me = requests.get(f"{API}/auth/me", headers=u["h"])
        assert me.status_code == 200 and me.json()["notice"] == "nudity_final_warning"
        assert requests.post(f"{API}/me/ack-notice", headers=u["h"]).status_code == 200
        assert requests.get(f"{API}/auth/me", headers=u["h"]).json()["notice"] is None

    def test_nudity_warning_pause_survives_heartbeat(self):
        h = register("TEST_nwarn")
        sid = go_live(h)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "nudity_warning", "paused_at": datetime.now(timezone.utc)}})
        requests.post(f"{API}/streams/{sid}/heartbeat", headers=h["h"])
        live = requests.get(f"{API}/streams/{sid}/live", headers=h["h"]).json()
        assert live["paused_reason"] == "nudity_warning", f"heartbeat cleared nudity warning pause: {live['paused_reason']}"


# --- Wallet payout ---
class TestPayout:
    def test_payout_validation(self):
        u = register("TEST_pay")
        r = requests.post(f"{API}/wallet/payout", headers=u["h"], json={"diamonds": 10000})
        assert r.status_code in (400, 422)
        r = requests.post(f"{API}/wallet/payout", headers=u["h"], json={"diamonds": 10000, "destination": ""})
        assert r.status_code == 400 and "cashtag" in r.json()["detail"].lower()
        r = requests.post(f"{API}/wallet/payout", headers=u["h"], json={"diamonds": 9999, "destination": "$TESTtag"})
        assert r.status_code == 400 and "minimum" in r.json()["detail"].lower()
        r = requests.post(f"{API}/wallet/payout", headers=u["h"], json={"diamonds": 10000, "destination": "$TESTtag"})
        assert r.status_code == 402
        mdb.users.update_one({"user_id": u["id"]}, {"$set": {"diamonds_balance": 12000}})
        r = requests.post(f"{API}/wallet/payout", headers=u["h"], json={"diamonds": 10000, "destination": "$TESTtag"})
        assert r.status_code == 200 and r.json()["status"] == "pending" and r.json()["usd"] > 0
        assert mdb.users.find_one({"user_id": u["id"]})["diamonds_balance"] == 2000
        r = requests.post(f"{API}/wallet/payout", headers=u["h"], json={"diamonds": 10000, "destination": "$TESTtag"})
        assert r.status_code in (402, 409)


# --- Data export / account deletion ---
class TestPrivacy:
    def test_export_no_password(self):
        u = register("TEST_exp")
        r = requests.get(f"{API}/me/export", headers=u["h"])
        assert r.status_code == 200
        d = r.json()
        assert "password_hash" not in d["profile"] and d["profile"]["email"] == u["email"]
        assert all(k in d for k in ("posts", "messages", "follows", "streams"))

    def test_delete_account_erases_everything(self, peer):
        u = register("TEST_del")
        assert requests.post(f"{API}/posts", headers=u["h"], json={"caption": "TEST_post", "image": "https://x.com/a.jpg"}).status_code in (200, 201, 422)
        assert requests.post(f"{API}/messages/{peer['id']}", headers=u["h"], json={"text": "TEST hello"}).status_code == 200
        requests.post(f"{API}/users/{peer['id']}/follow", headers=u["h"])
        sid = go_live(u)
        r = requests.delete(f"{API}/me", headers=u["h"])
        assert r.status_code == 200 and r.json()["deleted"] is True
        uid = u["id"]
        assert mdb.users.find_one({"user_id": uid}) is None
        assert mdb.posts.count_documents({"user_id": uid}) == 0
        assert mdb.messages.count_documents({"$or": [{"sender_id": uid}, {"recipient_id": uid}]}) == 0
        assert mdb.follows.count_documents({"$or": [{"follower_id": uid}, {"following_id": uid}]}) == 0
        assert mdb.streams.count_documents({"stream_id": sid}) == 0
        assert requests.post(f"{API}/auth/login", json={"email": u["email"], "password": "test1234"}).status_code == 401
        assert requests.get(f"{API}/auth/me", headers=u["h"]).status_code == 401


# --- Login lockout ---
class TestLockout:
    def test_sixth_attempt_429(self):
        email = f"test_lock_{uuid.uuid4().hex[:8]}@example.com"
        CREATED_EMAILS.append(email)
        codes = [requests.post(f"{API}/auth/login", json={"email": email, "password": "wrongpass"}).status_code for _ in range(6)]
        assert codes[:5] == [401] * 5 and codes[5] == 429, codes


# --- Regressions ---
class TestRegression:
    def test_minor_pause_resume(self):
        h = register("TEST_minor")
        sid = go_live(h)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "minor_detected", "paused_at": datetime.now(timezone.utc)}})
        requests.post(f"{API}/streams/{sid}/heartbeat", headers=h["h"])
        assert requests.get(f"{API}/streams/{sid}/live", headers=h["h"]).json()["paused_reason"] == "minor_detected"
        assert requests.post(f"{API}/streams/{sid}/resume", headers=h["h"]).status_code == 200
        live = requests.get(f"{API}/streams/{sid}/live", headers=h["h"]).json()
        assert live["paused"] is False and live["paused_reason"] is None

    def test_checkout_503_json(self):
        u = register("TEST_co")
        r = requests.post(f"{API}/payments/checkout", headers=u["h"], json={"pack_id": "coins_100", "return_url": "https://x.com", "accept_terms": True})
        assert r.status_code in (200, 503), r.text
        if r.status_code == 503:
            assert "detail" in r.json()

    def test_since_invalid_400(self):
        h = register("TEST_since")
        sid = go_live(h)
        assert requests.get(f"{API}/streams/{sid}/live", headers=h["h"], params={"since": "garbage"}).status_code == 400

    def test_combo_per_sender(self):
        h = register("TEST_chost")
        sid = go_live(h)
        a, b = register("TEST_ca"), register("TEST_cb")
        cat = requests.get(f"{API}/gifts/catalog", headers=a["h"]).json()
        gifts = cat["gifts"] if isinstance(cat, dict) else cat
        gid = sorted(gifts, key=lambda g: g["coins"])[0]["id" if "id" in gifts[0] else "gift_id"]
        for x in (a, b):
            mdb.users.update_one({"user_id": x["id"]}, {"$set": {"coins": 1000}})
        c1 = requests.post(f"{API}/streams/{sid}/gift", headers=a["h"], json={"gift_id": gid}).json()["combo"]
        c2 = requests.post(f"{API}/streams/{sid}/gift", headers=b["h"], json={"gift_id": gid}).json()["combo"]
        c3 = requests.post(f"{API}/streams/{sid}/gift", headers=a["h"], json={"gift_id": gid}).json()["combo"]
        assert (c1, c2, c3) == (1, 1, 2)
