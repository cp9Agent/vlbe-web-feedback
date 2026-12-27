"""Battle chat moderation backend tests: slow mode, followers-only, split privacy, RΞF limits,
platform-admin moderation, and the static battle route order."""
import os
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
BASE = (os.environ.get("TEST_BASE") or os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "http://localhost:8001").rstrip("/") + "/api"
db = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "test_database")]


def H(token):
    return {"Authorization": f"Bearer {token}"}


def login(email):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": "demo1234"})
    if r.status_code != 200:
        pytest.skip(f"login {email} failed {r.status_code}: {r.text[:120]}")
    d = r.json()
    return {"header": H(d["token"]), "uid": d["user"]["user_id"], "token": d["token"]}


def register(name):
    email = f"test_bcm_{uuid.uuid4().hex[:10]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1996-05-20", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"header": H(d["token"]), "uid": d["user"]["user_id"], "token": d["token"], "email": email}


def live(token, sid):
    r = requests.get(f"{BASE}/streams/{sid}/live", headers=H(token))
    assert r.status_code == 200, r.text
    return r.json()


def chat(token, sid, text):
    return requests.post(f"{BASE}/streams/{sid}/chat", headers=H(token), json={"text": text})


def settings(token, bid, body):
    return requests.post(f"{BASE}/battles/{bid}/chat-settings", headers=H(token), json=body)


def clear_messages(ctx):
    db.stream_chat.delete_many({"stream_id": {"$in": [ctx["a"], ctx["b"]]}})


def clear_presence(ctx):
    db.stream_viewers.delete_many({"stream_id": {"$in": [ctx["a"], ctx["b"]]}})
    db.streams.update_many({"stream_id": {"$in": [ctx["a"], ctx["b"]]}}, {"$set": {"kicked": []}})


def set_follow(follower, target, on=True):
    q = {"follower_id": follower, "following_id": target}
    if on:
        if not db.follows.find_one(q):
            db.follows.insert_one({**q, "created_at": datetime.now(timezone.utc)})
    else:
        db.follows.delete_one(q)


def side_settings(token, sid, stream_id):
    bc = live(token, sid)["battle_chat"]
    return next(s["settings"] for s in bc["sides"] if s["stream_id"] == stream_id)


@pytest.fixture(scope="module")
def ctx():
    users = {n: login(f"{n}@buddystream.app") for n in ("maya", "leo", "ava", "sam")}
    v1, v2, adm = register("TEST BCM viewer 1"), register("TEST BCM viewer 2"), register("TEST BCM admin")
    created = [v1["uid"], v2["uid"], adm["uid"]]
    orig_sec = {u: list((db.users.find_one({"user_id": users[u]["uid"]}, {"_id": 0, "security_ids": 1}) or {}).get("security_ids") or []) for u in ("maya", "leo")}
    orig_follows = list(db.follows.find({"follower_id": {"$in": [users["ava"]["uid"], users["sam"]["uid"], v1["uid"], v2["uid"]]},
                                         "following_id": {"$in": [users["maya"]["uid"], users["leo"]["uid"]]}}, {"_id": 0}))
    db.follows.delete_many({"follower_id": {"$in": [v1["uid"], v2["uid"]]}})
    now = datetime.now(timezone.utc)
    a, b = f"strm_{uuid.uuid4().hex[:10]}", f"strm_{uuid.uuid4().hex[:10]}"
    for sid, host in ((a, "maya"), (b, "leo")):
        db.streams.insert_one({"stream_id": sid, "user_id": users[host]["uid"], "title": f"TEST battle chat {sid}", "category": "Just Chatting",
                               "is_live": True, "viewers": 0, "guests": [], "kicked": [], "created_at": now, "last_heartbeat": now})
    r = requests.post(f"{BASE}/streams/{a}/battle", headers=users["maya"]["header"], json={"stream_id": b, "minutes": 3})
    assert r.status_code == 200, r.text
    bid = r.json()["battle_id"]
    r = requests.post(f"{BASE}/battles/{bid}/accept", headers=users["leo"]["header"])
    assert r.status_code == 200 and r.json()["status"] == "live", r.text
    c = {"u": users, "v1": v1, "v2": v2, "adm": adm, "a": a, "b": b, "bid": bid}
    yield c
    db.battles.delete_one({"battle_id": bid})
    db.streams.delete_many({"stream_id": {"$in": [a, b]}})
    db.stream_chat.delete_many({"stream_id": {"$in": [a, b]}})
    db.stream_viewers.delete_many({"stream_id": {"$in": [a, b]}})
    for u, ids in orig_sec.items():
        db.users.update_one({"user_id": users[u]["uid"]}, {"$set": {"security_ids": ids}})
    db.follows.delete_many({"follower_id": {"$in": [v1["uid"], v2["uid"]]}})
    db.users.delete_many({"user_id": {"$in": created}})
    db.stream_chat.delete_many({"user_id": {"$in": created}})
    db.stream_viewers.delete_many({"user_id": {"$in": created}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": created}}, {"following_id": {"$in": created}}]})
    db.follows.delete_many({"follower_id": {"$in": [users["ava"]["uid"], users["sam"]["uid"]]},
                            "following_id": {"$in": [users["maya"]["uid"], users["leo"]["uid"]]}})
    if orig_follows:
        db.follows.insert_many(orig_follows)


# Static routes (/chat-mode, /chat-theme, /chat-settings) must be matched before /battles/{bid}/{action}.
def test_battle_route_order(ctx):
    c = ctx
    r = settings(c["u"]["maya"]["token"], c["bid"], {"sounds": True})
    assert r.status_code == 200, r.text
    r = requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["maya"]["header"], json={"mode": "merged"})
    assert r.status_code == 200, r.text
    r = requests.post(f"{BASE}/battles/{c['bid']}/chat-theme", headers=c["u"]["maya"]["header"], json={"theme": "liquid_gold"})
    assert r.status_code == 200, r.text
    # Invalid static body gets its own validation error, not the generic "Unknown action" route.
    r = requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["maya"]["header"], json={"mode": "bogus"})
    assert r.status_code == 400 and "merged or split" in r.json()["detail"], r.text
    r = requests.post(f"{BASE}/battles/{c['bid']}/not-a-real-action", headers=c["u"]["maya"]["header"])
    assert r.status_code == 400 and r.json()["detail"] == "Unknown action", r.text


