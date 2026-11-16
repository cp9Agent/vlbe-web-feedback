# Iteration 13 UI prep: TEST_ user A (follows Maya+Leo, WAV theme song, Top 8 = [leo, maya]) + visitor B with own post. Usage: prep | cleanup <uid>...
import math
import os
import struct
import sys
import uuid
import wave
import io
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def reg(p):
    em = f"test_{p}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{p}"}).json()
    return em, r["user"]["user_id"], {"Authorization": f"Bearer {r['token']}"}


if sys.argv[1] == "prep":
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:  # 30s tone so it keeps playing
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b"".join(struct.pack("<h", int(3000 * math.sin(2 * math.pi * 440 * i / 8000))) for i in range(8000 * 30)))
    maya = mdb.users.find_one({"email": "maya@buddystream.app"}, {"user_id": 1})["user_id"]
    leo = mdb.users.find_one({"email": "leo@buddystream.app"}, {"user_id": 1})["user_id"]
    em, uid, h = reg("ui13a")
    for t in (maya, leo):
        requests.post(f"{API}/users/{t}/follow", headers=h)
    p = requests.post(f"{API}/upload", headers=h, files={"file": ("song.wav", buf.getvalue(), "audio/wav")}).json()["path"]
    r = requests.patch(f"{API}/me", headers=h, json={"song": {"path": p, "title": "TEST_Tone"}, "top_friends": [leo, maya], "headline": "TEST_hi"})
    print("patch", r.status_code)
    print(f"A={em},{uid} LEO={leo} MAYA={maya}")
    em, uid, h = reg("ui13b")
    for t in (maya, leo):
        requests.post(f"{API}/users/{t}/follow", headers=h)
    from PIL import Image
    ib = io.BytesIO(); Image.new("RGB", (400, 400), (90, 160, 230)).save(ib, "JPEG")
    ip = requests.post(f"{API}/upload", headers=h, files={"file": ("p.jpg", ib.getvalue(), "image/jpeg")}).json()["path"]
    pr = requests.post(f"{API}/posts", headers=h, json={"image": ip, "caption": "TEST_ui13 post"})
    print("post", pr.status_code, pr.json().get("post_id"))
    print(f"B={em},{uid}")
else:
    for uid in sys.argv[2:]:
        for f in mdb.follows.find({"$or": [{"follower_id": uid}, {"following_id": uid}]}, {"_id": 1}):
            mdb.follows.delete_one({"_id": f["_id"]})
        for f in mdb.files.find({"owner_id": uid}, {"_id": 1}):
            mdb.files.delete_one({"_id": f["_id"]})
        for f in mdb.posts.find({"user_id": uid}, {"_id": 1}):
            mdb.posts.delete_one({"_id": f["_id"]})
        for f in mdb.profile_views.find({"$or": [{"target": uid}, {"viewer": uid}]}, {"_id": 1}):
            mdb.profile_views.delete_one({"_id": f["_id"]})
        mdb.users.delete_one({"user_id": uid})
    print("cleaned", sys.argv[2:])
