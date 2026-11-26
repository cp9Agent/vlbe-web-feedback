# Iteration 34: replay frames, auto-clip (hype), host/guest mute, live tutorial flag, game ingress, admin appeals, livekit 503
import os
import time
import uuid

import pytest
import requests

from test_iter31_ban_viewers_security_pads import ADMIN, BASE, H, owner_token, db

TP = "test1234"
IMG = open(os.path.join(os.path.dirname(__file__), "assets", "person.jpg"), "rb").read()


def register(name):
    email = f"test_i34_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": TP, "name": name, "birthdate": "1990-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


@pytest.fixture(scope="module")
def c():
    x = {k: register(f"TEST_I34{k.title()}") for k in ("host", "guest", "viewer", "victim")}
    x["admin"] = requests.post(f"{BASE}/auth/login", json=ADMIN).json()["token"]
    x["sids"] = []
    yield x
    requests.post(f"{BASE}/admin/users/{x['victim']['id']}/unban", headers=H(x["admin"]))
    for s in x["sids"]:
        requests.post(f"{BASE}/streams/{s}/end", headers=H(x["host"]["token"]))
    db.messages.delete_many({"sender_id": x["victim"]["id"], "appeal": True})
    for k in ("host", "guest", "viewer", "victim"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": x[k]["email"], "password": TP}).json().get("token")
        requests.delete(f"{BASE}/me", headers=H(tok))


def go_live(c, title="TEST i34 live"):
    r = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": title})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    c["sids"].append(sid)
    return sid


def live_sid(c):
    s = c.get("hype_sid")
    if s and db.streams.find_one({"stream_id": s, "is_live": True}, {"_id": 1}):
        return s
    c["hype_sid"] = go_live(c)
    return c["hype_sid"]


def push(c, sid):
    return requests.post(f"{BASE}/streams/{sid}/frame", headers=H(c["host"]["token"]), files={"file": ("f.jpg", IMG, "image/jpeg")})


# --- Live tutorial flag ---
class TestTutorial:
    def test_new_account_false_then_true(self, c):
        t = H(c["host"]["token"])
        assert requests.get(f"{BASE}/auth/me", headers=t).json()["live_tutorial_done"] is False
        assert requests.post(f"{BASE}/me/live-tutorial-done", headers=t).status_code == 200
        assert requests.get(f"{BASE}/auth/me", headers=t).json()["live_tutorial_done"] is True


# --- Replays: frames saved every 3s, included in saved recap ---
class TestReplay:
    def test_replay_frames_saved_and_in_recap(self, c):
        sid = go_live(c, "TEST i34 replay")
        for _ in range(4):
            assert push(c, sid).status_code == 200
            time.sleep(3.2)
        time.sleep(1.5)
        st = db.streams.find_one({"stream_id": sid}, {"_id": 0, "replay_frames": 1, "replay_count": 1})
        assert len(st.get("replay_frames") or []) >= 3, st
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(c["host"]["token"]))
        r = requests.post(f"{BASE}/streams/{sid}/save", headers=H(c["host"]["token"]), json={"caption": "TEST_ recap"})
        assert r.status_code == 200, r.text
        p = r.json()
        assert p["live"]["frames"] and len(p["live"]["frames"]) >= 3
        c["recap_post"] = p["post_id"]
        # another user can open the post
        g = requests.get(f"{BASE}/posts/{p['post_id']}", headers=H(c["viewer"]["token"]))
        assert g.status_code == 200, g.text
        assert len(g.json()["live"]["frames"]) >= 3


class TestReplaySafety:
    def test_paused_frames_not_saved_to_replay(self, c):
        """A live paused by moderation (nudity/minor) must not add frames to the public replay."""
        sid = go_live(c, "TEST i34 paused")
        push(c, sid)
        time.sleep(3.3)
        db.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "nudity_warning"}})
        n0 = db.streams.find_one({"stream_id": sid}).get("replay_count") or 0
        for _ in range(2):
            push(c, sid)
            time.sleep(3.3)
        time.sleep(1)
        n1 = db.streams.find_one({"stream_id": sid}).get("replay_count") or 0
        db.streams.update_one({"stream_id": sid}, {"$set": {"paused": False, "paused_reason": None}})
        assert n1 == n0, f"replay frames saved while paused for moderation: {n0} -> {n1}"


