# Iteration 40: Missed Call Recap (/me/missed-recap), call back via POST /calls, friends-of-friends suggestions (/me/suggestions)
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
TP = "test1234"
USERS, STREAMS = [], []


def H(t):
    return {"Authorization": f"Bearer {t}"}


def register(name, birthdate="1990-01-01"):
    email = f"test_i40_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    USERS.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "username": d["user"].get("username")}


def follow(a, b):
    r = requests.post(f"{BASE}/users/{b['id']}/follow", headers=H(a["token"]))
    assert r.status_code == 200, r.text


def go_live(u, title):
    r = requests.post(f"{BASE}/streams", headers=H(u["token"]), json={"title": title, "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    STREAMS.append(r.json()["stream_id"])
    return r.json()["stream_id"]


def hb(u, sid):
    requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=H(u["token"]), json={})


def ring(h, sid, f):
    hb(h, sid)
    r = requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": f["id"]})
    assert r.status_code == 200, r.text
    return r.json()["call_id"]


def backdate_call(cid, secs):
    db.calls.update_one({"call_id": cid}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(seconds=secs)}})


def recap(u, sid=None):
    r = requests.get(f"{BASE}/me/missed-recap" + (f"?sid={sid}" if sid else ""), headers=H(u["token"]))
    assert r.status_code == 200, r.text
    return {x["user"]["user_id"]: x for x in r.json()}


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid in STREAMS:
        for col in ("stream_viewers", "stream_gifts", "stream_chat", "stream_sounds", "live_alerts", "calls"):
            db[col].delete_many({"stream_id": sid})
        db.streams.delete_one({"stream_id": sid})
    for uid in USERS:
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        db.calls.delete_many({"$or": [{"caller_id": uid}, {"callee_id": uid}]})
        db.alert_log.delete_many({"user_id": uid})
        db.live_alerts.delete_many({"$or": [{"user_id": uid}, {"host_id": uid}]})
        db.contact_perms.delete_many({"$or": [{"owner_id": uid}, {"other_id": uid}]})
        for col in ("moderation_events", "user_sessions", "notifications", "transactions", "posts"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def env():
    h = register("TEST_Host")
    fs = [register(f"TEST_F{i}") for i in range(8)]
    n = register("TEST_Stranger")
    other = register("TEST_OtherHost")
    for f in fs:
        follow(f, h)
    sid = go_live(h, "TEST_i40 recap live")
    return {"h": h, "fs": fs, "n": n, "other": other, "sid": sid}


class TestMissedRecap:
    def test_build_scenarios(self, env):
        h, fs, sid = env["h"], env["fs"], env["sid"]
        # f0: missed (ringing > 40s)
        c0 = ring(h, sid, fs[0]); backdate_call(c0, 60)
        # f1: declined
        c1 = ring(h, sid, fs[1])
        assert requests.post(f"{BASE}/calls/{c1}/decline", headers=H(fs[1]["token"])).status_code == 200
        # f2: accepted off-stream then ended -> excluded
        c2 = ring(h, sid, fs[2])
        assert requests.post(f"{BASE}/calls/{c2}/accept?mode=off", headers=H(fs[2]["token"])).status_code == 200
        assert requests.post(f"{BASE}/calls/{c2}/end", headers=H(fs[2]["token"])).status_code == 200
        # f3: join alert, never joined -> alert
        hb(h, sid)
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={"user_id": fs[3]["id"]}).json()["sent"] == 1
        # f4: join alert then watched -> excluded
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={"user_id": fs[4]["id"]}).json()["sent"] == 1
        assert requests.get(f"{BASE}/streams/{sid}/live", headers=H(fs[4]["token"])).status_code == 200
        # f5: still ringing (< 40s) -> excluded
        env["c5"] = ring(h, sid, fs[5])
        # f6: missed call but suspended -> excluded
        c6 = ring(h, sid, fs[6]); backdate_call(c6, 60)
        db.users.update_one({"user_id": fs[6]["id"]}, {"$set": {"suspended": True}})
        # f7: missed earlier, then rung again and accepted -> excluded (accepted removes)
        c7a = ring(h, sid, fs[7]); backdate_call(c7a, 120)
        db.calls.update_one({"call_id": c7a}, {"$set": {"status": "missed"}})
        c7b = ring(h, sid, fs[7])
        assert requests.post(f"{BASE}/calls/{c7b}/accept?mode=off", headers=H(fs[7]["token"])).status_code == 200
        assert requests.post(f"{BASE}/calls/{c7b}/end", headers=H(h["token"])).status_code == 200

    def test_recap_rows(self, env):
        fs, sid = env["fs"], env["sid"]
        out = recap(env["h"], sid)
        assert out[fs[0]["id"]]["reason"] == "missed_call", out
        assert out[fs[1]["id"]]["reason"] == "declined", out
        assert out[fs[3]["id"]]["reason"] == "alert", out
        for i in (2, 4, 5, 6, 7):
            assert fs[i]["id"] not in out, (i, out.get(fs[i]["id"]))
        r = out[fs[0]["id"]]
        assert r["stream_title"] == "TEST_i40 recap live" and r["at"] and r["user"]["name"] == "TEST_F0"
        assert set(r) == {"user", "reason", "stream_title", "at"}

    def test_recap_no_sid_and_scoping(self, env):
        fs = env["fs"]
        allr = recap(env["h"])
        assert {fs[0]["id"], fs[1]["id"], fs[3]["id"]} <= set(allr)
        assert recap(env["h"], "stream_doesnotexist") == {}
        assert recap(env["other"]) == {}  # other users don't see this host's recap
        assert recap(env["fs"][0], env["sid"]) == {}  # follower can't read host's recap via sid
        assert requests.get(f"{BASE}/me/missed-recap").status_code == 401

    def test_ringing_becomes_missed_after_40s(self, env):
        backdate_call(env["c5"], 45)
        assert recap(env["h"], env["sid"])[env["fs"][5]["id"]]["reason"] == "missed_call"


