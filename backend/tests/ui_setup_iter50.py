# UI setup for iteration 50: TEST users for gamer match / language gate. Run with `cleanup` arg to remove them.
import json
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui50.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731

if len(sys.argv) > 1 and sys.argv[1] == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("a", "b", "c")]
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    db.tribes.delete_many({"owner_id": {"$in": ids}})
    db.posts.delete_many({"user_id": {"$in": ids}})
    for col in ("user_sessions", "notifications", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit()


def reg(name, language):
    email = f"test_ui50_{uuid.uuid4().hex[:6]}@example.com"
    body = {"email": email, "password": "test1234", "name": name, "birthdate": "1992-02-02"}
    if language:
        body["language"] = language
    d = requests.post(f"{BASE}/auth/register", json=body).json()
    return {"email": email, "id": d["user"]["user_id"], "token": d["token"], "username": d["user"]["username"]}


st = {"a": reg("TEST_UI50 Alpha", "English (US)"), "b": reg("TEST_UI50 Bravo", "English (US)"), "c": reg("TEST_UI50 Gate", None)}
requests.put(f"{BASE}/gamer/me", headers=H(st["b"]["token"]), json={"games": ["Valorant"], "platforms": ["PC"], "styles": ["Chill"], "bio": "TEST_ duo partner"})
requests.post(f"{BASE}/gamer/swipe", headers=H(st["b"]["token"]), json={"user_id": st["a"]["id"], "like": True})
# b won't be swipeable for a until a has a card; the swipe above fails (a has no card) -> store like directly
db.gamer_swipes.update_one({"from_id": st["b"]["id"], "to_id": st["a"]["id"]}, {"$set": {"like": True}}, upsert=True)
p = requests.post(f"{BASE}/posts", headers=H(st["b"]["token"]), json={"caption": "Hola amigos, vamos a jugar Valorant esta noche"})
st["post"] = {"id": (p.json() or {}).get("post_id", ""), "status": p.status_code}
json.dump(st, open(STATE, "w"))
print(json.dumps({k: {kk: vv for kk, vv in v.items() if kk != "token"} for k, v in st.items()}))
