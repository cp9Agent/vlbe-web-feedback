# Iter18 probes: leaks on GET /streams/{sid}/chat + guest-frame for teens/kicked users, buddy failed reply not kept
import os
import sys
import uuid
from datetime import date

import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
host_tok = sys.argv[1]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
t = date.today()
teen = requests.post(f"{BASE}/auth/register", json={"email": f"test_tp_{uuid.uuid4().hex[:6]}@example.com", "password": "test1234", "name": "TEST_tp",
                                                     "birthdate": t.replace(year=t.year - 15).isoformat()}).json()
kid = requests.post(f"{BASE}/auth/register", json={"email": f"test_kp_{uuid.uuid4().hex[:6]}@example.com", "password": "test1234", "name": "TEST_kp",
                                                    "birthdate": "1991-01-01"}).json()
sid = requests.post(f"{BASE}/streams", headers=H(host_tok), json={"title": "TEST probe"}).json()["stream_id"]
requests.post(f"{BASE}/streams/{sid}/chat", headers=H(host_tok), json={"text": "TEST probe msg"})
print("teen GET /chat:", requests.get(f"{BASE}/streams/{sid}/chat", headers=H(teen["token"])).status_code)
requests.post(f"{BASE}/streams/{sid}/kick", headers=H(host_tok), json={"user_id": kid["user"]["user_id"]})
print("kicked GET /chat:", requests.get(f"{BASE}/streams/{sid}/chat", headers=H(kid["token"])).status_code)
print("kicked GET /live:", requests.get(f"{BASE}/streams/{sid}/live", headers=H(kid["token"])).status_code)
print("teen GET /frame:", requests.get(f"{BASE}/streams/{sid}/frame", params={"token": teen["token"]}).status_code)
# buddy failure should not keep the user message
r = requests.post(f"{BASE}/ai/buddy", headers=H(kid["token"]), json={"text": "TEST hello perplexity", "model": "perplexity"})
print("buddy perplexity:", r.status_code, r.text[:160].replace("\n", " "))
hist = requests.get(f"{BASE}/ai/buddy", headers=H(kid["token"]))
print("buddy history:", hist.status_code, hist.text[:200])
requests.post(f"{BASE}/streams/{sid}/end", headers=H(host_tok))
for tk in (teen["token"], kid["token"]):
    requests.delete(f"{BASE}/me", headers=H(tk))
