# UI test data for iteration 56 (trophy shelf, clip reply, silver gift). Usage: python ui_setup_iter56.py [setup|cleanup]
import json
import os
import subprocess
import sys
import uuid
from datetime import datetime, timezone

import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
STATE = "/tmp/ui56.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731
KEYS = ("m", "x", "g", "h")
mode = sys.argv[1] if len(sys.argv) > 1 else "setup"


def reg(name):
    email = f"test_ui56_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


if mode == "cleanup":
    st = json.load(open(STATE))
    ids = [st[k]["id"] for k in KEYS]
    db.posts.delete_many({"user_id": {"$in": ids}})
    db.files.delete_many({"owner_id": {"$in": ids}})
    db.gamer_profiles.delete_many({"user_id": {"$in": ids}})
    db.gamer_swipes.delete_many({"$or": [{"from_id": {"$in": ids}}, {"to_id": {"$in": ids}}]})
    db.messages.delete_many({"$or": [{"sender_id": {"$in": ids}}, {"recipient_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    db.tribe_members.delete_many({"user_id": {"$in": ids}})
    for t in (st["tag"], st["tag2"]):
        db.tribe_trophies.delete_many({"tag": t})
        db.tribe_messages.delete_many({"tag": t})
        db.tribes.delete_many({"tag": t})
    db.subscriptions.delete_many({"$or": [{"subscriber_id": {"$in": ids}}, {"streamer_id": {"$in": ids}}]})
    for col in ("user_sessions", "notifications", "transactions", "live_alerts", "wallets"):
        db[col].delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})
    print("cleaned", ids)
    sys.exit()

st = {k: reg(f"TEST_UI56{k}") for k in KEYS}
u = uuid.uuid4().hex[:5]
st["tag"], st["tag2"] = f"testui56_{u}", f"testui56e_{u}"
import imageio_ffmpeg  # noqa: E402
subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10", "-t", "2",
                "-pix_fmt", "yuv420p", "/tmp/ui56.mp4"], check=True, timeout=60)
posts = {}
for k in ("m", "x"):
    with open("/tmp/ui56.mp4", "rb") as f:
        p = requests.post(f"{BASE}/upload", headers=H(st[k]["token"]), files={"file": ("clip.mp4", f, "video/mp4")}).json()["path"]
    posts[k] = requests.post(f"{BASE}/posts", headers=H(st[k]["token"]), json={"image": p, "caption": f"TEST_UI56 {k} clip", "media_type": "video"}).json()["post_id"]
for k in ("m", "x", "g"):
    assert requests.put(f"{BASE}/gamer/me", headers=H(st[k]["token"]), json={"games": ["TESTClip56"], "platforms": ["PC"], "bio": f"TEST {k}"}).status_code == 200
for k in ("m", "x"):
    assert requests.put(f"{BASE}/gamer/me/clip", headers=H(st[k]["token"]), json={"post_id": posts[k]}).status_code == 200
for t in (st["tag"], st["tag2"]):
    assert requests.post(f"{BASE}/tribes", headers=H(st["g"]["token"]), json={"tag": t, "description": "TEST_ ui56 tribe", "game": "Valorant"}).status_code == 200
    assert requests.post(f"{BASE}/tribes/{t}/join", headers=H(st["x"]["token"])).status_code == 200
for w, rk in (("2026-10-26", 2), ("2026-10-19", 1), ("2026-10-12", 3)):
    db.tribe_trophies.insert_one({"week": w, "tag": st["tag"], "rank": rk, "score": 9, "active_members": 3, "game_nights": 1, "created_at": NOW()})
for a, b in (("m", "x"), ("x", "m")):
    assert requests.post(f"{BASE}/gamer/swipe", headers=H(st[a]["token"]), json={"user_id": st[b]["id"], "like": True}).status_code == 200
r = requests.post(f"{BASE}/gamer/clip-react", headers=H(st["m"]["token"]), json={"user_id": st["x"]["id"], "emoji": "🔥"})
assert r.status_code == 200, r.text
st["react_id"] = r.json()["message_id"]
hh = H(st["h"]["token"])
assert requests.put(f"{BASE}/me/family", headers=hh, json={"family_name": "TEST UI56", "family_emoji": "🦁", "gold_gift": "diamond", "silver_gift": "fire"}).status_code == 200
assert requests.put(f"{BASE}/me/subscription", headers=hh, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
json.dump(st, open(STATE, "w"))
print(json.dumps({k: (st[k]["email"], st[k]["id"]) for k in KEYS}), st["tag"], st["tag2"], st["react_id"])
