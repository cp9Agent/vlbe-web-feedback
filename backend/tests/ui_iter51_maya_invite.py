# UI helper iter51: end leo's TEST live (maya leaves guest box), start a TEST live for maya and squad-invite leo. `end` arg ends maya's live.
import json
import os
import sys

import requests

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
st = json.load(open("/tmp/ui51.json"))
tk = lambda e: {"Authorization": "Bearer " + requests.post(f"{BASE}/auth/login", json={"email": e, "password": "demo1234"}).json()["token"]}  # noqa: E731
M, L = tk("maya@buddystream.app"), tk("leo@buddystream.app")
if len(sys.argv) > 1 and sys.argv[1] == "end":
    print("end maya", requests.post(f"{BASE}/streams/{st['maya_sid']}/end", headers=M).status_code)
    sys.exit()
print("maya leave", requests.post(f"{BASE}/streams/{st['leo_sid']}/guests/leave", headers=M).status_code)
print("end leo", requests.post(f"{BASE}/streams/{st['leo_sid']}/end", headers=L).status_code)
r = requests.post(f"{BASE}/streams", headers=M, json={"title": "TEST_UI51 maya squad live", "category": "Gaming"})
st["maya_sid"] = r.json()["stream_id"]
st["sids"].append(st["maya_sid"])
json.dump(st, open("/tmp/ui51.json", "w"))
print("squad", requests.post(f"{BASE}/gamer/squad/{st['leo']}", headers=M).json())
print("leo alerts", [(a["kind"], a["stream_id"]) for a in requests.get(f"{BASE}/me/join-alerts", headers=L).json()])
