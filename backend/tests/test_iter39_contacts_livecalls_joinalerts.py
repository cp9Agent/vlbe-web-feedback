# Iteration 39: contact sync, streamer calls followers from a live (on/off stream), join alerts (rate limits), email_live_alerts pref
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
TP = "test1234"
USERS, STREAMS = [], []


def H(t):
    return {"Authorization": f"Bearer {t}"}


def register(name):
    email = f"test_i39_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    USERS.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def follow(a, b):
    r = requests.post(f"{BASE}/users/{b['id']}/follow", headers=H(a["token"]))
    assert r.status_code == 200, r.text
    assert db.follows.find_one({"follower_id": a["id"], "following_id": b["id"]}), r.text


def go_live(u, title="TEST_i39 live"):
    r = requests.post(f"{BASE}/streams", headers=H(u["token"]), json={"title": title, "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    STREAMS.append(r.json()["stream_id"])
    return r.json()["stream_id"]


def hb(u, sid):
    requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=H(u["token"]), json={})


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
        for col in ("moderation_events", "user_sessions", "notifications", "transactions", "posts"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})


# ---- Contact sync ----
class TestContacts:
    def test_match(self):
        me, byphone, byemail, ghost, susp = (register(f"TEST_C{i}") for i in range(5))
        tail = str(uuid.uuid4().int)[:7]
        ph = f"+1555{tail}"
        db.users.update_one({"user_id": byphone["id"]}, {"$set": {"phone": ph, "phone_verified": True}})
        db.users.update_one({"user_id": ghost["id"]}, {"$set": {"ghost": True}})
        db.users.update_one({"user_id": susp["id"]}, {"$set": {"suspended": True}})
        follow(me, byemail)
        cols_before = set(db.list_collection_names())
        tenDigit = f"(555) {tail[:3]}-{tail[3:]}"
        r = requests.post(f"{BASE}/contacts/match", headers=H(me["token"]), json={
            "phones": [tenDigit, "12"], "emails": [byemail["email"].upper(), ghost["email"], susp["email"], me["email"], "nope"]})
        assert r.status_code == 200, r.text
        out = {u["user_id"]: u for u in r.json()}
        assert byphone["id"] in out and out[byphone["id"]]["via"] == ph and out[byphone["id"]]["is_following"] is False
        assert byemail["id"] in out and out[byemail["id"]]["is_following"] is True
        assert ghost["id"] not in out and susp["id"] not in out and me["id"] not in out
        assert "\"_id\"" not in r.text
        assert set(db.list_collection_names()) == cols_before  # contacts never stored in a new collection
        assert db.users.find_one({"user_id": me["id"]}).get("contacts") is None

    def test_unverified_phone_not_matched_and_empty(self):
        me, other = register("TEST_C5"), register("TEST_C6")
        tail = str(uuid.uuid4().int)[:7]
        db.users.update_one({"user_id": other["id"]}, {"$set": {"phone": f"+1555{tail}", "phone_verified": False}})
        r = requests.post(f"{BASE}/contacts/match", headers=H(me["token"]), json={"phones": [f"555{tail}"], "emails": []})
        assert r.status_code == 200 and r.json() == []
        r = requests.post(f"{BASE}/contacts/match", headers=H(me["token"]), json={})
        assert r.status_code == 200 and r.json() == []
        assert requests.post(f"{BASE}/contacts/match", json={"phones": []}).status_code == 401


# ---- Live calls + join alerts ----
@pytest.fixture(scope="module")
def env():
    host, f1, f2, f3, n = (register(f"TEST_L{i}") for i in range(5))
    for f in (f1, f2, f3):
        follow(f, host)
    sid = go_live(host, "TEST_i39 calling")
    sid3 = go_live(f3, "TEST_i39 follower live")
    return {"host": host, "f1": f1, "f2": f2, "f3": f3, "n": n, "sid": sid, "sid3": sid3}


