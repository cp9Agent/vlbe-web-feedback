# Iteration 75 UI seed/cleanup helper. Usage: python ui_seed_iter75.py setup|teardown
import json
import os
import sys
from datetime import datetime, timedelta

from pymongo import MongoClient

db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui_seed_iter75.json"

if sys.argv[1] == "setup":
    t = datetime.utcnow()
    maya = db.users.find_one({"email": "maya@buddystream.app"})["user_id"]
    leo = db.users.find_one({"email": "leo@buddystream.app"})["user_id"]
    oids = ["ord_testui75pp", "ord_testui75upi"]
    db.orders.insert_many([
        {"order_id": oids[0], "user_id": maya, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "paid", "provider": "paypal", "created_at": t},
        {"order_id": oids[1], "user_id": maya, "pack_id": "coins_550", "coins": 550, "usd": 4.99, "credited": True, "status": "refunded", "provider": "razorpay", "created_at": t - timedelta(hours=3)},
    ])
    lk = db.livekit_checks.insert_many([
        {"at": t - timedelta(days=1, minutes=20), "ready": False, "message": "TEST_ui75 down"},
        {"at": t - timedelta(days=1, minutes=10), "ready": False, "message": "TEST_ui75 down"},
        {"at": t - timedelta(days=1), "ready": True, "message": "TEST_ui75 ok"},
    ]).inserted_ids
    sid = "live_testui75"
    db.streams.insert_one({"stream_id": sid, "user_id": leo, "title": "TEST_ui75 live", "category": "Chat", "cover": None, "is_live": True,
                           "viewers": 0, "created_at": t, "last_heartbeat": t + timedelta(minutes=30), "paused": False})
    json.dump({"orders": oids, "lk": [str(i) for i in lk], "stream": sid}, open(STATE, "w"))
    print("seeded", sid)
else:
    from bson import ObjectId
    st = json.load(open(STATE))
    print("orders", db.orders.delete_many({"order_id": {"$in": st["orders"]}}).deleted_count)
    print("lk", db.livekit_checks.delete_many({"_id": {"$in": [ObjectId(i) for i in st["lk"]]}}).deleted_count)
    print("streams", db.streams.delete_many({"stream_id": st["stream"]}).deleted_count)
    for c in ("stream_viewers", "stream_chat"):
        db[c].delete_many({"stream_id": st["stream"]})
