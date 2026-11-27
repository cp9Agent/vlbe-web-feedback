# UI setup for iteration 54: TEST host live + TEST sub s (since 95d, not yet celebrated), viewer x with gamer card + real uploaded mp4 (thumb),
# gamer g (deck card w/ pinned real video clip), gamer m (matched with x, pinned clip), TEST tribe boosted to top of leaderboard. `cleanup` removes by ids.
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
STATE = "/tmp/ui54.json"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
NOW = lambda: datetime.now(timezone.utc)  # noqa: E731
KEYS = ("h", "s", "x", "g", "m")

if len(sys.argv) > 1 and sys.argv[1] == "cleanup":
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
    email = f"test_ui54_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def video_post(k, src):
    with open(src, "rb") as f:
        p = requests.post(f"{BASE}/upload", headers=H(st[k]["token"]), files={"file": ("clip.mp4", f, "video/mp4")}).json()["path"]
    r = requests.post(f"{BASE}/posts", headers=H(st[k]["token"]), json={"image": p, "caption": f"TEST_UI54 clip {k}", "media_type": "video"})
    assert r.status_code == 200, r.text
    return r.json()["post_id"]


import imageio_ffmpeg  # noqa: E402
exe = imageio_ffmpeg.get_ffmpeg_exe()
for i, src in enumerate(("testsrc", "smptebars", "mandelbrot")):
    subprocess.run([exe, "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"{src}=size=320x240:rate=10", "-t", "3", "-pix_fmt", "yuv420p", f"/tmp/ui54_{i}.mp4"], check=True)

st = {k: reg(f"TEST_UI54 {k.upper()}") for k in KEYS}
st["tag"] = f"testui54{uuid.uuid4().hex[:5]}"
ids = [st[k]["id"] for k in KEYS]
db.users.update_many({"user_id": {"$in": ids}}, {"$set": {"tutorial_done": True, "onboarded": True}})
db.users.update_one({"user_id": st["s"]["id"]}, {"$set": {"coins": 5000, "avatar": "https://i.pravatar.cc/100?img=5"}})
h, s = H(st["h"]["token"]), H(st["s"]["token"])
assert requests.put(f"{BASE}/me/family", headers=h, json={"family_name": "TEST Lynx", "family_emoji": "🐱"}).status_code == 200
assert requests.put(f"{BASE}/me/subscription", headers=h, json={"enabled": True, "price_coins": 20, "perks": ""}).status_code == 200
assert requests.post(f"{BASE}/users/{st['h']['id']}/subscribe", headers=s).status_code == 200
db.subscriptions.update_one({"subscriber_id": st["s"]["id"], "streamer_id": st["h"]["id"]}, {"$set": {"since": NOW() - timedelta(days=95)}})
r = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST_UI54 confetti live", "category": "Gaming"})
assert r.status_code == 200, r.text
st["sids"] = [r.json()["stream_id"]]
# gamer cards + real video posts (thumbs generated in background)
for k in ("x", "g", "m"):
    assert requests.put(f"{BASE}/gamer/me", headers=H(st[k]["token"]), json={"games": ["TESTClip54"], "platforms": ["PC"], "bio": f"TEST {k}"}).status_code == 200
st["posts"] = {k: video_post(k, f"/tmp/ui54_{i}.mp4") for i, k in enumerate(("x", "g", "m"))}
time.sleep(6)
for k in ("g", "m"):
    assert requests.put(f"{BASE}/gamer/me/clip", headers=H(st[k]["token"]), json={"post_id": st["posts"][k]}).status_code == 200
assert requests.post(f"{BASE}/gamer/swipe", headers=H(st["m"]["token"]), json={"user_id": st["x"]["id"], "like": True}).status_code == 200
assert requests.post(f"{BASE}/gamer/swipe", headers=H(st["x"]["token"]), json={"user_id": st["m"]["id"], "like": True}).status_code == 200
# tribe on top of the leaderboard
assert requests.post(f"{BASE}/tribes", headers=H(st["g"]["token"]), json={"tag": st["tag"], "description": "TEST_ ui54 tribe", "game": "Valorant"}).status_code == 200
assert requests.post(f"{BASE}/tribes/{st['tag']}/join", headers=H(st["x"]["token"])).status_code == 200
assert requests.post(f"{BASE}/tribes/{st['tag']}/messages", headers=H(st["x"]["token"]), json={"text": "TEST ui54 gg"}).status_code == 200
assert requests.post(f"{BASE}/tribes/{st['tag']}/events", headers=H(st["g"]["token"]), json={"title": "TEST_UI54 night", "starts_at": (NOW() + timedelta(days=1)).isoformat()}).status_code == 200
db.tribes.update_one({"tag": st["tag"]}, {"$set": {"members": 5000}})
thumbs = {k: (db.posts.find_one({"post_id": v}) or {}).get("thumb") for k, v in st["posts"].items()}
json.dump(st, open(STATE, "w"))
print(json.dumps({"sid": st["sids"][0], "s_token": st["s"]["token"], "x_email": st["x"]["email"], "g": st["g"]["id"], "m": st["m"]["id"], "tag": st["tag"], "posts": st["posts"], "thumbs": thumbs}))
