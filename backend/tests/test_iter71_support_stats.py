# Iteration 71: Support Response Times - GET /api/admin/support/stats (admin only, this-week avg reply minutes, mine vs team)
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}
CREATED = {"users": []}
ADMIN_EMAIL = "aremasin@gmail.com"
ADMIN_PW = os.environ.get("ADMIN_PASSWORD")


def reg(name):
    email = f"test_i71_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    CREATED["users"].append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"]}


def stats(t):
    r = requests.get(f"{BASE}/admin/support/stats", headers=H(t))
    assert r.status_code == 200, r.text
    return r.json()


def backdate_last(sender, recipient, minutes):
    m = db.messages.find_one({"sender_id": sender, "recipient_id": recipient}, sort=[("created_at", -1)])
    db.messages.update_one({"message_id": m["message_id"]}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(minutes=minutes)}})


@pytest.fixture(scope="module")
def ctx():
    adm, u1, u2 = reg("TEST_Adm71"), reg("TEST_U71a"), reg("TEST_U71b")
    db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
    yield {"adm": adm, "u1": u1, "u2": u2}
    ids = CREATED["users"]
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": ids}}, {"sender_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    db.users.delete_many({"user_id": {"$in": ids}})


class TestSupportStatsAccess:
    def test_non_admin_403(self, ctx):
        assert requests.get(f"{BASE}/admin/support/stats", headers=H(ctx["u1"]["token"])).status_code == 403

    def test_unauth(self):
        assert requests.get(f"{BASE}/admin/support/stats").status_code in (401, 403)

    def test_demo_user_403(self):
        lr = requests.post(f"{BASE}/auth/login", json={"email": "leo@buddystream.app", "password": "demo1234"})
        if lr.status_code != 200:
            pytest.skip("leo login failed")
        assert requests.get(f"{BASE}/admin/support/stats", headers=H(lr.json()["token"])).status_code == 403

    def test_real_admin_shape(self):
        if not ADMIN_PW:
            pytest.skip("ADMIN_PASSWORD not in env")
        lr = requests.post(f"{BASE}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW})
        assert lr.status_code == 200, lr.text
        d = stats(lr.json()["token"])
        assert set(d) == {"mine", "team"}
        for k in ("mine", "team"):
            assert set(d[k]) == {"avg_minutes", "count", "up", "down"}  # iter72 added up/down
            assert isinstance(d[k]["count"], int)
            assert d[k]["avg_minutes"] is None or isinstance(d[k]["avg_minutes"], (int, float))
        assert d["team"]["count"] >= d["mine"]["count"]


class TestSupportStatsMath:
    def test_new_admin_starts_empty(self, ctx):
        d = stats(ctx["adm"]["token"])
        assert d["mine"] == {"avg_minutes": None, "count": 0, "up": 0, "down": 0}

    def test_unsolicited_reply_not_counted(self, ctx):
        adm, u2 = ctx["adm"], ctx["u2"]
        team0 = stats(adm["token"])["team"]["count"]
        assert requests.post(f"{BASE}/admin/support/{u2['id']}", headers=H(adm["token"]), json={"text": "TEST_hello unsolicited"}).status_code == 200
        d = stats(adm["token"])
        assert d["mine"]["count"] == 0 and d["team"]["count"] == team0

    def test_wait_measured_from_first_unanswered_and_auto_excluded(self, ctx):
        adm, u1 = ctx["adm"], ctx["u1"]
        team0 = stats(adm["token"])["team"]["count"]
        assert requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u1["token"]), json={"text": "TEST_help first"}).status_code == 200
        backdate_last(u1["id"], adm["id"], 30)
        # follow-up before any reply (API blocks it as a pending request, so insert directly)
        db.messages.insert_one({"message_id": f"msg_test71_{uuid.uuid4().hex[:8]}", "conv_id": "x", "sender_id": u1["id"], "recipient_id": adm["id"],
                                "text": "TEST_help again", "created_at": datetime.now(timezone.utc) - timedelta(minutes=10)})
        # automatic Safety notice from admin must NOT close the wait
        db.messages.insert_one({"message_id": f"msg_test71_{uuid.uuid4().hex[:8]}", "conv_id": "x", "sender_id": adm["id"], "recipient_id": u1["id"],
                                "kind": "report_update", "text": "TEST_auto notice", "created_at": datetime.now(timezone.utc) - timedelta(minutes=5)})
        assert stats(adm["token"])["mine"]["count"] == 0
        assert requests.post(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"]), json={"text": "TEST_answer"}).status_code == 200
        d = stats(adm["token"])
        assert d["mine"]["count"] == 1
        assert 29 <= d["mine"]["avg_minutes"] <= 32, d  # measured from FIRST unanswered msg (30 min ago)
        assert d["team"]["count"] == team0 + 1

    def test_second_reply_no_new_wait(self, ctx):
        adm, u1 = ctx["adm"], ctx["u1"]
        requests.post(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"]), json={"text": "TEST_followup by admin"})
        assert stats(adm["token"])["mine"]["count"] == 1

    def test_average_of_two(self, ctx):
        adm, u2 = ctx["adm"], ctx["u2"]
        assert requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u2["token"]), json={"text": "TEST_u2 help"}).status_code == 200
        backdate_last(u2["id"], adm["id"], 90)
        assert requests.post(f"{BASE}/admin/support/{u2['id']}", headers=H(adm["token"]), json={"text": "TEST_u2 answer"}).status_code == 200
        d = stats(adm["token"])
        assert d["mine"]["count"] == 2
        assert 59 <= d["mine"]["avg_minutes"] <= 62, d  # (30 + 90) / 2

    def test_last_week_reply_excluded(self, ctx):
        adm, u1 = ctx["adm"], ctx["u1"]
        t = datetime.now(timezone.utc)
        week = (t - timedelta(days=t.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        base = stats(adm["token"])["mine"]["count"]
        db.messages.insert_many([
            {"message_id": f"msg_test71_{uuid.uuid4().hex[:8]}", "conv_id": "x", "sender_id": u1["id"], "recipient_id": adm["id"], "text": "TEST_old", "created_at": week - timedelta(days=3, hours=2)},
            {"message_id": f"msg_test71_{uuid.uuid4().hex[:8]}", "conv_id": "x", "sender_id": adm["id"], "recipient_id": u1["id"], "kind": "support", "text": "TEST_old ans", "created_at": week - timedelta(days=3)},
        ])
        assert stats(adm["token"])["mine"]["count"] == base
