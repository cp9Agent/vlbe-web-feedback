# Iteration 11 UI prep: TEST_ user A following Maya + fresh viewer B. Usage: prep | cleanup <uid> [<uid>...] | restore
import os
import sys
import uuid
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
LEO_SID = "live_d31f2d824102"
MAYA = "user_0c8bc5e6bf38"


def reg(p):
    em = f"test_{p}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{p}"}).json()
    return em, r["user"]["user_id"], r["token"]


if sys.argv[1] == "prep":
    em, uid, tok = reg("ui11a")
    requests.post(f"{API}/users/{MAYA}/follow", headers={"Authorization": f"Bearer {tok}"})
    print(f"A={em},{uid}")
    em, uid, _ = reg("ui11b")
    print(f"B={em},{uid}")
elif sys.argv[1] == "restore":
    mdb.streams.update_one({"stream_id": LEO_SID}, {"$set": {"is_live": True, "subs_only_chat": False, "paused": False},
                                                   "$unset": {"last_heartbeat": "", "ended_reason": "", "ended_at": ""}})
    print("after:", mdb.streams.find_one({"stream_id": LEO_SID}, {"_id": 0, "is_live": 1, "subs_only_chat": 1}))
else:
    for uid in sys.argv[2:]:
        for f in mdb.follows.find({"$or": [{"follower_id": uid}, {"following_id": uid}]}, {"_id": 1}):
            mdb.follows.delete_one({"_id": f["_id"]})
        for c in mdb.stream_chat.find({"user_id": uid}, {"_id": 1}):
            mdb.stream_chat.delete_one({"_id": c["_id"]})
        mdb.users.delete_one({"user_id": uid})
    print("cleaned", sys.argv[2:])
