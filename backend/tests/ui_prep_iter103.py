# UI prep/cleanup for iteration 103 (private account, glimpse thank-you, live grid). Usage: python ui_prep_iter103.py [state|glimpse|guest <sid>|cleanup]
import json
import os
import sys

import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui103.json"
mode = sys.argv[1] if len(sys.argv) > 1 else "state"


def login(email):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": "demo1234"})
    r.raise_for_status()
    return r.json()["token"], r.json()["user"]["user_id"]


ids = {n: db.users.find_one({"email": f"{n}@buddystream.app"}, {"user_id": 1})["user_id"] for n in ["maya", "sam", "ava", "leo"]}
st = json.load(open(STATE)) if os.path.exists(STATE) else {}

if mode == "state":
    m = db.users.find_one({"user_id": ids["maya"]}, {"_id": 0, "is_private": 1, "coins": 1})
    print("ids", ids, "maya", m)
    print("sam follows maya", bool(db.follows.find_one({"follower_id": ids["sam"], "following_id": ids["maya"]})))
    print("maya glimpses", [g["glimpse_id"] for g in db.glimpses.find({"user_id": ids["maya"]}, {"glimpse_id": 1}).sort("created_at", -1).limit(3)])
    s = db.streams.find_one({"user_id": ids["maya"], "is_live": True}, {"_id": 0, "stream_id": 1, "guests": 1, "grid": 1})
    print("maya live", s)
    print("ava coins", db.users.find_one({"user_id": ids["ava"]}, {"coins": 1}).get("coins"))
elif mode == "glimpse":  # ava gifts the cheapest gift on maya's newest active glimpse
    tok, _ = login("ava@buddystream.app")
    gid = sys.argv[2]
    gifts = requests.get(f"{BASE}/gifts", headers={"Authorization": f"Bearer {tok}"}).json()
    gifts = gifts if isinstance(gifts, list) else gifts.get("gifts", [])
    cheap = sorted(gifts, key=lambda g: g.get("coins", 9e9))[0]
    r = requests.post(f"{BASE}/glimpses/{gid}/gift", headers={"Authorization": f"Bearer {tok}"}, json={"gift_id": cheap["id"]})
    print("gift", cheap["id"], cheap.get("coins"), r.status_code, r.text[:200])
elif mode == "guest":
    sid = sys.argv[2]
    s = db.streams.find_one({"stream_id": sid}, {"_id": 0, "guests": 1, "grid": 1})
    st["guest_sid"], st["prev_guests"], st["prev_grid"] = sid, s.get("guests"), s.get("grid")
    json.dump(st, open(STATE, "w"))
    db.streams.update_one({"stream_id": sid}, {"$set": {"guests": [{"user_id": ids["leo"], "muted": False, "audio_only": False}]}})
    print("guest set on", sid)
elif mode == "unfollow":  # sam originally follows maya; remove it so the private lock is visible (cleanup restores it)
    st["sam_followed"] = bool(db.follows.find_one({"follower_id": ids["sam"], "following_id": ids["maya"]}))
    json.dump(st, open(STATE, "w"))
    print("deleted", db.follows.delete_one({"follower_id": ids["sam"], "following_id": ids["maya"]}).deleted_count)
elif mode == "cleanup":
    if st.get("sam_followed") and not db.follows.find_one({"follower_id": ids["sam"], "following_id": ids["maya"]}):
        from datetime import datetime, timezone
        db.follows.insert_one({"follower_id": ids["sam"], "following_id": ids["maya"], "created_at": datetime.now(timezone.utc)})
        print("sam follow restored")
    if st.get("guest_sid"):
        upd = {"guests": st.get("prev_guests") or []}
        db.streams.update_one({"stream_id": st["guest_sid"]}, {"$set": upd})
        print("guests restored", st["guest_sid"], upd)
    db.users.update_one({"user_id": ids["maya"]}, {"$set": {"is_private": False}})
    db.follow_requests.delete_many({"from_id": ids["sam"], "to_id": ids["maya"]})
    print("maya public; sam request cleared")
elif mode == "golive":  # maya starts a TEST_ live (end it with: endlive <sid>)
    tok, _ = login("maya@buddystream.app")
    r = requests.post(f"{BASE}/streams", headers={"Authorization": f"Bearer {tok}"}, json={"title": "TEST_grid live"})
    print(r.status_code, r.json().get("stream_id"))
elif mode == "endlive":
    tok, _ = login("maya@buddystream.app")
    print(requests.post(f"{BASE}/streams/{sys.argv[2]}/end", headers={"Authorization": f"Bearer {tok}"}).status_code)
