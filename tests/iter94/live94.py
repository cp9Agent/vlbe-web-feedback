# Iteration 88 helper: maya TEST_ live kept alive by heartbeats + tokens for UI tests (start | battle | end)
import json, os, sys, time
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
F = "/tmp/iter94.json"


def login(n):
    d = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"}).json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"], d["token"]


cmd = sys.argv[1]
if cmd == "start":
    U = {n: login(n) for n in ("maya", "ava")}
    a = requests.post(f"{API}/streams", headers=U["maya"][0], json={"title": "TEST_UI94 Maya", "category": "Just Chatting"}).json()["stream_id"]
    json.dump({"a": a, **{f"{n}_token": U[n][2] for n in U}}, open(F, "w"))
    print("live", a, flush=True)
    end = time.time() + 2400
    while time.time() < end:
        requests.post(f"{API}/streams/{a}/heartbeat", headers=U["maya"][0])
        time.sleep(5)
    sys.exit(0)
if cmd == "battle":  # leo goes live (heartbeats), maya challenges, leo accepts, ava sends a rose to maya
    d = json.load(open(F))
    L = login("leo"); A = login("ava")
    b = requests.post(f"{API}/streams", headers=L[0], json={"title": "TEST_UI94 Leo", "category": "Just Chatting"}).json()["stream_id"]
    d["b"] = b; json.dump(d, open(F, "w"))
    M = login("maya")
    r = requests.post(f"{API}/streams/{d['a']}/battle", headers=M[0], json={"stream_id": b, "minutes": 3})
    print("leo live", b, "challenge", r.status_code, r.text[:150], flush=True)
    bid = r.json().get("battle_id")
    print("accept", requests.post(f"{API}/battles/{bid}/accept", headers=L[0]).status_code, flush=True)
    end = time.time() + 600
    while time.time() < end:
        requests.post(f"{API}/streams/{b}/heartbeat", headers=L[0])
        time.sleep(5)
    sys.exit(0)
if cmd == "gift":
    d = json.load(open(F)); A = login("ava")
    print("gift", requests.post(f"{API}/streams/{d['a']}/gift", headers=A[0], json={"gift_id": sys.argv[2] if len(sys.argv) > 2 else "rose"}).status_code)
if cmd == "end":
    H, _, _ = login("maya")
    for sid in sys.argv[2:] or [json.load(open(F))["a"]]:
        print(sid, requests.post(f"{API}/streams/{sid}/end", headers=H).status_code)
