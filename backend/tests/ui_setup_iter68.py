# UI test data for iteration 68 (linked logins, support inbox, digest, store purchases). Usage: python ui_setup_iter68.py [setup|cleanup]
import json
import os
import sys
import uuid
from datetime import datetime, timezone, timedelta

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui68.json"
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"

if mode == "cleanup":
    st = json.load(open(STATE))
    ids = st["users"]
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": ids}}, {"sender_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    db.orders.delete_many({"order_id": {"$in": st["orders"]}})
    db.coin_claims.delete_many({"txn": {"$in": st["claims"]}})
    db.ledger.delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", len(ids))
    sys.exit(0)

users = []


def reg(name):
    email = f"test_ui68_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    users.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


adm, usr = reg("TEST_Adm68ui"), reg("TEST_Usr68ui")
db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
db.users.update_one({"user_id": usr["id"]}, {"$set": {"apple_sub": f"TEST_sub_{uuid.uuid4().hex[:8]}"}})
t = datetime.now(timezone.utc)
db.messages.insert_one({"message_id": f"msg_TEST{uuid.uuid4().hex[:8]}", "conv_id": "x", "sender_id": adm["id"], "recipient_id": usr["id"],
                        "kind": "report_update", "text": "TEST_ui68 report update", "created_at": t - timedelta(minutes=5)})
r = requests.post(f"{BASE}/messages/{adm['id']}", headers={"Authorization": f"Bearer {usr['token']}"}, json={"text": "TEST_ui68 I need help"})
assert r.status_code == 200, r.text
txn = f"TESTui{uuid.uuid4().hex[:8]}"
claim = f"TESTuic{uuid.uuid4().hex[:8]}"
db.orders.insert_one({"order_id": f"rc_{txn}", "user_id": usr["id"], "pack_id": "coins_550", "coins": 550, "usd": 4.99, "status": "paid",
                      "credited": True, "provider": "google play", "created_at": t})
db.coin_claims.insert_one({"txn": claim, "user_id": usr["id"], "product_id": "coins_100", "purchase_date": "", "status": "open", "created_at": t})
json.dump({"users": users, "orders": [f"rc_{txn}", f"rc_{claim}"], "claims": [claim], "adm": adm, "usr": usr, "claim": claim, "txn": txn}, open(STATE, "w"))
print(json.dumps({"adm": adm["email"], "adm_id": adm["id"], "usr": usr["email"], "usr_id": usr["id"], "claim": claim, "txn": txn}))
