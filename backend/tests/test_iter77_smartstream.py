# Iteration 77: Vibe SmartStream — net ping/probe, 60s host recovery sweep, host_reconnecting, live regression
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]

CREATED_USERS = []


def _h(t):
    return {"Authorization": f"Bearer {t}"}


def _register(name="TEST_iter77"):
    email = f"test_{uuid.uuid4().hex[:10]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "demo1234", "name": name,
                                                    "birthdate": "1995-01-01", "language": "English (US)"}, timeout=20)
    assert r.status_code == 200, r.text
    CREATED_USERS.append(r.json()["token"])
    return r.json()["token"], r.json()["user"]["user_id"]


def _go_live(t, title="TEST_smartstream"):
    r = requests.post(f"{API}/streams", json={"title": title, "category": "Just Chatting"}, headers=_h(t), timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["stream_id"]


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for t in CREATED_USERS:
        requests.delete(f"{API}/me", headers=_h(t), timeout=20)


# --- Network probe endpoints ---
class TestNetProbe:
    def test_ping_no_auth(self):
        r = requests.get(f"{API}/net/ping", timeout=20)
        assert r.status_code == 200 and r.json() == {"ok": True}

    def test_probe_get_requires_auth(self):
        assert requests.get(f"{API}/net/probe", timeout=20).status_code == 401

    def test_probe_get_bytes(self):
        t, _ = _register()
        r = requests.get(f"{API}/net/probe", headers=_h(t), timeout=30)
        assert r.status_code == 200
        assert len(r.content) == 400_000
        assert "no-store" in r.headers.get("cache-control", "")

    def test_probe_post_requires_auth(self):
        r = requests.post(f"{API}/net/probe", data=b"x" * 10, timeout=20)
        assert r.status_code == 401

    def test_probe_post_counts_bytes(self):
        t, _ = _register()
        r = requests.post(f"{API}/net/probe", data=os.urandom(300_000), headers={**_h(t), "Content-Type": "application/octet-stream"}, timeout=30)
        assert r.status_code == 200 and r.json() == {"bytes": 300_000}

    def test_probe_post_too_big(self):
        t, _ = _register()
        r = requests.post(f"{API}/net/probe", data=os.urandom(2_100_000), headers={**_h(t), "Content-Type": "application/octet-stream"}, timeout=60)
        assert r.status_code == 413


# --- Host recovery window + host_reconnecting ---
class TestRecovery:
    def test_live_fields_and_reconnecting(self):
        t, _ = _register()
        vt, _ = _register("TEST_iter77_viewer")
        sid = _go_live(t)
        r = requests.get(f"{API}/streams/{sid}/live", headers=_h(vt), timeout=20).json()
        assert r["host_reconnecting"] is False
        assert r["started_at"]
        db.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=20)}})
        r = requests.get(f"{API}/streams/{sid}/live", headers=_h(vt), timeout=20).json()
        assert r["host_reconnecting"] is True and r["is_live"] is True
        # paused streams are never "reconnecting"
        db.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "background", "paused_at": datetime.now(timezone.utc)}})
        r = requests.get(f"{API}/streams/{sid}/live", headers=_h(vt), timeout=20).json()
        assert r["host_reconnecting"] is False
        # heartbeat clears it
        db.streams.update_one({"stream_id": sid}, {"$set": {"paused": False, "paused_reason": None}})
        assert requests.post(f"{API}/streams/{sid}/heartbeat", headers=_h(t), timeout=20).status_code == 200
        r = requests.get(f"{API}/streams/{sid}/live", headers=_h(vt), timeout=20).json()
        assert r["host_reconnecting"] is False
        # list also carries the flag
        db.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=20)}})
        lst = requests.get(f"{API}/streams", headers=_h(vt), timeout=20).json()
        mine = [s for s in lst if s["stream_id"] == sid]
        assert mine and mine[0]["host_reconnecting"] is True
        requests.post(f"{API}/streams/{sid}/end", headers=_h(t), timeout=20)

    def test_sweep_40s_stays_live(self):
        t, _ = _register()
        sid = _go_live(t)
        db.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=40)}})
        assert requests.get(f"{API}/streams", headers=_h(t), timeout=20).status_code == 200
        assert db.streams.find_one({"stream_id": sid})["is_live"] is True
        requests.post(f"{API}/streams/{sid}/end", headers=_h(t), timeout=20)

    def test_sweep_70s_ends(self):
        t, _ = _register()
        sid = _go_live(t)
        db.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=70)}})
        assert requests.get(f"{API}/streams", headers=_h(t), timeout=20).status_code == 200
        s = db.streams.find_one({"stream_id": sid})
        assert s["is_live"] is False and s.get("ended_reason") == "app_closed"

    def test_sweep_paused_70s_stays(self):
        t, _ = _register()
        sid = _go_live(t)
        db.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "background", "paused_at": datetime.now(timezone.utc),
                                                            "last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=70)}})
        requests.get(f"{API}/streams", headers=_h(t), timeout=20)
        assert db.streams.find_one({"stream_id": sid})["is_live"] is True
        requests.post(f"{API}/streams/{sid}/end", headers=_h(t), timeout=20)


# --- Regression: go live, viewer join, chat, gift, end ---
class TestLiveRegression:
    def test_full_flow(self):
        t, _ = _register()
        vt, vid = _register("TEST_iter77_viewer")
        sid = _go_live(t)
        live = requests.get(f"{API}/streams/{sid}/live", headers=_h(vt), timeout=20)
        assert live.status_code == 200 and live.json()["is_live"] is True
        r = requests.post(f"{API}/streams/{sid}/chat", json={"text": "TEST_hello"}, headers=_h(vt), timeout=20)
        assert r.status_code == 200, r.text
        chat = requests.get(f"{API}/streams/{sid}/chat", headers=_h(t), timeout=20).json()
        assert any("TEST_hello" in (c.get("text") or "") for c in (chat if isinstance(chat, list) else chat.get("messages", chat.get("chat", []))))
        db.users.update_one({"user_id": vid}, {"$set": {"coins": 50}})
        r = requests.post(f"{API}/streams/{sid}/gift", json={"gift_id": "rose"}, headers=_h(vt), timeout=20)
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/streams/{sid}/live", headers=_h(t), timeout=20).json()["gift_total"] >= 1
        assert requests.post(f"{API}/streams/{sid}/end", headers=_h(t), timeout=20).status_code == 200
        assert requests.get(f"{API}/streams/{sid}/live", headers=_h(vt), timeout=20).json()["is_live"] is False
