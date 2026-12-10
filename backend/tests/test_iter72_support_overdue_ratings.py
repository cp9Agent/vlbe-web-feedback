# Iteration 72: Support overdue (waiting_since), Reply Ratings (👍/👎), Low Rating Follow-Up (low_rated), stats up/down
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


@pytest.fixture(scope="module")
def ctx():
    ah, aid = login("aremasin@gmail.com", os.environ["ADMIN_PASSWORD"])
    sh, sid = login("sam@buddystream.app", "demo1234")
    email = f"test_it72_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_It72", "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    uid = d["user"]["user_id"]
    db.users.update_one({"user_id": uid}, {"$set": DONE})
    mid = f"msg_test72_{uuid.uuid4().hex[:8]}"
    since = datetime.now(timezone.utc) - timedelta(minutes=95)
    db.messages.insert_one({"message_id": mid, "conv_id": "_".join(sorted([uid, aid])), "sender_id": uid, "recipient_id": aid,
                            "text": "TEST_it72 waiting for help", "created_at": since})
    c = {"ah": ah, "aid": aid, "sh": sh, "sid": sid, "uh": {"Authorization": f"Bearer {d['token']}"}, "uid": uid, "first_mid": mid, "since": since}
    yield c
    print("cleanup msgs", db.messages.delete_many({"$or": [{"sender_id": uid}, {"recipient_id": uid}]}).deleted_count)
    db.users.delete_one({"user_id": uid})


def row(c, uid):
    r = requests.get(f"{BASE}/admin/support", headers=c["ah"])
    assert r.status_code == 200
    return next((x for x in r.json() if x["user"]["user_id"] == uid), None)


def stats(c):
    r = requests.get(f"{BASE}/admin/support/stats", headers=c["ah"])
    assert r.status_code == 200
    return r.json()


def admin_reply_mid(c):
    m = db.messages.find_one({"sender_id": c["aid"], "recipient_id": c["uid"], "kind": "support"}, sort=[("created_at", -1)])
    return m["message_id"]


