# UI test data for iteration 71 (support stats + slash shortcuts). Usage: python ui_setup_iter71.py [setup|cleanup]
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui71.json"
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"

if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st["id"]]
    print("msgs", db.messages.delete_many({"$or": [{"sender_id": {"$in": ids}}, {"recipient_id": {"$in": ids}}]}).deleted_count)
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    print("users", db.users.delete_many({"user_id": {"$in": ids}}).deleted_count)
    sys.exit(0)

adm = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": os.environ["ADMIN_PASSWORD"]}).json()["user"]["user_id"]
email = f"test_ui71_{uuid.uuid4().hex[:8]}@example.com"
r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_Ui71", "birthdate": "1990-01-01", "language": "English (US)"})
assert r.status_code == 200, r.text
d = r.json()
uid = d["user"]["user_id"]
db.users.update_one({"user_id": uid}, {"$set": DONE})
m = requests.post(f"{BASE}/messages/{adm}", headers={"Authorization": f"Bearer {d['token']}"}, json={"text": "TEST_ui71 where are my coins?"})
print("msg", m.status_code, m.text[:100])
if m.status_code != 200:  # ghost admin is invisible to new users; insert the support message directly
    db.messages.insert_one({"message_id": f"msg_test71_{uuid.uuid4().hex[:8]}", "conv_id": "_".join(sorted([uid, adm])), "sender_id": uid, "recipient_id": adm,
                            "text": "TEST_ui71 where are my coins?", "created_at": datetime.now(timezone.utc)})
db.messages.update_one({"sender_id": uid, "recipient_id": adm}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(minutes=20)}})
json.dump({"email": email, "token": d["token"], "id": uid, "admin": adm}, open(STATE, "w"))
print(json.dumps({"email": email, "id": uid, "admin": adm}))
