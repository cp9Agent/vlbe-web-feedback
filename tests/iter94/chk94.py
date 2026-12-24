import json, os, requests
from dotenv import load_dotenv
load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
d = json.load(open('/tmp/iter94.json'))
H = {"Authorization": f"Bearer {d['ava_token']}"}
w = requests.get(f"{API}/wallet", headers=H); print("wallet", w.status_code, {k: v for k, v in w.json().items() if 'coin' in k or 'balance' in k})
g = requests.get(f"{API}/gifts/catalog", headers=H)
print("gifts", g.status_code)
j=g.json(); gl = j if isinstance(j, list) else (j.get('gifts') or j.get('catalog') or list(j.values())[0])
for x in gl[:20]:
    print(x.get('id'), x.get('name'), x.get('coins'), 'video' if x.get('video_path') else '-', x.get('video_audio'), x.get('duration'))