class TestCallBack:
    def test_call_back_non_followed(self, env):
        h, f0 = env["h"], env["fs"][0]
        assert not db.follows.find_one({"follower_id": h["id"], "following_id": f0["id"]})
        r = requests.post(f"{BASE}/calls", headers=H(h["token"]), json={"callee_id": f0["id"], "kind": "audio"})
        assert r.status_code == 200, r.text
        c = r.json()
        assert c["status"] == "ringing" and c["kind"] == "audio" and c["other"]["user_id"] == f0["id"] and not c.get("stream_id")
        assert requests.get(f"{BASE}/calls/{c['call_id']}", headers=H(h["token"])).json()["call_id"] == c["call_id"]
        inc = requests.get(f"{BASE}/calls/incoming", headers=H(f0["token"])).json()
        assert inc and inc[0]["call_id"] == c["call_id"]
        requests.post(f"{BASE}/calls/{c['call_id']}/end", headers=H(h["token"]))
        after = recap(h, env["sid"])
        print("recap after call back:", {k: v["reason"] for k, v in after.items()})
        assert env["fs"][5]["id"] in after, "Calling back one person wiped other missed_call rows (POST /calls ends all caller's 'ringing' calls incl. expired live calls)"

    def test_call_back_alert_only_rejected(self, env):
        # f3 only got a join alert (never rung) -> call back is allowed for alert recipients too (last 24h)
        r = requests.post(f"{BASE}/calls", headers=H(env["h"]["token"]), json={"callee_id": env["fs"][3]["id"], "kind": "audio"})
        print("alert-only call back:", r.status_code, r.text)
        assert r.status_code == 200, r.text
        requests.post(f"{BASE}/calls/{r.json()['call_id']}/end", headers=H(env["h"]["token"]))

    def test_call_stranger_403(self, env):
        r = requests.post(f"{BASE}/calls", headers=H(env["h"]["token"]), json={"callee_id": env["n"]["id"], "kind": "audio"})
        assert r.status_code == 403

    def test_reverse_direction_403(self, env):
        # the follower rang by host doesn't gain the right to call... (follower follows host so allowed). Other host not related -> 403
        r = requests.post(f"{BASE}/calls", headers=H(env["other"]["token"]), json={"callee_id": env["fs"][1]["id"], "kind": "audio"})
        assert r.status_code == 403

    def test_call_back_window_expired(self, env):
        h, f1 = env["h"], env["fs"][1]
        db.calls.update_many({"caller_id": h["id"], "callee_id": f1["id"]}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(hours=25)}})
        r = requests.post(f"{BASE}/calls", headers=H(h["token"]), json={"callee_id": f1["id"], "kind": "audio"})
        assert r.status_code == 403, r.text
        assert f1["id"] not in recap(h, env["sid"])

    def test_missed_call_survives_stream_end(self, env):
        # host rings f2 again, ends the live while ringing; callee app polls /calls/incoming -> should still count as missed
        h, f2, sid = env["h"], env["fs"][2], env["sid"]
        c = ring(h, sid, f2)
        assert requests.post(f"{BASE}/streams/{sid}/end", headers=H(h["token"])).status_code == 200
        requests.get(f"{BASE}/calls/incoming", headers=H(f2["token"]))
        # ending the live already marks the ring missed
        st = db.calls.find_one({"call_id": c}, {"_id": 0, "status": 1})
        out = recap(h, sid)
        assert f2["id"] in out, f"call status after stream end+poll = {st}; missed call dropped from recap"


class TestSuggestions:
    def test_friends_of_friends(self):
        me, a, b, x, y, g, s, teen = (register(f"TEST_S{i}") for i in range(8))
        follow(me, a); follow(me, b)
        for t in (x, y, me, b, g, s, teen):
            follow(a, t)
        follow(b, x)
        db.users.update_one({"user_id": teen["id"]}, {"$set": {"birthdate": "2011-01-01"}})
        db.users.update_one({"user_id": g["id"]}, {"$set": {"ghost": True}})
        db.users.update_one({"user_id": s["id"]}, {"$set": {"suspended": True}})
        r = requests.get(f"{BASE}/me/suggestions", headers=H(me["token"]))
        assert r.status_code == 200, r.text
        rows = r.json()
        ids = [u["user_id"] for u in rows]
        assert ids[:2] == [x["id"], y["id"]], rows
        for bad in (me, a, b, g, s, teen):
            assert bad["id"] not in ids
        rx = rows[0]
        assert rx["mutual_count"] == 2 and sorted(rx["via"]) == sorted([a["username"], b["username"]]), rx
        assert rows[1]["mutual_count"] == 1 and rows[1]["via"] == [a["username"]]
        assert "user_id" in rx and "name" in rx and "_id" not in rx
        # follow removes from suggestions
        follow(me, x)
        assert x["id"] not in [u["user_id"] for u in requests.get(f"{BASE}/me/suggestions", headers=H(me["token"])).json()]

    def test_empty_and_auth(self):
        u = register("TEST_Lonely")
        r = requests.get(f"{BASE}/me/suggestions", headers=H(u["token"]))
        assert r.status_code == 200 and r.json() == []
        assert requests.get(f"{BASE}/me/suggestions").status_code == 401
