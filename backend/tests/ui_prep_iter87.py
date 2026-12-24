# Iteration 87 UI prep: admin + ava tokens and one TEST_ studio draft (run from /app/backend so ADMIN_PASSWORD is in env)
import json, os, sys, requests
from dotenv import load_dotenv
load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
F = "/tmp/iter87.json"
cmd = sys.argv[1] if len(sys.argv) > 1 else "prep"
adm = requests.post(f"{API}/auth/login", json={"email": "aremasin@gmail.com", "password": os.environ["ADMIN_PASSWORD"]}).json()
H = {"Authorization": f"Bearer {adm['token']}"}
if cmd == "prep":
    ava = requests.post(f"{API}/auth/login", json={"email": "ava@buddystream.app", "password": "demo1234"}).json()
    g = requests.post(f"{API}/admin/gift-studio", headers=H, json={"name": "TEST_UI87 draft", "coins": 75, "rarity": "rare"}).json()
    json.dump({"admin": adm["token"], "ava": ava["token"], "draft": g["id"]}, open(F, "w"))
    print("draft", g["id"])
if cmd == "list":
    for g in requests.get(f"{API}/admin/gift-studio", headers=H).json()["gifts"]:
        print(g["id"], g["name"], g["published"], g.get("rarity"), g.get("rarity_auto"))
if cmd == "cleanup":
    for g in requests.get(f"{API}/admin/gift-studio", headers=H).json()["gifts"]:
        if g["id"] in sys.argv[2:]:
            print(g["id"], requests.delete(f"{API}/admin/gift-studio/{g['id']}", headers=H).status_code)
