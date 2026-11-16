# Iteration 9 UI prep: TEST_ user N (pending final-warning notice, expired ban), A calls C (accepted call). Usage: prep | cleanup <uids...>
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]

if sys.argv[1] == "prep":
    out = {}
    for k in ("n", "a", "c"):
        em = f"test_ui9{k}_{uuid.uuid4().hex[:6]}@example.com"
        r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_ui9{k}"}).json()
        out[k] = {"email": em, "id": r["user"]["user_id"], "h": {"Authorization": f"Bearer {r['token']}"}}
    mdb.users.update_one({"user_id": out["n"]["id"]}, {"$set": {"pending_notice": "nudity_final_warning", "nudity_strikes": 1,
                                                              "banned_until": datetime.now(timezone.utc) - timedelta(minutes=5)}})
    a, c = out["a"], out["c"]
    requests.post(f"{API}/users/{c['id']}/follow", headers=a["h"])
    call = requests.post(f"{API}/calls", headers=a["h"], json={"callee_id": c["id"], "video": True}).json()
    r = requests.post(f"{API}/calls/{call['call_id']}/accept", headers=c["h"])
    print(" ".join(f"{k.upper()}={v['email']},{v['id']}" for k, v in out.items()), f"CALL={call['call_id']} accept={r.status_code}")
else:
    for uid in sys.argv[2:]:
        mdb.calls.delete_many({"$or": [{"caller_id": uid}, {"callee_id": uid}]})
        mdb.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        mdb.perms.delete_many({"$or": [{"owner_id": uid}, {"other_id": uid}]})
        mdb.users.delete_one({"user_id": uid})
    print("cleaned")
