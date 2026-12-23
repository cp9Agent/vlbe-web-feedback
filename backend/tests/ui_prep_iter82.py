# Iteration 82 UI prep: maya + leo lives kept alive by heartbeats; helpers for challenge/accept/cancel/cap and cleanup.
# Usage: python ui_prep_iter82.py start | challenge | accept | cancel | cap <n> | state | end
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
F = "/tmp/iter82_lives.json"


def login(n):
    d = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"}).json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"], d["token"]


cmd = sys.argv[1]
if cmd == "start":
    U = {n: login(n) for n in ("maya", "leo", "ava", "sam")}
    wins = {n: (db.users.find_one({"user_id": U[n][1]}) or {}).get("battle_wins") for n in U}
    a = requests.post(f"{API}/streams", headers=U["maya"][0], json={"title": "TEST_UI82 Maya", "category": "Just Chatting"}).json()["stream_id"]
    b = requests.post(f"{API}/streams", headers=U["leo"][0], json={"title": "TEST_UI82 Leo", "category": "Just Chatting"}).json()["stream_id"]
    json.dump({"a": a, "b": b, "wins": wins, **{f"{n}_uid": U[n][1] for n in U}, **{f"{n}_token": U[n][2] for n in U}}, open(F, "w"))
    print("lives", a, b, wins, flush=True)
    end = time.time() + 1500
    while time.time() < end:
        for n, sid in (("maya", a), ("leo", b)):
            requests.post(f"{API}/streams/{sid}/heartbeat", headers=U[n][0])
        time.sleep(5)
    sys.exit(0)

d = json.load(open(F))
H = {n: {"Authorization": f"Bearer {d[f'{n}_token']}"} for n in ("maya", "leo", "ava", "sam")}
bat = db.battles.find_one({"status": {"$in": ["pending", "live"]}, "sides.stream_id": d["a"]}) or db.battles.find_one({"status": {"$in": ["pending", "live"]}, "stream_ids": d["a"]})
if cmd == "challenge":
    r = requests.post(f"{API}/streams/{d['a']}/battle", headers=H["maya"], json={"stream_id": d["b"], "minutes": 3})
    print(r.status_code, r.text[:200])
elif cmd == "state":
    b = db.battles.find_one({}, {"_id": 0, "battle_id": 1, "status": 1, "tappers": 1, "sides": 1}, sort=[("created_at", -1)])
    print(json.dumps(b, default=str)[:600])
elif cmd in ("accept", "cancel", "end_battle"):
    b = db.battles.find_one({}, {"_id": 0, "battle_id": 1}, sort=[("created_at", -1)])
    who = {"accept": "leo", "cancel": "maya", "end_battle": "maya"}[cmd]
    act = "end" if cmd == "end_battle" else cmd
    r = requests.post(f"{API}/battles/{b['battle_id']}/{act}", headers=H[who])
    print(r.status_code, r.text[:200])
elif cmd == "cap":
    b = db.battles.find_one({}, {"_id": 0, "battle_id": 1}, sort=[("created_at", -1)])
    db.battles.update_one({"battle_id": b["battle_id"]}, {"$set": {f"tappers.{d['ava_uid']}": int(sys.argv[2])}})
    print("set ava taps", sys.argv[2])
elif cmd == "end":
    for b in db.battles.find({"status": {"$in": ["pending", "live"]}}, {"_id": 0, "battle_id": 1, "status": 1}):
        requests.post(f"{API}/battles/{b['battle_id']}/{'cancel' if b['status'] == 'pending' else 'end'}", headers=H["maya"])
    requests.post(f"{API}/streams/{d['a']}/end", headers=H["maya"])
    requests.post(f"{API}/streams/{d['b']}/end", headers=H["leo"])
    for n, w in d["wins"].items():
        if w is None:
            db.users.update_one({"user_id": d[f"{n}_uid"]}, {"$unset": {"battle_wins": ""}})
        else:
            db.users.update_one({"user_id": d[f"{n}_uid"]}, {"$set": {"battle_wins": w}})
    print("ended; wins restored", d["wins"])
