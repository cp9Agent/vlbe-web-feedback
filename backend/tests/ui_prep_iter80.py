# Iteration 80 UI prep: start maya (with sam as guest) + leo lives and keep them alive with heartbeats.
# Usage: python ui_prep_iter80.py start  (runs ~12 min, writes /tmp/iter80_lives.json) | end
import json
import os
import sys
import time

import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + "/api"


def login(n):
    d = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"}).json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"], d["token"]


U = {n: login(n) for n in ("maya", "leo", "ava", "sam")}
if sys.argv[1] == "start":
    a = requests.post(f"{API}/streams", headers=U["maya"][0], json={"title": "TEST_UI battle Maya", "category": "Just Chatting"}).json()["stream_id"]
    b = requests.post(f"{API}/streams", headers=U["leo"][0], json={"title": "TEST_UI battle Leo", "category": "Just Chatting"}).json()["stream_id"]
    requests.post(f"{API}/streams/{a}/guests/request", headers=U["sam"][0])
    requests.post(f"{API}/streams/{a}/guests/accept", headers=U["maya"][0], json={"user_id": U["sam"][1]})
    json.dump({"a": a, "b": b, **{f"{n}_uid": U[n][1] for n in U}, **{f"{n}_token": U[n][2] for n in U}}, open("/tmp/iter80_lives.json", "w"))
    print("lives", a, b, flush=True)
    end = time.time() + 720
    while time.time() < end:
        for n, sid in (("maya", a), ("leo", b)):
            requests.post(f"{API}/streams/{sid}/heartbeat", headers=U[n][0])
        time.sleep(5)
else:
    d = json.load(open("/tmp/iter80_lives.json"))
    requests.post(f"{API}/streams/{d['a']}/end", headers=U["maya"][0])
    requests.post(f"{API}/streams/{d['b']}/end", headers=U["leo"][0])
    print("ended")
