# Iteration 44: Explore streak leaderboard (/api/explore/streaks) + scheduled-start join alert fan-out (followers + Remind me users).
# Run: set -a; . backend/.env; . frontend/.env; set +a; pytest backend/tests/test_iter44_streaks_sched_fanout.py -n 0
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


def reg(name, birthdate="1990-01-01"):
    email = f"test_i44_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "username": d["user"]["username"]}


def now():
    return datetime.now(timezone.utc)


def seed_started(uid, weeks_ago_list):
    for w in weeks_ago_list:
        t = now() - timedelta(weeks=w, minutes=5)
        db.scheduled_lives.insert_one({"schedule_id": "sch_t44_" + uuid.uuid4().hex[:8], "user_id": uid, "title": "TEST_ seed", "category": None,
                                       "starts_at": t, "status": "started", "started_at": t, "created_at": t, "stream_id": None})


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid, tok in STREAMS:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(tok))
    ids = CREATED
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---------- Streak leaderboard ----------
class TestStreaks:
    @pytest.fixture(scope="class")
    def s(self):
        c = {k: reg(f"TEST_I44{k}") for k in ("viewer", "a3", "b1", "zero", "ghost", "susp", "gap")}
        c["teen"] = reg("TEST_I44teen", "2012-01-01")
        seed_started(c["a3"]["id"], [0, 1, 2])          # streak 3, badge
        seed_started(c["b1"]["id"], [1])                # last week only -> 1
        seed_started(c["zero"]["id"], [2])              # 2 weeks ago only -> 0 (excluded)
        seed_started(c["gap"]["id"], [0, 2])            # gap -> 1
        for k in ("ghost", "susp", "teen"):
            seed_started(c[k]["id"], [0, 1, 2, 3])
        db.users.update_one({"user_id": c["ghost"]["id"]}, {"$set": {"ghost": True}})
        db.users.update_one({"user_id": c["susp"]["id"]}, {"$set": {"suspended": True}})
        return c

    def test_requires_auth(self):
        assert requests.get(f"{BASE}/explore/streaks").status_code in (401, 403)

    def test_streak_values_and_sort(self, s):
        r = requests.get(f"{BASE}/explore/streaks", headers=H(s["viewer"]["token"]))
        assert r.status_code == 200, r.text
        rows = r.json()
        by = {x["user_id"]: x for x in rows}
        assert by[s["a3"]["id"]]["streak"] == 3 and by[s["a3"]["id"]]["badge"] is True and by[s["a3"]["id"]]["is_live"] is False
        assert by[s["b1"]["id"]]["streak"] == 1 and by[s["b1"]["id"]]["badge"] is False
        assert by[s["gap"]["id"]]["streak"] == 1
        streaks = [x["streak"] for x in rows]
        assert streaks == sorted(streaks, reverse=True)
        for k in ("name", "username", "avatar", "online"):
            assert k in by[s["a3"]["id"]]
        assert "email" not in by[s["a3"]["id"]] and "password_hash" not in by[s["a3"]["id"]]

    def test_exclusions(self, s):
        ids = {x["user_id"] for x in requests.get(f"{BASE}/explore/streaks", headers=H(s["viewer"]["token"])).json()}
        for k in ("zero", "ghost", "susp", "teen"):
            assert s[k]["id"] not in ids, k

    def test_teen_viewer_does_not_see_adults(self, s):
        rows = requests.get(f"{BASE}/explore/streaks", headers=H(s["teen"]["token"])).json()
        ids = {x["user_id"] for x in rows}
        assert s["a3"]["id"] not in ids
        assert s["teen"]["id"] in ids  # same age group (self) visible


