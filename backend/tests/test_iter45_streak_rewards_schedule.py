# Iteration 45: streak reward coins (award_streak_milestones on scheduled start), GET /api/me/streak-rewards, GET /api/explore/schedule.
# Run: set -a; . backend/.env; . frontend/.env; set +a; pytest backend/tests/test_iter45_streak_rewards_schedule.py -n 0
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
CREATED: list = []
STREAMS: list = []


def reg(name, birthdate="1990-01-01"):
    email = f"test_i45_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"]}


def now():
    return datetime.now(timezone.utc)


def seed(uid, starts_at, status="upcoming", title="TEST_ seed", started_at=None):
    sid = "sch_t45_" + uuid.uuid4().hex[:8]
    doc = {"schedule_id": sid, "user_id": uid, "title": title, "category": None, "starts_at": starts_at, "status": status, "created_at": now(), "stream_id": None}
    if status == "started":
        doc["started_at"] = started_at or starts_at
    db.scheduled_lives.insert_one(doc)
    return sid


def coins(uid):
    return db.users.find_one({"user_id": uid}, {"coins": 1}).get("coins", 0)


def go_live(c, title="TEST_ i45 live"):
    r = requests.post(f"{BASE}/streams", headers=H(c["token"]), json={"title": title})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    STREAMS.append((sid, c["token"]))
    time.sleep(2.5)  # start_scheduled runs in background
    return sid


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid, tok in STREAMS:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(tok))
    ids = CREATED
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.streak_rewards.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---------- Streak rewards ----------
class TestStreakRewards:
    @pytest.fixture(scope="class")
    def h(self):
        c = reg("TEST_I45host")
        requests.get(f"{BASE}/wallet", headers=H(c["token"]))  # ensure wallet
        seed(c["id"], now() - timedelta(weeks=1, minutes=5), "started")
        seed(c["id"], now() - timedelta(weeks=2, minutes=5), "started")
        c["slot1"] = seed(c["id"], now() + timedelta(minutes=30), title="TEST_ slot1")
        c["slot2"] = seed(c["id"], now() + timedelta(minutes=90), title="TEST_ slot2")
        c["coins0"] = coins(c["id"])
        return c

    def test_index_unique(self):
        idx = [i for i in db.streak_rewards.index_information().values() if i["key"] == [("user_id", 1), ("weeks", 1)]]
        assert idx and idx[0].get("unique") is True

    def test_before_live_streak2_none_earned(self, h):
        r = requests.get(f"{BASE}/me/streak-rewards", headers=H(h["token"]))
        assert r.status_code == 200
        d = r.json()
        assert d["streak"] == 2
        assert [(m["weeks"], m["coins"]) for m in d["milestones"]] == [(3, 100), (6, 250), (12, 600), (26, 1500), (52, 4000)]
        assert not any(m["earned"] for m in d["milestones"])

    def test_go_live_awards_100(self, h):
        go_live(h)
        assert db.scheduled_lives.find_one({"schedule_id": h["slot1"]})["status"] == "started"
        assert coins(h["id"]) == h["coins0"] + 100
        tx = list(db.transactions.find({"user_id": h["id"], "type": "streak_reward"}, {"_id": 0}))
        assert len(tx) == 1 and tx[0]["amount"] == 100 and tx[0]["weeks"] == 3 and tx[0]["ref"] == "streak_3"

    def test_rewards_endpoint_shows_3_earned(self, h):
        d = requests.get(f"{BASE}/me/streak-rewards", headers=H(h["token"])).json()
        assert d["streak"] == 3
        e = {m["weeks"]: m["earned"] for m in d["milestones"]}
        assert e[3] is True and not any(e[w] for w in (6, 12, 26, 52))

    def test_second_slot_same_week_no_double_pay(self, h):
        go_live(h, "TEST_ i45 live 2")
        assert db.scheduled_lives.find_one({"schedule_id": h["slot2"]})["status"] == "started"
        assert coins(h["id"]) == h["coins0"] + 100
        assert db.transactions.count_documents({"user_id": h["id"], "type": "streak_reward"}) == 1
        assert db.streak_rewards.count_documents({"user_id": h["id"]}) == 1

    def test_wallet_history_shows_streak_reward(self, h):
        r = requests.get(f"{BASE}/wallet", headers=H(h["token"]))
        assert r.status_code == 200
        d = r.json()
        assert d["coins"] == h["coins0"] + 100
        assert [t["amount"] for t in d["transactions"] if t["type"] == "streak_reward"] == [100]


class TestStreakEdge:
    def test_unscheduled_live_no_award(self):
        c = reg("TEST_I45nosch")
        seed(c["id"], now() - timedelta(weeks=1, minutes=5), "started")
        seed(c["id"], now() - timedelta(weeks=2, minutes=5), "started")
        seed(c["id"], now() - timedelta(days=0, minutes=1), "started")  # already started this week, streak=3 but no new scheduled start
        c0 = coins(c["id"])
        go_live(c)  # no upcoming slot in +/-2h
        assert coins(c["id"]) == c0
        assert db.transactions.count_documents({"user_id": c["id"], "type": "streak_reward"}) == 0

    def test_six_week_pays_both_3_and_6(self):
        c = reg("TEST_I45six")
        for w in range(1, 6):
            seed(c["id"], now() - timedelta(weeks=w, minutes=5), "started")
        seed(c["id"], now() + timedelta(minutes=20))
        c0 = coins(c["id"])
        go_live(c)
        assert coins(c["id"]) == c0 + 350
        assert sorted(t["weeks"] for t in db.transactions.find({"user_id": c["id"], "type": "streak_reward"})) == [3, 6]

    def test_concurrent_award_single_payment(self):
        c = reg("TEST_I45race")
        seed(c["id"], now() - timedelta(weeks=1, minutes=5), "started")
        seed(c["id"], now() - timedelta(weeks=2, minutes=5), "started")
        seed(c["id"], now() + timedelta(minutes=10))
        seed(c["id"], now() + timedelta(minutes=40))
        c0 = coins(c["id"])
        with ThreadPoolExecutor(2) as ex:
            rs = list(ex.map(lambda _: requests.post(f"{BASE}/streams", headers=H(c["token"]), json={"title": "TEST_ race"}), range(2)))
        for r in rs:
            assert r.status_code == 200
            STREAMS.append((r.json()["stream_id"], c["token"]))
        time.sleep(3)
        assert coins(c["id"]) == c0 + 100
        assert db.transactions.count_documents({"user_id": c["id"], "type": "streak_reward"}) == 1

    def test_unauth(self):
        assert requests.get(f"{BASE}/me/streak-rewards").status_code in (401, 403)
        assert requests.get(f"{BASE}/explore/schedule").status_code in (401, 403)


