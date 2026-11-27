# UI test data for iteration 58 (scheme gallery, live scheme match). Usage: python ui_setup_iter58.py [setup|heartbeat|cleanup]
import json
import os
import sys
import time
import uuid

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui58.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"


def reg(name):
    email = f"test_ui58_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("s", "f")]
    db.streams.update_many({"user_id": {"$in": ids}}, {"$set": {"is_live": False}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheme_applies.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"fan_id": {"$in": ids}}]})
    db.stream_viewers.delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit(0)

if mode == "heartbeat":  # start a live for the streamer and keep it alive for N seconds
    st = json.load(open(STATE))
    r = requests.post(f"{BASE}/streams", headers=H(st["s"]["token"]), json={"title": "TEST scheme match live", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    st["sid"] = sid
    json.dump(st, open(STATE, "w"))
    print("sid", sid, flush=True)
    end = time.time() + int(sys.argv[2] if len(sys.argv) > 2 else 240)
    while time.time() < end:
        requests.post(f"{BASE}/streams/{sid}/heartbeat", headers=H(st["s"]["token"]))
        db.streams.update_one({"stream_id": sid}, {"$set": {"is_live": True, "paused": False}})
        time.sleep(5)
    sys.exit(0)

st = {"s": reg("TEST_Streamer58"), "f": reg("TEST_Fan58")}
for k in ("s", "f"):
    db.users.update_one({"user_id": st[k]["id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
r = requests.put(f"{BASE}/me/scheme", headers=H(st["s"]["token"]), json={"label": "TEST Ruby", "colors": ["#C2185B", "#7B1FA2", "#1565C0", "#FF6F00", "#2E7D32"]})
assert r.status_code == 200, r.text
json.dump(st, open(STATE, "w"))
print(json.dumps({k: {"id": v["id"], "email": v["email"]} for k, v in st.items()}))
