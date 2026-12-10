# Inspect support-related DB state for sam/leo/maya vs admins (read-only)
import os
from pymongo import MongoClient

db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
aids = [a["user_id"] for a in db.users.find({"role": "admin"}, {"user_id": 1, "email": 1})]
print("admins", list(db.users.find({"role": "admin"}, {"_id": 0, "user_id": 1, "email": 1, "username": 1})))
for e in ["sam", "leo", "maya"]:
    u = db.users.find_one({"email": f"{e}@buddystream.app"}, {"_id": 0, "user_id": 1})
    print("==", e, u)
    for m in db.messages.find({"$or": [{"sender_id": u["user_id"], "recipient_id": {"$in": aids}}, {"recipient_id": u["user_id"], "sender_id": {"$in": aids}}]},
                              {"_id": 0, "message_id": 1, "sender_id": 1, "kind": 1, "text": 1, "created_at": 1, "rating": 1}).sort("created_at", -1).limit(6):
        print("  ", m["created_at"], "ADMIN" if m["sender_id"] in aids else "user", m.get("kind"), m.get("rating"), m["message_id"], m["text"][:50])
