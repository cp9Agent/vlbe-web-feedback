# Iteration 48: retest of iteration 47 fixes — nudge "Go live now" counts as on-schedule live (from_nudge),
# shoutout 404 ordering / concurrency lock (shoutout_locks) / 7-day lock expiry / square PNG, suspended streamers not nudged,
# httpx request URLs no longer logged.
# Run: set -a; . backend/.env; . frontend/.env; set +a; cd backend; pytest tests/test_iter48_nudge_shoutout_fixes.py -n 0
import io
import os
import sys
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from test_iter47_share_shoutout_nudge import run_nudges, seed_started, SUNDAY  # noqa: E402

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
CREATED: list = []
SEED_STREAMS: list = []
LIVE_STREAMS: list = []  # (sid, token) created via API, must be ended


def now():
    return datetime.now(timezone.utc)


def reg(name):
    email = f"test_i48_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"], "name": name}


def stream(uid, created, mins=30):
    sid = "live_t48_" + uuid.uuid4().hex[:8]
    db.streams.insert_one({"stream_id": sid, "user_id": uid, "title": "TEST_ i48", "is_live": False, "viewers": 0, "created_at": created,
                           "ended_at": created + timedelta(minutes=mins), "peak_active": 3})
    SEED_STREAMS.append(sid)
    return sid


def gift(sid, sender, coins):
    db.stream_gifts.insert_one({"stream_id": sid, "sender_id": sender, "coins": coins, "test": False, "created_at": now()})


def go_live(u):
    r = requests.post(f"{BASE}/streams", json={"title": "TEST_ i48 live", "category": "IRL"}, headers=H(u["token"]))
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    LIVE_STREAMS.append((sid, u["token"]))
    requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=H(u["token"]))
    return sid


def end(sid, tok):
    return requests.post(f"{BASE}/streams/{sid}/end", headers=H(tok))


