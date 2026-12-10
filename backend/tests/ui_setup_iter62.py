# UI test data for iteration 62 (Hidden Post Notice + review request, admin second-look, safety check-in sync). Usage: python ui_setup_iter62.py [setup|cleanup]
import json
import os
import sys
import uuid
from datetime import datetime, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui62.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True}
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"

if mode == "cleanup":
    st = json.load(open(STATE))
    ids = st["users"]
    db.reports.delete_many({"reporter_id": {"$in": ids}})
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": ids}}, {"sender_id": {"$in": ids}}]})
    db.posts.delete_many({"post_id": {"$in": st["posts"]}})
    db.moderation_events.delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", len(ids))
    sys.exit(0)

users = []


def reg(name):
    email = f"test_ui62_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    users.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


own, adm, fresh = reg("TEST_Own62ui"), reg("TEST_Adm62ui"), reg("TEST_Fresh62ui")
db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
db.users.update_one({"user_id": own["id"]}, {"$set": {"safety_checkin_seen": True}})
others = [reg(f"TEST_R62ui{i}") for i in range(5)]
pid = f"test62ui_{uuid.uuid4().hex[:8]}"
db.posts.insert_one({"post_id": pid, "user_id": own["id"], "caption": "TEST_ui62 hidden", "image": "https://picsum.photos/seed/v62/600/600", "media_type": "image",
                     "comment_count": 0, "like_count": 0, "created_at": datetime.now(timezone.utc)})
for u in others:
    assert requests.post(f"{BASE}/reports", headers=H(u["token"]), json={"kind": "post", "target_id": pid, "reason": "spam", "note": "TEST"}).status_code == 200
assert db.posts.find_one({"post_id": pid}).get("auto_hidden") is True
json.dump({"users": users, "posts": [pid], "own": own, "adm": adm, "fresh": fresh}, open(STATE, "w"))
print(json.dumps({"own": own["email"], "own_id": own["id"], "adm": adm["email"], "fresh": fresh["email"], "pid": pid}))