# Two quick changes sent at the same time update different fields; neither resets the other.
def test_concurrent_settings_do_not_reset_each_other(ctx):
    c = ctx
    settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 0, "followers_only": False, "sounds": True})
    try:
        bodies = [{"slow_sec": 10}, {"followers_only": True}, {"sounds": False}]
        with ThreadPoolExecutor(max_workers=3) as ex:
            rs = list(ex.map(lambda b: settings(c["u"]["maya"]["token"], c["bid"], b), bodies))
        assert all(r.status_code == 200 for r in rs), [r.text for r in rs]
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["a"]) == {"slow_sec": 10, "followers_only": True, "sounds": False}
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["b"]) == {"slow_sec": 0, "followers_only": False, "sounds": True}
    finally:
        settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 0, "followers_only": False, "sounds": True})


# Slow mode applies to that host's chat only; host and RΞF are exempt; partial updates keep other settings.
def test_slow_mode_and_partial_update(ctx):
    c = ctx
    clear_messages(c)
    try:
        r = settings(c["u"]["maya"]["token"], c["bid"], {"followers_only": True})
        assert r.status_code == 200, r.text
        # Second quick change sends only slow_sec: it must not reset followers_only.
        r = settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 5})
        assert r.status_code == 200, r.text
        s = side_settings(c["u"]["maya"]["token"], c["a"], c["a"])
        assert s == {"slow_sec": 5, "followers_only": True, "sounds": True}, s
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["b"]) == {"slow_sec": 0, "followers_only": False, "sounds": True}
        # The opposing host cannot change maya's side.
        r = settings(c["u"]["leo"]["token"], c["bid"], {"followers_only": False})
        assert r.status_code == 200, r.text
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["a"])["followers_only"] is True

        settings(c["u"]["maya"]["token"], c["bid"], {"followers_only": False})
        set_follow(c["v1"]["uid"], c["u"]["maya"]["uid"], False)
        assert chat(c["v1"]["token"], c["a"], "slow first").status_code == 200
        r = chat(c["v1"]["token"], c["a"], "slow second")
        assert r.status_code == 429 and "slow mode" in r.json()["detail"].lower(), r.text
        # Host and the host's RΞF crew are exempt from slow mode.
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$addToSet": {"security_ids": c["u"]["ava"]["uid"]}})
        assert chat(c["u"]["maya"]["token"], c["a"], "host one").status_code == 200
        assert chat(c["u"]["maya"]["token"], c["a"], "host two").status_code == 200
        assert chat(c["u"]["ava"]["token"], c["a"], "rif one").status_code == 200
        assert chat(c["u"]["ava"]["token"], c["a"], "rif two").status_code == 200
        # The other host's chat is unaffected by maya's slow mode.
        clear_messages(c)
        assert chat(c["v1"]["token"], c["b"], "other side one").status_code == 200
        assert chat(c["v1"]["token"], c["b"], "other side two").status_code == 200
        r = settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 1})
        assert r.status_code == 400 and "slow mode" in r.json()["detail"].lower(), r.text
    finally:
        settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 0, "followers_only": False})
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$pull": {"security_ids": c["u"]["ava"]["uid"]}})
        clear_messages(c)


