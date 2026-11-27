# UI test data for iteration 55 (tribe badges, clip reactions, gold gift). Usage: python ui_setup_iter55.py [setup|live|cleanup]
import json
import os
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui55.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731
KEYS = ("m", "x", "g", "h", "s")
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"


def reg(name):
    email = f"test_ui55_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in KEYS]
    for sid in st.get("sids", []):
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(st["h"]["token"]))
        for col in ("stream_gifts", "stream_viewers", "stream_chat"):
            db[col].delete_many({"stream_id": sid})
    db.posts.delete_many({"user_id": {"$in": ids}})
    db.files.delete_many({"owner_id": {"$in": ids}})
    db.live_alerts.delete_many({"stream_id": {"$in": st.get("sids", [])}})
    db.streams.delete_many({"user_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.messages.delete_many({"$or": [{"sender_id": {"$in": ids}}, {"recipient_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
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

if mode == "live":
    st = json.load(open(STATE))
    db.subscriptions.update_one({"subscriber_id": st["s"]["id"], "streamer_id": st["h"]["id"]},
                                {"$set": {"since": NOW() - timedelta(days=190)}, "$unset": {"celebrated_tier": "", "gold_gift_sent": ""}})
    db.users.update_one({"user_id": st["h"]["id"]}, {"$set": {"coins": 10000}})
    r = requests.post(f"{BASE}/streams", headers=H(st["h"]["token"]), json={"title": "TEST_ ui55 live", "category": "Gaming"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    st.setdefault("sids", []).append(sid)
    assert requests.get(f"{BASE}/streams/{sid}?join=true", headers=H(st["s"]["token"])).status_code == 200
    tg = db.stream_chat.find_one({"stream_id": sid, "kind": "thank_gift"}, {"_id": 0, "id": 1})
    st["sid"], st["thank_id"] = sid, (tg or {}).get("id")
    json.dump(st, open(STATE, "w"))
    print(json.dumps({"sid": sid, "thank_id": st["thank_id"]}))
    sys.exit()

st = {k: reg(f"TEST_UI55{k}") for k in KEYS}
st["tag"] = f"testui55_{uuid.uuid4().hex[:5]}"
import imageio_ffmpeg  # noqa: E402
subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10", "-t", "2",
                "-pix_fmt", "yuv420p", "/tmp/ui55.mp4"], check=True, timeout=60)
with open("/tmp/ui55.mp4", "rb") as f:
    p = requests.post(f"{BASE}/upload", headers=H(st["x"]["token"]), files={"file": ("clip.mp4", f, "video/mp4")}).json()["path"]
post = requests.post(f"{BASE}/posts", headers=H(st["x"]["token"]), json={"image": p, "caption": "TEST_UI55 headshot", "media_type": "video"}).json()
for k in ("m", "x", "g"):
    assert requests.put(f"{BASE}/gamer/me", headers=H(st[k]["token"]), json={"games": ["TESTClip55"], "platforms": ["PC"], "bio": f"TEST {k}"}).status_code == 200
assert requests.put(f"{BASE}/gamer/me/clip", headers=H(st["x"]["token"]), json={"post_id": post["post_id"]}).status_code == 200
assert requests.post(f"{BASE}/tribes", headers=H(st["g"]["token"]), json={"tag": st["tag"], "description": "TEST_ ui55 tribe", "game": "Valorant"}).status_code == 200
assert requests.post(f"{BASE}/tribes/{st['tag']}/join", headers=H(st["x"]["token"])).status_code == 200
assert requests.post(f"{BASE}/tribes/{st['tag']}/messages", headers=H(st["x"]["token"]), json={"text": "TEST gg"}).status_code == 200
requests.post(f"{BASE}/tribes/{st['tag']}/events", headers=H(st["g"]["token"]), json={"title": "TEST_ ui55 night", "starts_at": (NOW() + timedelta(days=2)).isoformat()})
assert requests.post(f"{BASE}/gamer/swipe", headers=H(st["m"]["token"]), json={"user_id": st["x"]["id"], "like": True}).status_code == 200
assert requests.post(f"{BASE}/gamer/swipe", headers=H(st["x"]["token"]), json={"user_id": st["m"]["id"], "like": True}).status_code == 200
# host + gold subscriber
hh = H(st["h"]["token"])
assert requests.put(f"{BASE}/me/family", headers=hh, json={"family_name": "TEST UI55", "family_emoji": "🦁", "gold_gift": "star"}).status_code == 200
assert requests.put(f"{BASE}/me/subscription", headers=hh, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
db.users.update_one({"user_id": st["s"]["id"]}, {"$set": {"coins": 5000}})
assert requests.post(f"{BASE}/users/{st['h']['id']}/subscribe", headers=H(st["s"]["token"])).status_code == 200
json.dump(st, open(STATE, "w"))
subprocess.run(["sudo", "supervisorctl", "restart", "backend"], check=True)
time.sleep(6)
print(json.dumps({k: (st[k]["email"], st[k]["id"]) for k in KEYS}), st["tag"])
