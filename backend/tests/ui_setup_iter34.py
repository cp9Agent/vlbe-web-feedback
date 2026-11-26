# Iteration 34 UI setup: TEST host (first live, tutorial not done), viewer, security member.
# Builds a recap post with replay frames + an auto-clip (laughter) post, then starts a live (sid) for the UI. Writes /tmp/i34.json.
# Teardown: python ui_setup_iter34.py end
import json
import os
import sys
import time
import uuid

import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i34.json"
PERSON = open(os.path.join(os.path.dirname(__file__), "assets", "person.jpg"), "rb").read()

if len(sys.argv) > 1 and sys.argv[1] == "end":
    c = json.load(open(F))
    for s in (c.get("sid"), c.get("sid2")):
        if s:
            print("end", requests.post(f"{BASE}/streams/{s}/end", headers=H(c["host"]["token"])).status_code)
    for k in ("host", "viewer", "sec"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": c[k]["email"], "password": "test1234"}).json().get("token")
        print(k, requests.delete(f"{BASE}/me", headers=H(tok)).status_code)
    sys.exit()


def reg(name):
    email = f"test_i34ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"].get("username")}


c = {k: reg(f"TEST_I34{k.title()}") for k in ("host", "viewer", "sec")}
h = H(c["host"]["token"])
print("sec", requests.post(f"{BASE}/users/{c['sec']['id']}/security", headers=h).status_code)
# recap stream with replay frames + an auto clip
rs = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST i34 recap"}).json()["stream_id"]
push = lambda s: requests.post(f"{BASE}/streams/{s}/frame", headers=h, files={"file": ("f.jpg", PERSON, "image/jpeg")})  # noqa: E731
push(rs)
for w in ["lol", "hahaha", "lmao", "😂😂", "lol dead", "hahaha", "lmaooo", "🤣"]:
    requests.post(f"{BASE}/streams/{rs}/chat", headers=H(c["viewer"]["token"]), json={"text": w})
for _ in range(14):
    push(rs)
    time.sleep(1.2)
time.sleep(3)
requests.post(f"{BASE}/streams/{rs}/end", headers=h)
c["recap_post"] = requests.post(f"{BASE}/streams/{rs}/save", headers=h, json={"caption": "TEST_ i34 recap"}).json().get("post_id")
c["sid2"] = None
c["recap_sid"] = rs
# live for the UI (host browser pushes frames)
c["sid"] = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST i34 ui live"}).json()["stream_id"]
json.dump(c, open(F, "w"))
print(json.dumps(c))
