# Iteration 47: weekly highlights picture (GET /api/me/weekly-highlights.png), fan shoutouts (POST /api/me/shoutout),
# streak nudges (server.send_streak_nudges, called in-process with server.now patched to a 2030 Sunday so real users are untouched).
# Run: set -a; . backend/.env; . frontend/.env; set +a; cd backend; pytest tests/test_iter47_share_shoutout_nudge.py -n 0
import asyncio
import io
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
CREATED: list = []
SEED_STREAMS: list = []
POSTS: list = []


def now():
    return datetime.now(timezone.utc)


def reg(name):
    email = f"test_i47_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"], "name": name}


def stream(uid, created, mins=30, peak=5, title="TEST_ i47"):
    sid = "live_t47_" + uuid.uuid4().hex[:8]
    db.streams.insert_one({"stream_id": sid, "user_id": uid, "title": title, "is_live": False, "viewers": 0, "created_at": created,
                           "ended_at": created + timedelta(minutes=mins), "peak_active": peak})
    SEED_STREAMS.append(sid)
    return sid


def gift(sid, sender, coins, test=False):
    db.stream_gifts.insert_one({"stream_id": sid, "sender_id": sender, "coins": coins, "test": test, "created_at": now()})


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    ids = CREATED
    db.stream_gifts.delete_many({"stream_id": {"$in": SEED_STREAMS}})
    db.streams.delete_many({"stream_id": {"$in": SEED_STREAMS}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.streak_nudges.delete_many({"user_id": {"$in": ids}})
    db.shoutout_locks.delete_many({"host_id": {"$in": ids}})

    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for p in db.posts.find({"user_id": {"$in": ids}}, {"image": 1}):
        db.files.delete_many({"storage_path": p.get("image")})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---------- Weekly highlights picture ----------
class TestWeeklyPng:
    def test_png_requires_auth(self):
        assert requests.get(f"{BASE}/me/weekly-highlights.png").status_code == 401

    def test_png_ok(self):
        h = reg("TEST_I47png")
        today = now().replace(hour=0, minute=0, second=0, microsecond=0)
        start = today - timedelta(days=today.weekday()) - timedelta(days=7)
        stream(h["id"], start + timedelta(days=2, hours=5), 40, 12)
        r = requests.get(f"{BASE}/me/weekly-highlights.png", headers=H(h["token"]))
        assert r.status_code == 200, r.text
        assert r.headers["content-type"].startswith("image/png")
        assert r.content[:8] == b"\x89PNG\r\n\x1a\n"
        from PIL import Image
        assert Image.open(io.BytesIO(r.content)).size == (1080, 1350)
        w = requests.get(f"{BASE}/me/weekly-highlights", headers=H(h["token"])).json()
        assert w["lives"] == 1 and w["minutes"] == 40 and w["peak_viewers"] == 12


# ---------- Fan shoutouts ----------
class TestShoutout:
    @pytest.fixture(scope="class")
    def c(self):
        s, f, n, t, g, old = reg("TEST_I47streamer"), reg("TEST_I47fan"), reg("TEST_I47none"), reg("TEST_I47testgift"), reg("TEST_I47msg"), reg("TEST_I47old")
        today = now().replace(hour=0, minute=0, second=0, microsecond=0)
        start = today - timedelta(days=today.weekday()) - timedelta(days=7)
        s1 = stream(s["id"], start + timedelta(days=1, hours=3), 45, 7)
        s_old = stream(s["id"], now() - timedelta(days=40), 30, 2)
        gift(s1, f["id"], 120)
        gift(s1, f["id"], 30)
        gift(s1, t["id"], 900, test=True)
        gift(s1, g["id"], 10)
        gift(s_old, old["id"], 500)
        return {"s": s, "f": f, "n": n, "t": t, "g": g, "old": old}

    def test_requires_auth(self, c):
        assert requests.post(f"{BASE}/me/shoutout", json={"user_id": c["f"]["id"]}).status_code == 401

    def test_non_gifter_400(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["n"]["id"]}, headers=H(c["s"]["token"]))
        assert r.status_code == 400, r.text

    def test_test_gift_only_400(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["t"]["id"]}, headers=H(c["s"]["token"]))
        assert r.status_code == 400, r.text

    def test_old_gift_400(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["old"]["id"]}, headers=H(c["s"]["token"]))
        assert r.status_code == 400, r.text

    def test_self_400(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["s"]["id"]}, headers=H(c["s"]["token"]))
        assert r.status_code == 400, r.text

    def test_unknown_404(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": "user_doesnotexist_i47"}, headers=H(c["s"]["token"]))
        assert r.status_code == 404, f"{r.status_code} {r.text}"

    def test_weekly_top_gifter_is_fan(self, c):
        w = requests.get(f"{BASE}/me/weekly-highlights", headers=H(c["s"]["token"])).json()
        assert w["top_gifter"]["user_id"] == c["f"]["id"]

    def test_success_post_alert_and_429(self, c):
        s, f = c["s"], c["f"]
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": f["id"]}, headers=H(s["token"]))
        assert r.status_code == 200, r.text
        p = r.json()
        POSTS.append(p["post_id"])
        assert p["kind"] == "shoutout"
        assert p["caption"].startswith(f"🏆 Shoutout to @{f['username']}!")
        assert p["author"]["user_id"] == s["id"]
        assert p["image"] and p["image"].endswith(".png") and "/uploads/" + s["id"] + "/" in p["image"]
        # persisted + visible
        g = requests.get(f"{BASE}/posts/{p['post_id']}", headers=H(f["token"]))
        assert g.status_code == 200 and g.json()["kind"] == "shoutout"
        ups = requests.get(f"{BASE}/users/{s['id']}/posts", headers=H(f["token"])).json()
        assert any(x["post_id"] == p["post_id"] and x["kind"] == "shoutout" for x in ups)
        doc = db.posts.find_one({"post_id": p["post_id"]})
        assert doc["shoutout_user"] == f["id"]
        img = requests.get(f"{BASE}/files/{p['image']}", headers=H(f["token"]))
        assert img.status_code == 200 and img.content[:8] == b"\x89PNG\r\n\x1a\n"
        # fan alert
        al = requests.get(f"{BASE}/me/join-alerts", headers=H(f["token"])).json()
        sh = [a for a in al if a["kind"] == "shoutout"]
        assert sh and sh[0]["post_id"] == p["post_id"] and sh[0]["host"]["user_id"] == s["id"] and sh[0]["stream_id"] is None
        # streamer doesn't get it
        assert not [a for a in requests.get(f"{BASE}/me/join-alerts", headers=H(s["token"])).json() if a["kind"] == "shoutout"]
        # second within 7 days
        r2 = requests.post(f"{BASE}/me/shoutout", json={"user_id": f["id"]}, headers=H(s["token"]))
        assert r2.status_code == 429, r2.text
        assert db.posts.count_documents({"user_id": s["id"], "kind": "shoutout", "shoutout_user": f["id"]}) == 1

    def test_custom_message(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["g"]["id"], "message": "TEST_ you rock"}, headers=H(c["s"]["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["caption"] == f"🏆 Shoutout to @{c['g']['username']}! TEST_ you rock"

    def test_alert_seen_hides(self, c):
        f = c["f"]
        al = [a for a in requests.get(f"{BASE}/me/join-alerts", headers=H(f["token"])).json() if a["kind"] == "shoutout"]
        assert al
        assert requests.post(f"{BASE}/me/join-alerts/{al[0]['alert_id']}/seen", headers=H(f["token"])).status_code == 200
        assert not [a for a in requests.get(f"{BASE}/me/join-alerts", headers=H(f["token"])).json() if a["alert_id"] == al[0]["alert_id"]]


# ---------- Streak nudges (in-process) ----------
SUNDAY = datetime(2030, 6, 16, 13, 0, tzinfo=timezone.utc)  # a Sunday, far away from real data


def run_nudges(at):
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    import server
    orig = server.now
    server.now = lambda: at
    try:
        async def go():
            # fresh motor client bound to this loop
            from motor.motor_asyncio import AsyncIOMotorClient
            old_db = server.db
            server.db = AsyncIOMotorClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
            try:
                await server.send_streak_nudges()
            finally:
                server.db = old_db
        asyncio.run(go())
    finally:
        server.now = orig


def seed_started(uid, at):
    db.scheduled_lives.insert_one({"schedule_id": "sch_t47_" + uuid.uuid4().hex[:8], "user_id": uid, "title": "TEST_ i47", "category": None,
                                   "starts_at": at, "started_at": at, "status": "started", "created_at": at, "stream_id": None})


class TestNudges:
    @pytest.fixture(scope="class")
    def c(self):
        a, b, z = reg("TEST_I47nudgeA"), reg("TEST_I47nudgeB"), reg("TEST_I47nudgeZ")
        seed_started(a["id"], SUNDAY - timedelta(days=7))  # last week only -> streak 1, at risk
        seed_started(b["id"], SUNDAY - timedelta(days=7))
        seed_started(b["id"], SUNDAY - timedelta(days=1))  # went live on schedule this week
        seed_started(z["id"], SUNDAY - timedelta(days=14) + timedelta(hours=1))  # Sunday of the week before last only -> streak 0
        return {"a": a, "b": b, "z": z}

    def nudges(self, uid):
        return db.live_alerts.count_documents({"user_id": uid, "kind": "nudge"})

    def test_not_sunday_or_before_noon(self, c):
        run_nudges(SUNDAY - timedelta(days=1))
        run_nudges(SUNDAY.replace(hour=11, minute=59))
        assert self.nudges(c["a"]["id"]) == 0

    def test_sunday_nudge_once(self, c):
        run_nudges(SUNDAY)
        assert self.nudges(c["a"]["id"]) == 1
        doc = db.live_alerts.find_one({"user_id": c["a"]["id"], "kind": "nudge"})
        assert doc["title"] == "1" and doc["host_id"] == c["a"]["id"]
        assert db.streak_nudges.count_documents({"user_id": c["a"]["id"], "week": [2030, 24]}) == 1
        run_nudges(SUNDAY + timedelta(hours=2))
        assert self.nudges(c["a"]["id"]) == 1

    def test_live_this_week_none(self, c):
        assert self.nudges(c["b"]["id"]) == 0

    def test_zero_streak_none(self, c):
        assert self.nudges(c["z"]["id"]) == 0

    def test_join_alerts_returns_nudge(self, c):
        al = requests.get(f"{BASE}/me/join-alerts", headers=H(c["a"]["token"])).json()
        n = [x for x in al if x["kind"] == "nudge"]
        assert n and n[0]["title"] == "1" and n[0]["stream_id"] is None and n[0]["host"]["user_id"] == c["a"]["id"]

    def test_unique_index(self):
        idx = db.streak_nudges.index_information()
        assert any(v.get("unique") and [k for k, _ in v["key"]] == ["user_id", "week"] for v in idx.values())
