# Iteration 30 probe: scan read endpoints (as sam) for other users' email/phone/birthdate leaks
import os
import re
import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
t = requests.post(f"{BASE}/auth/login", json={"email": "sam@buddystream.app", "password": "demo1234"}).json()["token"]
H = {"Authorization": f"Bearer {t}"}
me = requests.get(f"{BASE}/auth/me", headers=H).json()
uid = me["user_id"]
users = requests.get(f"{BASE}/users", headers=H).json()
ulist = users if isinstance(users, list) else users.get("users", [])
other = ulist[0]["user_id"] if ulist else uid
feed = requests.get(f"{BASE}/feed", headers=H).json()
fl = feed if isinstance(feed, list) else feed.get("posts", [])
pid = fl[0]["post_id"] if fl else None
streams = requests.get(f"{BASE}/streams", headers=H).json()
sl = streams if isinstance(streams, list) else streams.get("streams", [])
sid = sl[0]["stream_id"] if sl else None
eps = ["/users", f"/users/{other}", f"/users/{other}/posts", f"/users/{other}/follows", f"/users/{other}/top-supporters", "/feed", "/streams", "/conversations",
       f"/users/{uid}/follows?kind=following"]
if pid:
    eps += [f"/posts/{pid}", f"/posts/{pid}/comments"]
if sid:
    eps += [f"/streams/{sid}", f"/streams/{sid}/chat", f"/streams/{sid}/live"]
pat = re.compile(r'"(email|phone|birthdate|password_hash)"\s*:\s*("[^"]*"|null)')
for ep in eps:
    r = requests.get(f"{BASE}{ep}", headers=H)
    hits = [m for m in pat.findall(r.text)]
    emails = set(re.findall(r"[a-z0-9._]+@[a-z0-9.]+\.[a-z]+", r.text)) - {me.get("email")}
    print(ep, r.status_code, "PII keys:", hits[:5], "emails:", list(emails)[:5])
