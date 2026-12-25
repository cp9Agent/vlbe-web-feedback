# UI prep for iteration 106 (Smart Live Quality): leo starts a TEST_ live for maya to watch. Usage: python ui_prep_iter106.py [golive|endlive <sid>|tokens|beat <sid>]
import json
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


def login(email, pw="demo1234"):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw})
    r.raise_for_status()
    return r.json()["token"]


if mode == "golive":
    tok = login("leo@buddystream.app")
    r = requests.post(f"{BASE}/streams", headers={"Authorization": f"Bearer {tok}"}, json={"title": "TEST_smart quality live"})
    print(r.status_code, r.json().get("stream_id"))
elif mode == "beat":
    db.streams.update_one({"stream_id": sys.argv[2]}, {"$set": {"last_heartbeat": datetime.now(timezone.utc)}})
    print("beat")
elif mode == "endlive":
    tok = login("leo@buddystream.app")
    print(requests.post(f"{BASE}/streams/{sys.argv[2]}/end", headers={"Authorization": f"Bearer {tok}"}).status_code)
elif mode == "tokens":
    pw = open("/tmp/ap.txt").read()
    json.dump({"admin": login("aremasin@gmail.com", pw), "maya": login("maya@buddystream.app")}, open("/tmp/tok106.json", "w"))
    print("tokens saved")