class TestSupportRatings:
    def test_01_overdue_waiting_since(self, ctx):
        x = row(ctx, ctx["uid"])
        assert x and x["needs_reply"] is True and x["low_rated"] is False
        ws = datetime.fromisoformat(x["waiting_since"].replace("Z", "+00:00"))
        assert abs((ws - ctx["since"]).total_seconds()) < 2

    def test_02_admin_reply_clears_waiting(self, ctx):
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}", headers=ctx["ah"], json={"text": "TEST_it72 answer 1"})
        assert r.status_code == 200
        x = row(ctx, ctx["uid"])
        assert x["needs_reply"] is False and x["waiting_since"] is None and x["low_rated"] is False

    def test_03_user_sees_rateable(self, ctx):
        r = requests.get(f"{BASE}/messages/{ctx['aid']}", headers=ctx["uh"])
        assert r.status_code == 200, r.text
        ms = r.json()
        adm = [m for m in ms if m["sender_id"] == ctx["aid"]]
        mine = [m for m in ms if m["sender_id"] == ctx["uid"]]
        assert adm and all(m.get("rateable") is True for m in adm)
        assert mine and all(not m.get("rateable") for m in mine)

    def test_04_admin_view_not_rateable(self, ctx):
        r = requests.get(f"{BASE}/messages/{ctx['uid']}", headers=ctx["ah"])
        assert r.status_code == 200
        assert all(not m.get("rateable") for m in r.json())

    def test_05_rate_up_persists_and_stats(self, ctx):
        before = stats(ctx)
        mid = admin_reply_mid(ctx)
        r = requests.post(f"{BASE}/messages/rate/{mid}", headers=ctx["uh"], json={"rating": "up"})
        assert r.status_code == 200 and r.json() == {"ok": True, "rating": "up"}
        ms = requests.get(f"{BASE}/messages/{ctx['aid']}", headers=ctx["uh"]).json()
        assert next(m for m in ms if m["message_id"] == mid)["rating"] == "up"
        th = requests.get(f"{BASE}/admin/support/{ctx['uid']}", headers=ctx["ah"]).json()
        assert next(m for m in th if m["message_id"] == mid)["rating"] == "up"
        after = stats(ctx)
        assert after["team"]["up"] == before["team"]["up"] + 1
        assert after["mine"]["up"] == before["mine"]["up"] + 1
        assert row(ctx, ctx["uid"])["low_rated"] is False

    def test_06_rate_down_low_rated(self, ctx):
        before = stats(ctx)
        mid = admin_reply_mid(ctx)
        r = requests.post(f"{BASE}/messages/rate/{mid}", headers=ctx["uh"], json={"rating": "down"})
        assert r.status_code == 200
        assert row(ctx, ctx["uid"])["low_rated"] is True
        after = stats(ctx)
        assert after["team"]["down"] == before["team"]["down"] + 1 and after["team"]["up"] == before["team"]["up"] - 1

    def test_07_invalid_rating_400(self, ctx):
        r = requests.post(f"{BASE}/messages/rate/{admin_reply_mid(ctx)}", headers=ctx["uh"], json={"rating": "meh"})
        assert r.status_code == 400

    def test_08_other_user_cannot_rate_404(self, ctx):
        r = requests.post(f"{BASE}/messages/rate/{admin_reply_mid(ctx)}", headers=ctx["sh"], json={"rating": "up"})
        assert r.status_code == 404

    def test_09_own_message_404(self, ctx):
        r = requests.post(f"{BASE}/messages/rate/{ctx['first_mid']}", headers=ctx["uh"], json={"rating": "up"})
        assert r.status_code == 404

    def test_10_auto_kind_not_rateable(self, ctx):
        mid = f"msg_test72a_{uuid.uuid4().hex[:8]}"
        db.messages.insert_one({"message_id": mid, "conv_id": "_".join(sorted([ctx["uid"], ctx["aid"]])), "sender_id": ctx["aid"], "recipient_id": ctx["uid"],
                                "kind": "report_update", "text": "TEST_it72 safety notice", "created_at": datetime.now(timezone.utc) - timedelta(seconds=1)})
        r = requests.post(f"{BASE}/messages/rate/{mid}", headers=ctx["uh"], json={"rating": "down"})
        assert r.status_code == 404
        ms = requests.get(f"{BASE}/messages/{ctx['aid']}", headers=ctx["uh"]).json()
        assert not next(m for m in ms if m["message_id"] == mid).get("rateable")
        # auto notice newer than the 👎 answer must not hide low_rated
        assert row(ctx, ctx["uid"])["low_rated"] is True

    def test_11_nonexistent_404(self, ctx):
        r = requests.post(f"{BASE}/messages/rate/msg_doesnotexist", headers=ctx["uh"], json={"rating": "up"})
        assert r.status_code == 404

    def test_12_clear_rating(self, ctx):
        mid = admin_reply_mid(ctx)
        r = requests.post(f"{BASE}/messages/rate/{mid}", headers=ctx["uh"], json={"rating": None})
        assert r.status_code == 200 and r.json()["rating"] is None
        assert row(ctx, ctx["uid"])["low_rated"] is False
        th = requests.get(f"{BASE}/admin/support/{ctx['uid']}", headers=ctx["ah"]).json()
        assert next(m for m in th if m["message_id"] == mid)["rating"] is None

    def test_13_new_admin_reply_clears_low_rated(self, ctx):
        requests.post(f"{BASE}/messages/rate/{admin_reply_mid(ctx)}", headers=ctx["uh"], json={"rating": "down"})
        assert row(ctx, ctx["uid"])["low_rated"] is True
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}", headers=ctx["ah"], json={"text": "TEST_it72 second admin step in"})
        assert r.status_code == 200
        assert row(ctx, ctx["uid"])["low_rated"] is False

    def test_14_non_admin_forbidden(self, ctx):
        for p in ["/admin/support", "/admin/support/stats", f"/admin/support/{ctx['uid']}"]:
            assert requests.get(f"{BASE}{p}", headers=ctx["sh"]).status_code in (401, 403)

    def test_15_sam_seed_low_rated(self, ctx):
        x = row(ctx, ctx["sid"])
        assert x is not None and x["low_rated"] is True, x
        ms = requests.get(f"{BASE}/messages/{ctx['aid']}", headers=ctx["sh"]).json()
        down = [m for m in ms if m.get("rating") == "down"]
        assert down and down[-1].get("rateable") is True
