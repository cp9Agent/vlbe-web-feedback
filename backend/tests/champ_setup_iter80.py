# Iteration 80: set up / tear down last-week Game Champ (ava) for testing. Usage: python champ_setup_iter80.py setup|check|teardown
import os
import sys
import json
from datetime import datetime, timedelta, timezone

import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + "/api"
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
STATE = "/tmp/champ_iter80.json"


def uid(n):
    return db.users.find_one({"email": f"{n}@buddystream.app"})["user_id"]


def wk_label(d):
    y, w, _ = d.isocalendar()
    return f"{y}-W{w:02d}"


d = datetime.now(timezone.utc)
ws = (d - timedelta(days=d.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
last = ws - timedelta(days=7)
wk = wk_label(last)
cmd = sys.argv[1]
if cmd == "setup":
    orig = db.game_champs.find_one({"week": wk}, {"_id": 0})
    ava, sam, maya, leo = uid("ava"), uid("sam"), uid("maya"), uid("leo")
    created = last + timedelta(days=3)
    db.posts.insert_one({"post_id": "post_TEST_champ80", "user_id": leo, "text": "TEST_game champ", "caption": "TEST_game champ", "image": None, "media": [], "likes": [], "comment_count": 2,
                         "created_at": created, "repost_of": None, "interactive": {"kind": "caption_this", "question": "TEST", "ends_at": created + timedelta(days=1), "game_votes": {maya: "cmt_TEST_ch1", leo: "cmt_TEST_ch1", "v3": "cmt_TEST_ch2"}, "solved": []}})
    db.comments.insert_many([{"comment_id": "cmt_TEST_ch1", "post_id": "post_TEST_champ80", "user_id": ava, "parent_id": None, "text": "TEST_entry", "created_at": created},
                             {"comment_id": "cmt_TEST_ch2", "post_id": "post_TEST_champ80", "user_id": sam, "parent_id": None, "text": "TEST_entry", "created_at": created}])
    db.game_champs.delete_one({"week": wk})
    if orig:
        orig["created_at"] = orig["created_at"].isoformat()
    json.dump({"orig": orig, "week": wk, "ava_prev": db.users.find_one({"user_id": ava}, {"_id": 0, "game_champ_week": 1, "game_champ_count": 1})}, open(STATE, "w"))
    print("setup done for", wk)
elif cmd == "check":
    t = requests.post(f"{API}/auth/login", json={"email": "maya@buddystream.app", "password": "demo1234"}).json()["token"]
    h = {"Authorization": f"Bearer {t}"}
    lb = requests.get(f"{API}/games/leaderboard", headers=h).json()
    print("champion:", json.dumps(lb.get("champion"))[:300])
    print("ava game_champ:", requests.get(f"{API}/users/{uid('ava')}", headers=h).json().get("game_champ"))
    print("sam game_champ:", requests.get(f"{API}/users/{uid('sam')}", headers=h).json().get("game_champ"))
    print("db:", db.game_champs.find_one({"week": wk}, {"_id": 0}), db.users.find_one({"user_id": uid("ava")}, {"_id": 0, "game_champ_week": 1, "game_champ_count": 1}))
elif cmd == "teardown":
    st = json.load(open(STATE))
    db.posts.delete_one({"post_id": "post_TEST_champ80"})
    db.comments.delete_many({"comment_id": {"$in": ["cmt_TEST_ch1", "cmt_TEST_ch2"]}})
    db.game_champs.delete_one({"week": st["week"]})
    if st["orig"]:
        o = st["orig"]
        o["created_at"] = datetime.fromisoformat(o["created_at"])
        db.game_champs.insert_one(o)
    prev = st["ava_prev"] or {}
    upd = {"$set": {k: prev[k] for k in prev}} if prev else {}
    unset = {k: "" for k in ("game_champ_week", "game_champ_count") if k not in prev}
    if unset:
        upd["$unset"] = unset
    db.users.update_one({"user_id": uid("ava")}, upd)
    print("teardown done")
