# UI prep for iteration 26 (per-gift sounds + animations): TEST adult host live, maya as viewer with temp coins. Usage: prep | beat N | cleanup
import io
import json
import os
import sys
import time
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
STATE = "/tmp/iter26_ui.json"
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def H(t):
    return {"Authorization": f"Bearer {t}"}


def beat(st):
    requests.post(f"{BASE}/streams/{st['sid']}/frame", headers=H(st["host"]["token"]), files={"file": ("f.jpg", io.BytesIO(PNG), "image/jpeg")})


if sys.argv[1] == "prep":
    email = f"test_ghost_{uuid.uuid4().hex[:6]}@example.com"
    d = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_GiftHost", "birthdate": "1992-03-03"}).json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    st = {"host": {"email": email, "token": d["token"], "id": d["user"]["user_id"]}}
    maya = db.users.find_one({"email": "maya@buddystream.app"}, {"_id": 0, "user_id": 1, "coins": 1, "gifted_total": 1})
    st["maya"] = maya
    db.users.update_one({"user_id": maya["user_id"]}, {"$inc": {"coins": 120000}})
    r = requests.post(f"{BASE}/streams", headers=H(st["host"]["token"]), json={"title": "TEST iter26 gift sounds"})
    st["sid"] = r.json()["stream_id"]
    beat(st)
    json.dump(st, open(STATE, "w"), default=str)
    print(json.dumps({"sid": st["sid"], "host": email, "maya": maya}, default=str))
elif sys.argv[1] == "beat":
    st = json.load(open(STATE))
    for _ in range(int(sys.argv[2]) if len(sys.argv) > 2 else 60):
        beat(st)
        time.sleep(4)
else:
    st = json.load(open(STATE))
    m = st["maya"]
    print("end", requests.post(f"{BASE}/streams/{st['sid']}/end", headers=H(st["host"]["token"])).status_code)
    print("tx", db.transactions.delete_many({"user_id": m["user_id"], "stream_id": st["sid"]}).deleted_count)
    print("host del", requests.delete(f"{BASE}/me", headers=H(st["host"]["token"])).status_code)
    upd = {"coins": m.get("coins", 0)}
    if "gifted_total" in m:
        db.users.update_one({"user_id": m["user_id"]}, {"$set": {**upd, "gifted_total": m["gifted_total"]}})
    else:
        db.users.update_one({"user_id": m["user_id"]}, {"$set": upd, "$unset": {"gifted_total": ""}})
    print("maya now", db.users.find_one({"user_id": m["user_id"]}, {"_id": 0, "coins": 1, "gifted_total": 1}))
