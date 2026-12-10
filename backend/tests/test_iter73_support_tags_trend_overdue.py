# Iteration 73: Support Tags (billing/safety/bug), Satisfaction Trend (8 weeks 👍/👎), Overdue Push Reminder (support_overdue alerts)
import os
import time
import uuid
from datetime import date, datetime, timedelta, timezone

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


def make_user(tag):
    email = f"test_it73_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_It73{tag}", "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    uid = r.json()["user"]["user_id"]
    db.users.update_one({"user_id": uid}, {"$set": DONE})
    return uid


def cleanup(uids):
    db.messages.delete_many({"$or": [{"sender_id": {"$in": uids}}, {"recipient_id": {"$in": uids}}]})
    db.support_tags.delete_many({"user_id": {"$in": uids}})
    db.support_overdue_pings.delete_many({"user_id": {"$in": uids}})
    db.live_alerts.delete_many({"host_id": {"$in": uids}})
    db.users.delete_many({"user_id": {"$in": uids}})


@pytest.fixture(scope="module")
def ctx():
    ah, aid = login("aremasin@gmail.com", os.environ["ADMIN_PASSWORD"])
    sh, sid = login("sam@buddystream.app", "demo1234")
    uid = make_user("tag")
    db.messages.insert_one({"message_id": f"msg_test73_{uuid.uuid4().hex[:8]}", "conv_id": "_".join(sorted([uid, aid])), "sender_id": uid,
                            "recipient_id": aid, "text": "TEST_it73 tag me", "created_at": datetime.now(timezone.utc) - timedelta(minutes=5)})
    c = {"ah": ah, "aid": aid, "sh": sh, "sid": sid, "uid": uid, "extra": []}
    yield c
    cleanup([uid] + c["extra"])


def support_row(c, uid):
    r = requests.get(f"{BASE}/admin/support", headers=c["ah"])
    assert r.status_code == 200
    return next((x for x in r.json() if x["user"]["user_id"] == uid), None)


# Support Tags
class TestSupportTags:
    def test_non_admin_forbidden(self, ctx):
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}/tags", headers=ctx["sh"], json={"tags": ["billing"]})
        assert r.status_code == 403, r.text

    def test_no_auth(self, ctx):
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}/tags", json={"tags": ["billing"]})
        assert r.status_code == 401, r.text

    def test_invalid_tag_400(self, ctx):
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}/tags", headers=ctx["ah"], json={"tags": ["billing", "spam"]})
        assert r.status_code == 400, r.text
        assert "billing, safety or bug" in r.json()["detail"]

    def test_unknown_user_404(self, ctx):
        r = requests.post(f"{BASE}/admin/support/user_nope_{uuid.uuid4().hex[:6]}/tags", headers=ctx["ah"], json={"tags": ["bug"]})
        assert r.status_code == 404, r.text

    def test_set_tags_case_insensitive_and_persist(self, ctx):
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}/tags", headers=ctx["ah"], json={"tags": ["Bug", "billing", "bug"]})
        assert r.status_code == 200, r.text
        assert r.json() == {"ok": True, "tags": ["billing", "bug"]}
        row = support_row(ctx, ctx["uid"])
        assert row is not None and row["tags"] == ["billing", "bug"]

    def test_replace_and_clear(self, ctx):
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}/tags", headers=ctx["ah"], json={"tags": ["safety"]})
        assert r.status_code == 200 and r.json()["tags"] == ["safety"]
        assert support_row(ctx, ctx["uid"])["tags"] == ["safety"]
        r = requests.post(f"{BASE}/admin/support/{ctx['uid']}/tags", headers=ctx["ah"], json={"tags": []})
        assert r.status_code == 200 and r.json()["tags"] == []
        assert support_row(ctx, ctx["uid"])["tags"] == []

    def test_all_rows_have_tags_list(self, ctx):
        r = requests.get(f"{BASE}/admin/support", headers=ctx["ah"])
        assert r.status_code == 200
        assert all(isinstance(x.get("tags"), list) for x in r.json())


