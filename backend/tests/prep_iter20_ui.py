# UI prep for iteration 20: TEST host w/ family + subscriptions live, TEST subscriber + non-subscriber chatting. Usage: prep | beat | cleanup
import io
import json
import os
import sys
import time
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
STATE = "/tmp/iter20_ui.json"
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")


def H(t):
    return {"Authorization": f"Bearer {t}"}


def reg(tag, bd="1993-04-04"):
    email = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    d = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{tag}", "birthdate": bd}).json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    return {"email": email, "token": d["token"], "id": d["user"]["user_id"]}


def beat(st):
    requests.post(f"{BASE}/streams/{st['sid']}/frame", headers=H(st["host"]["token"]), files={"file": ("f.jpg", io.BytesIO(PNG), "image/jpeg")})


if sys.argv[1] == "prep":
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    st = {"host": reg("fhost"), "sub": reg("fansub"), "non": reg("fannon"), "ui": reg("fprof")}
    requests.put(f"{BASE}/me/subscription", headers=H(st["host"]["token"]), json={"enabled": True, "price_coins": 10, "perks": "TEST"})
    requests.patch(f"{BASE}/me", headers=H(st["host"]["token"]), json={"family_name": "TEST Owls"})
    db.users.update_one({"user_id": st["sub"]["id"]}, {"$set": {"coins": 20}})
    print("sub", requests.post(f"{BASE}/users/{st['host']['id']}/subscribe", headers=H(st["sub"]["token"])).status_code)
    r = requests.post(f"{BASE}/streams", headers=H(st["host"]["token"]), json={"title": "TEST iter20 family live"})
    st["sid"] = r.json()["stream_id"]
    beat(st)
    for k in ("sub", "non"):
        print(k, requests.post(f"{BASE}/streams/{st['sid']}/chat", headers=H(st[k]["token"]), json={"text": f"TEST hi from {k}"}).status_code)
    json.dump(st, open(STATE, "w"))
    print(json.dumps({k: (v["email"] if isinstance(v, dict) else v) for k, v in st.items()}))
elif sys.argv[1] == "beat":
    st = json.load(open(STATE))
    for _ in range(int(sys.argv[2]) if len(sys.argv) > 2 else 60):
        beat(st)
        time.sleep(4)
else:
    st = json.load(open(STATE))
    print("end", requests.post(f"{BASE}/streams/{st['sid']}/end", headers=H(st["host"]["token"])).status_code)
    for k in ("host", "sub", "non", "ui"):
        print(k, requests.delete(f"{BASE}/me", headers=H(st[k]["token"])).status_code)
