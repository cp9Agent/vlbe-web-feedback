# Iteration 43: Remind me toggle, reminder loop alerts, recap PNG card, On Schedule streak badge.
# Run: set -a; . backend/.env; . frontend/.env; set +a; pytest tests/test_iter43_remind_recap_streak.py -n 0 -v
import os
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731


def reg(name):
    email = f"test_i43_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module")
def users():
    u = {k: reg(f"TEST_I43{k}") for k in ("host", "fan", "other", "streak")}
    requests.post(f"{BASE}/users/{u['host']['id']}/follow", headers=H(u["fan"]["token"]))
    yield u
    ids = [x["id"] for x in u.values()]
    sids = [s["stream_id"] for s in db.streams.find({"user_id": {"$in": ids}}, {"stream_id": 1})]
    for col in ("stream_viewers", "stream_chat", "stream_gifts"):
        db[col].delete_many({"stream_id": {"$in": sids}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "moderation_events"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def schedule(host, minutes=60, title="TEST_ i43 show"):
    at = (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()
    r = requests.post(f"{BASE}/scheduled-lives", headers=H(host["token"]), json={"title": title, "starts_at": at})
    assert r.status_code == 200, r.text
    return r.json()["schedule_id"]


# Remind me toggle
class TestRemind:
    def test_toggle(self, users):
        sch = schedule(users["host"])
        r = requests.post(f"{BASE}/scheduled-lives/{sch}/remind", headers=H(users["fan"]["token"]))
        assert r.status_code == 200 and r.json()["reminded"] is True and r.json()["reminder_count"] == 1
        lst = requests.get(f"{BASE}/users/{users['host']['id']}/scheduled-lives", headers=H(users["fan"]["token"])).json()
        assert [x for x in lst if x["schedule_id"] == sch][0]["reminded"] is True
        r = requests.post(f"{BASE}/scheduled-lives/{sch}/remind", headers=H(users["fan"]["token"]))
        assert r.json()["reminded"] is False and r.json()["reminder_count"] == 0
        # non-follower viewer can also opt in
        r = requests.post(f"{BASE}/scheduled-lives/{sch}/remind", headers=H(users["other"]["token"]))
        assert r.status_code == 200 and r.json()["reminded"] is True
        own = requests.get(f"{BASE}/users/{users['host']['id']}/scheduled-lives", headers=H(users["host"]["token"])).json()
        assert [x for x in own if x["schedule_id"] == sch][0]["reminder_count"] == 1

    def test_own_400(self, users):
        sch = schedule(users["host"], 90)
        r = requests.post(f"{BASE}/scheduled-lives/{sch}/remind", headers=H(users["host"]["token"]))
        assert r.status_code == 400

    def test_cancelled_404(self, users):
        sch = schedule(users["host"], 120)
        assert requests.delete(f"{BASE}/scheduled-lives/{sch}", headers=H(users["host"]["token"])).status_code == 200
        assert requests.post(f"{BASE}/scheduled-lives/{sch}/remind", headers=H(users["fan"]["token"])).status_code == 404
        assert requests.post(f"{BASE}/scheduled-lives/sch_nope/remind", headers=H(users["fan"]["token"])).status_code == 404

    def test_unauth(self):
        assert requests.post(f"{BASE}/scheduled-lives/sch_x/remind").status_code == 401


# Reminder loop (30s) -> join-alert kind reminder
class TestReminderLoop:
    def test_reminder_sent_once(self, users):
        sch = "sch_" + uuid.uuid4().hex[:10]
        n = datetime.now(timezone.utc)
        db.scheduled_lives.insert_one({"schedule_id": sch, "user_id": users["host"]["id"], "title": "TEST_ i43 soon", "category": None,
                                       "starts_at": n + timedelta(minutes=8), "status": "upcoming", "created_at": n, "reminders": [users["fan"]["id"]]})
        hit = None
        for _ in range(16):
            time.sleep(5)
            rows = requests.get(f"{BASE}/me/join-alerts", headers=H(users["fan"]["token"])).json()
            hit = [x for x in rows if x["kind"] == "reminder" and x["title"] == "TEST_ i43 soon"]
            if hit:
                break
        assert hit, "reminder alert not delivered within 80s"
        a = hit[0]
        assert a["stream_id"] is None and a["starts_at"] and a["host"]["user_id"] == users["host"]["id"]
        assert db.scheduled_lives.find_one({"schedule_id": sch})["reminders_sent"] is True
        time.sleep(35)
        assert db.live_alerts.count_documents({"schedule_id": sch}) == 1


# Recap PNG card (host only)
class TestRecapCard:
    def test_png(self, users):
        ht = H(users["host"]["token"])
        r = requests.post(f"{BASE}/streams", headers=ht, json={"title": "TEST_ i43 recap"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=ht)
        requests.post(f"{BASE}/streams/{sid}/end", headers=ht)
        r = requests.get(f"{BASE}/streams/{sid}/recap-card.png", headers=ht)
        assert r.status_code == 200 and r.headers["content-type"].startswith("image/png")
        assert r.content[:8] == b"\x89PNG\r\n\x1a\n" and len(r.content) > 5000
        open("/tmp/i43_recap.png", "wb").write(r.content)
        assert requests.get(f"{BASE}/streams/{sid}/recap-card.png", headers=H(users["fan"]["token"])).status_code == 404
        assert requests.get(f"{BASE}/streams/{sid}/recap-card.png").status_code == 401
        assert requests.get(f"{BASE}/streams/st_nope/recap-card.png", headers=ht).status_code == 404


# On Schedule streak badge
class TestStreak:
    def _set(self, uid, weeks_ago):
        db.scheduled_lives.delete_many({"user_id": uid})
        n = datetime.now(timezone.utc)
        for w in weeks_ago:
            db.scheduled_lives.insert_one({"schedule_id": "sch_" + uuid.uuid4().hex[:10], "user_id": uid, "title": "TEST_ streak", "status": "started",
                                           "starts_at": n - timedelta(weeks=w), "started_at": n - timedelta(weeks=w), "created_at": n})

    def _get(self, users):
        r = requests.get(f"{BASE}/users/{users['streak']['id']}", headers=H(users["fan"]["token"]))
        assert r.status_code == 200
        d = r.json()
        b = [x for x in d["badges"] if x["id"] == "on_schedule"]
        assert len(b) == 1
        return d["schedule_streak"], b[0]

    def test_none(self, users):
        self._set(users["streak"]["id"], [])
        s, b = self._get(users)
        assert s == 0 and b["earned"] is False

    def test_three(self, users):
        self._set(users["streak"]["id"], [0, 1, 2])
        s, b = self._get(users)
        assert s == 3 and b["earned"] is True and "3" in b["name"]

    def test_gap(self, users):
        self._set(users["streak"]["id"], [0, 2, 3])
        s, b = self._get(users)
        assert s == 1 and b["earned"] is False

    def test_last_two(self, users):
        self._set(users["streak"]["id"], [1, 2])
        s, b = self._get(users)
        assert s == 2 and b["earned"] is False

    def test_old_only(self, users):
        self._set(users["streak"]["id"], [2, 3, 4])
        s, _ = self._get(users)
        assert s == 0

    def test_me_endpoint(self, users):
        self._set(users["streak"]["id"], [0, 1, 2, 3])
        s, b = self._get(users)
        assert s == 4 and b["earned"] is True
