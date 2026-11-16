# Iteration 10 UI prep: fresh TEST_ viewer (50 welcome coins) for subscribe-from-chat. Usage: prep | cleanup <uid> <subs_made> | restore
import os
import sys
import uuid
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
LEO_SID = "live_d31f2d824102"

if sys.argv[1] == "prep":
    em = f"test_ui10v_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": "TEST_ui10v"}).json()
    print(f"V={em},{r['user']['user_id']}")
elif sys.argv[1] == "restore":
    s = mdb.streams.find_one({"stream_id": LEO_SID}, {"_id": 0, "is_live": 1, "subs_only_chat": 1, "ended_reason": 1})
    print("before:", s)
    mdb.streams.update_one({"stream_id": LEO_SID}, {"$set": {"is_live": True, "subs_only_chat": False, "paused": False},
                                                   "$unset": {"last_heartbeat": "", "ended_reason": "", "ended_at": ""}})
    print("after:", mdb.streams.find_one({"stream_id": LEO_SID}, {"_id": 0, "is_live": 1, "subs_only_chat": 1}))
else:
    uid, n = sys.argv[2], int(sys.argv[3])
    leo_id = mdb.users.find_one({"email": "leo@buddystream.app"}, {"user_id": 1})["user_id"]
    for sub in mdb.subscriptions.find({"subscriber_id": uid}, {"_id": 1}):
        mdb.subscriptions.delete_one({"_id": sub["_id"]})
    for tx in mdb.transactions.find({"$or": [{"user_id": uid}, {"user_id": leo_id, "from": uid}]}, {"_id": 1}):
        mdb.transactions.delete_one({"_id": tx["_id"]})
    for c in mdb.stream_chat.find({"user_id": uid}, {"_id": 1}):
        mdb.stream_chat.delete_one({"_id": c["_id"]})
    mdb.users.delete_one({"user_id": uid})
    if n:
        mdb.users.update_one({"user_id": leo_id}, {"$inc": {"diamonds_earned": -20 * n, "diamonds_balance": -20 * n}})
    print("cleaned", mdb.users.find_one({"user_id": leo_id}, {"_id": 0, "diamonds_balance": 1}))
