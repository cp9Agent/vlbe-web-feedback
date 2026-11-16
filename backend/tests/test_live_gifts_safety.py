# Regression tests: gifts/wallet, live polling, filters/levels, frames, heartbeat/pause/minor-pause, moderation, checkout validation
import os
import uuid
import time
from datetime import datetime, timedelta, timezone

import pytest
import requests
from pymongo import MongoClient


def _env(path, key):
    for line in open(path):
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')


BASE_URL = (os.environ.get("EXPO_BACKEND_URL") or os.environ.get("EXPO_PUBLIC_BACKEND_URL")
            or _env("/app/frontend/.env", "EXPO_PUBLIC_BACKEND_URL")).rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(_env("/app/backend/.env", "MONGO_URL"))[_env("/app/backend/.env", "DB_NAME")]
CREATED_USERS, CREATED_STREAMS = [], []


def register(prefix="TEST_u"):
    email = f"{prefix.lower()}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"{prefix} user"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    return {"h": {"Authorization": f"Bearer {d['token']}"}, "id": d["user"]["user_id"], "email": email}


def go_live(u, **kw):
    r = requests.post(f"{API}/streams", headers=u["h"], json={"title": "TEST_stream", **kw})
    assert r.status_code == 200, r.text
    CREATED_STREAMS.append(r.json()["stream_id"])
    return r.json()["stream_id"]


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for sid in CREATED_STREAMS:
        mdb.streams.delete_one({"stream_id": sid})
        mdb.stream_gifts.delete_many({"stream_id": sid})
        mdb.stream_frames.delete_many({"stream_id": sid})
        mdb.stream_chat.delete_many({"stream_id": sid})
    for uid in CREATED_USERS:
        mdb.transactions.delete_many({"user_id": uid})
        mdb.moderation_events.delete_many({"user_id": uid})
        mdb.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def host():
    return register("TEST_host")


@pytest.fixture(scope="module")
def viewer():
    return register("TEST_viewer")


@pytest.fixture(scope="module")
def stream(host):
    return go_live(host, goal_title="TEST goal", goal_target=100, filter="glow")


# --- Gifts & wallet ---
class TestGifts:
    def test_catalog(self, viewer):
        d = requests.get(f"{API}/gifts/catalog", headers=viewer["h"]).json()
        assert len(d["gifts"]) == 8 and {"id", "coins"} <= set(d["gifts"][0]) and len(d["packs"]) == 4 and "final" in d["terms"]

    def test_wallet_initial(self, viewer):
        d = requests.get(f"{API}/wallet", headers=viewer["h"]).json()
        assert d["coins"] == 50 and d["diamonds_earned"] == 0 and d["diamonds_balance"] == 0

    def test_insufficient_402(self, viewer, stream):
        r = requests.post(f"{API}/streams/{stream}/gift", headers=viewer["h"], json={"gift_id": "galaxy"})
        assert r.status_code == 402

    def test_self_gift_400(self, host, stream):
        r = requests.post(f"{API}/streams/{stream}/gift", headers=host["h"], json={"gift_id": "rose"})
        assert r.status_code == 400

    def test_unknown_gift_400(self, viewer, stream):
        assert requests.post(f"{API}/streams/{stream}/gift", headers=viewer["h"], json={"gift_id": "nope"}).status_code == 400

    def test_gift_combo_note_and_diamonds(self, viewer, host, stream):
        r1 = requests.post(f"{API}/streams/{stream}/gift", headers=viewer["h"], json={"gift_id": "fire", "note": "TEST you rock"})
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        assert d1["combo"] == 1 and d1["note"] == "TEST you rock" and d1["balance"] == 40
        d2 = requests.post(f"{API}/streams/{stream}/gift", headers=viewer["h"], json={"gift_id": "fire"}).json()
        assert d2["combo"] == 2 and d2["balance"] == 30
        assert requests.get(f"{API}/wallet", headers=viewer["h"]).json()["coins"] == 30
        hw = requests.get(f"{API}/wallet", headers=host["h"]).json()
        assert hw["diamonds_earned"] == 20 and hw["diamonds_balance"] == 20
        assert mdb.stream_gifts.find_one({"id": d1["id"]})["note"] == "TEST you rock"

    def test_live_payload(self, viewer, stream):
        # second gifter so top_gifters sorting is verifiable
        v2 = register("TEST_viewer2")
        requests.post(f"{API}/streams/{stream}/gift", headers=v2["h"], json={"gift_id": "heart"})
        d = requests.get(f"{API}/streams/{stream}/live", headers=viewer["h"]).json()
        for k in ("chat", "gifts", "top_gifters", "goal", "filter", "paused", "paused_reason", "frame_seq"):
            assert k in d, k
        coins = [t["coins"] for t in d["top_gifters"]]
        assert coins == sorted(coins, reverse=True) and coins[0] == 20
        assert d["goal"]["target"] == 100 and d["goal"]["progress"] == 25 and d["filter"] == "glow"


