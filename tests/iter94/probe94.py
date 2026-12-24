import json, os, requests, subprocess
from dotenv import load_dotenv
load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
d = json.load(open('/tmp/iter94.json')); H = {"Authorization": f"Bearer {d['ava_token']}"}
j = requests.get(f"{API}/gifts/catalog", headers=H).json()
gl = j if isinstance(j, list) else (j.get('gifts') or list(j.values())[0])
for g in gl[:2]:
    r = requests.get(f"{API}/files/{g['video_path']}", headers=H)
    open(f"/tmp/{g['id']}.mp4", "wb").write(r.content)
    print(g['id'], r.status_code, r.headers.get('content-type'), len(r.content), {k: g.get(k) for k in ('rarity','duration','volume','cues','published','tier')})
    c=r.content; print("hdlr soun:", b"soun" in c[:200000] or b"soun" in c[-200000:], "mp4a:", b"mp4a" in c[:200000] or b"mp4a" in c[-200000:], "moov@", c.find(b"moov"), "mdat@", c.find(b"mdat"))
