# Iteration 8 UI prep: TEST_ users A (viewer, 500 coins, has post), B (streamer, live, subs 25 coins), V (ban target), C (callee). Usage: prep | cleanup <uids...>
import os
import sys
import uuid
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]

if sys.argv[1] == "prep":
    out = {}
    for k in ("a", "b", "v", "c"):
        em = f"test_ui8{k}_{uuid.uuid4().hex[:6]}@example.com"
        r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_ui8{k}"}).json()
        out[k] = {"email": em, "id": r["user"]["user_id"], "h": {"Authorization": f"Bearer {r['token']}"}}
    a, b = out["a"], out["b"]
    mdb.users.update_one({"user_id": a["id"]}, {"$set": {"coins": 500, "gifted_total": 0, "diamonds_earned": 0, "diamonds_balance": 0}})
    requests.post(f"{API}/users/{b['id']}/follow", headers=a["h"])
    requests.post(f"{API}/users/{out['c']['id']}/follow", headers=a["h"])
    requests.put(f"{API}/me/subscription", headers=b["h"], json={"enabled": True, "price_coins": 25, "perks": "TEST_ star badge"})
    p = requests.post(f"{API}/posts", headers=a["h"], json={"image": "https://images.unsplash.com/photo-1531603845872-e4a07041f521", "caption": "TEST_ ui8 post"}).json()
    p2 = requests.post(f"{API}/posts", headers=a["h"], json={"image": "https://images.unsplash.com/photo-1531603845872-e4a07041f521", "caption": "TEST_ ui8 post2"}).json()
    s = requests.post(f"{API}/streams", headers=b["h"], json={"title": "TEST_ ui8 live", "category": "IRL"}).json()
    print(" ".join(f"{k.upper()}={v['email']},{v['id']}" for k, v in out.items()), f"POST={p['post_id']} POST2={p2['post_id']} STREAM={s['stream_id']}")
    print("BTOKEN=" + b["h"]["Authorization"][7:])
else:
    for uid in sys.argv[2:]:
        for p in mdb.posts.find({"user_id": uid}, {"post_id": 1}):
            mdb.comments.delete_many({"post_id": p["post_id"]})
        mdb.posts.delete_many({"user_id": uid})
        mdb.comments.delete_many({"user_id": uid})
        for s in mdb.streams.find({"user_id": uid}, {"stream_id": 1}):
            for c in ("stream_gifts", "stream_frames", "stream_chat"):
                mdb[c].delete_many({"stream_id": s["stream_id"]})
        mdb.streams.delete_many({"user_id": uid})
        for col, f in (("messages", {"$or": [{"sender_id": uid}, {"recipient_id": uid}]}),
                       ("contact_perms", {"$or": [{"owner_id": uid}, {"other_id": uid}]}),
                       ("blocks", {"$or": [{"blocker_id": uid}, {"blocked_id": uid}]}),
                       ("calls", {"$or": [{"caller_id": uid}, {"callee_id": uid}]}),
                       ("follows", {"$or": [{"follower_id": uid}, {"following_id": uid}]}),
                       ("subscriptions", {"$or": [{"subscriber_id": uid}, {"streamer_id": uid}]}),
                       ("transactions", {"user_id": uid}), ("moderation_events", {"user_id": uid}), ("stream_chat", {"user_id": uid})):
            mdb[col].delete_many(f)
        mdb.users.delete_one({"user_id": uid})
    print("cleaned", sys.argv[2:])
