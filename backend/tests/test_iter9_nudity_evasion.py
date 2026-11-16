# Iteration 9: nudity warning evasion - host ends the live (or re-goes live) during the 30s warning window
import os
import sys
import uuid
import asyncio
from datetime import datetime, timedelta, timezone
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
sys.path.insert(0, "/app/backend")
import server  # noqa: E402
LOOP = asyncio.new_event_loop()


def _setup(kind):
    email = f"test_evade_{uuid.uuid4().hex[:6]}@example.com"
    d = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_evade"}).json()
    h = {"Authorization": f"Bearer {d['token']}"}
    sid = requests.post(f"{API}/streams", headers=h, json={"title": "TEST_live"}).json()["stream_id"]
    LOOP.run_until_complete(server.nudity_strike(sid, d["user"]["user_id"]))
    return d["user"]["user_id"], h, sid


def _cleanup(uid, sids):
    for s in sids:
        mdb.streams.delete_one({"stream_id": s})
    mdb.users.delete_one({"user_id": uid})
    mdb.moderation_events.delete_many({"user_id": uid})


def test_end_during_warning_still_bans():
    uid, h, sid = _setup("end")
    try:
        r = requests.post(f"{API}/streams/{sid}/end", headers=h)
        print("end during warning ->", r.status_code)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"warning_until": datetime.now(timezone.utc) - timedelta(seconds=1)}})
        requests.get(f"{API}/streams", headers=h)
        u = mdb.users.find_one({"user_id": uid})
        assert u.get("banned_until") is not None, f"Ban evaded by ending the live: {u.get('banned_until')}, notice={u.get('pending_notice')}"
    finally:
        _cleanup(uid, [sid])


def test_golive_again_during_warning_still_bans():
    uid, h, sid = _setup("relive")
    sid2 = None
    try:
        r = requests.post(f"{API}/streams", headers=h, json={"title": "TEST_live_again"})
        sid2 = r.json().get("stream_id")
        print("go live again during warning ->", r.status_code)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"warning_until": datetime.now(timezone.utc) - timedelta(seconds=1)}})
        requests.get(f"{API}/streams", headers=h)
        u = mdb.users.find_one({"user_id": uid})
        assert u.get("banned_until") is not None, "Ban evaded by starting a new live during the warning"
    finally:
        _cleanup(uid, [sid] + ([sid2] if sid2 else []))
