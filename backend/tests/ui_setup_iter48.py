# Iteration 48 UI setup: host with a very long username gifts-thanks a fan via POST /api/me/shoutout -> fan sees the shoutout banner.
# Password test1234. Usage: python ui_setup_iter48.py | python ui_setup_iter48.py cleanup
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i48.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("h", "fan")


def now():
    return datetime.now(timezone.utc)


def reg(name):
    email = f"test_i48ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I48{k}") for k in KEYS}
    h = c["h"]["id"]
    long_un = "test_i48_superlongstreamername_" + uuid.uuid4().hex[:6]
    db.users.update_one({"user_id": h}, {"$set": {"username": long_un}})
    c["live"] = "live_t48ui_" + uuid.uuid4().hex[:8]
    db.streams.insert_one({"stream_id": c["live"], "user_id": h, "title": "TEST_ i48 live", "is_live": False, "viewers": 0,
                           "created_at": now() - timedelta(days=1), "ended_at": now() - timedelta(days=1) + timedelta(minutes=30), "peak_active": 4})
    db.stream_gifts.insert_one({"stream_id": c["live"], "sender_id": c["fan"]["id"], "coins": 40, "created_at": now() - timedelta(days=1)})
    r = requests.post(f"{BASE}/me/shoutout", json={"user_id": c["fan"]["id"]}, headers=H(c["h"]["token"]))
    print("shoutout", r.status_code)
    json.dump(c, open(F, "w"))
    print(json.dumps({k: c[k]["email"] for k in KEYS} | {"long_username": long_un}))
elif cmd == "cleanup":
    c = json.load(open(F))
    ids = [c[k]["id"] for k in KEYS]
    db.stream_gifts.delete_many({"stream_id": c["live"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.shoutout_locks.delete_many({"host_id": {"$in": ids}})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for p in db.posts.find({"user_id": {"$in": ids}}, {"image": 1}):
        db.files.delete_many({"storage_path": p.get("image")})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned")
