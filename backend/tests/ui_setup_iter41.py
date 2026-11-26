# Iteration 41 UI setup: TEST host with ended live (viewers/gifts/new follower), 2 scheduled lives, friend-of-friend suggestions. Writes /tmp/i41.json.
# Usage: python ui_setup_iter41.py | python ui_setup_iter41.py cleanup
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
F = "/tmp/i41.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("host", "v1", "v2", "a", "b", "c", "x", "y")


def reg(name):
    email = f"test_i41ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I41{k}") for k in KEYS}
    ht = H(c["host"]["token"])
    for k in ("a", "b", "c"):
        requests.post(f"{BASE}/users/{c[k]['id']}/follow", headers=ht)
        requests.post(f"{BASE}/users/{c['x']['id']}/follow", headers=H(c[k]["token"]))
    requests.post(f"{BASE}/users/{c['y']['id']}/follow", headers=H(c["a"]["token"]))
    sid = requests.post(f"{BASE}/streams", headers=ht, json={"title": "TEST i41 UI live"}).json()["stream_id"]
    c["sid"] = sid
    for k in ("v1", "v2"):
        requests.get(f"{BASE}/streams/{sid}/live", headers=H(c[k]["token"]))
    requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=ht)
    db.users.update_one({"user_id": c["v1"]["id"]}, {"$set": {"coins": 500}})
    print(requests.post(f"{BASE}/streams/{sid}/gift", headers=H(c["v1"]["token"]), json={"gift_id": "fire"}).status_code)
    requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c["v2"]["token"]))
    time.sleep(1)
    requests.post(f"{BASE}/streams/{sid}/end", headers=ht)
    c["sch"] = []
    for d, t in ((1, "TEST_ Tomorrow jam"), (3, "TEST_ Weekend Q&A")):
        at = (datetime.now(timezone.utc) + timedelta(days=d)).isoformat()
        c["sch"].append(requests.post(f"{BASE}/scheduled-lives", headers=ht, json={"title": t, "category": "Music", "starts_at": at}).json()["schedule_id"])
    json.dump(c, open(F, "w"))
    print(json.dumps({"sid": sid, "host": c["host"]["email"], "x": c["x"]["id"], "y": c["y"]["id"], "sch": c["sch"]}))
    print(requests.get(f"{BASE}/streams/{sid}/recap", headers=ht).json())
elif cmd == "cleanup":
    c = json.load(open(F))
    for col in ("stream_viewers", "stream_chat", "live_alerts", "calls", "stream_gifts"):
        db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": [c[k]["id"] for k in KEYS]}})
    for k in KEYS:
        uid = c[k]["id"]
        db.scheduled_lives.delete_many({"user_id": uid})
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        db.live_alerts.delete_many({"$or": [{"user_id": uid}, {"host_id": uid}]})
        for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})
    print("cleaned")
