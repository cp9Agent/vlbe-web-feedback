# Iteration 28: admins are VlBΞ security on every live (unblockable/unkickable) + admin gift coins convert to coins / cash-out boost
import io
import os
import time
import uuid

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
TARGET_ADMIN = "user_e1fb436ac3f2"  # @user_34ee88
CREATED_USERS, CREATED_STREAMS, CREATED_PAYOUTS = [], [], []


def H(t):
    return {"Authorization": f"Bearer {t}"}


def jpeg(color):
    b = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(b, "JPEG")
    return b.getvalue()


def register(name, birthdate):
    email = f"test_sec_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": birthdate})
    assert r.status_code == 200, r.text
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    CREATED_USERS.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def go_live(u, title):
    r = requests.post(f"{BASE}/streams", headers=H(u["token"]), json={"title": title, "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    CREATED_STREAMS.append((u, sid))
    return sid


def wallet(u):
    r = requests.get(f"{BASE}/wallet", headers=H(u["token"]))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def ctx():
    r = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": "8643543188"})
    assert r.status_code == 200, r.text
    admin = {"token": r.json()["token"], "id": r.json()["user"]["user_id"]}
    a = register("TEST_SecA", "1990-01-01")
    b = register("TEST_SecB", "1991-02-02")
    teen = register("TEST_SecTeen", "2011-03-03")
    sa = go_live(a, "TEST_sec live A")
    sb = go_live(b, "TEST_sec live B")
    yield {"admin": admin, "a": a, "b": b, "teen": teen, "sa": sa, "sb": sb}
    for u, sid in CREATED_STREAMS:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(u["token"]))
    for pid in CREATED_PAYOUTS:  # reject -> refund + reverses platform fee
        requests.post(f"{BASE}/admin/payouts/{pid}/rejected", headers=H(admin["token"]))
    sids = [s for _, s in CREATED_STREAMS]
    db.posts.delete_many({"user_id": {"$in": CREATED_USERS}, "live.clip": True})
    db.clip_jobs.delete_many({"stream_id": {"$in": sids}})


# --- VlBΞ security role ---
def test_admin_role_security_on_others_live(ctx):
    r = requests.get(f"{BASE}/streams/{ctx['sa']}/live", headers=H(ctx["admin"]["token"]))
    assert r.status_code == 200, r.text
    assert r.json()["my_role"] == "security"


def test_normal_viewer_role_viewer(ctx):
    r = requests.get(f"{BASE}/streams/{ctx['sa']}/live", headers=H(ctx["b"]["token"]))
    assert r.status_code == 200 and r.json()["my_role"] == "viewer"


@pytest.mark.parametrize("admin_id", ["self", TARGET_ADMIN])
def test_block_admin_forbidden(ctx, admin_id):
    aid = ctx["admin"]["id"] if admin_id == "self" else admin_id
    r = requests.post(f"{BASE}/blocks/{aid}", headers=H(ctx["a"]["token"]), json={"chat": True, "call": True})
    assert r.status_code == 403, r.text
    assert "security" in r.json()["detail"].lower()
    assert not db.blocks.find_one({"blocker_id": ctx["a"]["id"], "blocked_id": aid})


@pytest.mark.parametrize("admin_id", ["self", TARGET_ADMIN])
def test_host_kick_admin_forbidden(ctx, admin_id):
    aid = ctx["admin"]["id"] if admin_id == "self" else admin_id
    r = requests.post(f"{BASE}/streams/{ctx['sa']}/kick", headers=H(ctx["a"]["token"]), json={"user_id": aid})
    assert r.status_code == 403, r.text
    st = db.streams.find_one({"stream_id": ctx["sa"]}, {"kicked": 1})
    assert aid not in (st.get("kicked") or [])


def test_security_member_kick_admin_forbidden(ctx):
    # A adds B to security; B (security) tries kicking admin
    r = requests.post(f"{BASE}/users/{ctx['b']['id']}/security", headers=H(ctx["a"]["token"]))
    assert r.status_code == 200 and r.json()["security"] is True
    try:
        r = requests.post(f"{BASE}/streams/{ctx['sa']}/kick", headers=H(ctx["b"]["token"]), json={"user_id": ctx["admin"]["id"]})
        assert r.status_code == 403, r.text
    finally:
        requests.post(f"{BASE}/users/{ctx['b']['id']}/security", headers=H(ctx["a"]["token"]))


def test_guest_kick_and_mute_admin_forbidden(ctx):
    aid = ctx["admin"]["id"]
    r = requests.post(f"{BASE}/streams/{ctx['sa']}/guests/{aid}/kick", headers=H(ctx["a"]["token"]))
    assert r.status_code == 403, r.text
    r = requests.post(f"{BASE}/streams/{ctx['sa']}/guests/{aid}/mute", headers=H(ctx["a"]["token"]), json={"muted": True})
    assert r.status_code == 403, r.text


def test_admin_still_can_join_after_kick_attempt(ctx):
    r = requests.get(f"{BASE}/streams/{ctx['sa']}?join=true", headers=H(ctx["admin"]["token"]))
    assert r.status_code == 200, r.text


def test_host_can_still_kick_normal_viewer(ctx):
    r = requests.post(f"{BASE}/streams/{ctx['sb']}/kick", headers=H(ctx["b"]["token"]), json={"user_id": ctx["teen"]["id"]})
    assert r.status_code == 200 and r.json()["kicked"] is True


# --- Admin gift coins ---
def test_admin_gift_credits_admin_gift_coins(ctx):
    before = wallet(ctx["a"])
    r = requests.post(f"{BASE}/streams/{ctx['sa']}/gift", headers=H(ctx["admin"]["token"]), json={"gift_id": "galaxy"})
    assert r.status_code == 200, r.text
    assert r.json()["test"] is True
    after = wallet(ctx["a"])
    assert after["admin_gift_coins"] == before["admin_gift_coins"] + 10000
    assert after["diamonds_balance"] == before["diamonds_balance"]
    assert after["diamonds_earned"] == before["diamonds_earned"]
    assert after["coins"] == before["coins"]


def test_convert_invalid_target(ctx):
    r = requests.post(f"{BASE}/wallet/convert-admin-gifts", headers=H(ctx["a"]["token"]), json={"to": "cash"})
    assert r.status_code == 400


def test_convert_to_coins(ctx):
    before = wallet(ctx["a"])
    amt = before["admin_gift_coins"]
    r = requests.post(f"{BASE}/wallet/convert-admin-gifts", headers=H(ctx["a"]["token"]), json={"to": "coins"})
    assert r.status_code == 200, r.text
    assert r.json()["amount"] == amt and r.json()["to"] == "coins"
    after = wallet(ctx["a"])
    assert after["coins"] == before["coins"] + amt
    assert after["admin_gift_coins"] == 0
    r2 = requests.post(f"{BASE}/wallet/convert-admin-gifts", headers=H(ctx["a"]["token"]), json={"to": "coins"})
    assert r2.status_code == 400


def test_converted_coins_can_gift_other_streamer(ctx):
    r = requests.post(f"{BASE}/streams/{ctx['sb']}/gift", headers=H(ctx["a"]["token"]), json={"gift_id": "galaxy"})
    assert r.status_code == 200, r.text
    wb = wallet(ctx["b"])
    assert wb["diamonds_balance"] >= 10000


def test_boost_then_priority_payout(ctx):
    r = requests.post(f"{BASE}/streams/{ctx['sb']}/gift", headers=H(ctx["admin"]["token"]), json={"gift_id": "rose"})
    assert r.status_code == 200, r.text
    assert wallet(ctx["b"])["admin_gift_coins"] == 1
    r = requests.post(f"{BASE}/wallet/convert-admin-gifts", headers=H(ctx["b"]["token"]), json={"to": "boost"})
    assert r.status_code == 200, r.text
    w = wallet(ctx["b"])
    assert w["cashout_boost"] is True and w["admin_gift_coins"] == 0
    r = requests.post(f"{BASE}/wallet/payout", headers=H(ctx["b"]["token"]), json={"diamonds": 10000, "destination": "$TESTsec", "method": "manual"})
    assert r.status_code == 200, r.text
    pid = r.json().get("payout_id")
    CREATED_PAYOUTS.append(pid)
    p = db.payouts.find_one({"payout_id": pid}, {"_id": 0})
    assert p["priority"] is True
    assert wallet(ctx["b"])["cashout_boost"] is False
    ps = requests.get(f"{BASE}/admin/payouts", headers=H(ctx["admin"]["token"])).json()
    idx = [x["payout_id"] for x in ps].index(pid)
    assert all(x.get("priority") for x in ps[:idx]), "non-priority payout sorted before a priority one"
    # payouts sort: no non-priority appears before any priority
    flags = [bool(x.get("priority")) for x in ps]
    assert flags == sorted(flags, reverse=True)


def test_minor_cannot_convert(ctx):
    db.users.update_one({"user_id": ctx["teen"]["id"]}, {"$set": {"admin_gift_coins": 5}})
    r = requests.post(f"{BASE}/wallet/convert-admin-gifts", headers=H(ctx["teen"]["token"]), json={"to": "coins"})
    assert r.status_code == 403, r.text


def test_convert_requires_auth():
    r = requests.post(f"{BASE}/wallet/convert-admin-gifts", json={"to": "coins"})
    assert r.status_code == 401


# --- Regression: clip ---
def test_clip_regression_and_paused_skip(ctx):
    a = ctx["a"]
    sid = ctx["sa"]
    for c in ("red", "blue"):
        requests.post(f"{BASE}/streams/{sid}/frame", headers=H(a["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(c)), "image/jpeg")})
    r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(ctx["b"]["token"]))
    assert r.status_code == 200, r.text
    assert r.json() == {"clipping": True, "seconds": 15}
    for c in ("green", "yellow", "purple"):
        time.sleep(1.5)
        requests.post(f"{BASE}/streams/{sid}/frame", headers=H(a["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(c)), "image/jpeg")})
    time.sleep(13)
    post = db.posts.find_one({"user_id": a["id"], "live.clip": True}, {"_id": 0}, sort=[("created_at", -1)])
    assert post, "clip post not created"
    frames = post["live"]["frames"]
    assert 1 <= len(frames) <= 3, f"expected only new frames (<=3), got {len(frames)}"
    assert post["live"]["clipped_by"]["user_id"] == ctx["b"]["id"]
    r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(a["token"]))
    assert r.status_code == 400


def test_clip_skips_moderation_paused_live(ctx):
    a = ctx["a"]
    sid = go_live(a, "TEST_sec paused live")
    requests.post(f"{BASE}/streams/{sid}/frame", headers=H(a["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg("red")), "image/jpeg")})
    db.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "nudity_warning"}})
    r = requests.post(f"{BASE}/streams/{sid}/clip", headers=H(ctx["b"]["token"]))
    assert r.status_code == 200, r.text
    for c in ("green", "blue", "white"):
        time.sleep(1.5)
        requests.post(f"{BASE}/streams/{sid}/frame", headers=H(a["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(c)), "image/jpeg")})
    time.sleep(13)
    assert not db.posts.find_one({"user_id": a["id"], "live.clip": True, "live.stream_id": sid}), "paused live was clipped"
