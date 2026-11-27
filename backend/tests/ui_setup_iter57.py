# UI test data for iteration 57 (shared colour schemes). Usage: python ui_setup_iter57.py [setup|cleanup]
import json
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui57.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"


def reg(name):
    email = f"test_ui57_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("s", "f")]
    db.follows.delete_many({"$or": [{"follower_id": {"$in": ids}}, {"following_id": {"$in": ids}}]})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit(0)

st = {"s": reg("TEST_Streamer57"), "f": reg("TEST_Fan57")}
for k in ("s", "f"):
    db.users.update_one({"user_id": st[k]["id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
r = requests.put(f"{BASE}/me/scheme", headers=H(st["s"]["token"]), json={"label": "TEST Sunset", "colors": ["#FF6B35", "#F7C59F", "#2EC4B6", "#E71D36", "#011627"]})
assert r.status_code == 200, r.text
json.dump(st, open(STATE, "w"))
print(json.dumps({k: {"id": v["id"], "email": v["email"]} for k, v in st.items()}))
