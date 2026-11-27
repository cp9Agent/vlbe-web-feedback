# UI setup for iteration 52: TEST host live w/ family chat colour + TEST subscriber message; TEST gamers for deck filters. `cleanup` arg removes.
import json
import os
import sys
import time
import uuid

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui52.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731

if len(sys.argv) > 1 and sys.argv[1] == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("h", "s", "x", "y")]
    for sid in st.get("sids", []):
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(st["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
    db.live_alerts.delete_many({"stream_id": {"$in": st.get("sids", [])}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit()

if len(sys.argv) > 1 and sys.argv[1] == "heartbeat":
    st = json.load(open(STATE))
    for _ in range(int(sys.argv[2]) if len(sys.argv) > 2 else 40):
        requests.post(f"{BASE}/streams/{st['sids'][0]}/heartbeat", headers=H(st["h"]["token"]))
        time.sleep(8)
    sys.exit()


def reg(name):
    r = requests.post(f"{BASE}/auth/register", json={"email": f"test_ui52_{uuid.uuid4().hex[:8]}@example.com", "password": "test1234",
                                                     "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


st = {k: reg(f"TEST_UI52 {k.upper()}") for k in ("h", "s", "x", "y")}
db.users.update_one({"user_id": st["s"]["id"]}, {"$set": {"coins": 5000, "avatar": "https://i.pravatar.cc/100?img=5"}})
h = H(st["h"]["token"])
assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Owls", "family_emoji": "🦉", "chat_color": "#7CE3B5",
                                                         "emblem": {"type": "custom", "text": "TO", "bg": "#112233", "fg": "#ffffff", "shape": "hex"}}).status_code == 200
assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
assert requests.post(f"{BASE}/users/{st['h']['id']}/subscribe", headers=H(st["s"]["token"])).status_code == 200
r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_UI52 family perk live", "category": "Gaming"})
assert r.status_code == 200, r.text
sid = r.json()["stream_id"]
st["sids"] = [sid]
for k, t in (("s", "TEST_UI52 hello from a sub"), ("h", "TEST_UI52 host says hi")):
    assert requests.post(f"{BASE}/streams/{sid}/chat", headers=H(st[k]["token"]), json={"text": t}).status_code == 200
for k, body in (("x", {"games": ["Valorant"], "platforms": ["PC"], "styles": ["Competitive"], "bio": "TEST x"}),
                ("y", {"games": ["Fortnite"], "platforms": ["Switch"], "styles": ["Casual"], "bio": "TEST y"})):
    assert requests.put(f"{BASE}/gamer/me", headers=H(st[k]["token"]), json=body).status_code == 200
json.dump(st, open(STATE, "w"))
print(json.dumps({"sid": sid, "h": st["h"]["id"], "s": st["s"]["id"], "x": st["x"]["id"], "y": st["y"]["id"]}))
