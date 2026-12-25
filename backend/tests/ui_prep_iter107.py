# UI prep for iteration 107 (live camera lens/mirror): maya starts a TEST_ live. Usage: python ui_prep_iter107.py [golive|endlive <sid>|beat <sid>|token|status <sid>]
import os
import sys
from datetime import datetime, timezone

import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv("/app/frontend/.env")
load_dotenv("/app/backend/.env")
BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
mode = sys.argv[1] if len(sys.argv) > 1 else "golive"


def login(email="maya@buddystream.app", pw="demo1234"):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw})
    r.raise_for_status()
    return r.json()["token"]


if mode == "golive":
    tok = login()
    r = requests.post(f"{BASE}/streams", headers={"Authorization": f"Bearer {tok}"}, json={"title": "TEST_camera lens live"})
    print(r.status_code, r.json().get("stream_id"), r.text[:200] if r.status_code != 200 else "")
elif mode == "token":
    print(login())
elif mode == "beat":
    db.streams.update_one({"stream_id": sys.argv[2]}, {"$set": {"last_heartbeat": datetime.now(timezone.utc)}})
    print("beat")
elif mode == "status":
    s = db.streams.find_one({"stream_id": sys.argv[2]}, {"_id": 0, "status": 1, "title": 1, "host_id": 1})
    print(s)
elif mode == "endlive":
    tok = login()
    print(requests.post(f"{BASE}/streams/{sys.argv[2]}/end", headers={"Authorization": f"Bearer {tok}"}).status_code)
