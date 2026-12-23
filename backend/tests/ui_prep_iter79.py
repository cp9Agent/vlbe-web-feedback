# Iteration 79 UI prep: maya creates TEST_ versus (vs leo), caption_this and guess_song posts with comments; `cleanup` removes them by id + alerts, restores demo vibe_xp to sum of xp_events
import json, os, re, sys
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
F = '/tmp/iter79_ui.json'
PW = re.search(r"all password:\s*(\S+)", open('/app/memory/test_credentials.md').read()).group(1)


def tok(e):
    return requests.post(f"{API}/auth/login", json={"email": e, "password": PW}).json()["token"]


def restore_xp():
    for u in db.users.find({"email": {"$regex": "@buddystream\\.app$"}}, {"user_id": 1}):
        tot = sum(int(e.get("xp", 0) or 0) for e in db.xp_events.find({"user_id": u["user_id"]}, {"xp": 1}))
        db.users.update_one({"user_id": u["user_id"]}, {"$set": {"vibe_xp": tot}})


if sys.argv[1:] == ["cleanup"]:
    d = json.load(open(F))
    pids = d["pids"] + [p["post_id"] for p in db.posts.find({"caption": {"$regex": "^TEST_UI79"}}, {"post_id": 1})]
    for pid in set(pids):
        db.comments.delete_many({"post_id": pid})
        db.posts.delete_one({"post_id": pid})
        db.live_alerts.delete_many({"post_id": pid})
        db.xp_events.delete_many({"ref": {"$regex": f"^{re.escape(pid)}"}})
    restore_xp()
    print("cleaned", len(set(pids)), "posts")
    sys.exit()

T = {n: tok(f"{n}@buddystream.app") for n in ("maya", "leo", "ava")}
H = lambda n: {"Authorization": f"Bearer {T[n]}"}
mk = lambda inter: requests.post(f"{API}/posts", json={"caption": "TEST_UI79", "interactive": inter}, headers=H("maya")).json()["post_id"]
vs = mk({"kind": "versus", "question": "TEST_ Best freestyle", "opponent": "leo"})
vs2 = mk({"kind": "versus", "question": "TEST_ Best dance", "opponent": "leo"})
cap = mk({"kind": "caption_this", "question": "TEST_ Caption this cat"})
gs = mk({"kind": "guess_song", "question": "TEST_ da da dum", "secret": "Bohemian Rhapsody"})
cm = lambda n, pid, t: requests.post(f"{API}/posts/{pid}/comments", json={"text": t}, headers=H(n)).json()["comment_id"]
c_leo = cm("leo", cap, "TEST_ When the wifi drops")
c_ava = cm("ava", cap, "TEST_ Monday mood")
g_ava = cm("ava", gs, "bohemian rhapsody")
g_leo = cm("leo", gs, "TEST_ wonderwall")
requests.post(f"{API}/posts/{vs2}/versus/accept", headers=H("leo"))
out = {"vs": vs, "vs2": vs2, "cap": cap, "gs": gs, "c_leo": c_leo, "c_ava": c_ava, "g_ava": g_ava, "g_leo": g_leo}
json.dump({**out, "pids": [vs, vs2, cap, gs]}, open(F, "w"))
print(json.dumps(out))
