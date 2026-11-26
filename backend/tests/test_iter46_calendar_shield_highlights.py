# Iteration 46: calendar .ics (GET /api/scheduled-lives/{id}.ics), streak shield (POST /api/me/streak-shield + shield state),
# weekly highlights (GET /api/me/weekly-highlights).
# Run: set -a; . backend/.env; . frontend/.env; set +a; pytest backend/tests/test_iter46_calendar_shield_highlights.py -n 0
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
CREATED: list = []
STREAMS: list = []
SEED_STREAMS: list = []


def now():
    return datetime.now(timezone.utc)


def reg(name):
    email = f"test_i46_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"]}


def seed(uid, starts_at, status="upcoming", title="TEST_ seed", started_at=None):
    sid = "sch_t46_" + uuid.uuid4().hex[:8]
    doc = {"schedule_id": sid, "user_id": uid, "title": title, "category": None, "starts_at": starts_at, "status": status, "created_at": now(), "stream_id": None}
    if status == "started":
        doc["started_at"] = started_at or starts_at
    db.scheduled_lives.insert_one(doc)
    return sid


def set_coins(uid, n):
    db.users.update_one({"user_id": uid}, {"$set": {"coins": n}})


def coins(uid):
    return db.users.find_one({"user_id": uid}, {"coins": 1}).get("coins", 0)


