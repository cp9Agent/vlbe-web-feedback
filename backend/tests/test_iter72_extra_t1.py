# Iteration 72 (T1 extra): waiting_since edge cases, rate endpoint auth/validation, stats shape
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}


def login(email, pw):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"]


def ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


@pytest.fixture(scope="module")
def c():
    ah, aid = login("aremasin@gmail.com", os.environ["ADMIN_PASSWORD"])
    lh, lid = login("leo@buddystream.app", "demo1234")
    email = f"test_t1_72_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_T1_72", "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    uid = d["user"]["user_id"]
    db.users.update_one({"user_id": uid}, {"$set": DONE})
    conv = "_".join(sorted([uid, aid]))
    t0 = datetime.now(timezone.utc)
    mids = []
    for mins in (120, 70):  # two unanswered messages -> oldest one is waiting_since
        mid = f"msg_t1test72_{uuid.uuid4().hex[:8]}"
        mids.append(mid)
        db.messages.insert_one({"message_id": mid, "conv_id": conv, "sender_id": uid, "recipient_id": aid, "text": f"TEST_t1 {mins}", "created_at": t0 - timedelta(minutes=mins)})
    yield {"ah": ah, "aid": aid, "lh": lh, "lid": lid, "uh": {"Authorization": f"Bearer {d['token']}"}, "uid": uid, "conv": conv, "t0": t0, "mids": mids}
    db.messages.delete_many({"$or": [{"sender_id": uid}, {"recipient_id": uid}]})
    db.users.delete_one({"user_id": uid})


def row(c):
    r = requests.get(f"{BASE}/admin/support", headers=c["ah"])
    assert r.status_code == 200
    return next((x for x in r.json() if x["user"]["user_id"] == c["uid"]), None)


class TestExtra:
    def test_01_waiting_since_is_oldest_unanswered(self, c):
        x = row(c)
        assert x["needs_reply"] is True
        assert abs((ts(x["waiting_since"]) - (c["t0"] - timedelta(minutes=120))).total_seconds()) < 2
        assert "low_rated" in x and x["low_rated"] is False

    def test_02_after_reply_new_msg_resets_waiting_since(self, c):
        assert requests.post(f"{BASE}/admin/support/{c['uid']}", headers=c["ah"], json={"text": "TEST_t1 answer"}).status_code == 200
        rep = db.messages.find_one({"sender_id": c["aid"], "recipient_id": c["uid"], "kind": "support"}, sort=[("created_at", -1)])
        new_at = rep["created_at"].replace(tzinfo=timezone.utc) + timedelta(milliseconds=100)
        db.messages.insert_one({"message_id": f"msg_t1test72_{uuid.uuid4().hex[:8]}", "conv_id": c["conv"], "sender_id": c["uid"], "recipient_id": c["aid"],
                                "text": "TEST_t1 follow up", "created_at": new_at})
        x = row(c)
        assert x["needs_reply"] is True
        assert abs((ts(x["waiting_since"]) - new_at).total_seconds()) < 2

    def test_03_rate_unauthenticated(self, c):
        r = requests.post(f"{BASE}/messages/rate/{c['mids'][0]}", json={"rating": "up"})
        assert r.status_code in (401, 403)

    def test_04_rate_case_sensitive_invalid(self, c):
        m = db.messages.find_one({"sender_id": c["aid"], "recipient_id": c["uid"], "kind": "support"})
        r = requests.post(f"{BASE}/messages/rate/{m['message_id']}", headers=c["uh"], json={"rating": "UP"})
        assert r.status_code == 400

    def test_05_rate_admin_message_by_admin_404(self, c):
        m = db.messages.find_one({"sender_id": c["aid"], "recipient_id": c["uid"], "kind": "support"})
        r = requests.post(f"{BASE}/messages/rate/{m['message_id']}", headers=c["ah"], json={"rating": "up"})
        assert r.status_code == 404

    def test_06_rate_non_admin_dm_404(self, c):
        # leo cannot rate a message from a regular user (TEST user) sent to leo
        mid = f"msg_t1test72_{uuid.uuid4().hex[:8]}"
        db.messages.insert_one({"message_id": mid, "conv_id": "_".join(sorted([c["uid"], c["lid"]])), "sender_id": c["uid"], "recipient_id": c["lid"],
                                "text": "TEST_t1 hi leo", "created_at": datetime.now(timezone.utc)})
        r = requests.post(f"{BASE}/messages/rate/{mid}", headers=c["lh"], json={"rating": "up"})
        assert r.status_code == 404

    def test_07_stats_shape_has_up_down(self, c):
        r = requests.get(f"{BASE}/admin/support/stats", headers=c["ah"])
        assert r.status_code == 200
        d = r.json()
        for k in ("mine", "team"):
            assert isinstance(d[k]["up"], int) and isinstance(d[k]["down"], int)
            assert "avg_minutes" in d[k] and "count" in d[k]
        assert d["team"]["up"] >= d["mine"]["up"] and d["team"]["down"] >= d["mine"]["down"]

    def test_08_answered_row_waiting_since_null(self, c):
        import time; time.sleep(0.5)
        assert requests.post(f"{BASE}/admin/support/{c['uid']}", headers=c["ah"], json={"text": "TEST_t1 answer 2"}).status_code == 200
        x = row(c)
        assert x["needs_reply"] is False and x["waiting_since"] is None

    def test_09_seeded_leo_overdue(self, c):
        r = requests.get(f"{BASE}/admin/support", headers=c["ah"])
        leo = next((x for x in r.json() if x["user"]["user_id"] == c["lid"]), None)
        if not leo or not leo["needs_reply"]:
            pytest.skip("leo seed already answered (data state), overdue checked via TEST user in test_01")
        assert (datetime.now(timezone.utc) - ts(leo["waiting_since"])).total_seconds() > 3600
