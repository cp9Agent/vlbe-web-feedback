# Iteration 40 UI setup: TEST host with ended live + missed recap rows (missed/declined/alert) + friend-of-friend suggestion. Writes /tmp/i40.json.
# Usage: python ui_setup_iter40.py | python ui_setup_iter40.py cleanup
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i40.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def reg(name):
    email = f"test_i40ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I40{k}") for k in ("host", "f1", "f2", "f3", "a", "x")}
    for k in ("f1", "f2", "f3"):
        requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c[k]["token"]))
    requests.post(f"{BASE}/users/{c['a']['id']}/follow", headers=H(c["host"]["token"]))
    requests.post(f"{BASE}/users/{c['x']['id']}/follow", headers=H(c["a"]["token"]))
    ht = H(c["host"]["token"])
    sid = requests.post(f"{BASE}/streams", headers=ht, json={"title": "TEST i40 UI live"}).json()["stream_id"]
    c["sid"] = sid
    c1 = requests.post(f"{BASE}/streams/{sid}/call", headers=ht, json={"user_id": c["f1"]["id"]}).json()["call_id"]
    db.calls.update_one({"call_id": c1}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(seconds=90)}})
    c2 = requests.post(f"{BASE}/streams/{sid}/call", headers=ht, json={"user_id": c["f2"]["id"]}).json()["call_id"]
    requests.post(f"{BASE}/calls/{c2}/decline", headers=H(c["f2"]["token"]))
    requests.post(f"{BASE}/streams/{sid}/join-alert", headers=ht, json={"user_id": c["f3"]["id"]})
    requests.post(f"{BASE}/streams/{sid}/end", headers=ht)
    json.dump(c, open(F, "w"))
    print(json.dumps({"sid": sid, "host_email": c["host"]["email"], **{k: c[k]["id"] for k in ("f1", "f2", "f3", "a", "x")}}))
    print(requests.get(f"{BASE}/me/missed-recap", headers=ht).json())
    print([u["user_id"] for u in requests.get(f"{BASE}/me/suggestions", headers=ht).json()])
elif cmd == "cleanup":
    c = json.load(open(F))
    for col in ("stream_viewers", "stream_chat", "live_alerts", "calls"):
        db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_one({"stream_id": c["sid"]})
    for k in ("host", "f1", "f2", "f3", "a", "x"):
        uid = c[k]["id"]
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        db.calls.delete_many({"$or": [{"caller_id": uid}, {"callee_id": uid}]})
        db.live_alerts.delete_many({"$or": [{"user_id": uid}, {"host_id": uid}]})
        db.contact_perms.delete_many({"$or": [{"owner_id": uid}, {"other_id": uid}]})
        for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})
    print("cleaned")
