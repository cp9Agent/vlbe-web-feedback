# Iteration 97 UI prep: TEST_ user with a valid 🥇 gifter_badge (for edit-page song + medal), maya live via API. `cleanup` deletes by id.
import json, os, sys, uuid
from datetime import datetime, timedelta, timezone
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = '/tmp/iter97_ui.json'

if sys.argv[1:] == ["cleanup"]:
    d = json.load(open(F))
    print(requests.post(f"{API}/streams/{d['sid']}/end", headers={"Authorization": f"Bearer {d['mtok']}"}).status_code)
    for c in ("stream_gifts", "stream_chat", "stream_viewers"):
        db[c].delete_many({"stream_id": d["sid"]})
    db.streams.delete_one({"stream_id": d["sid"]})
    for sid in d.get("old_sids", []) + ([d["hsid"]] if d.get("hsid") else []):
        requests.post(f"{API}/streams/{sid}/end", headers={"Authorization": f"Bearer {d['mtok']}"})
        for c in ("stream_gifts", "stream_chat", "stream_viewers"):
            db[c].delete_many({"stream_id": sid})
        db.streams.delete_one({"stream_id": sid})
    if d.get("hgid"):
        db.stream_gifts.delete_one({"id": d["hgid"]})
    uid = d["uid"]
    for u in [uid] + ([d["hid"]] if d.get("hid") else []):
        for c in ("xp_events", "user_sessions", "ledger", "live_alerts", "wallets", "notifications"):
            db[c].delete_many({"user_id": u})
        db.users.delete_one({"user_id": u})
    print("cleaned", d["sid"], d.get("old_sids"), uid, d.get("hid"))
    sys.exit()

email = f"test_ui97_{uuid.uuid4().hex[:6]}@example.com"
r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": "TEST_Medal", "birthdate": "1995-01-01"})
uid = r.json()["user"]["user_id"]
maya = db.users.find_one({"email": "maya@buddystream.app"}, {"user_id": 1, "username": 1})
db.users.update_one({"user_id": uid}, {"$set": {"gifter_badge": {"rank": 1, "host_id": maya["user_id"], "host_name": maya.get("username"), "until": datetime.now(timezone.utc) + timedelta(days=2)}}})
mtok = requests.post(f"{API}/auth/login", json={"email": "maya@buddystream.app", "password": "demo1234"}).json()["token"]
r = requests.post(f"{API}/streams", json={"title": "TEST_ full screen memory"}, headers={"Authorization": f"Bearer {mtok}"})
print(r.status_code, r.text[:150])
json.dump({"sid": r.json()["stream_id"], "mtok": mtok, "uid": uid, "email": email}, open(F, "w"))
print(json.load(open(F))["email"], uid)