def wait_for(fn, timeout=8):
    t = time.time()
    while time.time() - t < timeout:
        v = fn()
        if v:
            return v
        time.sleep(0.5)
    return fn()


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid, tok in LIVE_STREAMS:
        end(sid, tok)
    ids = CREATED
    sids = SEED_STREAMS + [s for s, _ in LIVE_STREAMS]
    db.stream_gifts.delete_many({"stream_id": {"$in": sids}})
    db.streams.delete_many({"stream_id": {"$in": sids}})
    db.stream_viewers.delete_many({"stream_id": {"$in": sids}})
    db.stream_chat.delete_many({"stream_id": {"$in": sids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.streak_nudges.delete_many({"user_id": {"$in": ids}})
    db.streak_rewards.delete_many({"user_id": {"$in": ids}})
    db.shoutout_locks.delete_many({"host_id": {"$in": ids}})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for p in db.posts.find({"user_id": {"$in": ids}}, {"image": 1}):
        db.files.delete_many({"storage_path": p.get("image")})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def streak(u):
    r = requests.get(f"{BASE}/me/streak-rewards", headers=H(u["token"]))
    assert r.status_code == 200, r.text
    return r.json()["streak"]


# ---------- Nudge -> Go live now counts this week ----------
class TestNudgeGoLive:
    def test_nudge_go_live_creates_started_schedule(self):
        u = reg("TEST_I48nudgeLive")
        seed_started(u["id"], now() - timedelta(days=7))  # on-schedule live last week -> streak 1
        assert streak(u) == 1
        wk = list(now().isocalendar()[:2])
        db.streak_nudges.insert_one({"user_id": u["id"], "week": wk, "created_at": now()})
        sid = go_live(u)
        doc = wait_for(lambda: db.scheduled_lives.find_one({"user_id": u["id"], "stream_id": sid}))
        assert doc, "no scheduled_lives doc created from nudge"
        assert doc["status"] == "started" and doc.get("from_nudge") is True
        assert streak(u) == 2
        st = db.streams.find_one({"stream_id": sid})
        assert st.get("schedule_id") == doc["schedule_id"]
        assert end(sid, u["token"]).status_code == 200

    def test_second_live_same_week_after_nudge(self):
        """Info: a second live in the same nudge week — counts how many from_nudge docs exist (should ideally stay 1)."""
        u = reg("TEST_I48nudgeTwice")
        seed_started(u["id"], now() - timedelta(days=7))
        db.streak_nudges.insert_one({"user_id": u["id"], "week": list(now().isocalendar()[:2]), "created_at": now()})
        s1 = go_live(u)
        assert wait_for(lambda: db.scheduled_lives.find_one({"user_id": u["id"], "stream_id": s1}))
        end(s1, u["token"])
        s2 = go_live(u)
        time.sleep(3)
        end(s2, u["token"])
        n = db.scheduled_lives.count_documents({"user_id": u["id"], "from_nudge": True})
        print(f"from_nudge docs after 2 lives in nudge week: {n}")
        assert n == 1, f"each live in the nudge week creates another from_nudge schedule + follower Join alert fan-out ({n} docs)"

    def test_no_nudge_unscheduled_creates_nothing(self):
        u = reg("TEST_I48noNudge")
        seed_started(u["id"], now() - timedelta(days=7))
        sid = go_live(u)
        time.sleep(3)
        assert db.scheduled_lives.count_documents({"user_id": u["id"], "stream_id": sid}) == 0
        assert db.scheduled_lives.count_documents({"user_id": u["id"]}) == 1
        assert streak(u) == 1
        assert not db.streams.find_one({"stream_id": sid}).get("schedule_id")
        assert end(sid, u["token"]).status_code == 200

    def test_old_week_nudge_ignored(self):
        u = reg("TEST_I48oldNudge")
        seed_started(u["id"], now() - timedelta(days=7))
        db.streak_nudges.insert_one({"user_id": u["id"], "week": list((now() - timedelta(days=7)).isocalendar()[:2]), "created_at": now()})
        sid = go_live(u)
        time.sleep(3)
        assert db.scheduled_lives.count_documents({"user_id": u["id"], "stream_id": sid}) == 0
        end(sid, u["token"])


# ---------- Shoutouts ----------
class TestShoutoutFixes:
    @pytest.fixture(scope="class")
    def c(self):
        s, f, f2 = reg("TEST_I48streamer"), reg("TEST_I48fan"), reg("TEST_I48fan2")
        sid = stream(s["id"], now() - timedelta(days=2))
        gift(sid, f["id"], 100)
        gift(sid, f2["id"], 50)
        return {"s": s, "f": f, "f2": f2}

    def test_unknown_user_404(self, c):
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": "user_nope_i48"}, headers=H(c["s"]["token"]))
        assert r.status_code == 404, r.text

    def test_suspended_fan_404(self, c):
        u = reg("TEST_I48susp")
        db.users.update_one({"user_id": u["id"]}, {"$set": {"suspended": True}})
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": u["id"]}, headers=H(c["s"]["token"]))
        assert r.status_code == 404, r.text

    def test_concurrent_double_post_one_wins(self, c):
        res = []
        barrier = threading.Barrier(2)

        def hit():
            barrier.wait()
            res.append(requests.post(f"{BASE}/me/shoutout", json={"user_id": c["f"]["id"]}, headers=H(c["s"]["token"])).status_code)
        ts = [threading.Thread(target=hit) for _ in range(2)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        assert sorted(res) == [200, 429], res
        assert db.posts.count_documents({"user_id": c["s"]["id"], "kind": "shoutout", "shoutout_user": c["f"]["id"]}) == 1
        assert db.shoutout_locks.count_documents({"host_id": c["s"]["id"], "fan_id": c["f"]["id"]}) == 1

    def test_shoutout_png_square(self, c):
        p = db.posts.find_one({"user_id": c["s"]["id"], "kind": "shoutout", "shoutout_user": c["f"]["id"]})
        img = requests.get(f"{BASE}/files/{p['image']}", headers=H(c["f"]["token"]))
        assert img.status_code == 200 and img.content[:8] == b"\x89PNG\r\n\x1a\n"
        assert Image.open(io.BytesIO(img.content)).size == (1080, 1080)

    def test_old_lock_allows_new(self, c):
        db.shoutout_locks.update_one({"host_id": c["s"]["id"], "fan_id": c["f"]["id"]}, {"$set": {"created_at": now() - timedelta(days=8)}})
        r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["f"]["id"]}, headers=H(c["s"]["token"]))
        assert r.status_code == 200, r.text
        assert db.posts.count_documents({"user_id": c["s"]["id"], "kind": "shoutout", "shoutout_user": c["f"]["id"]}) == 2
        r2 = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["f"]["id"]}, headers=H(c["s"]["token"]))
        assert r2.status_code == 429

    def test_lock_index_unique(self):
        idx = db.shoutout_locks.index_information()
        assert any(v.get("unique") and [k for k, _ in v["key"]] == ["host_id", "fan_id"] for v in idx.values())

    def test_weekly_png_still_portrait(self, c):
        r = requests.get(f"{BASE}/me/weekly-highlights.png", headers=H(c["s"]["token"]))
        assert r.status_code == 200
        assert Image.open(io.BytesIO(r.content)).size == (1080, 1350)


# ---------- Suspended streamers not nudged ----------
class TestSuspendedNudge:
    def test_suspended_no_nudge(self):
        a, b = reg("TEST_I48nudgeOK"), reg("TEST_I48nudgeSusp")
        seed_started(a["id"], SUNDAY - timedelta(days=7))
        seed_started(b["id"], SUNDAY - timedelta(days=7))
        db.users.update_one({"user_id": b["id"]}, {"$set": {"suspended": True}})
        run_nudges(SUNDAY)
        assert db.live_alerts.count_documents({"user_id": a["id"], "kind": "nudge"}) == 1
        assert db.live_alerts.count_documents({"user_id": b["id"], "kind": "nudge"}) == 0
        assert db.streak_nudges.count_documents({"user_id": b["id"]}) == 0


# ---------- httpx URL logging ----------
class TestNoHttpxLogs:
    def test_no_http_request_lines(self):
        log = "/var/log/supervisor/backend.err.log"
        size = os.path.getsize(log)
        u = reg("TEST_I48yt")
        r = requests.get(f"{BASE}/explore/youtube", headers=H(u["token"]), timeout=60)
        print("youtube status", r.status_code)
        time.sleep(2)
        with open(log, "rb") as fh:
            fh.seek(size)
            new = fh.read().decode("utf-8", "ignore")
        bad = [ln for ln in new.splitlines() if "HTTP Request:" in ln]
        assert not bad, bad[:3]
        assert "key=" not in new