# --- Filters & levels ---
class TestFiltersLevels:
    def test_locked_filter_403(self, host, stream):
        assert requests.post(f"{API}/streams/{stream}/filter", headers=host["h"], json={"filter_id": "prism"}).status_code == 403

    def test_unlocked_filter_ok(self, host, stream):
        r = requests.post(f"{API}/streams/{stream}/filter", headers=host["h"], json={"filter_id": "porcelain"})
        assert r.status_code == 200 and r.json()["filter"] == "porcelain"

    def test_streamer_me(self, host):
        d = requests.get(f"{API}/streamer/me", headers=host["h"]).json()
        assert d["streamer_level"] == 2 and len(d["badges"]) == 7  # 20 diamonds -> level 2
        earned = {b["id"] for b in d["badges"] if b["earned"]}
        assert earned == {"first_live", "rising_star"}

    def test_user_profile_has_level(self, viewer, host):
        d = requests.get(f"{API}/users/{host['id']}", headers=viewer["h"]).json()
        assert d["streamer_level"] == 2 and isinstance(d["badges"], list)


# --- Camera frames ---
class TestFrames:
    def test_push_and_get_frame(self, host, viewer, stream):
        jpeg = b"\xff\xd8\xff\xe0" + b"0" * 200 + b"\xff\xd9"
        r = requests.post(f"{API}/streams/{stream}/frame", headers=host["h"], files={"file": ("f.jpg", jpeg, "image/jpeg")})
        assert r.status_code == 200, r.text
        seq = r.json()["seq"]
        r2 = requests.post(f"{API}/streams/{stream}/frame", headers=host["h"], files={"file": ("f.jpg", jpeg, "image/jpeg")})
        assert r2.json()["seq"] == seq + 1
        assert requests.get(f"{API}/streams/{stream}/live", headers=viewer["h"]).json()["frame_seq"] == seq + 1
        tok = viewer["h"]["Authorization"][7:]
        g = requests.get(f"{API}/streams/{stream}/frame", params={"token": tok})
        assert g.status_code == 200 and g.headers["content-type"].startswith("image/jpeg") and g.content == jpeg

    def test_non_host_frame_404(self, viewer, stream):
        r = requests.post(f"{API}/streams/{stream}/frame", headers=viewer["h"], files={"file": ("f.jpg", b"x", "image/jpeg")})
        assert r.status_code == 404

    def test_frame_no_token_401(self, stream):
        assert requests.get(f"{API}/streams/{stream}/frame").status_code == 401


