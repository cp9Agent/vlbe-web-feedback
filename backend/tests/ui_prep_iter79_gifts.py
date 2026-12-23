# Iteration 79 gift UI prep: TEST_ host goes live, TEST_ viewer gets coins. `cleanup` ends stream and deletes TEST users/gifts by id. `gifts` sends a burst of gifts via API
import json, os, sys, uuid, time
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = '/tmp/iter79_gift.json'

if sys.argv[1:] == ["cleanup"]:
    d = json.load(open(F))
    requests.post(f"{API}/streams/{d['sid']}/end", headers={"Authorization": f"Bearer {d['host_tok']}"})
    db.stream_gifts.delete_many({"stream_id": d["sid"]})
    db.stream_chat.delete_many({"stream_id": d["sid"]}) if "stream_chat" in db.list_collection_names() else None
    db.streams.delete_one({"stream_id": d["sid"]})
    for uid in (d["host"], d["viewer"]):
        for c in ("xp_events", "user_sessions", "ledger", "live_alerts", "wallets"):
            db[c].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})
    print("cleaned")
    sys.exit()

if sys.argv[1:2] == ["gifts"]:
    d = json.load(open(F))
    H = {"Authorization": f"Bearer {d['viewer_tok']}"}
    for gid in sys.argv[2].split(","):
        r = requests.post(f"{API}/streams/{d['sid']}/gift", json={"gift_id": gid}, headers=H)
        print(gid, r.status_code, r.json().get("detail", "") if r.status_code != 200 else "")
    sys.exit()


def reg(tag):
    email = f"test_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": f"TEST_{tag}", "birthdate": "1995-01-01"})
    d = r.json()
    return email, d["token"], d["user"]["user_id"]


he, ht, hid = reg("ghost")
ve, vt, vid = reg("gview")
db.users.update_one({"user_id": vid}, {"$set": {"coins": 200000}})
r = requests.post(f"{API}/streams", json={"title": "TEST_ gift stream"}, headers={"Authorization": f"Bearer {ht}"})
sid = r.json().get("stream_id")
cat = requests.get(f"{API}/gifts/catalog", headers={"Authorization": f"Bearer {vt}"}).json()
gl = cat if isinstance(cat, list) else cat.get("gifts", [])
json.dump({"sid": sid, "host": hid, "viewer": vid, "host_tok": ht, "viewer_tok": vt, "viewer_email": ve}, open(F, "w"))
print(json.dumps({"sid": sid, "status": r.status_code, "viewer_email": ve, "gifts": [(g.get("id"), g.get("tier"), g.get("coins")) for g in gl if isinstance(g, dict)][:30]}))
