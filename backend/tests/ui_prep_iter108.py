# UI prep for iteration 108 (call self-view mirror): sam calls maya (video). Usage: python ui_prep_iter108.py [call|end <cid>|token <email>]
import os
import sys

import requests
from dotenv import load_dotenv

load_dotenv("/app/frontend/.env")
BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mode = sys.argv[1] if len(sys.argv) > 1 else "call"


def login(email, pw="demo1234"):
    r = requests.post(f"{BASE}/auth/login", json={"email": email, "password": pw})
    r.raise_for_status()
    return r.json()


if mode == "call":
    sam = login("sam@buddystream.app")
    maya = login("maya@buddystream.app")
    h = {"Authorization": f"Bearer {sam['token']}"}
    r = requests.post(f"{BASE}/calls", headers=h, json={"callee_id": maya["user"]["user_id"], "kind": "video"})
    print(r.status_code, r.json().get("call_id"), r.text[:200] if r.status_code != 200 else "")
    print("SAM_TOKEN", sam["token"])
elif mode == "end":
    sam = login("sam@buddystream.app")
    print(requests.post(f"{BASE}/calls/{sys.argv[2]}/end", headers={"Authorization": f"Bearer {sam['token']}"}).status_code)
elif mode == "token":
    print(login(sys.argv[2])["token"])
