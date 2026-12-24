# Iteration 97: start a fresh TEST_ maya live and keep its heartbeat alive for N seconds (UI full-screen tests). Records sid in /tmp/iter97_ui.json (old sids kept in 'old_sids').
import json, os, sys, time
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
F = '/tmp/iter97_ui.json'
d = json.load(open(F))
H = {"Authorization": f"Bearer {d['mtok']}"}
r = requests.post(f"{API}/streams", json={"title": "TEST_ full screen memory"}, headers=H)
print(r.status_code, r.text[:120], flush=True)
d.setdefault("old_sids", []).append(d["sid"])
d["sid"] = r.json()["stream_id"]
json.dump(d, open(F, "w"))
end = time.time() + int(sys.argv[1] if len(sys.argv) > 1 else 240)
while time.time() < end:
    requests.post(f"{API}/streams/{d['sid']}/heartbeat", headers=H)
    time.sleep(5)
print("hb done", flush=True)
