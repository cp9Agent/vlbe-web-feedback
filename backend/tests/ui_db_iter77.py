# Iteration 77 UI helper: shift/read a TEST stream's last_heartbeat. Usage: python ui_db_iter77.py <sid> [secs_ago|get]
import json
import os
import sys
from datetime import datetime, timedelta, timezone

from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/backend/.env')
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
sid, op = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "get")
if op != "get":
    db.streams.update_one({"stream_id": sid, "title": {"$regex": "^TEST_"}}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=int(op))}})
s = db.streams.find_one({"stream_id": sid}, {"_id": 0, "is_live": 1, "gift_total": 1, "last_heartbeat": 1, "paused": 1})
print(json.dumps(s, default=str))