# Followers-only applies per host; a follow lets the viewer talk; host, RΞF and admin are exempt.
def test_followers_only(ctx):
    c = ctx
    clear_messages(c)
    settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 0, "followers_only": True})
    set_follow(c["v1"]["uid"], c["u"]["maya"]["uid"], False)
    try:
        r = chat(c["v1"]["token"], c["a"], "not a follower")
        assert r.status_code == 403 and "followers only" in r.json()["detail"].lower(), r.text
        # Host, RΞF and platform admin are exempt.
        assert chat(c["u"]["maya"]["token"], c["a"], "host follower msg").status_code == 200
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$addToSet": {"security_ids": c["u"]["ava"]["uid"]}})
        assert chat(c["u"]["ava"]["token"], c["a"], "rif follower msg").status_code == 200
        db.users.update_one({"user_id": c["adm"]["uid"]}, {"$set": {"role": "admin"}})
        assert chat(c["adm"]["token"], c["a"], "admin follower msg").status_code == 200
        # Following the host opens chat.
        set_follow(c["v1"]["uid"], c["u"]["maya"]["uid"], True)
        assert chat(c["v1"]["token"], c["a"], "now a follower").status_code == 200
        # Followers-only is per host: leo's chat still allows the same viewer.
        assert chat(c["v1"]["token"], c["b"], "leo chat open").status_code == 200
        # Another host cannot turn off maya's followers-only rule. Leo's RΞF is not exempt on maya's side.
        settings(c["u"]["leo"]["token"], c["bid"], {"followers_only": False})
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["a"])["followers_only"] is True
        db.users.update_one({"user_id": c["u"]["leo"]["uid"]}, {"$addToSet": {"security_ids": c["u"]["sam"]["uid"]}})
        set_follow(c["u"]["sam"]["uid"], c["u"]["maya"]["uid"], False)
        r = chat(c["u"]["sam"]["token"], c["a"], "opposing rif not exempt")
        assert r.status_code == 403 and "followers only" in r.json()["detail"].lower(), r.text
        db.users.update_one({"user_id": c["u"]["leo"]["uid"]}, {"$pull": {"security_ids": c["u"]["sam"]["uid"]}})
    finally:
        settings(c["u"]["maya"]["token"], c["bid"], {"followers_only": False})
        set_follow(c["v1"]["uid"], c["u"]["maya"]["uid"], False)
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$pull": {"security_ids": c["u"]["ava"]["uid"]}})
        db.users.update_one({"user_id": c["u"]["leo"]["uid"]}, {"$pull": {"security_ids": c["u"]["sam"]["uid"]}})
        db.users.update_one({"user_id": c["adm"]["uid"]}, {"$set": {"role": "user"}})
        clear_messages(c)


