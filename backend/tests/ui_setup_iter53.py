# UI setup for iteration 53: TEST host live (family emblem) + TEST silver subscriber (chat+gift), TEST tribe game night at +6min (s going),
# TEST video post for s + gamer cards for s and x. `cleanup` arg removes everything by ids.
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui53.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731

if len(sys.argv) > 1 and sys.argv[1] == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in ("h", "s", "x")]
    for sid in st.get("sids", []):
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(st["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
    db.posts.delete_many({"post_id": {"$in": st.get("posts", [])}})
    db.live_alerts.delete_many({"stream_id": {"$in": st.get("sids", [])}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    db.tribe_messages.delete_many({"tag": st["tag"]})
    db.tribe_events.delete_many({"tag": st["tag"]})
    db.tribes.delete_many({"tag": st["tag"]})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "ledger", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit()


def reg(name):
    email = f"test_ui53_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


st = {k: reg(f"TEST_UI53 {k.upper()}") for k in ("h", "s", "x")}
st["tag"] = f"testui53{uuid.uuid4().hex[:5]}"
db.users.update_many({"user_id": {"$in": [st[k]["id"] for k in ("h", "s", "x")]}}, {"$set": {"tutorial_done": True, "onboarded": True}})
db.users.update_one({"user_id": st["s"]["id"]}, {"$set": {"coins": 5000, "avatar": "https://i.pravatar.cc/100?img=5"}})
h, s = H(st["h"]["token"]), H(st["s"]["token"])
assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Owls", "family_emoji": "🦉", "chat_color": "#7CE3B5",
                                                         "emblem": {"type": "custom", "text": "TO", "bg": "#112233", "fg": "#ffffff", "shape": "hex"}}).status_code == 200
assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
assert requests.post(f"{BASE}/users/{st['h']['id']}/subscribe", headers=s).status_code == 200
db.subscriptions.update_one({"subscriber_id": st["s"]["id"], "streamer_id": st["h"]["id"]}, {"$set": {"since": NOW() - timedelta(days=100)}})
r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_UI53 tiers live", "category": "Gaming"})
assert r.status_code == 200, r.text
sid = r.json()["stream_id"]
st["sids"] = [sid]
assert requests.post(f"{BASE}/streams/{sid}/chat", headers=s, json={"text": "TEST_UI53 silver sub here"}).status_code == 200
assert requests.post(f"{BASE}/streams/{sid}/gift", headers=s, json={"gift_id": "fire"}).status_code == 200
# tribe + game night in 6 minutes
assert requests.post(f"{BASE}/tribes", headers=h, json={"tag": st["tag"], "description": "TEST_ ui53 tribe", "game": "Valorant"}).status_code == 200
assert requests.post(f"{BASE}/tribes/{st['tag']}/join", headers=s).status_code == 200
e = requests.post(f"{BASE}/tribes/{st['tag']}/events", headers=h, json={"title": "TEST_UI53 ranked night", "starts_at": (NOW() + timedelta(minutes=6)).isoformat()})
assert e.status_code == 200, e.text
st["eid"] = e.json()["event_id"]
assert requests.post(f"{BASE}/tribes/events/{st['eid']}/rsvp", headers=s).status_code == 200
# gamer cards + a video post for s
for k in ("s", "x"):
    assert requests.put(f"{BASE}/gamer/me", headers=H(st[k]["token"]), json={"games": ["TESTClipUI", "Valorant"], "platforms": ["PC"], "bio": f"TEST {k}"}).status_code == 200
pid = f"TEST_p_{uuid.uuid4().hex[:10]}"
db.posts.insert_one({"post_id": pid, "user_id": st["s"]["id"], "caption": "TEST_UI53 my best ace", "media_type": "video",
                     "image": "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4", "created_at": NOW(), "likes": []})
st["posts"] = [pid]
json.dump(st, open(STATE, "w"))
print(json.dumps({"sid": sid, "h": st["h"]["id"], "s": st["s"]["id"], "s_email": st["s"]["email"], "x": st["x"]["id"], "x_email": st["x"]["email"], "tag": st["tag"], "pid": pid}))
