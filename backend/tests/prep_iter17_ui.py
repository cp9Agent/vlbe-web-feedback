# UI prep for iter17: `prep` makes a TEST user with a food post + comments; `cleanup <token...>` deletes those accounts
import io
import os
import sys
import time
import uuid

import requests
from PIL import Image

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"


def jpg():
    b = io.BytesIO(); Image.new("RGB", (200, 200), (200, 90, 40)).save(b, "JPEG"); return b.getvalue()


def reg(tag):
    em = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    d = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST {tag}"}).json()
    return em, d["token"], d["user"]["user_id"], {"Authorization": f"Bearer {d['token']}"}


if sys.argv[1] == "prep":
    em, tok, uid, h = reg("i17ui")
    em2, tok2, uid2, h2 = reg("i17fan")
    requests.post(f"{API}/users/{uid2}/follow", headers=h)
    requests.post(f"{API}/users/{uid}/follow", headers=h2)
    path = requests.post(f"{API}/upload", headers=h, files={"file": ("a.jpg", jpg(), "image/jpeg")}).json()["path"]
    p = requests.post(f"{API}/posts", headers=h, json={"image": path, "caption": "TEST_i17 homemade pepperoni pizza night 🍕"}).json()
    requests.post(f"{API}/posts/{p['post_id']}/comments", headers=h2, json={"text": "ok"})
    requests.post(f"{API}/posts/{p['post_id']}/comments", headers=h2, json={"text": "That crust looks perfectly blistered! Did you use a pizza stone or a cast iron pan? Recipe please 🙏"})
    time.sleep(8)
    print("EMAIL", em, "UID", uid, "TOK", tok, "TOK2", tok2, "UID2", uid2, "PID", p["post_id"])
else:
    for t in sys.argv[2:]:
        print(requests.delete(f"{API}/me", headers={"Authorization": f"Bearer {t}"}).status_code)
