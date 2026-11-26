# Iteration 36 UI setup: TEST host live (with frame pusher), TEST viewer, TEST idea author + idea. Writes /tmp/i36.json.
# Usage: python ui_setup_iter36.py | python ui_setup_iter36.py push <seconds> | python ui_setup_iter36.py end
import io
import json
import os
import sys
import time
import uuid

import requests
from PIL import Image
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i36.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
COLS = ["red", "green", "blue", "yellow", "purple", "orange", "pink", "cyan", "white", "gray"]


def jpeg(color):
    b = io.BytesIO()
    Image.new("RGB", (160, 240), color).save(b, "JPEG")
    return b.getvalue()


def reg(name):
    email = f"test_i36ui_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01"}).json()
    requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
    requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
    return {"email": email, "token": r["token"], "id": r["user"]["user_id"], "username": r["user"]["username"]}


if len(sys.argv) > 1 and sys.argv[1] == "push":
    c = json.load(open(F))
    end = time.time() + int(sys.argv[2])
    i = 0
    while time.time() < end:
        requests.post(f"{BASE}/streams/{c['sid']}/frame", headers=H(c["host"]["token"]), files={"file": ("f.jpg", io.BytesIO(jpeg(COLS[i % 10])), "image/jpeg")})
        if i % 5 == 0:
            requests.post(f"{BASE}/streams/{c['sid']}/heartbeat", headers=H(c["host"]["token"]))
        if i % 6 == 3:
            requests.post(f"{BASE}/streams/{c['sid']}/chat", headers=H(c["author"]["token"]), json={"text": "lol hahaha 😂 omg"})
        i += 1
        time.sleep(1)
    sys.exit()

if len(sys.argv) > 1 and sys.argv[1] == "end":
    c = json.load(open(F))
    requests.post(f"{BASE}/streams/{c['sid']}/end", headers=H(c["host"]["token"]))
    db.clip_jobs.delete_many({"stream_id": c["sid"]})
    for f in c.get("fb_ids", []):
        db.feedback.delete_one({"feedback_id": f})
    for k in ("host", "viewer", "author"):
        print(k, requests.delete(f"{BASE}/me", headers=H(c[k]["token"])).status_code)
    sys.exit()

c = {"host": reg("TEST_I36Host"), "viewer": reg("TEST_I36Viewer"), "author": reg("TEST_I36Author")}
c["sid"] = requests.post(f"{BASE}/streams", headers=H(c["host"]["token"]), json={"title": "TEST i36 UI live"}).json()["stream_id"]
txt = f"TEST_ idea please add duets {uuid.uuid4().hex[:4]}"
requests.post(f"{BASE}/feedback", headers=H(c["author"]["token"]), json={"text": txt, "topic": "idea"})
c["fb_ids"] = [db.feedback.find_one({"text": txt})["feedback_id"]]
json.dump(c, open(F, "w"))
print(json.dumps({"sid": c["sid"], "viewer": c["viewer"]["email"], "fb": c["fb_ids"][0]}))
