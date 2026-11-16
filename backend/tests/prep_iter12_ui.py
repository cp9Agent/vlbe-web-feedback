# Iteration 12 UI prep: TEST_ user A following Maya+Leo, fresh visitor B, and a 2s WAV at /tmp/test_song.wav. Usage: prep | cleanup <uid> [<uid>...]
import math
import os
import struct
import sys
import uuid
import wave
import requests
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
MAYA = "user_0c8bc5e6bf38"


def reg(p):
    em = f"test_{p}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{p}"}).json()
    return em, r["user"]["user_id"], r["token"]


if sys.argv[1] == "prep":
    with wave.open("/tmp/test_song.wav", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(b"".join(struct.pack("<h", int(8000 * math.sin(2 * math.pi * 440 * i / 8000))) for i in range(16000)))
    em, uid, tok = reg("ui12a")
    leo = mdb.users.find_one({"email": "leo@buddystream.app"}, {"user_id": 1})["user_id"]
    for t in (MAYA, leo):
        requests.post(f"{API}/users/{t}/follow", headers={"Authorization": f"Bearer {tok}"})
    print(f"A={em},{uid} LEO={leo}")
    em, uid, _ = reg("ui12b")
    print(f"B={em},{uid}")
else:
    for uid in sys.argv[2:]:
        for f in mdb.follows.find({"$or": [{"follower_id": uid}, {"following_id": uid}]}, {"_id": 1}):
            mdb.follows.delete_one({"_id": f["_id"]})
        for f in mdb.files.find({"owner_id": uid}, {"_id": 1}):
            mdb.files.delete_one({"_id": f["_id"]})
        mdb.users.delete_one({"user_id": uid})
    print("cleaned", sys.argv[2:])
