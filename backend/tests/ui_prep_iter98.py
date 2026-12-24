# Iteration 98 UI prep for Glimpses: maya posts 2 text Glimpses; TEST_ medal user (gifter_badge). `cleanup` deletes by id + restores ava/maya state.
import json, os, sys, uuid
from datetime import datetime, timedelta, timezone
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = '/tmp/iter98_ui.json'


def login(e, p="demo1234"):
    return requests.post(f"{API}/auth/login", json={"email": e, "password": p}).json()


if sys.argv[1:] == ["cleanup"]:
    d = json.load(open(F))
    ava = d["ava"]
    gids = [g["glimpse_id"] for g in db.glimpses.find({"user_id": {"$in": [ava, d["maya"], d["uid"]]}, "created_at": {"$gte": datetime.fromisoformat(d["t0"])}}, {"glimpse_id": 1})]
    print("glimpses to delete:", len(gids))
    db.glimpses.delete_many({"glimpse_id": {"$in": gids}})
    db.glimpse_views.delete_many({"glimpse_id": {"$in": gids}})
    db.users.update_one({"user_id": ava}, {"$set": {"close_friends": d["ava_cf"], "glimpse_muted": d["ava_muted"]}})
    db.messages.delete_many({"sender_id": ava, "recipient_id": d["maya"], "created_at": {"$gte": datetime.fromisoformat(d["t0"])}, "text": {"$regex": "Replied to your Glimpse"}})
    db.reports.delete_many({"kind": "glimpse", "target_id": {"$in": gids}, "reporter_id": ava})
    db.blocks.delete_many({"blocker_id": ava, "blocked_id": d["maya"], "created_at": {"$gte": datetime.fromisoformat(d["t0"])}})
    db.follows.delete_many({"follower_id": ava, "following_id": d["maya"], "created_at": {"$gte": datetime.fromisoformat(d["t0"])}})
    db.files.delete_many({"owner_id": ava, "glimpse_id": {"$in": gids}})
    for c in ("xp_events", "user_sessions", "wallets", "notifications"):
        db[c].delete_many({"user_id": d["uid"]})
    db.users.delete_one({"user_id": d["uid"]})
    sys.exit(0)

t0 = datetime.now(timezone.utc)
a, m = login("ava@buddystream.app"), login("maya@buddystream.app")
ava, maya = a["user"]["user_id"], m["user"]["user_id"]
au = db.users.find_one({"user_id": ava}, {"_id": 0, "close_friends": 1, "glimpse_muted": 1})
mh = {"Authorization": f"Bearer {m['token']}"}
g1 = requests.post(f"{API}/glimpses", headers=mh, json={"text": "TEST_maya glimpse one", "bg": "sunset"}).json()["glimpse_id"]
g2 = requests.post(f"{API}/glimpses", headers=mh, json={"text": "TEST_maya glimpse two", "bg": "ocean"}).json()["glimpse_id"]
email = f"test_medal_{uuid.uuid4().hex[:6]}@example.com"
r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": "TEST_Medal", "birthdate": "1995-01-01"}).json()
uid = r["user"]["user_id"]
db.users.update_one({"user_id": uid}, {"$set": {"gifter_badge": {"rank": 1, "host_id": maya, "host_name": m["user"].get("username"), "until": t0 + timedelta(days=2)}}})
d = {"t0": t0.isoformat(), "ava": ava, "maya": maya, "uid": uid, "email": email, "g1": g1, "g2": g2,
     "ava_cf": au.get("close_friends") or [], "ava_muted": au.get("glimpse_muted") or [],
     "ava_follows_maya": bool(db.follows.find_one({"follower_id": ava, "following_id": maya}))}
json.dump(d, open(F, "w"))
print(json.dumps(d))
