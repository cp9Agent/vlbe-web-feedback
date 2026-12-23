# Iteration 78 UI prep: leo creates TEST_ poll/quiz/countdown posts + a comment; `cleanup` removes them (by id) and reverts XP
import json, os, re, sys
from datetime import datetime, timedelta, timezone
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = '/tmp/iter78_ui.json'
PW = re.search(r"all password:\s*(\S+)", open('/app/memory/test_credentials.md').read()).group(1)


def tok(e):
    return requests.post(f"{API}/auth/login", json={"email": e, "password": PW}).json()["token"]


def xp_snapshot():
    ids = [u["user_id"] for u in db.users.find({"email": {"$regex": "@buddystream\\.app$"}}, {"user_id": 1})]
    return {"xp": {u["user_id"]: int(u.get("vibe_xp", 0)) for u in db.users.find({"user_id": {"$in": ids}}, {"user_id": 1, "vibe_xp": 1})},
            "events": [str(e["_id"]) for e in db.xp_events.find({"user_id": {"$in": ids}}, {"_id": 1})]}


if sys.argv[1:] == ["cleanup"]:
    d = json.load(open(F))
    pids = d["pids"] + [p["post_id"] for p in db.posts.find({"$or": [{"caption": {"$regex": "^TEST_UI78"}}, {"interactive.question": {"$regex": "^TEST_UI78"}}]}, {"post_id": 1})]
    for pid in pids:
        db.comments.delete_many({"post_id": pid})
        db.posts.delete_one({"post_id": pid})
    from bson import ObjectId
    keep = {ObjectId(x) for x in d["snap"]["events"]}
    uids = list(d["snap"]["xp"])
    n = db.xp_events.delete_many({"user_id": {"$in": uids}, "_id": {"$nin": list(keep)}}).deleted_count
    for uid, v in d["snap"]["xp"].items():
        db.users.update_one({"user_id": uid}, {"$set": {"vibe_xp": v}} if v else {"$unset": {"vibe_xp": ""}})
    print("cleaned", len(pids), "posts,", n, "xp events")
    sys.exit()

snap = xp_snapshot()
leo = tok("leo@buddystream.app")
H = {"Authorization": f"Bearer {leo}"}
mk = lambda inter: requests.post(f"{API}/posts", json={"caption": "TEST_UI78", "interactive": inter}, headers=H).json()["post_id"]
poll = mk({"kind": "poll", "question": "TEST_ Best snack?", "options": ["Chips", "Fruit", "Candy"]})
quiz = mk({"kind": "quiz", "question": "TEST_ Capital of France?", "options": ["Rome", "Paris"], "answer": 1})
cd = mk({"kind": "countdown", "question": "TEST_ Launch party", "ends_at": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()})
c = requests.post(f"{API}/posts/{poll}/comments", json={"text": "TEST_ Chips all day"}, headers=H).json()["comment_id"]
json.dump({"poll": poll, "quiz": quiz, "cd": cd, "cid": c, "pids": [poll, quiz, cd], "snap": snap}, open(F, "w"))
print(json.dumps({"poll": poll, "quiz": quiz, "cd": cd, "cid": c}))
