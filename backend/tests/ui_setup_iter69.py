# UI test data for iteration 69 (web wallet pay methods). Usage: python ui_setup_iter69.py [setup|cleanup]
import json
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui69.json"
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"

if mode == "cleanup":
    st = json.load(open(STATE))
    r = requests.delete(f"{BASE}/me", headers={"Authorization": f"Bearer {st['token']}"})
    print("cleanup", r.status_code, r.text)
    sys.exit(0)

email = f"test_ui69_{uuid.uuid4().hex[:8]}@example.com"
r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_Ui69", "birthdate": "1990-01-01", "language": "English (US)"})
assert r.status_code == 200, r.text
d = r.json()
db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
json.dump({"email": email, "token": d["token"], "id": d["user"]["user_id"]}, open(STATE, "w"))
print(json.dumps({"email": email, "id": d["user"]["user_id"]}))
