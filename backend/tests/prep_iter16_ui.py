# Iteration 16 UI prep: TEST_i16v viewer (fresh) + TEST_i16h host with a LIVE stream kept up by a frame heartbeat.
# Usage: prep | hb <htoken> <sid> <seconds> | cleanup <token>...
import io
import os
import sys
import time
import uuid

import requests
from PIL import Image

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"


def jpg(c):
    b = io.BytesIO(); Image.new("RGB", (240, 320), c).save(b, "JPEG"); return b.getvalue()


def reg(tag):
    em = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{tag}"}).json()
    return em, r["token"]


if sys.argv[1] == "prep":
    ve, vt = reg("i16v")
    he, ht = reg("i16h")
    h = {"Authorization": f"Bearer {ht}"}
    sid = requests.post(f"{API}/streams", headers=h, json={"title": "TEST_i16 live", "category": "Just Chatting"}).json()["stream_id"]
    requests.post(f"{API}/streams/{sid}/frame", headers=h, files={"file": ("f.jpg", jpg((60, 160, 90)), "image/jpeg")})
    print(f"V={ve} {vt}\nH={he} {ht}\nSID={sid}")
elif sys.argv[1] == "hb":
    h = {"Authorization": f"Bearer {sys.argv[2]}"}
    end = time.time() + int(sys.argv[4])
    i = 0
    while time.time() < end:
        i += 1
        requests.post(f"{API}/streams/{sys.argv[3]}/frame", headers=h, files={"file": ("f.jpg", jpg((60 + i % 100, 160, 90)), "image/jpeg")})
        time.sleep(8)
else:
    for tok in sys.argv[2:]:
        print(requests.delete(f"{API}/me", headers={"Authorization": f"Bearer {tok}"}).status_code)