class TestLiveCalls:
    def test_followers_list(self, env):
        h, sid = env["host"], env["sid"]
        requests.get(f"{BASE}/streams/{sid}/live", headers=H(env["f1"]["token"]))
        r = requests.get(f"{BASE}/streams/{sid}/followers", headers=H(h["token"]))
        assert r.status_code == 200, r.text
        fs = {f["user_id"]: f for f in r.json()["followers"]}
        assert set(fs) == {env["f1"]["id"], env["f2"]["id"], env["f3"]["id"]}
        assert fs[env["f3"]["id"]]["live"] is True and fs[env["f1"]["id"]]["live"] is False
        assert fs[env["f1"]["id"]]["watching"] is True, fs[env["f1"]["id"]]
        assert r.json()["alert_all_at"] is None
        assert requests.get(f"{BASE}/streams/{sid}/followers", headers=H(env["f1"]["token"])).status_code == 403

    def test_call_guards(self, env):
        h, sid = env["host"], env["sid"]
        assert requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": env["n"]["id"]}).status_code == 403
        assert requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": env["f3"]["id"]}).status_code == 409
        assert requests.post(f"{BASE}/streams/{sid}/call", headers=H(env["f1"]["token"]), json={"user_id": env["f2"]["id"]}).status_code == 403

    def test_call_on_stream(self, env):
        h, f1, sid = env["host"], env["f1"], env["sid"]
        hb(h, sid)
        r = requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": f1["id"]})
        assert r.status_code == 200, r.text
        c = r.json()
        assert c["status"] == "ringing" and c["stream_id"] == sid
        inc = requests.get(f"{BASE}/calls/incoming", headers=H(f1["token"])).json()
        assert inc and inc[0]["call_id"] == c["call_id"] and inc[0]["stream_id"] == sid and inc[0]["live_title"] == "TEST_i39 calling"
        r = requests.post(f"{BASE}/calls/{c['call_id']}/accept?mode=on", headers=H(f1["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["mode"] == "on" and r.json()["status"] == "accepted"
        st = db.streams.find_one({"stream_id": sid})
        g = [x for x in st.get("guests") or [] if x["user_id"] == f1["id"]]
        assert g and g[0]["call_id"] == c["call_id"]
        assert requests.get(f"{BASE}/streams/{sid}", headers=H(h["token"])).json().get("is_live") is True  # live continues
        r = requests.post(f"{BASE}/calls/{c['call_id']}/end", headers=H(h["token"]))
        assert r.status_code == 200 and r.json()["status"] == "ended"
        st = db.streams.find_one({"stream_id": sid})
        assert not any(x["user_id"] == f1["id"] for x in st.get("guests") or [])

    def test_call_off_stream(self, env):
        h, f1, f2, sid = env["host"], env["f1"], env["f2"], env["sid"]
        hb(h, sid)
        c = requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": f2["id"]}).json()
        r = requests.post(f"{BASE}/calls/{c['call_id']}/accept?mode=off", headers=H(f2["token"]))
        assert r.status_code == 200 and r.json()["mode"] == "off", r.text
        lh = requests.get(f"{BASE}/streams/{sid}/live", headers=H(h["token"])).json()
        assert lh["offstream_call"] is True and lh["host_call_id"] == c["call_id"]
        lv = requests.get(f"{BASE}/streams/{sid}/live", headers=H(f1["token"])).json()
        assert lv["offstream_call"] is True and "host_call_id" not in lv
        st = db.streams.find_one({"stream_id": sid})
        assert not any(x["user_id"] == f2["id"] for x in st.get("guests") or [])
        assert requests.post(f"{BASE}/calls/{c['call_id']}/end", headers=H(f2["token"])).status_code == 200
        lh = requests.get(f"{BASE}/streams/{sid}/live", headers=H(h["token"])).json()
        assert lh["offstream_call"] is False and lh.get("host_call_id") is None

    def test_call_decline(self, env):
        h, f1, sid = env["host"], env["f1"], env["sid"]
        c = requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": f1["id"]}).json()
        r = requests.post(f"{BASE}/calls/{c['call_id']}/decline", headers=H(f1["token"]))
        assert r.status_code == 200 and r.json()["status"] == "declined"
        assert requests.post(f"{BASE}/calls/{c['call_id']}/accept?mode=on", headers=H(f1["token"])).status_code == 409


class TestJoinAlerts:
    def test_notify_pref(self, env):
        f2 = env["f2"]
        assert requests.get(f"{BASE}/me/notify", headers=H(f2["token"])).json()["email_live_alerts"] is False
        assert requests.put(f"{BASE}/me/notify", headers=H(f2["token"]), json={"email_live_alerts": True}).status_code == 200
        assert requests.get(f"{BASE}/me/notify", headers=H(f2["token"])).json()["email_live_alerts"] is True

    def test_single_alert(self, env):
        h, sid = env["host"], env["sid"]
        hb(h, sid)
        r = requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={"user_id": env["f1"]["id"]})
        assert r.status_code == 200 and r.json()["sent"] == 1, r.text
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={"user_id": env["f1"]["id"]}).status_code == 429
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={"user_id": env["n"]["id"]}).status_code == 403
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={"user_id": env["f3"]["id"]}).status_code == 409
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(env["f1"]["token"]), json={}).status_code == 403

    def test_all_alert_and_rate_limit(self, env):
        h, sid = env["host"], env["sid"]
        r = requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["sent"] == 2 and d["skipped_live"] == 1 and d["next_all_at"]
        assert not db.live_alerts.find_one({"stream_id": sid, "user_id": env["f3"]["id"]})
        r2 = requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={})
        assert r2.status_code == 429 and "min" in r2.json()["detail"]
        fl = requests.get(f"{BASE}/streams/{sid}/followers", headers=H(h["token"])).json()
        assert fl["alert_all_at"]
        fs = {f["user_id"]: f for f in fl["followers"]}
        assert fs[env["f2"]["id"]]["alerted"] is True and fs[env["f3"]["id"]]["alerted"] is False

    def test_follower_sees_and_dismisses(self, env):
        f1, f2, sid = env["f1"], env["f2"], env["sid"]
        al = requests.get(f"{BASE}/me/join-alerts", headers=H(f1["token"])).json()
        mine = [a for a in al if a["stream_id"] == sid]
        assert mine and mine[0]["host"]["user_id"] == env["host"]["id"] and mine[0]["title"] == "TEST_i39 calling"
        for a in mine:
            assert requests.post(f"{BASE}/me/join-alerts/{a['alert_id']}/seen", headers=H(f1["token"])).status_code == 200
        assert not [a for a in requests.get(f"{BASE}/me/join-alerts", headers=H(f1["token"])).json() if a["stream_id"] == sid]
        assert [a for a in requests.get(f"{BASE}/me/join-alerts", headers=H(f2["token"])).json() if a["stream_id"] == sid]
        assert not requests.get(f"{BASE}/me/join-alerts", headers=H(env["f3"]["token"])).json()

    def test_alert_hidden_after_stream_ends(self, env):
        h, f2, sid = env["host"], env["f2"], env["sid"]
        assert requests.post(f"{BASE}/streams/{sid}/end", headers=H(h["token"])).status_code == 200
        assert not [a for a in requests.get(f"{BASE}/me/join-alerts", headers=H(f2["token"])).json() if a["stream_id"] == sid]
        assert requests.post(f"{BASE}/streams/{sid}/join-alert", headers=H(h["token"]), json={}).status_code in (404, 400)
        assert requests.post(f"{BASE}/streams/{sid}/call", headers=H(h["token"]), json={"user_id": f2["id"]}).status_code in (404, 400)
