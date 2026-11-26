# Iteration 33 UI setup: TEST host live with green-screen wallpaper, TEST viewer; loop pushes frames (~350ms) + heartbeat. Writes /tmp/i33.json.
# Teardown: python ui_setup_iter33.py end
import io
import json
import os
import sys
import time
import uuid

import requests
from PIL import Image

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i33.json"
PERSON = open(os.path.join(os.path.dirname(__file__), "assets", "person.jpg"), "rb").read()

if len(sys.argv) > 1 and sys.argv[1] == "end":
    c = json.load(open(F))
    print("end", requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"])).status_code)
    for k in ("host", "viewer"):
        tok = requests.post(f"{BASE}/auth/login", json={"email": c[k]["email"], "password": "test1234"}).json().get("token")
        print(k, requests.delete(f"{BASE}/me", headers=H(tok)).status_code)
    sys.exit()


def reg(name):
    email = f"test_i33ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"]}


c = {k: reg(f"TEST_I33{k.title()}") for k in ("host", "viewer")}
h = H(c["host"]["token"])
c["sid"] = requests.post(f"{BASE}/streams", headers=h, json={"title": "TEST i33 ui live"}).json()["stream_id"]
if "--wp" in sys.argv:
    b = io.BytesIO(); Image.new("RGB", (320, 480), (0, 90, 200)).save(b, "JPEG")
    up = requests.post(f"{BASE}/upload", headers=h, files={"file": ("wp.jpg", b.getvalue(), "image/jpeg")}).json()
    print("wp", requests.put(f"{BASE}/streams/{c['sid']}/wallpaper", headers=h, json={"path": up["path"]}, timeout=60).status_code)
json.dump(c, open(F, "w"))
print(json.dumps(c), flush=True)
dur = float(next((a for a in sys.argv[1:] if a.replace(".", "").isdigit()), 600))
end = time.time() + dur
n = 0
while time.time() < end:
    try:
        t0 = time.time()
        requests.post(f"{BASE}/streams/{c['sid']}/frame", headers=h, files={"file": ("f.jpg", PERSON, "image/jpeg")}, timeout=10)
        n += 1
        if n % 8 == 0:
            requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=h, timeout=5)
        time.sleep(max(0.05, 0.35 - (time.time() - t0)))
    except requests.RequestException as e:
        print("loop err", e, flush=True)
