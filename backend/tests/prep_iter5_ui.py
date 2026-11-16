# Prep TEST_ user for UI tests (final warning modal + username edit). Usage: python prep_iter5_ui.py [cleanup <user_id>]
import os, sys, uuid, requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
db = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]

if len(sys.argv) > 2 and sys.argv[1] == "cleanup":
    print(db.users.delete_one({"user_id": sys.argv[2]}).deleted_count)
    sys.exit()
email = f"test_ui_{uuid.uuid4().hex[:6]}@example.com"
r = requests.post(f"{BASE_URL}/api/auth/register", json={"email": email, "password": "test1234", "name": "TEST_UI"})
u = r.json()["user"]
db.users.update_one({"user_id": u["user_id"]}, {"$set": {"pending_notice": "nudity_final_warning"}})
print(email, u["user_id"], u["username"])
maya = db.users.find_one({"username": "maya"}, {"_id": 0, "coins": 1, "user_id": 1})
print("maya", maya)
leo = db.users.find_one({"username": "leo"})
print("leo streams", list(db.streams.find({"user_id": leo["user_id"], "is_live": True}, {"_id": 0, "stream_id": 1, "title": 1})))
