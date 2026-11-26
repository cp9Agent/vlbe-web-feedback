# Iteration 39 UI setup: TEST host live + 2 TEST followers. Writes /tmp/i39.json.
# Usage: python ui_setup_iter39.py | ... hb <seconds> | ... call <follower_key> | ... alert <follower_key> | ... end
import json
import os
import sys
import time
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i39.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def reg(name):
    email = f"test_i39ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {"host": reg("TEST_I39Host"), "f1": reg("TEST_I39FanOne"), "f2": reg("TEST_I39FanTwo")}
    for k in ("f1", "f2"):
        requests.post(f"{BASE}/users/{c['host']['id']}/follow", headers=H(c[k]["token"]))
    c["sid"] = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST i39 UI live"}).json()["stream_id"]
    json.dump(c, open(F, "w"))
    print(json.dumps({"sid": c["sid"], "host": c["host"]["id"], "f1": c["f1"]["id"], "f2": c["f2"]["id"]}))
    sys.exit()
c = json.load(open(F))
if cmd == "hb":
    end = time.time() + int(sys.argv[2])
    while time.time() < end:
        requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]))
        time.sleep(8)
elif cmd == "call":
    print(requests.post(f"{BASE}/streams/{c['sid']}/call", headers=H(c["host"]["token"]), json={"user_id": c[sys.argv[2]]["id"]}).json())
elif cmd == "alert":
    print(requests.post(f"{BASE}/streams/{c['sid']}/join-alert", headers=H(c["host"]["token"]), json={"user_id": c[sys.argv[2]]["id"]}).json())
elif cmd == "end":
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    for k in ("host", "f1", "f2"):
        uid = c[k]["id"]
        db.calls.delete_many({"$or": [{"caller_id": uid}, {"callee_id": uid}]})
        db.live_alerts.delete_many({"user_id": uid})
        db.alert_log.delete_many({"user_id": uid})
        db.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
    for col in ("stream_viewers", "stream_chat", "streams"):
        db[col].delete_many({"stream_id": c["sid"]})
    for k in ("host", "f1", "f2"):
        print(k, requests.delete(f"{BASE}/me", headers=H(c[k]["token"])).status_code)
