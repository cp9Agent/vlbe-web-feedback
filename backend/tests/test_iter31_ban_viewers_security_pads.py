# Iteration 31: security gold ribbon (sec flag + join item), pad stop, banned read-only + appeal, admin unban, viewers list
import os
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pytest
import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
ADMIN = {"email": "aremasin@gmail.com", "password": "8643543188"}


def H(t):
    return {"Authorization": f"Bearer {t}"}


def register(name):
    email = f"test_i31_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def owner_token():
    """Read-only: mint a session token for the owner admin (@user_34ee88, Google-only login) to check the appeal inbox."""
    o = db.users.find_one({"username": "user_34ee88"}, {"_id": 0, "user_id": 1, "token_version": 1})
    if not o:
        return None, None
    t = jwt.encode({"sub": o["user_id"], "tv": o.get("token_version", 0), "exp": datetime.now(timezone.utc) + timedelta(hours=1)}, os.environ["JWT_SECRET"], algorithm="HS256")
    return t, o["user_id"]


@pytest.fixture(scope="module")
def ctx():
    c = {k: register(f"TEST_I31{k.title()}") for k in ("host", "sec", "viewer", "victim")}
    r = requests.post(f"{BASE}/auth/login", json=ADMIN)
    assert r.status_code == 200, r.text
    c["admin"] = r.json()["token"]
    assert requests.post(f"{BASE}/users/{c['sec']['id']}/security", headers=H(c["host"]["token"])).json()["security"] is True
    r = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST i31 live"})
    assert r.status_code == 200, r.text
    c["sid"] = r.json()["stream_id"]
    c["msg_ids"] = []
    yield c
    requests.post(f"{BASE}/admin/users/{c['victim']['id']}/unban", headers=H(c["admin"]))
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    if c["msg_ids"]:
        db.messages.delete_many({"message_id": {"$in": c["msg_ids"]}})
    for k in ("host", "sec", "viewer", "victim"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": c[k]["email"], "password": "test1234"}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))


def live(c, who):
    r = requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c[who]["token"] if who != "admin" else c["admin"]))
    assert r.status_code == 200, r.text
    return r.json()


# --- security gold ribbon ---
class TestSecurityRibbon:
    def test_security_join_inserts_join_item(self, ctx):
        assert requests.get(f"{BASE}/streams/{ctx['sid']}?join=true", headers=H(ctx["sec"]["token"])).status_code == 200
        joins = [m for m in live(ctx, "host")["chat"] if m.get("kind") == "join" and m["user_id"] == ctx["sec"]["id"]]
        assert joins and joins[0]["sec"] is True and joins[0]["text"] == "joined the live"

    def test_regular_viewer_join_no_item(self, ctx):
        assert requests.get(f"{BASE}/streams/{ctx['sid']}?join=true", headers=H(ctx["viewer"]["token"])).status_code == 200
        assert not [m for m in live(ctx, "host")["chat"] if m.get("kind") == "join" and m["user_id"] == ctx["viewer"]["id"]]

    def test_chat_sec_flags(self, ctx):
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/chat", headers=H(ctx["sec"]["token"]), json={"text": "TEST sec says hi"}).status_code == 200
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/chat", headers=H(ctx["viewer"]["token"]), json={"text": "TEST viewer says hi"}).status_code == 200
        chat = live(ctx, "viewer")["chat"]
        sec = [m for m in chat if m["text"] == "TEST sec says hi"]
        reg = [m for m in chat if m["text"] == "TEST viewer says hi"]
        assert sec and sec[0]["sec"] is True
        assert reg and reg[0]["sec"] is False