# Split chat: each live community sees only its own side's chat, messages, settings and RΞF data.
def test_split_privacy(ctx):
    c = ctx
    clear_messages(c)
    clear_presence(c)
    requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["maya"]["header"], json={"mode": "merged"})
    requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["leo"]["header"], json={"mode": "merged"})
    # Presence: v1 watches A, v2 watches B.
    live(c["v1"]["token"], c["a"])
    live(c["v2"]["token"], c["b"])
    assert chat(c["v1"]["token"], c["a"], "battle msg A").status_code == 200
    assert chat(c["v2"]["token"], c["b"], "battle msg B").status_code == 200
    # Both merged: both viewers see both sides.
    for tok, sid in ((c["v1"]["token"], c["a"]), (c["v2"]["token"], c["b"])):
        bc = live(tok, sid)["battle_chat"]
        assert bc["visible_sides"] == [0, 1] and len(bc["sides"]) == 2
    try:
        r = requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["maya"]["header"], json={"mode": "split"})
        assert r.status_code == 200 and r.json()["chat_modes"] == ["split", "merged"], r.text
        # v2 on leo's live sees only leo's side; maya's chat and settings are not returned.
        bc_b = live(c["v2"]["token"], c["b"])["battle_chat"]
        assert bc_b["visible_sides"] == [1] and len(bc_b["sides"]) == 1 and bc_b["sides"][0]["stream_id"] == c["b"]
        texts_b = [m["text"] for m in bc_b["sides"][0]["chat"]]
        assert "battle msg B" in texts_b and "battle msg A" not in texts_b
        # v1 on maya's live sees only maya's side; leo's chat is hidden too.
        bc_a = live(c["v1"]["token"], c["a"])["battle_chat"]
        assert bc_a["visible_sides"] == [0] and len(bc_a["sides"]) == 1 and bc_a["sides"][0]["stream_id"] == c["a"]
        texts_a = [m["text"] for m in bc_a["sides"][0]["chat"]]
        assert "battle msg A" in texts_a and "battle msg B" not in texts_a
        # Opposing viewer and opposing host cannot post into maya's split chat; maya's own viewer can.
        r = chat(c["v2"]["token"], c["a"], "cross side post")
        assert r.status_code == 403 and "split" in r.json()["detail"].lower(), r.text
        r = chat(c["u"]["leo"]["token"], c["a"], "opposing host post")
        assert r.status_code == 403 and "split" in r.json()["detail"].lower(), r.text
        assert chat(c["v1"]["token"], c["a"], "own side post").status_code == 200
        assert chat(c["v2"]["token"], c["b"], "own side b post").status_code == 200
    finally:
        requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["maya"]["header"], json={"mode": "merged"})
        requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["u"]["leo"]["header"], json={"mode": "merged"})
        clear_presence(c)
        clear_messages(c)


# RΞF crew moderate only their own host's side: no opposing host/RΞF/team or opposing-only viewers.
def test_rif_kick_and_settings_limits(ctx):
    c = ctx
    clear_messages(c)
    clear_presence(c)
    db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$addToSet": {"security_ids": {"$each": [c["u"]["ava"]["uid"], c["v1"]["uid"]]}}})
    db.users.update_one({"user_id": c["u"]["leo"]["uid"]}, {"$addToSet": {"security_ids": c["u"]["sam"]["uid"]}})
    # Presence: v1 watches A (maya), v2 watches B (leo).
    live(c["v1"]["token"], c["a"])
    live(c["v2"]["token"], c["b"])
    try:
        # RΞF roles are reported as their own role, not host.
        assert live(c["u"]["ava"]["token"], c["a"])["battle_chat"]["my_role"] == "rif"
        assert live(c["u"]["maya"]["token"], c["a"])["battle_chat"]["my_role"] == "host"
        # RΞF cannot kick the streamer or a fellow member of the host's security crew.
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["u"]["ava"]["header"], json={"user_id": c["u"]["maya"]["uid"]})
        assert r.status_code == 400 and "streamer" in r.json()["detail"].lower(), r.text
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["u"]["ava"]["header"], json={"user_id": c["v1"]["uid"]})
        assert r.status_code == 403 and "kick security" in r.json()["detail"].lower(), r.text
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$pull": {"security_ids": c["v1"]["uid"]}})
        # maya's RΞF (ava) cannot kick leo, leo's RΞF (sam), or a viewer who only watches leo's live.
        for target in (c["u"]["leo"]["uid"], c["u"]["sam"]["uid"], c["v2"]["uid"]):
            r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["u"]["ava"]["header"], json={"user_id": target})
            assert r.status_code == 403 and "crew can only moderate" in r.json()["detail"].lower(), (target, r.text)
        # maya's RΞF can kick a viewer who watches maya's own live.
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["u"]["ava"]["header"], json={"user_id": c["v1"]["uid"]})
        assert r.status_code == 200 and r.json() == {"kicked": True}, r.text
        assert c["v1"]["uid"] in db.streams.find_one({"stream_id": c["a"]})["kicked"]
        # A non-crew viewer cannot change moderation settings.
        r = settings(c["v2"]["token"], c["bid"], {"slow_sec": 5, "side": 0})
        assert r.status_code == 403, r.text
        # maya's RΞF changes only maya's side; leo's RΞF changes only leo's side.
        r = settings(c["u"]["ava"]["token"], c["bid"], {"slow_sec": 2})
        assert r.status_code == 200, r.text
        r = settings(c["u"]["sam"]["token"], c["bid"], {"slow_sec": 10})
        assert r.status_code == 200, r.text
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["a"])["slow_sec"] == 2
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["b"])["slow_sec"] == 10
        # RΞF crew carry their host label in battle chat state.
        bc = live(c["u"]["maya"]["token"], c["a"])["battle_chat"]
        side_a = next(s for s in bc["sides"] if s["stream_id"] == c["a"])
        side_b = next(s for s in bc["sides"] if s["stream_id"] == c["b"])
        assert any(u["user_id"] == c["u"]["ava"]["uid"] for u in side_a["rifs"])
        assert any(u["user_id"] == c["u"]["sam"]["uid"] for u in side_b["rifs"])
    finally:
        settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 0})
        settings(c["u"]["leo"]["token"], c["bid"], {"slow_sec": 0})
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$pull": {"security_ids": {"$in": [c["u"]["ava"]["uid"], c["v1"]["uid"]]}}})
        db.users.update_one({"user_id": c["u"]["leo"]["uid"]}, {"$pull": {"security_ids": c["u"]["sam"]["uid"]}})
        clear_presence(c)
        clear_messages(c)


