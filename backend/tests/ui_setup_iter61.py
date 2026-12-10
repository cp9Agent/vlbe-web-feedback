# UI test data for iteration 61 (My reports, Safety center, Safety check-in, admin report stats/repeat/auto-hide). Usage: python ui_setup_iter61.py [setup|cleanup]
import json
import os
import sys
import uuid
from datetime import datetime, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui61.json"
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
    email = f"test_ui61_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    users.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


me, own, adm, fresh = reg("TEST_Me61ui"), reg("TEST_Own61ui"), reg("TEST_Adm61ui"), reg("TEST_Fresh61ui")
db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
others = [reg(f"TEST_R61ui{i}") for i in range(4)]
n = datetime.now(timezone.utc)
posts = []
for cap in ("TEST_ui61 hidden", "TEST_ui61 reviewed", "TEST_ui61 open"):
    pid = f"test61ui_{uuid.uuid4().hex[:8]}"
    db.posts.insert_one({"post_id": pid, "user_id": own["id"], "caption": cap, "image": "https://picsum.photos/seed/v61/600/600", "media_type": "image", "comment_count": 0, "like_count": 0, "created_at": n})
    posts.append(pid)
rep = lambda t, p, why="spam": requests.post(f"{BASE}/reports", headers=H(t), json={"kind": "post", "target_id": p, "reason": why, "note": "TEST"})  # noqa: E731
for u in [me] + others:
    assert rep(u["token"], posts[0], "harassment").status_code == 200
rep(me["token"], posts[1], "scam")
rep(me["token"], posts[2], "hate")
r1 = db.reports.find_one({"target_id": posts[1], "reporter_id": me["id"]})["id"]
assert requests.post(f"{BASE}/admin/reports/{r1}/remove", headers=H(adm["token"])).status_code == 200
json.dump({"users": users, "posts": posts, "me": me, "adm": adm, "fresh": fresh, "reviewed_rid": r1}, open(STATE, "w"))
print(json.dumps({"me": me["email"], "adm": adm["email"], "fresh": fresh["email"], "reviewed_rid": r1, "hidden_post": posts[0]}))
