# UI prep iteration 102: create one TEST_ text Glimpse for ava (prints id); `python ui_prep_iter102.py cleanup <gid>` soft-deletes it.
import os
import sys
from datetime import datetime, timezone
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
AVA = 'user_07e1ded2b641'
if len(sys.argv) > 2 and sys.argv[1] == 'cleanup':
    DB.glimpses.update_one({"glimpse_id": sys.argv[2]}, {"$set": {"deleted": True}})
    print("cleaned", sys.argv[2])
    sys.exit()
tok = requests.post(f"{API}/auth/login", json={"email": "ava@buddystream.app", "password": "demo1234"}, timeout=30).json()["token"]
r = requests.post(f"{API}/glimpses", json={"text": "TEST_UI gift glimpse", "bg": "gold"}, headers={"Authorization": f"Bearer {tok}"}, timeout=30)
print(r.status_code, r.json().get("glimpse_id"))
act = list(DB.glimpses.find({"user_id": AVA, "deleted": {"$ne": True}, "expires_at": {"$gt": datetime.now(timezone.utc)}}, {"_id": 0, "glimpse_id": 1, "text": 1, "gift_count": 1}))
print("active ava glimpses:", act)