# --- sound board pad play/stop ---
class TestPadStop:
    def test_pad_play_then_stop(self, ctx):
        r = requests.post(f"{BASE}/streams/{ctx['sid']}/pad/0", headers=H(ctx["host"]["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["sound"]
        import time
        time.sleep(0.8)
        r2 = requests.post(f"{BASE}/streams/{ctx['sid']}/pad/0/stop", headers=H(ctx["host"]["token"]))
        assert r2.status_code == 200, r2.text
        sounds = live(ctx, "viewer")["sounds"]
        stop = [e for e in sounds if e["id"] == r2.json()["id"]]
        assert stop and stop[0]["stop"] is True and stop[0]["pad"] == 0 and stop[0]["sound"] is None
        play = [e for e in sounds if e["id"] == r.json()["id"]]
        assert play and play[0]["stop"] is False

    def test_pad_stop_non_host_403(self, ctx):
        for who in ("viewer", "sec"):
            assert requests.post(f"{BASE}/streams/{ctx['sid']}/pad/0/stop", headers=H(ctx[who]["token"])).status_code == 403


# --- active viewers list ---
class TestViewers:
    def test_host_and_security_see_viewers(self, ctx):
        live(ctx, "viewer"); live(ctx, "sec"); live(ctx, "admin")
        r = requests.get(f"{BASE}/streams/{ctx['sid']}/viewers", headers=H(ctx["host"]["token"]))
        assert r.status_code == 200, r.text
        d = r.json()
        ids = [v["user_id"] for v in d["viewers"]]
        assert ctx["viewer"]["id"] in ids and ctx["sec"]["id"] in ids
        assert ctx["host"]["id"] not in ids
        assert not db.users.find_one({"user_id": {"$in": ids}, "ghost": True}), "ghost admin leaked in viewers"
        assert d["count"] == len(d["viewers"])
        assert [v for v in d["viewers"] if v["user_id"] == ctx["sec"]["id"]][0]["security"] is True
        for v in d["viewers"]:
            assert "email" not in v and "_id" not in v
        assert requests.get(f"{BASE}/streams/{ctx['sid']}/viewers", headers=H(ctx["sec"]["token"])).status_code == 200

    def test_viewer_forbidden(self, ctx):
        assert requests.get(f"{BASE}/streams/{ctx['sid']}/viewers", headers=H(ctx["viewer"]["token"])).status_code == 403

    def test_leave_removes_viewer(self, ctx):
        assert requests.post(f"{BASE}/streams/{ctx['sid']}/leave", headers=H(ctx["viewer"]["token"])).status_code == 200
        ids = [v["user_id"] for v in requests.get(f"{BASE}/streams/{ctx['sid']}/viewers", headers=H(ctx["host"]["token"])).json()["viewers"]]
        assert ctx["viewer"]["id"] not in ids


# --- ban (read-only), appeal, unban ---
class TestBanReadOnly:
    def test_ban_victim(self, ctx):
        r = requests.post(f"{BASE}/admin/users/{ctx['victim']['id']}/ban", headers=H(ctx["admin"]), json={"reason": "TEST i31"})
        assert r.status_code == 200 and r.json()["banned"] is True
        prof = requests.get(f"{BASE}/users/{ctx['victim']['id']}", headers=H(ctx["admin"])).json()
        assert prof.get("banned") is True

    def test_banned_can_login_and_view(self, ctx):
        r = requests.post(f"{BASE}/auth/login", json={"email": ctx["victim"]["email"], "password": "test1234"})
        assert r.status_code == 200, r.text
        ctx["victim"]["token"] = r.json()["token"]
        assert r.json()["user"]["banned"]
        t = H(ctx["victim"]["token"])
        me = requests.get(f"{BASE}/auth/me", headers=t)
        assert me.status_code == 200 and me.json()["banned"]
        assert requests.get(f"{BASE}/feed", headers=t).status_code == 200
        assert requests.get(f"{BASE}/users/{ctx['host']['id']}", headers=t).status_code == 200
        assert requests.get(f"{BASE}/streams", headers=t).status_code == 200

    def test_banned_writes_403(self, ctx):
        t = H(ctx["victim"]["token"])
        calls = [("post", "/posts", {"text": "TEST banned post"}), ("post", f"/streams/{ctx['sid']}/chat", {"text": "TEST banned chat"}),
                 ("post", f"/users/{ctx['host']['id']}/follow", None), ("post", f"/messages/{ctx['host']['id']}", {"text": "TEST hi"}),
                 ("post", "/streams", {"title": "TEST banned live"}), ("patch", "/me", {"bio": "TEST"})]
        for m, path, body in calls:
            r = getattr(requests, m)(f"{BASE}{path}", headers=t, json=body)
            assert r.status_code == 403, f"{path}: {r.status_code} {r.text}"
            assert "Contact admin" in r.json()["detail"], path

    def test_appeal_reaches_owner_admin(self, ctx):
        r = requests.post(f"{BASE}/appeal", headers=H(ctx["victim"]["token"]), json={"text": "TEST please unban me"})
        assert r.status_code == 200, r.text
        assert r.json()["sent"] is True
        aid = r.json()["admin_id"]
        m = db.messages.find_one({"sender_id": ctx["victim"]["id"], "recipient_id": aid, "appeal": True}, {"_id": 0})
        assert m and m["text"].startswith("[Ban appeal]")
        ctx["msg_ids"].append(m["message_id"])
        assert db.users.find_one({"user_id": aid}, {"username": 1})["username"] == "user_34ee88"
        tok, oid = owner_token()
        convs = requests.get(f"{BASE}/conversations", headers=H(tok)).json()
        assert any(c["user"]["user_id"] == ctx["victim"]["id"] for c in convs), "owner admin doesn't see appeal convo"
        rep = requests.post(f"{BASE}/messages/{ctx['victim']['id']}", headers=H(tok), json={"text": "TEST admin reply"})
        assert rep.status_code == 200, rep.text
        ctx["msg_ids"].append(rep.json().get("message_id"))

    def test_banned_user_sees_admin_reply(self, ctx):
        """Toast promises 'You'll get a reply in your messages'."""
        _, oid = owner_token()
        r = requests.get(f"{BASE}/messages/{oid}", headers=H(ctx["victim"]["token"]))
        assert r.status_code == 200, f"banned user can't read admin reply: {r.status_code} {r.text}"
        assert any(m["text"] == "TEST admin reply" for m in r.json())

    def test_appeal_empty_400(self, ctx):
        assert requests.post(f"{BASE}/appeal", headers=H(ctx["victim"]["token"]), json={"text": "  "}).status_code == 400

    def test_non_admin_cannot_ban(self, ctx):
        assert requests.post(f"{BASE}/admin/users/{ctx['viewer']['id']}/ban", headers=H(ctx["host"]["token"])).status_code == 403

    def test_unban_restores(self, ctx):
        r = requests.post(f"{BASE}/admin/users/{ctx['victim']['id']}/unban", headers=H(ctx["admin"]))
        assert r.status_code == 200 and r.json()["banned"] is False
        t = H(ctx["victim"]["token"])
        me = requests.get(f"{BASE}/auth/me", headers=t)
        if me.status_code != 200:
            ctx["victim"]["token"] = requests.post(f"{BASE}/auth/login", json={"email": ctx["victim"]["email"], "password": "test1234"}).json()["token"]
            t = H(ctx["victim"]["token"])
        assert not requests.get(f"{BASE}/auth/me", headers=t).json()["banned"]
        r = requests.post(f"{BASE}/users/{ctx['host']['id']}/follow", headers=t)
        assert r.status_code == 200, r.text


# --- iter30 fix: media tokens die on sign-out-everywhere ---
def test_media_token_invalidated_by_signout_all():
    u = register("TEST_I31Media")
    try:
        mt = requests.get(f"{BASE}/auth/media-token", headers=H(u["token"])).json()["token"]
        before = requests.get(f"{BASE}/files/nonexistent/x.jpg", params={"token": mt})
        assert before.status_code != 401, before.text
        assert requests.post(f"{BASE}/me/signout-all", headers=H(u["token"])).status_code == 200
        after = requests.get(f"{BASE}/files/nonexistent/x.jpg", params={"token": mt})
        assert after.status_code == 401, after.text
    finally:
        tok = requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "test1234"}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))
