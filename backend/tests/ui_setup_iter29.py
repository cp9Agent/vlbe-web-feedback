# Iteration 29 UI setup: TEST host (live) + TEST viewer; prints creds. Teardown: `python ui_setup_iter29.py end <host_tok> <sid> <viewer_tok>`
import os
import sys
import uuid

import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731

if len(sys.argv) > 1 and sys.argv[1] == "end":
    print(requests.post(f"{BASE}/streams/{sys.argv[3]}/end", headers=H(sys.argv[2])).status_code)
    for t in (sys.argv[2], sys.argv[4]):
        print(requests.delete(f"{BASE}/me", headers=H(t)).status_code)
    sys.exit()


def reg(name):
    email = f"test_sndui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    return email, r["token"]


he, ht = reg("TEST_SndUIHost")
ve, vt = reg("TEST_SndUIViewer")
sid = requests.post(f"{BASE}/streams", headers=H(ht), json={"title": "TEST_sndui live"}).json()["stream_id"]
print("HOST", he, ht)
print("VIEWER", ve, vt)
print("SID", sid)
