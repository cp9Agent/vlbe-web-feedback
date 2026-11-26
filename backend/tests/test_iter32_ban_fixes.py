# Iteration 32: retest of iter31 fixes — appeal reply visibility, ghost "VYBE Team" join notice, join dedupe, pad stop validation/rate limit, viewers count parity
import os
import time
import uuid

import pytest
import requests

from test_iter31_ban_viewers_security_pads import ADMIN, BASE, H, owner_token, db

TP = "test1234"


def register(name):
    email = f"test_i32_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


@pytest.fixture(scope="module")
def c():
    x = {k: register(f"TEST_I32{k.title()}") for k in ("host", "sec", "viewer", "victim")}
    x["admin"] = requests.post(f"{BASE}/auth/login", json=ADMIN).json()["token"]
    x["admin_id"] = requests.get(f"{BASE}/auth/me", headers=H(x["admin"])).json()["user_id"]
    requests.post(f"{BASE}/users/{x['sec']['id']}/security", headers=H(x["host"]["token"]))
    r = requests.post(f"{BASE}/streams", headers=H(x["host"]["token"]), json={"title": "TEST i32 live"})
    assert r.status_code == 200, r.text
    x["sid"] = r.json()["stream_id"]
    x["msg_ids"] = []
    yield x
    requests.post(f"{BASE}/admin/users/{x['victim']['id']}/unban", headers=H(x["admin"]))
    requests.post(f"{BASE}/streams/{x['sid']}/leave", headers=H(x["admin"]))
    requests.post(f"{BASE}/streams/{x['sid']}/end", headers=H(x["host"]["token"]))
    if x["msg_ids"]:
        db.messages.delete_many({"message_id": {"$in": [m for m in x["msg_ids"] if m]}})
    for k in ("host", "sec", "viewer", "victim"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": x[k]["email"], "password": TP}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))


def chat(c, who="viewer"):
    r = requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c[who]["token"]))
    assert r.status_code == 200, r.text
    return r.json()


# --- Bug3: ghost admin join shows as "VYBE Team", no id leak; dedupe within 10 min ---
class TestJoinNotice:
    def test_ghost_admin_join_is_vybe_team_without_id(self, c):
        for _ in range(2):
            assert requests.get(f"{BASE}/streams/{c['sid']}?join=true", headers=H(c["admin"])).status_code == 200
        joins = [m for m in chat(c)["chat"] if m.get("kind") == "join" and m["name"] == "VYBE Team"]
        assert len(joins) == 1, joins
        assert joins[0]["user_id"] is None and joins[0]["sec"] is True
        assert all(m.get("user_id") != c["admin_id"] for m in chat(c)["chat"]), "admin id leaked in chat"
        assert "joiner" not in joins[0]

    def test_security_join_deduped(self, c):
        for _ in range(3):
            requests.get(f"{BASE}/streams/{c['sid']}?join=true", headers=H(c["sec"]["token"]))
        joins = [m for m in chat(c)["chat"] if m.get("kind") == "join" and m["user_id"] == c["sec"]["id"]]
        assert len(joins) == 1, joins


# --- Minor: pad stop validation + rate limit ---
class TestPadStop:
    def test_stop_bad_pad_400(self, c):
        for p in (9, 8, -1):
            r = requests.post(f"{BASE}/streams/{c['sid']}/pad/{p}/stop", headers=H(c["host"]["token"]))
            assert r.status_code == 400, f"pad {p}: {r.status_code}"

    def test_stop_rate_limited_short_window(self, c):
        t = H(c["host"]["token"])
        time.sleep(0.5)
        r1 = requests.post(f"{BASE}/streams/{c['sid']}/pad/0/stop", headers=t)
        r2 = requests.post(f"{BASE}/streams/{c['sid']}/pad/0/stop", headers=t)
        assert r1.status_code == 200, r1.text
        assert r2.status_code == 429, f"back-to-back stop not rate limited: {r2.status_code}"

    def test_stop_not_capped_hourly(self, c):
        """Stop should be limited per 0.3s, not N per hour (ai_limit)."""
        t = H(c["host"]["token"])
        codes = []
        for i in range(65):
            if i % 10 == 0:
                requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=t)
            codes.append(requests.post(f"{BASE}/streams/{c['sid']}/pad/1/stop", headers=t).status_code)
            time.sleep(0.35)
        print("stop codes", {x: codes.count(x) for x in set(codes)})
        last = requests.post(f"{BASE}/streams/{c['sid']}/pad/1/stop", headers=t)
        assert last.status_code == 200, f"stop blocked after many stops: {last.status_code} {last.text}"


