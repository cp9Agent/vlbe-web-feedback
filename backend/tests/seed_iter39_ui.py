# Iteration 39 UI seed: TEST_ streamer live + 3 TEST_ gifters (gifts, chat), TEST_ posts (normal + live clip), owner token.
# Usage: python seed_iter39_ui.py seed | cleanup   (state saved to /tmp/iter39_seed.json)
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
OWNER_ID = "user_e1fb436ac3f2"
STATE = "/tmp/iter39_seed.json"
IMG = "https://images.unsplash.com/photo-1501386761578-eac5c94b800a?w=600"


def H(t, ip=None):
    h = {"Authorization": f"Bearer {t}"}
    if ip:
        h["X-Forwarded-For"] = ip
    return h


def register(name):
    email = f"test_i39_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"})
    r.raise_for_status()
    d = r.json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    requests.get(f"{BASE}/wallet", headers=H(d["token"]))
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": {"avatar": IMG}})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def seed():
    st = {"users": [], "streams": [], "posts": []}
    s = register("TEST_I39Streamer")
    st["users"].append(s["id"]); st["s"] = s
    vs = [register(f"TEST_I39Gifter{i}") for i in range(3)]
    st["users"] += [v["id"] for v in vs]; st["vs"] = vs
    for v in vs:
        db.users.update_one({"user_id": v["id"]}, {"$set": {"coins": 5000}})
    r = requests.post(f"{BASE}/streams", headers=H(s["token"]), json={"title": "TEST_i39 live", "category": "Just Chatting"})
    r.raise_for_status()
    sid = r.json()["stream_id"]; st["streams"].append(sid); st["sid"] = sid
    json.dump(st, open(STATE, "w"))
    gr = requests.get(f"{BASE}/gifts/catalog", headers=H(vs[0]["token"]))
    print("gifts status", gr.status_code, gr.text[:200])
    gifts = gr.json()
    gl = gifts if isinstance(gifts, list) else gifts.get("gifts", gifts.get("items", []))
    gl = sorted([g for g in gl if g.get("coins", g.get("price", 0)) > 0], key=lambda g: g.get("coins", g.get("price", 0)))
    print("gifts:", [(g.get("gift_id") or g.get("id"), g.get("coins", g.get("price"))) for g in gl][:8])
    picks = [gl[-1], gl[len(gl) // 2], gl[0]]
    for i, (v, g) in enumerate(zip(vs, picks)):
        ip = f"10.39.{i + 1}.9"
        print("watch", requests.get(f"{BASE}/streams/{sid}/live", headers=H(v["token"], ip)).status_code)
        gid = g.get("gift_id") or g.get("id")
        r = requests.post(f"{BASE}/streams/{sid}/gift", headers=H(v["token"], ip), json={"gift_id": gid})
        print("gift", gid, r.status_code, r.text[:120])
        r = requests.post(f"{BASE}/streams/{sid}/chat", headers=H(v["token"], ip), json={"text": f"TEST_ hello from gifter {i}"})
        print("chat", r.status_code, r.text[:120])
    # posts: a normal post + live clip post
    r = requests.post(f"{BASE}/posts", headers=H(s["token"]), json={"image": IMG, "caption": "TEST_i39 normal post"})
    print("post", r.status_code); pid = r.json()["post_id"]; st["posts"].append(pid); st["post"] = pid
    r = requests.post(f"{BASE}/posts", headers=H(s["token"]), json={"image": IMG, "caption": "TEST_i39 clip post"})
    cid = r.json()["post_id"]; st["posts"].append(cid); st["clip"] = cid
    db.posts.update_one({"post_id": cid}, {"$set": {"kind": "live", "live": {"stream_id": sid, "title": "TEST_i39 live", "category": "Just Chatting", "clip": True,
                                                                         "frames": [IMG, IMG], "clipped_by": {"user_id": vs[0]["id"], "username": "gifter", "auto": False},
                                                                         "minutes": 0, "peak_viewers": 3, "likes": 0, "gift_total": 0}}})
    tok = "TEST_owner_" + uuid.uuid4().hex
    db.user_sessions.insert_one({"session_token": tok, "user_id": OWNER_ID, "expires_at": datetime.now(timezone.utc) + timedelta(hours=3),
                                 "created_at": datetime.now(timezone.utc), "test": True})
    st["owner_tok"] = tok
    json.dump(st, open(STATE, "w"))
    live = requests.get(f"{BASE}/streams/{sid}/live", headers=H(s["token"])).json()
    print("top_gifters", live.get("top_gifters"))
    json.dump(st, open(STATE, "w"))
    print(json.dumps({k: st[k] for k in ("sid", "post", "clip")}), "streamer", s["email"])


def cleanup():
    st = json.load(open(STATE))
    for sid in st["streams"]:
        requests.post(f"{BASE}/streams/{sid}/end", headers=H(st["s"]["token"]))
        for col in ("stream_viewers", "stream_gifts", "stream_chat", "stream_sounds", "stream_frames"):
            db[col].delete_many({"stream_id": sid})
        db.streams.delete_one({"stream_id": sid})
    for pid in st["posts"]:
        db.posts.delete_one({"post_id": pid})
    for uid in st["users"]:
        for col in ("moderation_events", "user_sessions", "posts", "transactions", "profile_views", "app_alerts"):
            db[col].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})
    db.user_sessions.delete_one({"session_token": st.get("owner_tok", "none")})
    print("cleaned")


if __name__ == "__main__":
    seed() if sys.argv[1] == "seed" else cleanup()
