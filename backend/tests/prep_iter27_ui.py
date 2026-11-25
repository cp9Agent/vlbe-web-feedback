# UI prep for iteration 27 (viewer live clips): TEST adult host live with frames. Usage: prep | beat N | cleanup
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
STATE = "/tmp/iter27_ui.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
COLORS = ["red", "green", "blue", "orange", "purple", "teal", "pink", "navy"]


def H(t):
    return {"Authorization": f"Bearer {t}"}


def beat(st, i):
    b = io.BytesIO()
    Image.new("RGB", (240, 320), COLORS[i % len(COLORS)]).save(b, "JPEG")
    requests.post(f"{BASE}/streams/{st['sid']}/frame", headers=H(st["host"]["token"]), files={"file": ("f.jpg", io.BytesIO(b.getvalue()), "image/jpeg")})


if sys.argv[1] == "prep":
    email = f"test_cliphost_{uuid.uuid4().hex[:6]}@example.com"
    d = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_ClipHost", "birthdate": "1992-03-03"}).json()
    requests.patch(f"{BASE}/me", headers=H(d["token"]), json={"tutorial": "done"})
    st = {"host": {"email": email, "token": d["token"], "id": d["user"]["user_id"]}}
    st["sid"] = requests.post(f"{BASE}/streams", headers=H(d["token"]), json={"title": "TEST iter27 clip"}).json()["stream_id"]
    beat(st, 0)
    json.dump(st, open(STATE, "w"))
    print(json.dumps({"sid": st["sid"], "host": email, "host_id": st["host"]["id"]}))
elif sys.argv[1] == "beat":
    st = json.load(open(STATE))
    for i in range(int(sys.argv[2]) if len(sys.argv) > 2 else 60):
        beat(st, i)
        time.sleep(1)
else:
    st = json.load(open(STATE))
    print("end", requests.post(f"{BASE}/streams/{st['sid']}/end", headers=H(st["host"]["token"])).status_code)
    print("clip_jobs", db.clip_jobs.delete_many({"stream_id": st["sid"]}).deleted_count)
    print("files", db.files.update_many({"storage_path": {"$regex": f"/clips/{st['sid']}/"}}, {"$set": {"is_deleted": True}}).modified_count)
    print("host del", requests.delete(f"{BASE}/me", headers=H(st["host"]["token"])).status_code)