# ---------- Explore › This week schedule ----------
class TestExploreSchedule:
    @pytest.fixture(scope="class")
    def s(self):
        c = {k: reg(f"TEST_I45{k}") for k in ("viewer", "f1", "f2", "stranger", "teen_f")}
        c["teen"] = reg("TEST_I45teen", "2012-01-01")
        c["teenhost"] = reg("TEST_I45teenhost", "2012-02-01")
        for k in ("f1", "f2"):
            assert requests.post(f"{BASE}/users/{c[k]['id']}/follow", headers=H(c["viewer"]["token"])).status_code == 200
        assert requests.post(f"{BASE}/users/{c['teenhost']['id']}/follow", headers=H(c["teen"]["token"])).status_code == 200
        f1, f2 = c["f1"]["id"], c["f2"]["id"]
        c["ok_late"] = seed(f1, now() + timedelta(days=3), title="TEST_ f1 day3")
        c["ok_soon"] = seed(f2, now() + timedelta(hours=2), title="TEST_ f2 soon")
        c["ok_mid"] = seed(f1, now() + timedelta(days=1), title="TEST_ f1 day1")
        c["cancelled"] = seed(f1, now() + timedelta(days=2), "cancelled")
        c["started"] = seed(f2, now() - timedelta(minutes=10), "started")
        c["far"] = seed(f1, now() + timedelta(days=9))
        c["old"] = seed(f2, now() - timedelta(hours=3))
        c["unfollowed"] = seed(c["stranger"]["id"], now() + timedelta(days=1))
        c["teen_sch"] = seed(c["teenhost"]["id"], now() + timedelta(days=1), title="TEST_ teen live")
        requests.post(f"{BASE}/scheduled-lives/{c['ok_mid']}/remind", headers=H(c["viewer"]["token"]))
        return c

    def test_only_valid_sorted(self, s):
        r = requests.get(f"{BASE}/explore/schedule", headers=H(s["viewer"]["token"]))
        assert r.status_code == 200
        ids = [x["schedule_id"] for x in r.json()]
        assert ids == [s["ok_soon"], s["ok_mid"], s["ok_late"]], ids

    def test_includes_host_and_reminded(self, s):
        d = {x["schedule_id"]: x for x in requests.get(f"{BASE}/explore/schedule", headers=H(s["viewer"]["token"])).json()}
        assert d[s["ok_mid"]]["reminded"] is True and d[s["ok_soon"]]["reminded"] is False
        assert d[s["ok_mid"]]["host"]["user_id"] == s["f1"]["id"] and d[s["ok_mid"]]["host"]["username"] == s["f1"]["username"]
        assert "_id" not in d[s["ok_mid"]] and "email" not in d[s["ok_mid"]]["host"]

    def test_remind_toggle_reflects(self, s):
        r = requests.post(f"{BASE}/scheduled-lives/{s['ok_soon']}/remind", headers=H(s["viewer"]["token"]))
        assert r.status_code == 200 and r.json()["reminded"] is True
        d = {x["schedule_id"]: x for x in requests.get(f"{BASE}/explore/schedule", headers=H(s["viewer"]["token"])).json()}
        assert d[s["ok_soon"]]["reminded"] is True
        requests.post(f"{BASE}/scheduled-lives/{s['ok_soon']}/remind", headers=H(s["viewer"]["token"]))

    def test_hidden_age_group_excluded(self, s):
        # adult viewer forced-follow of teen host must not leak teen's schedule
        db.follows.insert_one({"follower_id": s["viewer"]["id"], "following_id": s["teenhost"]["id"], "created_at": now()})
        ids = [x["schedule_id"] for x in requests.get(f"{BASE}/explore/schedule", headers=H(s["viewer"]["token"])).json()]
        assert s["teen_sch"] not in ids
        teen_ids = [x["schedule_id"] for x in requests.get(f"{BASE}/explore/schedule", headers=H(s["teen"]["token"])).json()]
        assert teen_ids == [s["teen_sch"]]

    def test_suspended_host_excluded(self, s):
        db.users.update_one({"user_id": s["f2"]["id"]}, {"$set": {"suspended": True}})
        try:
            ids = [x["schedule_id"] for x in requests.get(f"{BASE}/explore/schedule", headers=H(s["viewer"]["token"])).json()]
            assert s["ok_soon"] not in ids and s["ok_mid"] in ids
        finally:
            db.users.update_one({"user_id": s["f2"]["id"]}, {"$unset": {"suspended": ""}})

    def test_empty_for_no_follows(self, s):
        r = requests.get(f"{BASE}/explore/schedule", headers=H(s["stranger"]["token"]))
        assert r.status_code == 200 and r.json() == []
