# Iteration 6 UI prep: create TEST_ streamer + 20000-diamond payout so admin wallet card has an entry. Usage: prep | cleanup <user_id>
import os
import sys
import uuid
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]

if sys.argv[1] == "prep":
    r = requests.post(f"{API}/auth/register", json={"email": f"test_ui6_{uuid.uuid4().hex[:6]}@example.com", "password": "test1234", "name": "TEST_ui6"}).json()
    uid = r["user"]["user_id"]
    mdb.users.update_one({"user_id": uid}, {"$set": {"diamonds_balance": 20000}})
    p = requests.post(f"{API}/wallet/payout", headers={"Authorization": f"Bearer {r['token']}"}, json={"diamonds": 20000, "destination": "$test"}).json()
    print(uid, p)
else:
    uid = sys.argv[2]
    for p in mdb.payouts.find({"user_id": uid}):
        mdb.admin_ledger.delete_one({"payout_id": p["payout_id"]})
    mdb.payouts.delete_many({"user_id": uid})
    mdb.transactions.delete_many({"user_id": uid})
    mdb.users.delete_one({"user_id": uid})
    mdb.admin_wallet.update_one({"_id": "platform"}, {"$set": {"balance_usd": 0, "lifetime_usd": 0}})
    print("cleaned", uid)