# --- Heartbeat / pause / resume / minor pause ---
class TestPauseStates:
    def test_background_pause_then_heartbeat(self, host, viewer, stream):
        assert requests.post(f"{API}/streams/{stream}/pause", headers=host["h"]).status_code == 200
        d = requests.get(f"{API}/streams/{stream}/live", headers=viewer["h"]).json()
        assert d["paused"] is True and d["paused_reason"] == "background"
        tok = viewer["h"]["Authorization"][7:]
        assert requests.get(f"{API}/streams/{stream}/frame", params={"token": tok}).status_code == 423
        requests.post(f"{API}/streams/{stream}/heartbeat", headers=host["h"])
        d = requests.get(f"{API}/streams/{stream}/live", headers=viewer["h"]).json()
        assert d["paused"] is False and d["paused_reason"] is None

    def test_minor_pause_not_cleared_by_heartbeat(self, host, viewer, stream):
        mdb.streams.update_one({"stream_id": stream}, {"$set": {"paused": True, "paused_reason": "minor_detected",
                                                                  "paused_at": datetime.now(timezone.utc)}})
        requests.post(f"{API}/streams/{stream}/heartbeat", headers=host["h"])
        requests.post(f"{API}/streams/{stream}/pause", headers=host["h"])
        d = requests.get(f"{API}/streams/{stream}/live", headers=viewer["h"]).json()
        assert d["paused"] is True and d["paused_reason"] == "minor_detected"
        assert requests.post(f"{API}/streams/{stream}/resume", headers=viewer["h"]).status_code == 404  # non-host
        assert requests.post(f"{API}/streams/{stream}/resume", headers=host["h"]).status_code == 200
        d = requests.get(f"{API}/streams/{stream}/live", headers=viewer["h"]).json()
        assert d["paused"] is False and d["paused_reason"] is None

    def test_stale_heartbeat_auto_ends(self, viewer):
        h2 = register("TEST_host2")
        sid = go_live(h2)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=45)}})
        ids = [s["stream_id"] for s in requests.get(f"{API}/streams", headers=viewer["h"]).json()]
        assert sid not in ids
        s = mdb.streams.find_one({"stream_id": sid})
        assert s["is_live"] is False and s["ended_reason"] == "app_closed"

    def test_paused_over_5min_ends(self, viewer):
        h3 = register("TEST_host3")
        sid = go_live(h3)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "background",
                                                               "paused_at": datetime.now(timezone.utc) - timedelta(minutes=6)}})
        requests.get(f"{API}/streams", headers=viewer["h"])
        assert mdb.streams.find_one({"stream_id": sid})["ended_reason"] == "paused_timeout"


# --- Moderation (TEST_ users only) ---
class TestModeration:
    def test_innocent_text_passes(self, viewer):
        sid = go_live(register("TEST_host4"))
        r = requests.post(f"{API}/streams/{sid}/chat", headers=viewer["h"], json={"text": "TEST we got a police escort to the stadium"})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/auth/me", headers=viewer["h"]).status_code == 200

    def test_solicitation_blocks_account(self):
        bad = register("TEST_bad")
        target = register("TEST_target")
        r = requests.post(f"{API}/messages/{target['id']}", headers=bad["h"], json={"text": "full service outcall $200 per hour"})
        assert r.status_code == 403 and "blocked" in r.json()["detail"].lower()
        assert requests.get(f"{API}/auth/me", headers=bad["h"]).status_code == 403
        lr = requests.post(f"{API}/auth/login", json={"email": bad["email"], "password": "test1234"})
        assert lr.status_code == 403


# --- Checkout validation (Stripe key invalid -> only validation paths) ---
class TestCheckout:
    def test_requires_terms(self, viewer):
        r = requests.post(f"{API}/payments/checkout", headers=viewer["h"], json={"pack_id": "coins_100", "return_url": "https://x.com"})
        assert r.status_code == 400 and "final" in r.json()["detail"]

    def test_unknown_pack(self, viewer):
        r = requests.post(f"{API}/payments/checkout", headers=viewer["h"], json={"pack_id": "zz", "return_url": "https://x.com", "accept_terms": True})
        assert r.status_code == 400

    def test_bad_return_url(self, viewer):
        r = requests.post(f"{API}/payments/checkout", headers=viewer["h"], json={"pack_id": "coins_100", "return_url": "javascript:x", "accept_terms": True})
        assert r.status_code == 400