# --- Minor: viewers count == active viewers list count ---
class TestViewerCount:
    def test_counts_match(self, c):
        requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]))
        chat(c, "viewer"); chat(c, "sec")
        requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c["admin"]))  # ghost presence
        lst = requests.get(f"{BASE}/streams/{c['sid']}/viewers", headers=H(c["host"]["token"])).json()
        st = requests.get(f"{BASE}/streams/{c['sid']}", headers=H(c["viewer"]["token"])).json()
        lv = chat(c, "host")
        feed = [s for s in requests.get(f"{BASE}/streams", headers=H(c["viewer"]["token"])).json() if s["stream_id"] == c["sid"]]
        print("list", lst["count"], "stream", st["viewers"], "live", lv["viewers"], "feed", feed and feed[0]["viewers"])
        vals = {"list": lst["count"], "stream": st["viewers"], "live": lv["viewers"], "feed": feed and feed[0]["viewers"]}
        assert len(set(vals.values())) == 1, f"viewer counts differ: {vals}"
        assert feed and feed[0]["viewers"] == lst["count"]
        assert lv["viewers"] == lst["count"], f"/live viewers {lv['viewers']} != list {lst['count']} (badge uses /live)"


# --- Bug2: banned user sees admin in conversations + reads reply ---
class TestAppealReply:
    def test_banned_sees_admin_conversation(self, c):
        r = requests.post(f"{BASE}/admin/users/{c['victim']['id']}/ban", headers=H(c["admin"]), json={"reason": "TEST i32"})
        assert r.status_code == 200
        c["victim"]["token"] = requests.post(f"{BASE}/auth/login", json={"email": c["victim"]["email"], "password": TP}).json()["token"]
        vt = H(c["victim"]["token"])
        r = requests.post(f"{BASE}/appeal", headers=vt, json={"text": "TEST i32 appeal"})
        assert r.status_code == 200, r.text
        aid = r.json()["admin_id"]
        c["msg_ids"].append(db.messages.find_one({"sender_id": c["victim"]["id"], "recipient_id": aid, "appeal": True})["message_id"])
        tok, oid = owner_token()
        assert oid == aid
        rep = requests.post(f"{BASE}/messages/{c['victim']['id']}", headers=H(tok), json={"text": "TEST i32 admin reply"})
        assert rep.status_code == 200, rep.text
        c["msg_ids"].append(rep.json().get("message_id"))
        convs = requests.get(f"{BASE}/conversations", headers=vt).json()
        adm = [x for x in convs if x["user"]["user_id"] == aid]
        assert adm, convs
        u = adm[0]["user"]
        assert u["name"] == "VYBE Admin" and u["username"] == "vybe_admin"
        assert "email" not in u
        assert adm[0]["last_message"]["text"] == "TEST i32 admin reply"
        th = requests.get(f"{BASE}/messages/{aid}", headers=vt)
        assert th.status_code == 200
        texts = [m["text"] for m in th.json()]
        assert "TEST i32 admin reply" in texts and any(t.startswith("[Ban appeal]") for t in texts)

    def test_banned_cannot_see_other_ghost(self, c):
        """Only the appealed-to admin is visible; the other ghost admin stays hidden."""
        r = requests.get(f"{BASE}/messages/{c['admin_id']}", headers=H(c["victim"]["token"]))
        _, oid = owner_token()
        if oid != c["admin_id"]:
            assert r.status_code == 404

    def test_banned_profile_of_admin_hidden(self, c):
        _, oid = owner_token()
        # iter33: appealed banned user gets a masked "VYBE Admin" contact card (no real identity)
        r = requests.get(f"{BASE}/users/{oid}", headers=H(c["victim"]["token"]))
        assert r.status_code == 200 and r.json()["name"] == "VYBE Admin" and r.json()["admin_contact"] is True

    def test_banned_write_403_contact_admin(self, c):
        r = requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c["victim"]["token"]))
        assert r.status_code == 403 and "Contact admin" in r.json()["detail"]
        assert requests.get(f"{BASE}/auth/me", headers=H(c["victim"]["token"])).status_code == 200  # token still valid


# --- found in iter32: POST /blocks/{uid} 404'd for users without a "role" field (fixed by testing agent) ---
def test_block_regular_user_then_message_403(c):
    t = H(c["viewer"]["token"])
    r = requests.post(f"{BASE}/blocks/{c['host']['id']}", headers=t, json={"chat": True, "call": False})
    assert r.status_code == 200, r.text
    m = requests.post(f"{BASE}/messages/{c['host']['id']}", headers=t, json={"text": "TEST blocked"})
    assert m.status_code == 403 and m.json()["detail"].startswith("You blocked")
    assert requests.delete(f"{BASE}/blocks/{c['host']['id']}", headers=t).status_code == 200
