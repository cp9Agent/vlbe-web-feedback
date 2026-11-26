# Iteration 41: Live recap stats, suggestion hiding, scheduled lives (+ auto alert-all on go live)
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
CREATED_USERS, CREATED_STREAMS, CREATED_SCHED = [], [], []


def reg(name, birthdate="1990-01-01"):
    email = f"test_i41_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    j = r.json()
    requests.patch(f"{BASE}/me", headers=H(j["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(j["token"]))
    CREATED_USERS.append(j["user"]["user_id"])
    return {"token": j["token"], "id": j["user"]["user_id"], "username": j["user"]["username"], "h": H(j["token"])}


def go_live(u, title="TEST i41 live"):
    r = requests.post(f"{BASE}/streams", headers=u["h"], json={"title": title})
    assert r.status_code == 200, r.text
    CREATED_STREAMS.append(r.json()["stream_id"])
    return r.json()["stream_id"]


def follow(a, b):
    assert requests.post(f"{BASE}/users/{b['id']}/follow", headers=a["h"]).json()["is_following"] is True


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid in CREATED_STREAMS:
        for col in ("stream_viewers", "stream_chat", "live_alerts", "calls", "stream_gifts"):
            db[col].delete_many({"stream_id": sid})
        db.streams.delete_one({"stream_id": sid})
    db.scheduled_lives.delete_many({"schedule_id": {"$in": CREATED_SCHED}})
    for uid in CREATED_USERS:
        db.scheduled_lives.delete_many({"user_id": uid})
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        db.live_alerts.delete_many({"$or": [{"user_id": uid}, {"host_id": uid}]})
        for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})


# ---------- Live recap ----------
class TestRecap:
    def test_recap_stats(self):
        host, v1, v2, f_old, f_new, other = (reg(f"TEST_I41{k}") for k in ("host", "v1", "v2", "fold", "fnew", "oth"))
        follow(f_old, host)  # before the live: must NOT count
        sid = go_live(host)
        for v in (v1, v2):
            assert requests.get(f"{BASE}/streams/{sid}/live", headers=v["h"]).status_code == 200
        assert requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=host["h"]).status_code == 200
        assert db.streams.find_one({"stream_id": sid})["peak_active"] == 2
        requests.post(f"{BASE}/streams/{sid}/leave", headers=v2["h"])
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=host["h"])
        assert db.streams.find_one({"stream_id": sid})["peak_active"] == 2  # $max keeps peak
        # gifts: v1 sends fire (10) + rose (1); v2 sends rose
        db.users.update_many({"user_id": {"$in": [v1["id"], v2["id"]]}}, {"$set": {"coins": 1000}})
        for gid in ("fire", "rose"):
            r = requests.post(f"{BASE}/streams/{sid}/gift", headers=v1["h"], json={"gift_id": gid})
            assert r.status_code == 200, r.text
            time.sleep(0.3)
        r = requests.post(f"{BASE}/streams/{sid}/gift", headers=v2["h"], json={"gift_id": "rose"})
        assert r.status_code == 200, r.text
        # an admin test gift must be excluded
        db.stream_gifts.insert_one({"stream_id": sid, "sender_id": other["id"], "gift_id": "world", "coins": 50000, "test": True, "created_at": datetime.now(timezone.utc)})
        r = requests.post(f"{BASE}/streams/{sid}/chat", headers=v1["h"], json={"text": "hello there"})
        assert r.status_code == 200, r.text
        follow(f_new, host)
        # live recap works while still live
        r = requests.get(f"{BASE}/streams/{sid}/recap", headers=host["h"])
        assert r.status_code == 200 and r.json()["is_live"] is True
        assert requests.post(f"{BASE}/streams/{sid}/end", headers=host["h"]).status_code == 200
        rc = requests.get(f"{BASE}/streams/{sid}/recap", headers=host["h"]).json()
        print(rc)
        assert rc["is_live"] is False
        assert rc["minutes"] == 0
        assert rc["peak_viewers"] == 2
        assert rc["total_viewers"] == 2
        assert rc["gifts"] == 3
        assert rc["diamonds_earned"] == 12
        assert rc["gifters"] == 2
        assert rc["top_gifter"]["user_id"] == v1["id"]
        assert rc["new_followers"] == 1
        assert rc["chat_messages"] >= 1
        # non-host -> 404, unknown -> 404
        assert requests.get(f"{BASE}/streams/{sid}/recap", headers=v1["h"]).status_code == 404
        assert requests.get(f"{BASE}/streams/live_nope/recap", headers=host["h"]).status_code == 404

    def test_recap_minutes_and_follow_window(self):
        host, late = reg("TEST_I41h2"), reg("TEST_I41late")
        sid = go_live(host)
        requests.post(f"{BASE}/streams/{sid}/end", headers=host["h"])
        t0 = datetime.now(timezone.utc)
        db.streams.update_one({"stream_id": sid}, {"$set": {"created_at": t0 - timedelta(minutes=42), "ended_at": t0 - timedelta(minutes=10)}})
        follow(late, host)  # 10 min after end: outside the +5 min window
        rc = requests.get(f"{BASE}/streams/{sid}/recap", headers=host["h"]).json()
        assert rc["minutes"] == 32
        assert rc["new_followers"] == 0
        assert rc["top_gifter"] is None and rc["diamonds_earned"] == 0


