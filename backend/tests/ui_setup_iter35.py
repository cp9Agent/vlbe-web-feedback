# Iteration 35 UI setup: TEST adult user (feedback/alerts/discord UI). Writes /tmp/i35.json. Teardown: python ui_setup_iter35.py end
import json
import os
import sys
import uuid

import requests
from pymongo import MongoClient

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
F = "/tmp/i35.json"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]

if len(sys.argv) > 1 and sys.argv[1] == "end":
    c = json.load(open(F))
    for f in db.feedback.find({"user_id": c["user"]["id"]}, {"feedback_id": 1}):
        db.feedback.delete_one({"feedback_id": f["feedback_id"]})
    for a in c.get("alert_ids", []):
        db.app_alerts.delete_one({"alert_id": a})
    tok = requests.post(f"{BASE}/auth/login", json={"email": c["user"]["email"], "password": "test1234"}).json().get("token")
    print("user", requests.delete(f"{BASE}/me", headers=H(tok)).status_code)
    sys.exit()

email = f"test_i35ui_{uuid.uuid4().hex[:8]}@example.com"
r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": "TEST_I35Ui", "birthdate": "1990-01-01"}).json()
requests.patch(f"{BASE}/me", headers=H(r["token"]), json={"tutorial": "done"})
requests.post(f"{BASE}/me/live-tutorial-done", headers=H(r["token"]))
c = {"user": {"email": email, "token": r["token"], "id": r["user"]["user_id"]}, "alert_ids": []}
json.dump(c, open(F, "w"))
print(json.dumps(c))
