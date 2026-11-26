# Iteration 43 UI setup: TEST host with 2 upcoming lives (one with a reminder), ended live (recap image); viewer; reminder alert for viewer.
# Usage: python ui_setup_iter43.py | python ui_setup_iter43.py alert | python ui_setup_iter43.py cleanup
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
F = "/tmp/i43.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("host", "viewer", "fan")


def reg(name):
    email = f"test_i43ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I43{k}") for k in KEYS}
    ht = H(c["host"]["token"])
    requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c["viewer"]["token"]))
    sid = requests.post(f"{BASE}/streams", headers=ht, json={"title": "TEST i43 UI live"}).json()["stream_id"]
    c["sid"] = sid
    requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=ht)
    time.sleep(1)
    requests.post(f"{BASE}/streams/{sid}/end", headers=ht)
    c["sch"] = []
    n = datetime.now(timezone.utc)
    for d, t in ((timedelta(hours=3), "TEST_ Evening jam"), (timedelta(days=2), "TEST_ Later QA")):
        r = requests.post(f"{BASE}/scheduled-lives", headers=ht, json={"title": t, "starts_at": (n + d).isoformat()}).json()
        c["sch"].append(r["schedule_id"])
    requests.post(f"{BASE}/scheduled-lives/{c['sch'][1]}/remind", headers=H(c["fan"]["token"]))
    json.dump(c, open(F, "w"))
    print(json.dumps({"sid": sid, "host": c["host"]["email"], "host_id": c["host"]["id"], "viewer": c["viewer"]["email"], "sch": c["sch"]}))
elif cmd == "alert":
    c = json.load(open(F))
    db.live_alerts.insert_one({"alert_id": "la_" + uuid.uuid4().hex[:10], "kind": "reminder", "user_id": c["viewer"]["id"], "host_id": c["host"]["id"],
                               "stream_id": None, "schedule_id": c["sch"][0], "title": "TEST_ Evening jam", "created_at": datetime.now(timezone.utc)})
    print("alert inserted")
elif cmd == "cleanup":
    c = json.load(open(F))
    ids = [c[k]["id"] for k in KEYS]
    for col in ("stream_viewers", "stream_chat", "stream_gifts"):
        db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned")
