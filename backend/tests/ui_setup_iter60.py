# UI test data for iteration 60 (report sheet on post/comment/DM/profile/live chat + admin Reports tab). Usage: python ui_setup_iter60.py [setup|heartbeat N|cleanup]
import json
import os
import sys
import time
import uuid
from datetime import datetime, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui60.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True}


def reg(name):
    email = f"test_ui60_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email, "username": d["user"].get("username")}


if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("r", "o", "adm")]
    sids = [x["stream_id"] for x in db.streams.find({"user_id": {"$in": ids}}, {"stream_id": 1})]
    db.stream_chat.delete_many({"stream_id": {"$in": sids}})
    db.stream_viewers.delete_many({"stream_id": {"$in": sids}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.posts.delete_many({"post_id": st["post"]})
    db.comments.delete_many({"comment_id": st["comment"]})
    db.messages.delete_many({"message_id": st["msg"]})
    db.reports.delete_many({"reporter_id": {"$in": ids}})
    db.moderation_events.delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit(0)

if mode == "heartbeat":
    st = json.load(open(STATE))
    end = time.time() + int(sys.argv[2] if len(sys.argv) > 2 else 240)
    while time.time() < end:
        requests.post(f"{BASE}/streams/{st['sid']}/heartbeat", headers=H(st["o"]["token"]))
        db.streams.update_one({"stream_id": st["sid"]}, {"$set": {"is_live": True, "paused": False, "last_heartbeat": datetime.now(timezone.utc)}})
        time.sleep(10)
    sys.exit(0)

r, o, adm = reg("TEST_Rep60"), reg("TEST_Own60"), reg("TEST_Adm60")
db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
n = datetime.now(timezone.utc)
u = uuid.uuid4().hex[:6]
post, comment, msg, chat = f"test60ui_post_{u}", f"test60ui_cmt_{u}", f"test60ui_msg_{u}", f"test60ui_chat_{u}"
db.posts.insert_one({"post_id": post, "user_id": o["id"], "caption": "TEST_ui60 post", "image": "https://picsum.photos/seed/vybe60/600/600", "media_type": "image", "comment_count": 1, "like_count": 0, "created_at": n})
db.comments.insert_one({"comment_id": comment, "post_id": post, "user_id": o["id"], "text": "TEST_ui60 comment", "created_at": n})
db.messages.insert_one({"message_id": msg, "conv_id": "_".join(sorted([r["id"], o["id"]])), "sender_id": o["id"], "recipient_id": r["id"], "text": "TEST_ui60 dm", "created_at": n})
s = requests.post(f"{BASE}/streams", headers=H(o["token"]), json={"title": "TEST ui60 live", "category": "Just Chatting"})
assert s.status_code == 200, s.text
sid = s.json()["stream_id"]
db.stream_chat.insert_one({"id": chat, "stream_id": sid, "user_id": o["id"], "name": o["username"] or "TEST_Own60", "text": "TEST_ui60 chat", "created_at": n})
json.dump({"r": r, "o": o, "adm": adm, "post": post, "comment": comment, "msg": msg, "chat": chat, "sid": sid}, open(STATE, "w"))
print(json.dumps({"r": r["email"], "o_id": o["id"], "o_user": o["username"], "adm": adm["email"], "post": post, "comment": comment, "msg": msg, "chat": chat, "sid": sid}))
