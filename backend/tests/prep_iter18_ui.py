# UI prep for iteration 18: creates TEST host (adult) + TEST no-birthday user. Usage: prep | cleanup <token...>
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"


def reg(tag, bd="1993-04-04"):
    email = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    d = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{tag}", "birthdate": bd}).json()
    requests.patch(f"{BASE}/me", headers={"Authorization": f"Bearer {d['token']}"}, json={"tutorial": "done"})
    return email, d["token"], d["user"]["user_id"]


if sys.argv[1] == "prep":
    h = reg("uihost")
    g = reg("uigate")
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    db.users.update_one({"user_id": g[2]}, {"$unset": {"birthdate": ""}})
    print("HOST", *h)
    print("GATE", *g)
else:
    for t in sys.argv[2:]:
        print(requests.delete(f"{BASE}/me", headers={"Authorization": f"Bearer {t}"}).status_code)
