# Iteration 15 UI prep: TEST_ui15 (fresh, tutorial empty) follows Maya+Leo; has 1 photo post, 1 video post, and a LIVE stream (for host End->save UI).
# Usage: prep | cleanup <token>...   (cleanup = DELETE /api/me for the TEST_ user, erasing only its own data)
import io
import os
import sys
import uuid

import requests
from PIL import Image
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def jpg(c):
    b = io.BytesIO(); Image.new("RGB", (320, 320), c).save(b, "JPEG"); return b.getvalue()


if sys.argv[1] == "prep":
    em = f"test_ui15_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": "TEST_ui15"}).json()
    h = {"Authorization": f"Bearer {r['token']}"}
    for e in ("maya@buddystream.app", "leo@buddystream.app"):
        requests.post(f"{API}/users/{mdb.users.find_one({'email': e})['user_id']}/follow", headers=h)
    up = requests.post(f"{API}/upload", headers=h, files={"file": ("p.jpg", jpg((220, 80, 80)), "image/jpeg")}).json()["path"]
    requests.post(f"{API}/posts", headers=h, json={"image": up, "caption": "TEST_photo15"})
    requests.post(f"{API}/posts", headers=h, json={"image": up, "caption": "TEST_reel15", "media_type": "video"})
    sid = None
    if len(sys.argv) > 2 and sys.argv[2] == "live":
        sid = requests.post(f"{API}/streams", headers=h, json={"title": "TEST_ui15 live", "category": "Just Chatting"}).json()["stream_id"]
        requests.post(f"{API}/streams/{sid}/frame", headers=h, files={"file": ("f.jpg", jpg((60, 160, 90)), "image/jpeg")})
    print(f"U={em},{r['user']['user_id']},{r['token']},{sid}")
else:
    for tok in sys.argv[2:]:
        print(requests.delete(f"{API}/me", headers={"Authorization": f"Bearer {tok}"}).status_code)
