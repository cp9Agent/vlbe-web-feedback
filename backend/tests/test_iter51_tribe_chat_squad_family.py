# Iteration 51: Tribe group chat, Squad Up Live (gamer matches join each other's lives), Family Leaderboard (fb on top-supporters).
import os
import time
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
TAG = f"test_i51_{uuid.uuid4().hex[:6]}"


def reg(name, birthdate="1990-01-01"):
    email = f"test_i51_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate, "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module")
def ctx():
    c = {k: reg(f"TEST_I51{k}") for k in ("a", "b", "c", "h", "g")}
    c["t"] = reg("TEST_I51teen", "2010-03-03")
    c["sids"] = []
    for k in ("g", "b"):
        db.users.update_one({"user_id": c[k]["id"]}, {"$set": {"coins": 5000}})
    yield c
    ids = [v["id"] for v in c.values() if isinstance(v, dict) and "id" in v]
    for sid in c["sids"]:
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    db.tribe_messages.delete_many({"tag": TAG})
    db.tribes.delete_many({"tag": TAG})
    db.blocks.delete_many({"$or": [{"blocker_id": {"$in": ids}}, {"blocked_id": {"$in": ids}}]})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def end_live(ctx, k):
    for s in db.streams.find({"user_id": ctx[k]["id"], "is_live": True}, {"stream_id": 1}):
        requests.post(f"{BASE}/streams/{s['stream_id']}/end", headers=H(ctx[k]["token"]))


def go_live(ctx, k):
    r = requests.post(f"{BASE}/streams", headers=H(ctx[k]["token"]), json={"title": f"TEST_ i51 {k} live", "category": "Gaming"})
    assert r.status_code == 200, r.text
    ctx["sids"].append(r.json()["stream_id"])
    return r.json()["stream_id"]


# ---- Tribe group chat
class TestTribeChat:
    def test_setup_tribe(self, ctx):
        r = requests.post(f"{BASE}/tribes", headers=H(ctx["a"]["token"]), json={"tag": TAG, "description": "TEST_ tribe", "game": "Valorant"})
        assert r.status_code == 200, r.text
        assert requests.post(f"{BASE}/tribes/{TAG}/join", headers=H(ctx["b"]["token"])).status_code == 200

    def test_unknown_tribe_404(self, ctx):
        assert requests.get(f"{BASE}/tribes/nope_{uuid.uuid4().hex[:6]}/messages", headers=H(ctx["a"]["token"])).status_code == 404
        assert requests.post(f"{BASE}/tribes/nope_{uuid.uuid4().hex[:6]}/messages", headers=H(ctx["a"]["token"]), json={"text": "hi"}).status_code == 404

    def test_non_member_403(self, ctx):
        assert requests.get(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["c"]["token"])).status_code == 403
        assert requests.post(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["c"]["token"]), json={"text": "hi"}).status_code == 403

    def test_empty_text_400(self, ctx):
        assert requests.post(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["a"]["token"]), json={"text": "   "}).status_code == 400

    def test_send_and_list(self, ctx):
        r = requests.post(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["a"]["token"]), json={"text": "TEST_ ranked at 9?"})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["text"] == "TEST_ ranked at 9?" and d["user"]["user_id"] == ctx["a"]["id"] and d["message_id"]
        r2 = requests.post(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["b"]["token"]), json={"text": "TEST_ I'm in"})
        assert r2.status_code == 200, r2.text
        rows = requests.get(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["b"]["token"])).json()
        assert [m["text"] for m in rows][-2:] == ["TEST_ ranked at 9?", "TEST_ I'm in"]  # oldest first
        assert rows[-1]["user"]["user_id"] == ctx["b"]["id"]

    def test_blocked_hidden(self, ctx):
        assert requests.post(f"{BASE}/blocks/{ctx['a']['id']}", headers=H(ctx["b"]["token"]), json={}).status_code == 200
        rows_b = requests.get(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["b"]["token"])).json()
        rows_a = requests.get(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["a"]["token"])).json()
        assert ctx["a"]["id"] not in [m["user"]["user_id"] for m in rows_b]
        assert ctx["b"]["id"] not in [m["user"]["user_id"] for m in rows_a]
        assert requests.delete(f"{BASE}/blocks/{ctx['a']['id']}", headers=H(ctx["b"]["token"])).status_code == 200
        rows_b2 = requests.get(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["b"]["token"])).json()
        assert ctx["a"]["id"] in [m["user"]["user_id"] for m in rows_b2]

    def test_rate_limit_429(self, ctx):
        db.tribe_messages.delete_many({"tag": TAG, "user_id": ctx["b"]["id"]})
        codes = [requests.post(f"{BASE}/tribes/{TAG}/messages", headers=H(ctx["b"]["token"]), json={"text": f"TEST_ spam {i}"}).status_code for i in range(6)]
        assert codes[:5] == [200] * 5 and codes[5] == 429, codes


