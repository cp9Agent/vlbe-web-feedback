# Iteration 42: Best time tips (GET /api/me/best-times) from followers' watching/chat/posting in last 30 days
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
USERS, SEEDED = [], []  # SEEDED: (collection, marker id)
TAG = f"TEST_i42_{uuid.uuid4().hex[:6]}"


def reg(name):
    email = f"test_i42_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    j = r.json()
    requests.patch(f"{BASE}/me", headers=H(j["token"]), json={"tutorial": "done"})
    USERS.append(j["user"]["user_id"])
    return {"id": j["user"]["user_id"], "h": H(j["token"])}


def follow(a, b):
    assert requests.post(f"{BASE}/users/{b['id']}/follow", headers=a["h"]).json()["is_following"] is True


def slot_time(days_ago, hour):
    """Naive UTC datetime N days ago at hour:20 (as Mongo stores it)."""
    d = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=days_ago)
    return d.replace(hour=hour, minute=20, second=0, microsecond=0)


def seed(uid, t, n_view=0, n_chat=0, n_post=0):
    for _ in range(n_view):
        db.stream_viewers.insert_one({"stream_id": TAG, "user_id": uid, "joined_at": t, "last_seen": t, "tag": TAG})
    for _ in range(n_chat):
        db.stream_chat.insert_one({"id": TAG, "stream_id": TAG, "user_id": uid, "text": "TEST_", "created_at": t, "tag": TAG})
    for _ in range(n_post):
        db.posts.insert_one({"post_id": f"{TAG}_{uuid.uuid4().hex[:6]}", "user_id": uid, "caption": "TEST_", "created_at": t, "tag": TAG})


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for col in ("stream_viewers", "stream_chat", "posts"):
        db[col].delete_many({"tag": TAG})
    for uid in USERS:
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        for col in ("user_sessions", "notifications", "posts", "ledger"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})


class TestBestTimes:
    def test_requires_auth(self):
        assert requests.get(f"{BASE}/me/best-times").status_code == 401

    def test_no_data(self):
        u = reg("TEST_I42 lonely")
        r = requests.get(f"{BASE}/me/best-times", headers=u["h"])
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["enough_data"] is False and j["slots"] == [] and j["followers"] == 0

    def test_threshold_old_and_nonfollower_ignored(self):
        host, f1, f2, stranger = reg("TEST_I42 h1"), reg("TEST_I42 f1"), reg("TEST_I42 f1b"), reg("TEST_I42 s1")
        follow(f1, host); follow(f2, host)
        seed(f1["id"], slot_time(2, 14), n_view=3, n_chat=3, n_post=3)  # many events, same follower+hour -> 1 vote
        seed(f1["id"], slot_time(40, 14), n_chat=10)  # older than 30 days
        seed(stranger["id"], slot_time(2, 14), n_chat=10)  # not a follower
        seed(f2["id"], slot_time(2, 14), n_chat=1)  # 2nd vote
        j = requests.get(f"{BASE}/me/best-times", headers=host["h"]).json()
        assert j["enough_data"] is False and j["slots"] == [] and j["followers"] == 2
        seed(f1["id"], slot_time(9, 14), n_chat=1)  # same slot a week earlier -> 3rd vote
        j = requests.get(f"{BASE}/me/best-times", headers=host["h"]).json()
        assert j["enough_data"] is True and len(j["slots"]) == 1 and j["slots"][0]["share"] == 1.0

    def test_slots_weekday_hour_and_share(self):
        host, f1, f2 = reg("TEST_I42 h2"), reg("TEST_I42 f2a"), reg("TEST_I42 f2b")
        follow(f1, host); follow(f2, host)
        a, b, c = slot_time(3, 15), slot_time(5, 9), slot_time(1, 21)
        for w in range(3):  # slot A: both followers, 3 weeks -> 6 votes
            seed(f1["id"], a - timedelta(days=7 * w), n_view=4); seed(f2["id"], a - timedelta(days=7 * w), n_post=1)
        for w in range(2):  # slot B: 2 votes
            seed(f2["id"], b - timedelta(days=7 * w), n_chat=4)
        seed(f1["id"], c, n_view=2)  # slot C: 1 vote
        seed(f1["id"], slot_time(6, 3), n_chat=1)  # slot D: 1 vote (4th, but C sorts first by tie? both 1)
        j = requests.get(f"{BASE}/me/best-times", headers=host["h"]).json()
        assert j["enough_data"] is True and j["followers"] == 2 and len(j["slots"]) == 3
        nowu = datetime.now(timezone.utc)
        got = {}
        for s in j["slots"]:
            t = datetime.fromisoformat(s["starts_at"].replace("Z", "+00:00"))
            assert nowu + timedelta(minutes=10) <= t <= nowu + timedelta(days=7, minutes=10), s
            assert t.minute == 0 and t.second == 0
            got[(t.weekday(), t.hour)] = s["share"]
        assert got[(a.weekday(), 15)] == round(6 / 10, 2) and got[(b.weekday(), 9)] == round(2 / 10, 2)
        assert [s["starts_at"] for s in j["slots"]] == sorted(s["starts_at"] for s in j["slots"])

    def test_current_weekday_hour_rolls_to_next_week(self):
        host, f1 = reg("TEST_I42 h3"), reg("TEST_I42 f3")
        follow(f1, host)
        nowu = datetime.now(timezone.utc)
        for w in (1, 2, 3):  # same weekday+hour as now, previous weeks
            seed(f1["id"], (nowu - timedelta(days=7 * w)).replace(tzinfo=None, minute=0, second=1), n_chat=1)
        j = requests.get(f"{BASE}/me/best-times", headers=host["h"]).json()
        assert j["enough_data"] is True
        st = datetime.fromisoformat(j["slots"][0]["starts_at"])
        assert st.weekday() == nowu.weekday() and st.hour == nowu.hour
        assert (st - nowu) > timedelta(days=6)
