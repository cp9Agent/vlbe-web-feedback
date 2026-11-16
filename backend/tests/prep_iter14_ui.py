# Iteration 14 UI prep: TEST_ user U follows Maya+Leo (to repost from feed). Usage: prep | cleanup <uid>... (also deletes U's reposts via API-equivalent decrement)
import os
import sys
import uuid

import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]

if sys.argv[1] == "prep":
    em = f"test_ui14_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": "TEST_ui14"}).json()
    h = {"Authorization": f"Bearer {r['token']}"}
    for e in ("maya@buddystream.app", "leo@buddystream.app"):
        requests.post(f"{API}/users/{mdb.users.find_one({'email': e})['user_id']}/follow", headers=h)
    print(f"U={em},{r['user']['user_id']},{r['token']}")
else:
    for uid in sys.argv[2:]:
        tok = None
        for p in mdb.posts.find({"user_id": uid}, {"_id": 0, "post_id": 1}):
            print("leftover post", p)
        mdb.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        mdb.files.delete_many({"owner_id": uid})
        mdb.posts.delete_many({"user_id": uid})
        mdb.users.delete_one({"user_id": uid})
    print("cleaned", sys.argv[2:])