# Platform admins moderate every side in both the UI and the backend: can_moderate, settings and kick agree.
def test_admin_moderation_matches_ui(ctx):
    c = ctx
    clear_messages(c)
    clear_presence(c)
    db.users.update_one({"user_id": c["adm"]["uid"]}, {"$set": {"role": "admin"}})
    try:
        live(c["v2"]["token"], c["b"])
        bc = live(c["adm"]["token"], c["a"])["battle_chat"]
        assert bc["can_moderate"] is True and bc["can_manage"] is False and bc["my_role"] == "admin", bc
        # Host-only controls stay host-only: an admin cannot change chat mode or theme.
        r = requests.post(f"{BASE}/battles/{c['bid']}/chat-mode", headers=c["adm"]["header"], json={"mode": "split"})
        assert r.status_code == 404, r.text
        r = requests.post(f"{BASE}/battles/{c['bid']}/chat-theme", headers=c["adm"]["header"], json={"theme": "inferno"})
        assert r.status_code == 404, r.text
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["a"]) == {"slow_sec": 0, "followers_only": False, "sounds": True}
        # Admin is not a host: must pick which host's side to moderate.
        r = settings(c["adm"]["token"], c["bid"], {"slow_sec": 10})
        assert r.status_code == 400 and "which side" in r.json()["detail"].lower(), r.text
        r = settings(c["adm"]["token"], c["bid"], {"slow_sec": 10, "side": 0})
        assert r.status_code == 200, r.text
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["a"])["slow_sec"] == 10
        assert side_settings(c["u"]["maya"]["token"], c["a"], c["b"])["slow_sec"] == 0
        # Admin is exempt from followers-only + slow mode on that side.
        settings(c["adm"]["token"], c["bid"], {"followers_only": True, "side": 0})
        assert chat(c["adm"]["token"], c["a"], "admin chat one").status_code == 200
        assert chat(c["adm"]["token"], c["a"], "admin chat two").status_code == 200
        # Admin cannot kick the streamer or another admin; the sheet hides the kick button for both.
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["adm"]["header"], json={"user_id": c["u"]["maya"]["uid"]})
        assert r.status_code == 400 and "streamer" in r.json()["detail"].lower(), r.text
        db.users.update_one({"user_id": c["v2"]["uid"]}, {"$set": {"role": "admin"}})
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["adm"]["header"], json={"user_id": c["v2"]["uid"]})
        assert r.status_code == 403 and "can't be removed" in r.json()["detail"].lower(), r.text
        db.users.update_one({"user_id": c["v2"]["uid"]}, {"$set": {"role": "user"}})
        # Admin can kick a host's security crew member (the sheet shows this for admins).
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$addToSet": {"security_ids": c["v1"]["uid"]}})
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["adm"]["header"], json={"user_id": c["v1"]["uid"]})
        assert r.status_code == 200 and r.json() == {"kicked": True}, r.text
        # Admin kick works on any side, matching the moderator button shown to admins.
        r = requests.post(f"{BASE}/streams/{c['a']}/kick", headers=c["adm"]["header"], json={"user_id": c["v2"]["uid"]})
        assert r.status_code == 200 and r.json() == {"kicked": True}, r.text
    finally:
        settings(c["u"]["maya"]["token"], c["bid"], {"slow_sec": 0, "followers_only": False})
        db.users.update_one({"user_id": c["u"]["maya"]["uid"]}, {"$pull": {"security_ids": c["v1"]["uid"]}})
        db.users.update_one({"user_id": c["v2"]["uid"]}, {"$set": {"role": "user"}})
        db.users.update_one({"user_id": c["adm"]["uid"]}, {"$set": {"role": "user"}})
        clear_presence(c)
        clear_messages(c)
