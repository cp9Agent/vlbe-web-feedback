# Iteration 47 UI setup: host 'h' (last-week stream + fan gift -> weekly highlights with top gifter), 'fan' gifter,
# 'nudge' user with an in-app streak nudge alert. Password test1234.
# Usage: python ui_setup_iter47.py | python ui_setup_iter47.py cleanup
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i47.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("h", "fan", "nudge")


def now():
    return datetime.now(timezone.utc)


def reg(name):
    email = f"test_i47ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I47{k}") for k in KEYS}
    h = c["h"]["id"]
    today = now().replace(hour=0, minute=0, second=0, microsecond=0)
    start = today - timedelta(days=today.weekday()) - timedelta(days=7)
    c["live"] = "live_t47ui_" + uuid.uuid4().hex[:8]
    db.streams.insert_one({"stream_id": c["live"], "user_id": h, "title": "TEST_ Big week live", "is_live": False, "viewers": 0,
                           "created_at": start + timedelta(days=2), "ended_at": start + timedelta(days=2, minutes=42), "peak_active": 12})
    db.stream_gifts.insert_one({"stream_id": c["live"], "sender_id": c["fan"]["id"], "coins": 25, "created_at": start + timedelta(days=2)})
    db.follows.insert_one({"follower_id": c["fan"]["id"], "following_id": h, "created_at": start + timedelta(days=3)})
    db.live_alerts.insert_one({"alert_id": "la_t47ui_" + uuid.uuid4().hex[:8], "kind": "nudge", "user_id": c["nudge"]["id"], "host_id": c["nudge"]["id"],
                               "stream_id": None, "title": "3", "created_at": now()})
    json.dump(c, open(F, "w"))
    print(json.dumps({k: c[k]["email"] for k in KEYS} | {"h_id": h, "fan_id": c["fan"]["id"]}))
elif cmd == "cleanup":
    c = json.load(open(F))
    ids = [c[k]["id"] for k in KEYS]
    db.stream_gifts.delete_many({"stream_id": c["live"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for p in db.posts.find({"user_id": {"$in": ids}}, {"image": 1}):
        db.files.delete_many({"storage_path": p.get("image")})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned")
