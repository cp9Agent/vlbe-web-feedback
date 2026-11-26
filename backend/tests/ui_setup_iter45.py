# Iteration 45 UI setup: viewer follows 2 TEST hosts with lives this week (one reminded); host 'h' earned the 3-week streak reward.
# Usage: python ui_setup_iter45.py | python ui_setup_iter45.py cleanup
import json
import os
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i45.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("h", "h2", "viewer", "lonely")


def now():
    return datetime.now(timezone.utc)


def reg(name):
    email = f"test_i45ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


def seed(uid, t, status="upcoming", title="TEST_ seed"):
    sid = "sch_t45ui_" + uuid.uuid4().hex[:8]
    db.scheduled_lives.insert_one({"schedule_id": sid, "user_id": uid, "title": title, "starts_at": t, "status": status,
                                   "started_at": t if status == "started" else None, "created_at": now(), "stream_id": None})
    return sid


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I45{k}") for k in KEYS}
    h = c["h"]["id"]
    seed(h, now() - timedelta(weeks=1, minutes=5), "started")
    seed(h, now() - timedelta(weeks=2, minutes=5), "started")
    seed(h, now() + timedelta(minutes=30), title="TEST_ slot now")
    c["s1"] = seed(h, now() + timedelta(days=1, hours=1), title="TEST_ Tomorrow jam")
    c["s2"] = seed(c["h2"]["id"], now() + timedelta(hours=3), title="TEST_ Later today")
    c["s3"] = seed(c["h2"]["id"], now() + timedelta(days=3), title="TEST_ Day three")
    for k in ("h", "h2"):
        requests.post(f"{BASE}/users/{c[k]['id']}/follow", headers=H(c["viewer"]["token"]))
    requests.post(f"{BASE}/scheduled-lives/{c['s1']}/remind", headers=H(c["viewer"]["token"]))
    c["sid"] = requests.post(f"{BASE}/streams", headers=H(c["h"]["token"]), json={"title": "TEST_ i45 live"}).json()["stream_id"]
    time.sleep(3)
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["h"]["token"]))
    json.dump(c, open(F, "w"))
    print(json.dumps({k: c[k]["token"] for k in KEYS} | {"s1": c["s1"], "s2": c["s2"], "s3": c["s3"],
                      "rewards": requests.get(f"{BASE}/me/streak-rewards", headers=H(c["h"]["token"])).json()}))
elif cmd == "cleanup":
    c = json.load(open(F))
    ids = [c[k]["id"] for k in KEYS]
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.streak_rewards.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "stream_viewers"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned")