# ---------- Scheduled start fan-out ----------
class TestScheduledFanout:
    @pytest.fixture(scope="class")
    def f(self):
        c = {k: reg(f"TEST_I44{k}") for k in ("host", "follower", "reminder", "both", "stranger")}
        for k in ("follower", "both"):
            assert requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c[k]["token"])).status_code == 200
        r = requests.post(f"{BASE}/scheduled-lives", headers=H(c["host"]["token"]),
                          json={"title": "TEST_ sched jam", "starts_at": (now() + timedelta(minutes=30)).isoformat()})
        assert r.status_code == 200, r.text
        c["sch"] = r.json()["schedule_id"]
        for k in ("reminder", "both"):
            rr = requests.post(f"{BASE}/scheduled-lives/{c['sch']}/remind", headers=H(c[k]["token"]))
            assert rr.status_code == 200 and rr.json()["reminded"] is True
        st = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST_ i44 live"})
        assert st.status_code == 200, st.text
        c["sid"] = st.json()["stream_id"]
        STREAMS.append((c["sid"], c["host"]["token"]))
        time.sleep(3)
        requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]))
        return c

    def alerts(self, c, k):
        r = requests.get(f"{BASE}/me/join-alerts", headers=H(c[k]["token"]))
        assert r.status_code == 200, r.text
        return [a for a in r.json() if a["host"]["user_id"] == c["host"]["id"]]

    def test_schedule_marked_started(self, f):
        x = db.scheduled_lives.find_one({"schedule_id": f["sch"]})
        assert x["status"] == "started" and x["stream_id"] == f["sid"] and x.get("started_at")
        st = db.streams.find_one({"stream_id": f["sid"]})
        assert st.get("schedule_id") == f["sch"] and st.get("alert_all_at")

    def test_non_follower_reminder_gets_join(self, f):
        a = self.alerts(f, "reminder")
        assert len(a) == 1 and a[0]["kind"] == "join" and a[0]["stream_id"] == f["sid"], a

    def test_follower_gets_join(self, f):
        a = self.alerts(f, "follower")
        assert len(a) == 1 and a[0]["kind"] == "join" and a[0]["stream_id"] == f["sid"]

    def test_follower_and_reminder_deduped(self, f):
        assert len(self.alerts(f, "both")) == 1
        assert db.live_alerts.count_documents({"user_id": f["both"]["id"], "stream_id": f["sid"]}) == 1

    def test_stranger_gets_nothing(self, f):
        assert self.alerts(f, "stranger") == []

    def test_host_now_on_streak_board_and_live(self, f):
        rows = requests.get(f"{BASE}/explore/streaks", headers=H(f["stranger"]["token"])).json()
        me = [x for x in rows if x["user_id"] == f["host"]["id"]]
        assert me and me[0]["streak"] == 1 and me[0]["is_live"] is True

    def test_seen_hides_alert(self, f):
        a = self.alerts(f, "reminder")[0]
        assert requests.post(f"{BASE}/me/join-alerts/{a['alert_id']}/seen", headers=H(f["reminder"]["token"])).status_code == 200
        assert self.alerts(f, "reminder") == []

    def test_alert_gone_after_stream_ends(self, f):
        requests.post(f"{BASE}/streams/{f['sid']}/end", headers=H(f["host"]["token"]))
        assert self.alerts(f, "follower") == []


class TestOutsideWindow:
    def test_far_schedule_not_started(self):
        h = reg("TEST_I44far")
        r = requests.post(f"{BASE}/scheduled-lives", headers=H(h["token"]),
                          json={"title": "TEST_ far", "starts_at": (now() + timedelta(hours=3)).isoformat()})
        sch = r.json()["schedule_id"]
        st = requests.post(f"{BASE}/streams", headers=H(h["token"]), json={"title": "TEST_ far live"}).json()
        STREAMS.append((st["stream_id"], h["token"]))
        time.sleep(2)
        assert db.scheduled_lives.find_one({"schedule_id": sch})["status"] == "upcoming"
        requests.post(f"{BASE}/streams/{st['stream_id']}/end", headers=H(h["token"]))
