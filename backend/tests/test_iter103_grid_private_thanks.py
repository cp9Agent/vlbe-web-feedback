"""Iteration 103: live split-screen grid + per-person gifts, private accounts, Glimpse gift thank-yous."""
import os
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ.get("TEST_BASE", "http://localhost:8001") + "/api"
mdb = MongoClient(os.environ.get("MONGO_URL", "mongodb://localhost:27017"))[os.environ.get("DB_NAME", "test_database")]


def login(email):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": "demo1234"})
    r.raise_for_status()
    return r.json()["token"], r.json()["user"]["user_id"]


def H(t):
    return {"Authorization": f"Bearer {t}"}


def test_private_account_flow():
    mt, mid = login("maya@buddystream.app")
    st, sid = login("sam@buddystream.app")
    mdb.follows.delete_many({"follower_id": sid, "following_id": mid})
    mdb.follow_requests.delete_many({"from_id": sid, "to_id": mid})
    try:
        assert requests.patch(f"{BASE}/me", json={"is_private": True}, headers=H(mt)).status_code == 200
        p = requests.get(f"{BASE}/users/{mid}", headers=H(st)).json()
        assert p["is_private"] and p["locked"]
        assert requests.get(f"{BASE}/users/{mid}/posts", headers=H(st)).json() == []
        feed = requests.get(f"{BASE}/feed", headers=H(st)).json()
        assert all(x.get("user", {}).get("user_id") != mid for x in feed)
        post = mdb.posts.find_one({"user_id": mid}, {"post_id": 1})
        if post:
            assert requests.get(f"{BASE}/posts/{post['post_id']}", headers=H(st)).status_code == 404
        r = requests.post(f"{BASE}/users/{mid}/follow", headers=H(st)).json()
        assert r == {"is_following": False, "requested": True}
        reqs = requests.get(f"{BASE}/me/follow-requests", headers=H(mt)).json()
        assert any(x["user"]["user_id"] == sid for x in reqs)
        assert requests.post(f"{BASE}/me/follow-requests/{sid}", json={"approve": True}, headers=H(mt)).status_code == 200
        p = requests.get(f"{BASE}/users/{mid}", headers=H(st)).json()
        assert p["is_following"] and not p["locked"]
        if post:
            assert requests.get(f"{BASE}/posts/{post['post_id']}", headers=H(st)).status_code == 200
    finally:
        requests.patch(f"{BASE}/me", json={"is_private": False}, headers=H(mt))


def test_grid_layout_and_guest_gift():
    mt, mid = login("maya@buddystream.app")
    lt, lid = login("leo@buddystream.app")
    at, aid = login("ava@buddystream.app")
    s = mdb.streams.find_one({"user_id": mid, "is_live": True}) or {}
    if not s:
        s = {"stream_id": f"strm_{uuid.uuid4().hex[:10]}", "user_id": mid, "title": "grid test", "is_live": True}
        mdb.streams.insert_one({**s, "created_at": __import__("datetime").datetime.now(__import__("datetime").timezone.utc), "viewers": 0})
    sid = s["stream_id"]
    mdb.streams.update_one({"stream_id": sid}, {"$set": {"guests": [{"user_id": lid, "muted": False, "audio_only": False}]}})
    mdb.users.update_one({"user_id": aid}, {"$inc": {"coins": 1}})
    before = mdb.users.find_one({"user_id": lid})
    try:
        assert requests.post(f"{BASE}/streams/{sid}/grid", json={"layout": "spotlight", "spotlight": lid}, headers=H(lt)).status_code == 404
        r = requests.post(f"{BASE}/streams/{sid}/grid", json={"layout": "spotlight", "spotlight": lid, "order": [lid, mid, "nobody"]}, headers=H(mt))
        assert r.status_code == 200 and r.json()["order"] == [lid, mid]
        assert requests.post(f"{BASE}/streams/{sid}/grid", json={"layout": "weird"}, headers=H(mt)).status_code == 400
        g = requests.post(f"{BASE}/streams/{sid}/gift", json={"gift_id": "rose", "to_user": lid, "event_id": uuid.uuid4().hex}, headers=H(at))
        assert g.status_code == 200, g.text
        assert g.json()["to_user"] == lid
        after = mdb.users.find_one({"user_id": lid})
        assert after.get("diamonds_balance", 0) == before.get("diamonds_balance", 0) + 1
        live = requests.get(f"{BASE}/streams/{sid}/live", headers=H(at)).json()
        assert live["grid"]["layout"] == "spotlight" and live["grid"]["spotlight"] == lid
        assert live["tile_gifts"][lid]["coins"] >= 1
        bad = requests.post(f"{BASE}/streams/{sid}/gift", json={"gift_id": "rose", "to_user": aid, "event_id": uuid.uuid4().hex}, headers=H(lt))
        assert bad.status_code == 400
    finally:
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"guests": [], "grid": {"layout": "auto", "order": [], "spotlight": None}, **({"is_live": False} if s.get("title") == "grid test" else {})}})


def test_glimpse_thanks():
    mt, mid = login("maya@buddystream.app")
    at, aid = login("ava@buddystream.app")
    gid = f"glm_{uuid.uuid4().hex[:10]}"
    from datetime import datetime, timedelta, timezone
    n = datetime.now(timezone.utc)
    mdb.glimpses.insert_one({"glimpse_id": gid, "user_id": mid, "text": "hi", "media_type": "text", "audience": "all", "created_at": n, "expires_at": n + timedelta(hours=1)})
    mdb.glimpse_gifts.insert_one({"id": f"gg_{uuid.uuid4().hex[:8]}", "glimpse_id": gid, "owner_id": mid, "sender_id": aid, "eid": uuid.uuid4().hex, "gift_id": "rose", "coins": 1, "created_at": n})
    assert requests.post(f"{BASE}/glimpses/{gid}/thank", json={}, headers=H(at)).status_code == 404
    v = requests.get(f"{BASE}/glimpses/{gid}/viewers", headers=H(mt)).json()
    assert v["gifters"][0]["user"]["user_id"] == aid and not v["gifters"][0]["thanked"]
    r = requests.post(f"{BASE}/glimpses/{gid}/thank", json={}, headers=H(mt))
    assert r.status_code == 200 and r.json()["thanked"] == 1
    assert requests.post(f"{BASE}/glimpses/{gid}/thank", json={}, headers=H(mt)).status_code == 409
    assert mdb.messages.find_one({"sender_id": mid, "recipient_id": aid, "glimpse_id": gid})
    mdb.glimpses.update_one({"glimpse_id": gid}, {"$set": {"deleted": True}})
