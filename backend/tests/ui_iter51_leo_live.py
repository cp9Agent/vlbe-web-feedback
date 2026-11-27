# UI helper iter51: start (or `end`) a TEST live for leo so maya can 'Join live' via squad. Records sid in /tmp/ui51.json for cleanup.
import json
import os
import sys

import requests

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
st = json.load(open("/tmp/ui51.json"))
tok = requests.post(f"{BASE}/auth/login", json={"email": "leo@buddystream.app", "password": "demo1234"}).json()["token"]
H = {"Authorization": f"Bearer {tok}"}
if len(sys.argv) > 1 and sys.argv[1] == "end":
    print(requests.post(f"{BASE}/streams/{st['leo_sid']}/end", headers=H).status_code)
    sys.exit()
r = requests.post(f"{BASE}/streams", headers=H, json={"title": "TEST_UI51 leo squad live", "category": "Gaming"})
print(r.status_code, r.json().get("stream_id"))
st["leo_sid"] = r.json()["stream_id"]
st["sids"].append(st["leo_sid"])
json.dump(st, open("/tmp/ui51.json", "w"))
