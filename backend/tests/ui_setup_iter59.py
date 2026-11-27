# UI test data for iteration 59 (scheme gift in live, contest vote, seasonal countdown). Usage: python ui_setup_iter59.py [setup|heartbeat N|cleanup]
import json
import os
import sys
import time
import uuid

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui59.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"


def reg(name):
    email = f"test_ui59_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "username": d["user"].get("username")}


if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("s", "f")]
    sids = [x["stream_id"] for x in db.streams.find({"user_id": {"$in": ids}}, {"stream_id": 1})]
    db.stream_chat.delete_many({"stream_id": {"$in": sids}})
    db.stream_viewers.delete_many({"stream_id": {"$in": sids}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.scheme_votes.delete_many({"voter_id": {"$in": ids}})
    db.scheme_applies.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"fan_id": {"$in": ids}}]})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit(0)

if mode == "heartbeat":
    st = json.load(open(STATE))
    r = requests.post(f"{BASE}/streams", headers=H(st["s"]["token"]), json={"title": "TEST scheme gift live", "category": "Just Chatting"})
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

st = {"s": reg("TEST_Streamer59"), "f": reg("TEST_Fan59")}
for k in ("s", "f"):
    db.users.update_one({"user_id": st[k]["id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
r = requests.put(f"{BASE}/me/scheme", headers=H(st["s"]["token"]), json={"label": "TEST Ruby59", "colors": ["#C2185B", "#7B1FA2", "#1565C0", "#FF6F00", "#2E7D32"]})
assert r.status_code == 200, r.text
json.dump(st, open(STATE, "w"))
print(json.dumps({k: {"id": v["id"], "email": v["email"], "username": v["username"]} for k, v in st.items()}))