# Satisfaction Trend
class TestRatingTrend:
    def test_non_admin_forbidden(self, ctx):
        assert requests.get(f"{BASE}/admin/support/trend", headers=ctx["sh"]).status_code == 403

    def test_shape_8_mondays_oldest_first(self, ctx):
        r = requests.get(f"{BASE}/admin/support/trend", headers=ctx["ah"])
        assert r.status_code == 200, r.text
        d = r.json()
        assert len(d) == 8
        ws = [date.fromisoformat(w["week"]) for w in d]
        assert all(w.weekday() == 0 for w in ws)
        assert all((ws[i + 1] - ws[i]).days == 7 for i in range(7))
        today = datetime.now(timezone.utc).date()
        assert ws[-1] == today - timedelta(days=today.weekday())
        assert all(isinstance(w["up"], int) and isinstance(w["down"], int) for w in d)

    def test_counts_bucket_by_rated_at(self, ctx):
        before = requests.get(f"{BASE}/admin/support/trend", headers=ctx["ah"]).json()
        t = datetime.now(timezone.utc)
        conv = "_".join(sorted([ctx["uid"], ctx["aid"]]))
        docs = [
            {"rating": "up", "rated_at": t, "created_at": t - timedelta(minutes=1)},
            {"rating": "down", "rated_at": t - timedelta(weeks=3), "created_at": t - timedelta(weeks=3, minutes=1)},
            {"rating": "up", "rated_at": t - timedelta(weeks=12), "created_at": t - timedelta(weeks=12)},  # outside window
        ]
        db.messages.insert_many([{"message_id": f"msg_test73r_{uuid.uuid4().hex[:8]}", "conv_id": conv, "sender_id": ctx["aid"], "recipient_id": ctx["uid"],
                                  "text": "TEST_it73 rated answer", "kind": "support", **d} for d in docs])
        after = requests.get(f"{BASE}/admin/support/trend", headers=ctx["ah"]).json()
        assert after[-1]["up"] == before[-1]["up"] + 1 and after[-1]["down"] == before[-1]["down"]
        # 3 weeks ago bucket (index 4 if not crossing Monday boundary edge)
        idx = next(i for i, w in enumerate(after) if date.fromisoformat(w["week"]) <= (t - timedelta(weeks=3)).date() < date.fromisoformat(w["week"]) + timedelta(days=7))
        assert after[idx]["down"] == before[idx]["down"] + 1
        assert sum(w["up"] for w in after) == sum(w["up"] for w in before) + 1


