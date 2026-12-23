# Iteration 83 UI prep (rematch + supporters): maya + leo lives kept alive by heartbeats.
# Usage: python ui_prep_iter83.py start | battle | state | end
import json
import os
import sys
import time

import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + "/api"
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = "/tmp/iter83_lives.json"


def login(n):
    d = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"}).json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"], d["token"]


cmd = sys.argv[1]
if cmd == "start":
    U = {n: login(n) for n in ("maya", "leo", "ava", "sam")}
    a = requests.post(f"{API}/streams", headers=U["maya"][0], json={"title": "TEST_UI83 Maya", "category": "Just Chatting"}).json()["stream_id"]
    b = requests.post(f"{API}/streams", headers=U["leo"][0], json={"title": "TEST_UI83 Leo", "category": "Just Chatting"}).json()["stream_id"]
    json.dump({"a": a, "b": b, **{f"{n}_uid": U[n][1] for n in U}, **{f"{n}_token": U[n][2] for n in U}}, open(F, "w"))
    print("lives", a, b, flush=True)
    end = time.time() + 900
    while time.time() < end:
        for n, sid in (("maya", a), ("leo", b)):
            requests.post(f"{API}/streams/{sid}/heartbeat", headers=U[n][0])
        time.sleep(5)
    sys.exit(0)

d = json.load(open(F))
H = {n: {"Authorization": f"Bearer {d[f'{n}_token']}"} for n in ("maya", "leo", "ava", "sam")}
if cmd == "battle":  # maya challenges leo, leo accepts, ava gifts 1 rose to maya (MVP)
    r = requests.post(f"{API}/streams/{d['a']}/battle", headers=H["maya"], json={"stream_id": d["b"], "minutes": 3})
    print("challenge", r.status_code, r.text[:120])
    bid = r.json()["battle_id"]
    print("accept", requests.post(f"{API}/battles/{bid}/accept", headers=H["leo"]).status_code)
    print("gift", requests.post(f"{API}/streams/{d['a']}/gift", headers=H["ava"], json={"gift_id": "rose"}).status_code)
    print("bid", bid)
elif cmd == "state":
    for b in db.battles.find({"stream_ids": d["a"]}, {"_id": 0, "battle_id": 1, "status": 1, "challenger_id": 1, "rematch_of": 1}).sort("created_at", -1).limit(4):
        print(b)
elif cmd == "end":
    for b in db.battles.find({"stream_ids": {"$in": [d["a"], d["b"]]}, "status": {"$in": ["pending", "live"]}}, {"_id": 0}):
        who = "maya" if b["challenger_id"] == d["maya_uid"] else "leo"
        requests.post(f"{API}/battles/{b['battle_id']}/{'cancel' if b['status'] == 'pending' else 'end'}", headers=H[who])
    requests.post(f"{API}/streams/{d['a']}/end", headers=H["maya"])
    requests.post(f"{API}/streams/{d['b']}/end", headers=H["leo"])
    wins = {"maya": 1, "sam": 2, "leo": 1}
    for n, w in wins.items():
        db.users.update_one({"user_id": d[f"{n}_uid"]}, {"$set": {"battle_wins": w}})
    print("ended; wins set", wins)
