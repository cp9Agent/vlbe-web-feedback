# Iteration 42 UI setup: TEST host with followers activity (best times), ended live (recap share), countdown scheduled lives; viewer user.
# Usage: python ui_setup_iter42.py | python ui_setup_iter42.py cleanup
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
F = "/tmp/i42.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("host", "viewer", "f1", "f2")


def reg(name):
    email = f"test_i42ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I42{k}") for k in KEYS}
    c["tag"] = "TEST_i42ui_" + uuid.uuid4().hex[:6]
    ht = H(c["host"]["token"])
    for k in ("f1", "f2", "viewer"):
        requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c[k]["token"]))
    nowu = datetime.now(timezone.utc).replace(tzinfo=None)
    # Slot A: same weekday as today, 2h earlier -> next week (7 days ahead). Slot B: 2 days ahead at 18:00. Slot C: tomorrow 10:00
    a = (nowu - timedelta(days=7, hours=2)).replace(minute=15)
    b = (nowu - timedelta(days=5)).replace(hour=18, minute=5)
    cc = (nowu - timedelta(days=6)).replace(hour=10, minute=5)
    for t, n, uid in ((a, 8, c["f1"]["id"]), (b, 5, c["f2"]["id"]), (cc, 3, c["f1"]["id"])):
        for _ in range(n):
            db.stream_chat.insert_one({"id": c["tag"], "stream_id": c["tag"], "user_id": uid, "text": "TEST_", "created_at": t, "tag": c["tag"]})
    sid = requests.post(f"{BASE}/streams", headers=ht, json={"title": "TEST i42 UI live"}).json()["stream_id"]
    c["sid"] = sid
    requests.get(f"{BASE}/streams/{sid}/live", headers=H(c["f1"]["token"]))
    requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=ht)
    time.sleep(1)
    requests.post(f"{BASE}/streams/{sid}/end", headers=ht)
    c["sch"] = []
    now = datetime.now(timezone.utc)
    for delta, t in ((timedelta(minutes=3), "TEST_ Soon jam"), (timedelta(hours=1, minutes=5, seconds=30), "TEST_ Hour show"), (timedelta(days=2, hours=3, minutes=1), "TEST_ Later Q&A")):
        x = {"schedule_id": "sch_" + uuid.uuid4().hex[:10], "user_id": c["host"]["id"], "title": t, "category": "Music",
             "starts_at": now + delta, "status": "upcoming", "created_at": now}
        db.scheduled_lives.insert_one(x)
        c["sch"].append(x["schedule_id"])
    json.dump(c, open(F, "w"))
    print(json.dumps({"sid": sid, "host": c["host"]["email"], "host_id": c["host"]["id"], "viewer": c["viewer"]["email"], "sch": c["sch"]}))
    print(requests.get(f"{BASE}/me/best-times", headers=ht).json())
elif cmd == "cleanup":
    c = json.load(open(F))
    db.stream_chat.delete_many({"tag": c["tag"]})
    for col in ("stream_viewers", "stream_chat", "live_alerts", "calls", "stream_gifts"):
        db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": [c[k]["id"] for k in KEYS]}})
    db.scheduled_lives.delete_many({"schedule_id": {"$in": c["sch"]}})
    for k in KEYS:
        uid = c[k]["id"]
        db.scheduled_lives.delete_many({"user_id": uid})
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        db.live_alerts.delete_many({"$or": [{"user_id": uid}, {"host_id": uid}]})
        for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})
    print("cleaned")
