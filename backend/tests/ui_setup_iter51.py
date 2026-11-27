# UI setup for iteration 51: TEST host w/ family + subscriber gifter (family leaderboard), TEST tribe maya isn't in. `cleanup` arg removes.
import json
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui51.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731

if len(sys.argv) > 1 and sys.argv[1] == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("h", "b", "g")]
    for sid in st.get("sids", []):
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
        db.streams.update_one({"stream_id": sid, "user_id": st["leo"]}, {"$pull": {"guests": {"user_id": st["maya"]}, "guest_invites": st["maya"]}})
    db.live_alerts.delete_many({"stream_id": {"$in": st.get("sids", [])}})
    db.streams.delete_many({"stream_id": {"$in": st.get("sids", [])}})
    db.tribe_members.delete_many({"tag": st["tag"]})
    db.tribe_messages.delete_many({"tag": {"$in": [st["tag"], "valorantqueens"]}, "text": {"$regex": "^TEST_UI51"}, "user_id": st["maya"]})
    db.tribes.delete_many({"tag": st["tag"]})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit()


def reg(name):
    r = requests.post(f"{BASE}/auth/register", json={"email": f"test_ui51_{uuid.uuid4().hex[:8]}@example.com", "password": "test1234",
                                                     "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


st = {k: reg(f"TEST_UI51 {k.upper()}") for k in ("h", "b", "g")}
st["maya"] = db.users.find_one({"email": "maya@buddystream.app"})["user_id"]
st["leo"] = db.users.find_one({"email": "leo@buddystream.app"})["user_id"]
for k in ("b", "g"):
    db.users.update_one({"user_id": st[k]["id"]}, {"$set": {"coins": 5000}})
h = H(st["h"]["token"])
assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Fam", "family_emoji": "🔥",
                                                         "emblem": {"type": "custom", "text": "TF", "bg": "#112233", "fg": "#ffffff", "shape": "hex"}}).status_code == 200
assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
assert requests.post(f"{BASE}/users/{st['h']['id']}/subscribe", headers=H(st["b"]["token"])).status_code == 200
sid = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_UI51 live"}).json()["stream_id"]
st["sids"] = [sid]
for k, gid in (("b", "diamond"), ("g", "rose")):
    assert requests.post(f"{BASE}/streams/{sid}/gift", headers=H(st[k]["token"]), json={"gift_id": gid}).status_code == 200
requests.post(f"{BASE}/streams/{sid}/end", headers=h)
st["tag"] = f"testui51_{uuid.uuid4().hex[:5]}"
assert requests.post(f"{BASE}/tribes", headers=H(st["g"]["token"]), json={"tag": st["tag"], "description": "TEST_ tribe"}).status_code == 200
json.dump(st, open(STATE, "w"))
print(json.dumps({k: (v["id"] if isinstance(v, dict) else v) for k, v in st.items()}))
