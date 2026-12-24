# Iteration 96 live UI prep: maya goes live via API (TEST_ title). `cleanup` ends + deletes that stream by id.
import json, os, sys
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = '/tmp/iter96_live.json'

if sys.argv[1:] == ["cleanup"]:
    d = json.load(open(F))
    print(requests.post(f"{API}/streams/{d['sid']}/end", headers={"Authorization": f"Bearer {d['tok']}"}).status_code)
    for c in ("stream_gifts", "stream_chat", "stream_viewers"):
        db[c].delete_many({"stream_id": d["sid"]})
    db.streams.delete_one({"stream_id": d["sid"]})
    print("cleaned", d["sid"])
    sys.exit()

tok = requests.post(f"{API}/auth/login", json={"email": "maya@buddystream.app", "password": "demo1234"}).json()["token"]
r = requests.post(f"{API}/streams", json={"title": "TEST_ full screen check"}, headers={"Authorization": f"Bearer {tok}"})
print(r.status_code, r.text[:200])
json.dump({"sid": r.json()["stream_id"], "tok": tok}, open(F, "w"))
