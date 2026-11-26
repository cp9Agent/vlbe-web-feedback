# Iteration 44 UI setup: two TEST streamers on the streak board (3 wks + 1 wk); viewer taps Remind me on host's schedule (non-follower);
# host goes live -> viewer gets a join alert. Usage: python ui_setup_iter44.py | python ui_setup_iter44.py hb 240 & | python ui_setup_iter44.py cleanup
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
F = "/tmp/i44.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("host", "host2", "viewer")


def reg(name):
    email = f"test_i44ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


def seed(uid, weeks):
    for w in weeks:
        t = datetime.now(timezone.utc) - timedelta(weeks=w, hours=1)
        db.scheduled_lives.insert_one({"schedule_id": "sch_t44ui_" + uuid.uuid4().hex[:8], "user_id": uid, "title": "TEST_ seed", "starts_at": t,
                                       "status": "started", "started_at": t, "created_at": t, "stream_id": None})


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I44{k}") for k in KEYS}
    seed(c["host"]["id"], [1, 2, 3])  # + this week's live below -> 4 wks
    seed(c["host2"]["id"], [1])
    ht = H(c["host"]["token"])
    r = requests.post(f"{BASE}/scheduled-lives", headers=ht, json={"title": "TEST_ Graffiti jam", "starts_at": (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()}).json()
    c["sch"] = r["schedule_id"]
    requests.post(f"{BASE}/scheduled-lives/{c['sch']}/remind", headers=H(c["viewer"]["token"]))
    c["sid"] = requests.post(f"{BASE}/streams", headers=ht, json={"title": "TEST_ i44 graffiti live"}).json()["stream_id"]
    json.dump(c, open(F, "w"))
    print(json.dumps({"sid": c["sid"], "host_id": c["host"]["id"], "host2_id": c["host2"]["id"], "viewer": c["viewer"]["email"]}))
elif cmd == "hb":
    c = json.load(open(F))
    end = time.time() + int(sys.argv[2])
    while time.time() < end:
        requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]))
        time.sleep(10)
elif cmd == "cleanup":
    c = json.load(open(F))
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    ids = [c[k]["id"] for k in KEYS]
    for col in ("stream_viewers", "stream_chat", "stream_gifts"):
        db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheduled_lives.delete_many({"user_id": {"$in": ids}})
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned")