# ---- Squad up live
class TestSquad:
    def test_setup_match(self, ctx):
        for k in ("a", "b", "c"):
            r = requests.put(f"{BASE}/gamer/me", headers=H(ctx[k]["token"]), json={"games": ["Valorant"], "platforms": ["PC"], "styles": ["Chill"], "bio": "TEST_", "looking_for": "duo"})
            assert r.status_code == 200, r.text
        requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["b"]["id"], "like": True})
        r = requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["b"]["token"]), json={"user_id": ctx["a"]["id"], "like": True}).json()
        assert r["match"] is True
        requests.post(f"{BASE}/gamer/swipe", headers=H(ctx["a"]["token"]), json={"user_id": ctx["c"]["id"], "like": True})  # one-sided

    def test_not_match_404(self, ctx):
        assert requests.post(f"{BASE}/gamer/squad/{ctx['c']['id']}", headers=H(ctx["a"]["token"])).status_code == 404
        assert requests.post(f"{BASE}/gamer/squad/{ctx['a']['id']}", headers=H(ctx["c"]["token"])).status_code == 404

    def test_neither_live_409(self, ctx):
        r = requests.post(f"{BASE}/gamer/squad/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        assert r.status_code == 409, r.text

    def test_minor_blocked(self, ctx):
        assert requests.post(f"{BASE}/gamer/squad/{ctx['a']['id']}", headers=H(ctx["t"]["token"])).status_code == 403

    def test_matches_live_stream_id(self, ctx):
        m = requests.get(f"{BASE}/gamer/matches", headers=H(ctx["a"]["token"])).json()
        row = next(x for x in m if x["user"]["user_id"] == ctx["b"]["id"])
        assert "live_stream_id" in row and row["live_stream_id"] is None
        sid = go_live(ctx, "b")
        ctx["b_sid"] = sid
        m = requests.get(f"{BASE}/gamer/matches", headers=H(ctx["a"]["token"])).json()
        row = next(x for x in m if x["user"]["user_id"] == ctx["b"]["id"])
        assert row["live_stream_id"] == sid

    def test_join_target_live(self, ctx):
        sid = ctx["b_sid"]
        r = requests.post(f"{BASE}/gamer/squad/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        assert r.status_code == 200, r.text
        assert r.json() == {"joined": True, "stream_id": sid}
        st = db.streams.find_one({"stream_id": sid}, {"_id": 0, "guests": 1, "guest_invites": 1})
        assert ctx["a"]["id"] in [g["user_id"] for g in st.get("guests", [])]
        assert ctx["a"]["id"] not in (st.get("guest_invites") or [])
        # second call -> already a guest
        r2 = requests.post(f"{BASE}/gamer/squad/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        print("repeat squad while already guest:", r2.status_code, r2.text)
        end_live(ctx, "b")

    def test_invite_when_caller_live(self, ctx):
        sid = go_live(ctx, "a")
        r = requests.post(f"{BASE}/gamer/squad/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        assert r.status_code == 200, r.text
        assert r.json() == {"invited": True, "stream_id": sid}
        st = db.streams.find_one({"stream_id": sid}, {"_id": 0, "guest_invites": 1})
        assert ctx["b"]["id"] in st.get("guest_invites", [])
        alerts = requests.get(f"{BASE}/me/join-alerts", headers=H(ctx["b"]["token"])).json()
        sq = [x for x in alerts if x["kind"] == "squad"]
        assert sq and sq[0]["stream_id"] == sid and sq[0]["host"]["user_id"] == ctx["a"]["id"]
        # b can now accept via guest join
        j = requests.post(f"{BASE}/streams/{sid}/guests/join", headers=H(ctx["b"]["token"]))
        print("guest join after squad invite:", j.status_code, j.text)
        assert j.status_code == 200
        end_live(ctx, "a")
        alerts2 = requests.get(f"{BASE}/me/join-alerts", headers=H(ctx["b"]["token"])).json()
        assert not [x for x in alerts2 if x["kind"] == "squad" and x["stream_id"] == sid]

    def test_blocked_match_404(self, ctx):
        assert requests.post(f"{BASE}/blocks/{ctx['b']['id']}", headers=H(ctx["a"]["token"]), json={}).status_code == 200
        sid = go_live(ctx, "b")
        r = requests.post(f"{BASE}/gamer/squad/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        assert r.status_code == 404, r.text
        r2 = requests.post(f"{BASE}/gamer/squad/{ctx['a']['id']}", headers=H(ctx["b"]["token"]))
        assert r2.status_code == 404, r2.text
        requests.delete(f"{BASE}/blocks/{ctx['b']['id']}", headers=H(ctx["a"]["token"]))
        end_live(ctx, "b")


# ---- Family leaderboard
class TestFamilyLeaderboard:
    def test_top_supporters_fb(self, ctx):
        h = H(ctx["h"]["token"])
        assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Fam", "family_emoji": "🔥",
                                                                 "emblem": {"type": "custom", "text": "TF", "bg": "#112233", "fg": "#ffffff", "shape": "hex"}}).status_code == 200
        assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
        assert requests.post(f"{BASE}/users/{ctx['h']['id']}/subscribe", headers=H(ctx["b"]["token"])).status_code == 200
        sid = go_live(ctx, "h")
        for k, gid in (("b", "rose"), ("g", "diamond")):
            gr = requests.post(f"{BASE}/streams/{sid}/gift", headers=H(ctx[k]["token"]), json={"gift_id": gid})
            assert gr.status_code == 200, gr.text
        end_live(ctx, "h")
        rows = requests.get(f"{BASE}/users/{ctx['h']['id']}/top-supporters", headers=H(ctx["c"]["token"])).json()
        by = {r["user"]["user_id"]: r for r in rows}
        assert by[ctx["b"]["id"]]["fb"]["emoji"] == "🔥" and by[ctx["b"]["id"]]["fb"]["emblem"]["text"] == "TF"
        assert by[ctx["b"]["id"]]["fb"]["name"] == "TEST Fam"
        assert "fb" in by[ctx["g"]["id"]] and by[ctx["g"]["id"]]["fb"] is None
        assert rows[0]["coins"] >= rows[-1]["coins"]
