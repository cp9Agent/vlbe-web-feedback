# Iteration 28 UI setup: TEST streamer, live, admin gifts 2x (rose+fire); prints creds. Teardown via `python ui_setup_iter28.py end <token> <sid>`
import os
import sys
import uuid

import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731

if len(sys.argv) > 1 and sys.argv[1] == "end":
    print(requests.post(f"{BASE}/streams/{sys.argv[3]}/end", headers=H(sys.argv[2])).status_code)
    sys.exit()
email = f"test_secui_{uuid.uuid4().hex[:8]}@example.com"
r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_SecUI", "birthdate": "1990-01-01"}).json()
tok = r["token"]
requests.patch(f"{BASE}/me", headers=H(tok), json={"tutorial": "done"})
sid = requests.post(f"{BASE}/streams", headers=H(tok), json={"title": "TEST_secui live"}).json()["stream_id"]
adm = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": "8643543188"}).json()["token"]
for g in ("rose", "fire", "heart"):
    print(g, requests.post(f"{BASE}/streams/{sid}/gift", headers=H(adm), json={"gift_id": g}).status_code)
print(requests.post(f"{BASE}/streams/{sid}/end", headers=H(tok)).status_code)
print("EMAIL", email, "TOKEN", tok, "SID", sid, "UID", r["user"]["user_id"])
print(requests.get(f"{BASE}/wallet", headers=H(tok)).json()["admin_gift_coins"])
