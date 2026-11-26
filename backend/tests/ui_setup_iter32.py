# Iteration 32 UI setup (adds ban+appeal+admin reply, ghost admin join): TEST host (live, heartbeat loop), TEST security, TEST viewer, TEST victim. Writes /tmp/i32.json.
# Teardown: python ui_setup_iter31.py end
import json
import os
import sys
import time
import uuid

import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i32.json"

if len(sys.argv) > 1 and sys.argv[1] == "end":
    c = json.load(open(F))
    adm = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": "8643543188"}).json()["token"]
    print("unban", requests.post(f"{BASE}/admin/users/{c['victim']['id']}/unban", headers=H(adm)).status_code)
    print("end", requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"])).status_code)
    for k in ("host", "sec", "viewer", "victim"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": c[k]["email"], "password": "test1234"}).json().get("token")
        print(k, requests.delete(f"{BASE}/me", headers=H(tok)).status_code)
    from pymongo import MongoClient
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    print("msgs", db.messages.delete_many({"sender_id": c["victim"]["id"], "appeal": True}).deleted_count, db.messages.delete_many({"message_id": c.get("reply_id")}).deleted_count)
    sys.exit()


def reg(name):
    email = f"test_i32ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"]}


c = {k: reg(f"TEST_I32{k.title()}") for k in ("host", "sec", "viewer", "victim")}
requests.post(f"{BASE}/users/{c['sec']['id']}/security", headers=H(c["host"]["token"]))
c["sid"] = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST i32 ui live"}).json()["stream_id"]
requests.get(f"{BASE}/streams/{c['sid']}?join=true", headers=H(c["sec"]["token"]))
requests.post(f"{BASE}/streams/{c['sid']}/chat", headers=H(c["sec"]["token"]), json={"text": "TEST security here"})
requests.post(f"{BASE}/streams/{c['sid']}/chat", headers=H(c["viewer"]["token"]), json={"text": "TEST viewer hello"})
adm = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": "8643543188"}).json()["token"]
requests.get(f"{BASE}/streams/{c['sid']}?join=true", headers=H(adm))  # ghost admin join -> "VYBE Team"
requests.post(f"{BASE}/admin/users/{c['victim']['id']}/ban", headers=H(adm), json={"reason": "TEST i32 ui"})
c["victim"]["token"] = requests.post(f"{BASE}/auth/login", json={"email": c["victim"]["email"], "password": "test1234"}).json()["token"]
ap = requests.post(f"{BASE}/appeal", headers=H(c["victim"]["token"]), json={"text": "TEST i32 ui appeal"}).json()
c["admin_id"] = ap.get("admin_id")
sys.path.insert(0, os.path.dirname(__file__))
from test_iter31_ban_viewers_security_pads import owner_token  # noqa: E402
otok, _ = owner_token()
c["reply_id"] = requests.post(f"{BASE}/messages/{c['victim']['id']}", headers=H(otok), json={"text": "TEST i32 admin reply ui"}).json().get("message_id")
json.dump(c, open(F, "w"))
print(json.dumps(c))
end = time.time() + float(sys.argv[1] if len(sys.argv) > 1 else 900)
while time.time() < end:  # keep the live + viewers fresh
    try:
        requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]), timeout=5)
        for k in ("sec", "viewer"):
            requests.get(f"{BASE}/streams/{c['sid']}/live", headers=H(c[k]["token"]), timeout=5)
    except requests.RequestException as e:
        print("loop err", e, flush=True)
    time.sleep(3)