# ---------- Suggestion hiding ----------
class TestSuggestionHide:
    def test_hide(self):
        me, a, b, x, y = (reg(f"TEST_I41s{k}") for k in ("me", "a", "b", "x", "y"))
        follow(me, a); follow(me, b)
        follow(a, x); follow(b, x); follow(a, y)
        s = requests.get(f"{BASE}/me/suggestions", headers=me["h"]).json()
        ids = {u["user_id"]: u for u in s}
        assert x["id"] in ids and y["id"] in ids
        assert ids[x["id"]]["mutual_count"] == 2 and len(ids[x["id"]]["via"]) == 2
        assert s[0]["user_id"] == x["id"]
        r = requests.post(f"{BASE}/me/suggestions/{x['id']}/hide", headers=me["h"])
        assert r.status_code == 200 and r.json()["ok"] is True
        ids2 = [u["user_id"] for u in requests.get(f"{BASE}/me/suggestions", headers=me["h"]).json()]
        assert x["id"] not in ids2 and y["id"] in ids2
        # idempotent
        assert requests.post(f"{BASE}/me/suggestions/{x['id']}/hide", headers=me["h"]).status_code == 200
        assert db.users.find_one({"user_id": me["id"]})["hidden_suggestions"].count(x["id"]) == 1
        # unauth
        assert requests.post(f"{BASE}/me/suggestions/{x['id']}/hide").status_code in (401, 403)


# ---------- Scheduled lives ----------
def at(**kw):
    return (datetime.now(timezone.utc) + timedelta(**kw)).isoformat().replace("+00:00", "Z")


