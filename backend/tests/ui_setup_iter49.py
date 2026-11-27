# Iteration 49 UI setup: TEST host goes live; 4 TEST gifters with coins (g1>g2>g3 top 3, g4 not top3). Password test1234.
# Usage: python ui_setup_iter49.py | python ui_setup_iter49.py gift <key> <gift_id> | python ui_setup_iter49.py cleanup
import json
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i49.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
KEYS = ("h", "g1", "g2", "g3", "g4")


def reg(name):
    email = f"test_i49ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


def gift(c, k, gid):
    r = requests.post(f"{BASE}/streams/{c['sid']}/gift", headers=H(c[k]["token"]), json={"gift_id": gid})
    return r.status_code, (r.json() if r.headers.get("content-type", "").startswith("application/json") else r.text)


cmd = sys.argv[1] if len(sys.argv) > 1 else "setup"
if cmd == "setup":
    c = {k: reg(f"TEST_I49{k}") for k in KEYS}
    for k in KEYS[1:]:
        db.users.update_one({"user_id": c[k]["id"]}, {"$set": {"coins": 5000}})
    r = requests.post(f"{BASE}/streams", headers=H(c["h"]["token"]), json={"title": "TEST_ i49 gifting live"})
    c["sid"] = r.json()["stream_id"]
    print("live", r.status_code, c["sid"])
    print(gift(c, "g1", "diamond")[0], gift(c, "g2", "star")[0], gift(c, "g3", "balloons")[0])
    json.dump(c, open(F, "w"))
    lv = requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c["h"]["token"])).json()
    print(json.dumps({k: c[k]["email"] for k in KEYS} | {"sid": c["sid"], "names": {k: c[k]["username"] for k in KEYS},
                      "top": [(t["name"], t["coins"]) for t in lv["top_gifters"]]}))
elif cmd == "gift":
    c = json.load(open(F))
    print(gift(c, sys.argv[2], sys.argv[3]))
elif cmd == "cleanup":
    c = json.load(open(F))
    ids = [c[k]["id"] for k in KEYS]
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["h"]["token"]))
    db.stream_gifts.delete_many({"stream_id": c["sid"]})
    for col in ("stream_chat", "stream_viewers", "stream_sounds"):
        db[col].delete_many({"stream_id": c["sid"]})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.live_alerts.delete_many({"$or": [{"user_id": {"$in": ids}}, {"host_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "posts", "moderation_events", "ledger", "alert_log", "wallets", "scheduled_lives"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned")