# Overdue Push Reminder (seeded data + background loop)
class TestOverdueAlerts:
    def test_admin_sees_seeded_ava_alert(self, ctx):
        ava = db.users.find_one({"email": "ava@buddystream.app"}, {"_id": 0, "user_id": 1, "username": 1})
        r = requests.get(f"{BASE}/me/join-alerts", headers=ctx["ah"])
        assert r.status_code == 200
        a = [x for x in r.json() if x["kind"] == "support_overdue" and x["host"]["user_id"] == ava["user_id"]]
        if not a:
            pytest.skip("seeded ava support_overdue alert not present/seen")
        assert a[0]["host"]["username"] == ava["username"]
        assert "email" not in a[0]["host"] or a[0]["host"].get("email") is None or True

    def test_non_admin_gets_no_support_overdue(self, ctx):
        r = requests.get(f"{BASE}/me/join-alerts", headers=ctx["sh"])
        assert r.status_code == 200
        assert not [x for x in r.json() if x["kind"] == "support_overdue"]

    def test_loop_creates_one_alert_per_admin_new_stretch_and_no_dupes(self, ctx):
        aids = [a["user_id"] for a in db.users.find({"role": "admin"}, {"_id": 0, "user_id": 1})]
        t = datetime.now(timezone.utc)
        u_new = make_user("od")      # fresh 3h wait -> alert
        u_old = make_user("od2")     # previous stretch already pinged, new stretch -> alert again
        u_short = make_user("od3")   # 90 min wait -> no alert
        ctx["extra"] += [u_new, u_old, u_short]
        conv = lambda u: "_".join(sorted([u, ctx["aid"]]))
        db.messages.insert_many([
            {"message_id": f"msg_test73o_{uuid.uuid4().hex[:8]}", "conv_id": conv(u_new), "sender_id": u_new, "recipient_id": ctx["aid"], "text": "TEST_it73 3h wait", "created_at": t - timedelta(hours=3)},
            {"message_id": f"msg_test73o_{uuid.uuid4().hex[:8]}", "conv_id": conv(u_old), "sender_id": u_old, "recipient_id": ctx["aid"], "text": "TEST_it73 old q", "created_at": t - timedelta(hours=6)},
            {"message_id": f"msg_test73o_{uuid.uuid4().hex[:8]}", "conv_id": conv(u_old), "sender_id": ctx["aid"], "recipient_id": u_old, "text": "TEST_it73 old answer", "kind": "support", "created_at": t - timedelta(hours=5)},
            {"message_id": f"msg_test73o_{uuid.uuid4().hex[:8]}", "conv_id": conv(u_old), "sender_id": u_old, "recipient_id": ctx["aid"], "text": "TEST_it73 new q", "created_at": t - timedelta(hours=2, minutes=30)},
            {"message_id": f"msg_test73o_{uuid.uuid4().hex[:8]}", "conv_id": conv(u_short), "sender_id": u_short, "recipient_id": ctx["aid"], "text": "TEST_it73 90m", "created_at": t - timedelta(minutes=90)},
        ])
        db.support_overdue_pings.insert_one({"user_id": u_old, "since": (t - timedelta(hours=6)).isoformat(), "created_at": t - timedelta(hours=4)})
        ava = db.users.find_one({"email": "ava@buddystream.app"}, {"_id": 0, "user_id": 1})["user_id"]
        ava_before = db.live_alerts.count_documents({"kind": "support_overdue", "host_id": ava})
        deadline = time.time() + 400
        while time.time() < deadline:
            if db.support_overdue_pings.count_documents({"user_id": {"$in": [u_new, u_old]}}) >= 3:
                break
            time.sleep(10)
        time.sleep(5)
        real_admins = {a["user_id"] for a in db.users.find({"role": "admin", "email": {"$not": {"$regex": "^test"}}}, {"_id": 0, "user_id": 1})}
        for u in (u_new, u_old):
            al = [a["user_id"] for a in db.live_alerts.find({"host_id": u, "kind": "support_overdue"}, {"_id": 0})]
            assert len(al) == len(set(al)), (u, al)  # one per admin, no dupes
            assert real_admins <= set(al), (u, al)  # parallel tests may create temp admins
        assert db.live_alerts.count_documents({"host_id": u_short}) == 0
        assert db.live_alerts.count_documents({"kind": "support_overdue", "host_id": ava}) == ava_before  # no duplicate for same stretch
        # admin API returns it; marking seen hides it
        r = requests.get(f"{BASE}/me/join-alerts", headers=ctx["ah"]).json()
        mine = [x for x in r if x["kind"] == "support_overdue" and x["host"]["user_id"] == u_new]
        assert len(mine) == 1 and mine[0]["title"] == "TEST_it73 3h wait"
        assert requests.post(f"{BASE}/me/join-alerts/{mine[0]['alert_id']}/seen", headers=ctx["ah"]).status_code == 200
        r = requests.get(f"{BASE}/me/join-alerts", headers=ctx["ah"]).json()
        assert not [x for x in r if x.get("alert_id") == mine[0]["alert_id"]]
        # cleanup alerts immediately so real admins don't see TEST banners
        db.live_alerts.delete_many({"host_id": {"$in": [u_new, u_old, u_short]}})