# --- Auto-clip on laughter burst ---
class TestAutoClip:
    def test_single_user_spam_no_auto_clip(self, c):
        """iter35: one user spamming laughter must NOT auto-clip (needs 2+ distinct chatters)."""
        sid = go_live(c, "TEST i34 solo spam")
        push(c, sid)
        for w in ["lol", "hahaha", "lmao", "😂😂", "lol dead", "hahaha", "lmaooo", "🤣", "lol", "haha"]:
            requests.post(f"{BASE}/streams/{sid}/chat", headers=H(c["viewer"]["token"]), json={"text": w})
        time.sleep(2)
        assert db.clip_jobs.count_documents({"stream_id": sid, "user_id": "vybe_auto"}) == 0
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(c["host"]["token"]))

    def test_laughter_burst_creates_auto_clip(self, c):
        sid = go_live(c, "TEST i34 hype")
        c["hype_sid"] = sid
        push(c, sid)
        words = ["lol", "hahaha", "lmao", "😂😂", "lol dead", "hahaha", "lmaooo", "🤣"]
        # iter35: auto-clip needs 2+ distinct chatters -> alternate viewer/guest
        for i, w in enumerate(words):
            r = requests.post(f"{BASE}/streams/{sid}/chat", headers=H(c["viewer" if i % 2 else "guest"]["token"]), json={"text": w})
            assert r.status_code == 200, r.text
        job = None
        for _ in range(10):
            job = db.clip_jobs.find_one({"stream_id": sid, "user_id": "vybe_auto"}, {"_id": 0})
            if job:
                break
            time.sleep(0.5)
        assert job, "no vybe_auto clip job created after laughter burst"
        assert job["reason"] == "laughter"
        for _ in range(8):
            push(c, sid)
            time.sleep(1.2)
        post = None
        for _ in range(15):
            post = db.posts.find_one({"user_id": c["host"]["id"], "live.stream_id": sid, "live.clip": True}, {"_id": 0})
            if post:
                break
            time.sleep(1)
        assert post, "auto-clip post not created"
        assert post["live"]["clipped_by"]["auto"] is True and post["live"]["clipped_by"]["reason"] == "laughter"
        c["clip_post"] = post["post_id"]

    def test_save_recap_after_auto_clip(self, c):
        """Regression (fixed in iter34): a clip post for the same stream used to block saving the recap (409)."""
        sid = c.get("hype_sid") or pytest.skip("no hype stream")
        rs = go_live(c, "TEST i34 recap after clip")
        db.posts.insert_one({"post_id": f"post_test_{uuid.uuid4().hex[:8]}", "user_id": c["host"]["id"], "live": {"stream_id": rs, "clip": True}, "kind": "live", "TEST_": True})
        push(c, rs)
        requests.post(f"{BASE}/streams/{rs}/end", headers=H(c["host"]["token"]))
        r = requests.post(f"{BASE}/streams/{rs}/save", headers=H(c["host"]["token"]), json={"caption": "TEST_"})
        db.posts.delete_many({"user_id": c["host"]["id"], "TEST_": True})
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/streams/{rs}/save", headers=H(c["host"]["token"]), json={}).status_code == 409

    def test_cooldown(self, c):
        sid = c.get("hype_sid") or pytest.skip("no hype stream")
        n0 = db.clip_jobs.count_documents({"stream_id": sid, "user_id": "vybe_auto"})
        for i, w in enumerate(["lol", "haha", "lmao", "😂", "lol", "haha", "lmao", "😂"]):
            requests.post(f"{BASE}/streams/{sid}/chat", headers=H(c["viewer" if i % 2 else "guest"]["token"]), json={"text": w})
        time.sleep(2)
        assert db.clip_jobs.count_documents({"stream_id": sid, "user_id": "vybe_auto"}) == n0