def rewards(c):
    r = requests.get(f"{BASE}/me/streak-rewards", headers=H(c["token"]))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid, tok in STREAMS:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(tok))
    ids = CREATED
    db.stream_gifts.delete_many({"stream_id": {"$in": SEED_STREAMS + [s for s, _ in STREAMS]}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.streak_rewards.delete_many({"user_id": {"$in": ids}})
    db.streak_shields.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---------- Calendar .ics ----------
class TestIcs:
    @pytest.fixture(scope="class")
    def c(self):
        h = reg("TEST_I46ics")
        t0 = (now() + timedelta(days=1)).replace(microsecond=0)
        return {"h": h, "t0": t0, "up": seed(h["id"], t0, title="TEST_ ics, fun; live"),
                "cancelled": seed(h["id"], t0, status="cancelled"), "started": seed(h["id"], now(), status="started")}

    def test_ics_ok_no_auth(self, c):
        r = requests.get(f"{BASE}/scheduled-lives/{c['up']}.ics")
        assert r.status_code == 200, r.text
        assert r.headers["content-type"].startswith("text/calendar")
        t = r.text
        assert "BEGIN:VCALENDAR" in t and "BEGIN:VEVENT" in t and "END:VCALENDAR" in t
        assert f"DTSTART:{c['t0'].strftime('%Y%m%dT%H%M%SZ')}" in t
        assert f"DTEND:{(c['t0'] + timedelta(hours=1)).strftime('%Y%m%dT%H%M%SZ')}" in t
        assert f"SUMMARY:@{c['h']['username']} live: TEST_ ics\\, fun\\; live" in t
        assert "BEGIN:VALARM" in t and "TRIGGER:-PT10M" in t
        assert "\r\n" in t
        assert "attachment" in r.headers.get("content-disposition", "")

    @pytest.mark.parametrize("k", ["cancelled", "started"])
    def test_ics_404_not_upcoming(self, c, k):
        assert requests.get(f"{BASE}/scheduled-lives/{c[k]}.ics").status_code == 404

    def test_ics_404_unknown(self):
        assert requests.get(f"{BASE}/scheduled-lives/sch_nope_{uuid.uuid4().hex[:6]}.ics").status_code == 404

    @pytest.mark.parametrize("flag", ["suspended", "ghost"])
    def test_ics_404_hidden_host(self, c, flag):
        db.users.update_one({"user_id": c["h"]["id"]}, {"$set": {flag: True}})
        try:
            assert requests.get(f"{BASE}/scheduled-lives/{c['up']}.ics").status_code == 404
        finally:
            db.users.update_one({"user_id": c["h"]["id"]}, {"$unset": {flag: ""}})
        assert requests.get(f"{BASE}/scheduled-lives/{c['up']}.ics").status_code == 200


# ---------- Streak shield ----------
class TestShield:
    @pytest.fixture(scope="class")
    def h(self):
        c = reg("TEST_I46shield")
        requests.get(f"{BASE}/wallet", headers=H(c["token"]))
        seed(c["id"], now() - timedelta(weeks=2), "started")
        seed(c["id"], now() - timedelta(weeks=3), "started")
        return c

    def test_not_at_risk_fresh_user(self):
        c = reg("TEST_I46fresh")
        sh = rewards(c)["shield"]
        assert sh["at_risk"] is False and sh["can_shield"] is False and sh["cost"] == 200
        r = requests.post(f"{BASE}/me/streak-shield", headers=H(c["token"]))
        assert r.status_code == 400 and "at risk" in r.json()["detail"]

    def test_at_risk_state(self, h):
        d = rewards(h)
        assert d["shield"]["at_risk"] is True and d["shield"]["can_shield"] is True
        assert d["shield"]["cooldown"] is False and d["shield"]["shielded_last_week"] is False
        assert d["streak"] == 0  # unshielded, last week missing

    def test_insufficient_coins_400(self, h):
        set_coins(h["id"], 150)
        r = requests.post(f"{BASE}/me/streak-shield", headers=H(h["token"]))
        assert r.status_code == 400 and "200 coins" in r.json()["detail"]
        assert coins(h["id"]) == 150
        assert db.streak_shields.count_documents({"user_id": h["id"]}) == 0

    def test_buy_shield(self, h):
        set_coins(h["id"], 500)
        r = requests.post(f"{BASE}/me/streak-shield", headers=H(h["token"]))
        assert r.status_code == 200, r.text
        assert r.json() == {"ok": True, "streak": 2}
        assert coins(h["id"]) == 300
        tx = list(db.transactions.find({"user_id": h["id"], "type": "streak_shield"}))
        assert len(tx) == 1 and tx[0]["amount"] == -200
        d = rewards(h)
        assert d["streak"] == 2
        assert d["shield"]["shielded_last_week"] is True and d["shield"]["at_risk"] is False and d["shield"]["can_shield"] is False
        w = requests.get(f"{BASE}/wallet", headers=H(h["token"])).json()
        assert any(t["type"] == "streak_shield" and t["amount"] == -200 for t in w.get("transactions", w.get("history", [])))

    def test_second_call_400(self, h):
        r = requests.post(f"{BASE}/me/streak-shield", headers=H(h["token"]))
        assert r.status_code == 400
        assert coins(h["id"]) == 300

    def test_shield_plus_this_week_counts_3_and_awards(self, h):
        seed(h["id"], now() + timedelta(minutes=30), title="TEST_ i46 slot")
        before = coins(h["id"])
        r = requests.post(f"{BASE}/streams", headers=H(h["token"]), json={"title": "TEST_ i46 live"})
        assert r.status_code == 200, r.text
        STREAMS.append((r.json()["stream_id"], h["token"]))
        time.sleep(3)
        d = rewards(h)
        assert d["streak"] == 3
        assert next(m for m in d["milestones"] if m["weeks"] == 3)["earned"] is True
        assert coins(h["id"]) == before + 100

    def test_cooldown_within_8_weeks(self):
        c = reg("TEST_I46cool")
        set_coins(c["id"], 500)
        seed(c["id"], now() - timedelta(weeks=2), "started")
        seed(c["id"], now() - timedelta(weeks=3), "started")
        old = list((now() - timedelta(weeks=6)).isocalendar()[:2])
        db.streak_shields.insert_one({"user_id": c["id"], "week": old, "created_at": now() - timedelta(weeks=5)})
        sh = rewards(c)["shield"]
        assert sh["at_risk"] is True and sh["can_shield"] is False and sh["cooldown"] is True
        r = requests.post(f"{BASE}/me/streak-shield", headers=H(c["token"]))
        assert r.status_code == 400 and "8 weeks" in r.json()["detail"]
        assert coins(c["id"]) == 500
        # older than 8 weeks -> allowed again
        db.streak_shields.update_one({"user_id": c["id"], "week": old}, {"$set": {"created_at": now() - timedelta(weeks=9)}})
        sh = rewards(c)["shield"]
        assert sh["can_shield"] is True and sh["cooldown"] is False

    def test_concurrent_buy_single_charge(self):
        from concurrent.futures import ThreadPoolExecutor
        c = reg("TEST_I46race")
        set_coins(c["id"], 1000)
        seed(c["id"], now() - timedelta(weeks=2), "started")
        with ThreadPoolExecutor(5) as ex:
            codes = list(ex.map(lambda _: requests.post(f"{BASE}/me/streak-shield", headers=H(c["token"])).status_code, range(5)))
        assert codes.count(200) == 1, codes
        assert coins(c["id"]) == 800
        assert db.transactions.count_documents({"user_id": c["id"], "type": "streak_shield"}) == 1

    def test_unauth(self):
        assert requests.post(f"{BASE}/me/streak-shield").status_code == 401
        assert requests.get(f"{BASE}/me/weekly-highlights").status_code == 401


# ---------- Weekly highlights ----------
class TestWeeklyHighlights:
    def test_numbers_match(self):
        h, g1, g2, f1, f2, f3 = (reg(f"TEST_I46wh{i}") for i in range(6))
        today = now().replace(hour=0, minute=0, second=0, microsecond=0)
        end = today - timedelta(days=today.weekday())
        start = end - timedelta(days=7)

        def stream(created, mins, peak, title):
            sid = "live_t46_" + uuid.uuid4().hex[:8]
            db.streams.insert_one({"stream_id": sid, "user_id": h["id"], "title": title, "is_live": False, "viewers": 0, "created_at": created,
                                   "ended_at": created + timedelta(minutes=mins), "peak_active": peak})
            SEED_STREAMS.append(sid)
            return sid

        s1 = stream(start + timedelta(days=1, hours=3), 45, 7, "TEST_ best")
        s2 = stream(start + timedelta(days=5, hours=20), 30, 3, "TEST_ other")
        s3 = stream(now() - timedelta(seconds=1), 10, 99, "TEST_ thisweek")
        stream(start - timedelta(days=3), 60, 50, "TEST_ old")
        for sid, snd, n, test in [(s1, g1, 50, False), (s1, g1, 10, False), (s2, g2, 30, False), (s2, g2, 1000, True), (s3, g2, 500, False)]:
            db.stream_gifts.insert_one({"stream_id": sid, "sender_id": snd["id"], "coins": n, "test": test, "created_at": now()})
        for fol, when in [(f1, start + timedelta(days=2)), (f2, start + timedelta(days=6)), (f3, now()), (g1, start - timedelta(days=2))]:
            db.follows.insert_one({"follower_id": fol["id"], "following_id": h["id"], "created_at": when})
        r = requests.get(f"{BASE}/me/weekly-highlights", headers=H(h["token"]))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["week_start"] == start.date().isoformat()
        assert d["week_end"] == (end - timedelta(days=1)).date().isoformat()
        assert d["lives"] == 2 and d["minutes"] == 75 and d["peak_viewers"] == 7 and d["best_live"] == "TEST_ best"
        assert d["gifts"] == 3 and d["diamonds"] == 90 and d["new_fans"] == 2
        assert d["top_gifter"]["user_id"] == g1["id"] and "email" not in d["top_gifter"]
        assert isinstance(d["streak"], int)

    def test_empty_user(self):
        c = reg("TEST_I46empty")
        d = requests.get(f"{BASE}/me/weekly-highlights", headers=H(c["token"])).json()
        assert d["lives"] == 0 and d["new_fans"] == 0 and d["top_gifter"] is None and d["best_live"] is None and d["minutes"] == 0