class TestScheduled:
    def test_validation_and_crud(self):
        u, o = reg("TEST_I41sch"), reg("TEST_I41schO")
        p = lambda **kw: requests.post(f"{BASE}/scheduled-lives", headers=u["h"], json=kw)  # noqa: E731
        assert p(title="TEST soon", starts_at=at(minutes=3)).status_code == 400
        assert p(title="TEST far", starts_at=at(days=31)).status_code == 400
        assert p(title="TEST bad", starts_at="not-a-date").status_code == 400
        assert p(title="   ", starts_at=at(hours=1)).status_code == 400
        r = p(title="TEST_ Friday jam", category="Music", starts_at=at(hours=1))
        assert r.status_code == 200, r.text
        x = r.json(); CREATED_SCHED.append(x["schedule_id"])
        assert x["status"] == "upcoming" and x["title"] == "TEST_ Friday jam" and x["category"] == "Music"
        lst = requests.get(f"{BASE}/users/{u['id']}/scheduled-lives", headers=o["h"]).json()
        assert [s["schedule_id"] for s in lst] == [x["schedule_id"]]
        assert requests.delete(f"{BASE}/scheduled-lives/{x['schedule_id']}", headers=o["h"]).status_code == 404
        assert requests.delete(f"{BASE}/scheduled-lives/{x['schedule_id']}", headers=u["h"]).status_code == 200
        assert requests.get(f"{BASE}/users/{u['id']}/scheduled-lives", headers=u["h"]).json() == []
        assert requests.delete(f"{BASE}/scheduled-lives/{x['schedule_id']}", headers=u["h"]).status_code == 404

    def test_max_10_and_sorted(self):
        u = reg("TEST_I41max")
        for i in range(10):
            r = requests.post(f"{BASE}/scheduled-lives", headers=u["h"], json={"title": f"TEST_ s{i}", "starts_at": at(days=10 - i)})
            assert r.status_code == 200, r.text
            CREATED_SCHED.append(r.json()["schedule_id"])
        r = requests.post(f"{BASE}/scheduled-lives", headers=u["h"], json={"title": "TEST_ 11", "starts_at": at(days=12)})
        assert r.status_code == 400 and "10" in r.text
        lst = requests.get(f"{BASE}/users/{u['id']}/scheduled-lives", headers=u["h"]).json()
        assert len(lst) == 10 and [s["starts_at"] for s in lst] == sorted(s["starts_at"] for s in lst)

    def test_teen_blocked(self):
        t = reg("TEST_I41teen", birthdate="2011-03-03")
        r = requests.post(f"{BASE}/scheduled-lives", headers=t["h"], json={"title": "TEST_ teen", "starts_at": at(hours=1)})
        assert r.status_code == 403

    def test_go_live_starts_schedule_and_alerts(self):
        host, f1, f2, flive = (reg(f"TEST_I41g{k}") for k in ("host", "f1", "f2", "live"))
        for f in (f1, f2, flive):
            follow(f, host)
        live_sid = go_live(flive, "TEST i41 follower live")
        sch_near, sch_far = f"sch_{uuid.uuid4().hex[:10]}", f"sch_{uuid.uuid4().hex[:10]}"
        t0 = datetime.now(timezone.utc)
        db.scheduled_lives.insert_many([
            {"schedule_id": sch_near, "user_id": host["id"], "title": "TEST_ near", "category": None, "starts_at": t0 + timedelta(minutes=20), "status": "upcoming", "created_at": t0},
            {"schedule_id": sch_far, "user_id": host["id"], "title": "TEST_ far", "category": None, "starts_at": t0 + timedelta(hours=5), "status": "upcoming", "created_at": t0}])
        CREATED_SCHED.extend([sch_near, sch_far])
        sid = go_live(host, "TEST i41 scheduled live")
        time.sleep(2.5)
        near = db.scheduled_lives.find_one({"schedule_id": sch_near})
        assert near["status"] == "started" and near["stream_id"] == sid
        assert db.scheduled_lives.find_one({"schedule_id": sch_far})["status"] == "upcoming"
        st = db.streams.find_one({"stream_id": sid})
        assert st.get("alert_all_at") and st.get("schedule_id") == sch_near
        for f in (f1, f2):
            al = requests.get(f"{BASE}/me/join-alerts", headers=f["h"]).json()
            assert any(a["stream_id"] == sid for a in al), al
        al = requests.get(f"{BASE}/me/join-alerts", headers=flive["h"]).json()
        assert not any(a["stream_id"] == sid for a in al)  # live follower skipped
        r = requests.post(f"{BASE}/streams/{sid}/join-alert", headers=host["h"], json={})
        assert r.status_code == 429, r.text
        fl = requests.get(f"{BASE}/streams/{sid}/followers", headers=host["h"]).json()
        assert fl["alert_all_at"] is not None
        lst = requests.get(f"{BASE}/users/{host['id']}/scheduled-lives", headers=host["h"]).json()
        assert [s["schedule_id"] for s in lst] == [sch_far]
        requests.post(f"{BASE}/streams/{sid}/end", headers=host["h"])
        requests.post(f"{BASE}/streams/{live_sid}/end", headers=flive["h"])

    def test_go_live_without_schedule_no_auto_alert(self):
        host, f1 = reg("TEST_I41nh"), reg("TEST_I41nf")
        follow(f1, host)
        sid = go_live(host)
        time.sleep(2)
        assert not db.streams.find_one({"stream_id": sid}).get("alert_all_at")
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=host["h"], json={}).status_code == 200
        requests.post(f"{BASE}/streams/{sid}/end", headers=host["h"])
