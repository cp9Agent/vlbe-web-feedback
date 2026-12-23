# Iteration 77 UI prep: create TEST host + viewer accounts (and optional live for host). Usage: python ui_prep_iter77.py [cleanup]
import json
import os
import sys
import uuid

import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + "/api"
F = "/tmp/iter77_users.json"

if len(sys.argv) > 1 and sys.argv[1] == "cleanup":
    d = json.load(open(F))
    for k in ("host", "viewer"):
        t = d[k]["token"]
        for s in requests.get(f"{API}/streams", headers={"Authorization": f"Bearer {t}"}).json():
            if s["host"]["user_id"] == d[k]["user_id"]:
                requests.post(f"{API}/streams/{s['stream_id']}/end", headers={"Authorization": f"Bearer {t}"})
        print(k, requests.delete(f"{API}/me", headers={"Authorization": f"Bearer {t}"}).status_code)
    sys.exit()

out = {}
for k in ("host", "viewer"):
    email = f"test_{k}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "demo1234", "name": f"TEST_iter77_{k}",
                                                    "birthdate": "1995-01-01", "language": "English (US)"})
    r.raise_for_status()
    out[k] = {"email": email, "token": r.json()["token"], "user_id": r.json()["user"]["user_id"]}
json.dump(out, open(F, "w"))
print(json.dumps({k: v["email"] for k, v in out.items()}))