# --- Host self mute + guest mute rules ---
class TestMute:
    def test_host_self_mute(self, c):
        sid = live_sid(c)
        r = requests.post(f"{BASE}/streams/{sid}/mute-self", headers=H(c["host"]["token"]), json={"muted": True})
        assert r.status_code == 200 and r.json()["muted"] is True
        assert db.streams.find_one({"stream_id": sid})["host_muted"] is True
        assert requests.post(f"{BASE}/streams/{sid}/mute-self", headers=H(c["viewer"]["token"]), json={"muted": True}).status_code == 403
        requests.post(f"{BASE}/streams/{sid}/mute-self", headers=H(c["host"]["token"]), json={"muted": False})

    def test_guest_mute_rules(self, c):
        sid = live_sid(c)
        ht, gt = H(c["host"]["token"]), H(c["guest"]["token"])
        assert requests.post(f"{BASE}/streams/{sid}/guests/invite", headers=ht, json={"user_id": c["guest"]["id"]}).status_code == 200
        r = requests.post(f"{BASE}/streams/{sid}/guests/join", headers=gt)
        assert r.status_code == 200, r.text
        # self mute -> self unmute OK
        r = requests.post(f"{BASE}/streams/{sid}/guests/me/mute", headers=gt, json={"muted": True})
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/streams/{sid}/guests/me/mute", headers=gt, json={"muted": False}).status_code == 200
        # host mutes -> guest can't unmute
        assert requests.post(f"{BASE}/streams/{sid}/guests/{c['guest']['id']}/mute", headers=ht, json={"muted": True}).status_code == 200
        g = next(g for g in db.streams.find_one({"stream_id": sid})["guests"] if g["user_id"] == c["guest"]["id"])
        assert g["muted"] is True and g["muted_by"] == "host"
        r = requests.post(f"{BASE}/streams/{sid}/guests/me/mute", headers=gt, json={"muted": False})
        assert r.status_code == 403 and "streamer muted you" in r.json()["detail"]
        # host unmutes -> guest free again
        requests.post(f"{BASE}/streams/{sid}/guests/{c['guest']['id']}/mute", headers=ht, json={"muted": False})
        assert requests.post(f"{BASE}/streams/{sid}/guests/me/mute", headers=gt, json={"muted": True}).status_code == 200
        # non-guest -> 404
        assert requests.post(f"{BASE}/streams/{sid}/guests/me/mute", headers=H(c["viewer"]["token"]), json={"muted": True}).status_code == 404


# --- Game streaming ingress & LiveKit graceful ---
class TestIngress:
    def test_ingress_503_and_403(self, c):
        sid = live_sid(c)
        r = requests.post(f"{BASE}/streams/{sid}/ingress", headers=H(c["host"]["token"]))
        assert r.status_code == 503 and "Game streaming needs live video" in r.json()["detail"]
        assert requests.post(f"{BASE}/streams/{sid}/ingress", headers=H(c["viewer"]["token"])).status_code == 403

    def test_livekit_token_503(self, c):
        sid = live_sid(c)
        r = requests.post(f"{BASE}/livekit/token", headers=H(c["host"]["token"]), json={"room_type": "stream", "id": sid})
        assert r.status_code == 503, r.text


# --- Admin appeals inbox ---
class TestAppeals:
    def test_appeals_list_and_unban(self, c):
        a = H(c["admin"])
        assert requests.post(f"{BASE}/admin/users/{c['victim']['id']}/ban", headers=a, json={"reason": "TEST_ i34"}).status_code == 200
        r = requests.post(f"{BASE}/appeal", headers=H(c["victim"]["token"]), json={"text": "TEST_ please unban"})
        assert r.status_code == 200, r.text
        aid = r.json()["admin_id"]
        assert requests.get(f"{BASE}/admin/appeals", headers=H(c["viewer"]["token"])).status_code == 403
        tok = c["admin"]
        me = requests.get(f"{BASE}/auth/me", headers=a).json()["user_id"]
        if aid != me:
            tok, _ = owner_token()
        rows = requests.get(f"{BASE}/admin/appeals", headers=H(tok)).json()
        row = next((x for x in rows if x["user"]["user_id"] == c["victim"]["id"]), None)
        assert row and row["banned"] is True and row["count"] >= 1 and "please unban" in row["text"]
        assert requests.post(f"{BASE}/admin/users/{c['victim']['id']}/unban", headers=H(tok)).status_code == 200
        rows = requests.get(f"{BASE}/admin/appeals", headers=H(tok)).json()
        assert next(x for x in rows if x["user"]["user_id"] == c["victim"]["id"])["banned"] is False

    def test_password_admin_sees_appeals(self, c):
        """Appeals go to the owner; check whether the other (password) admin's inbox sees them too."""
        rows = requests.get(f"{BASE}/admin/appeals", headers=H(c["admin"])).json()
        assert any(x["user"]["user_id"] == c["victim"]["id"] for x in rows), "password admin's Appeals tab doesn't show appeals sent to the owner admin"
