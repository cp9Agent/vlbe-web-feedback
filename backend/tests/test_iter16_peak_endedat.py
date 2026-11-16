# Iteration 16: peak_viewers via $max on join, ended_at on every way a live ends, saved live minutes correct.
import io
import os
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
ADMIN = ("aremasin@gmail.com", "8643543188")


def jpg(c=(60, 160, 90)):
    b = io.BytesIO(); Image.new("RGB", (64, 64), c).save(b, "JPEG"); return b.getvalue()


def register(tag):
    em = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{tag}"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"h": {"Authorization": f"Bearer {d['token']}"}, "id": d["user"]["user_id"], "token": d["token"]}


@pytest.fixture(scope="module")
def users():
    us = {k: register(k) for k in ("i16host", "i16v1", "i16v2")}
    yield us
    for u in us.values():
        requests.delete(f"{API}/me", headers=u["h"])


def new_live(host, title):
    r = requests.post(f"{API}/streams", headers=host["h"], json={"title": title, "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    requests.post(f"{API}/streams/{sid}/frame", headers=host["h"], files={"file": ("f.jpg", jpg(), "image/jpeg")})
    return sid


def backdate(sid, minutes):
    mdb.streams.update_one({"stream_id": sid}, {"$set": {"created_at": datetime.now(timezone.utc) - timedelta(minutes=minutes)}})


# peak_viewers tracked via $max on join; host join does not count
class TestPeak:
    def test_peak_and_minutes_on_save(self, users):
        host, v1, v2 = users["i16host"], users["i16v1"], users["i16v2"]
        sid = new_live(host, "TEST_i16 peak")
        backdate(sid, 4)
        assert requests.get(f"{API}/streams/{sid}?join=true", headers=host["h"]).json()["viewers"] == 0
        requests.get(f"{API}/streams/{sid}?join=true", headers=v1["h"])
        requests.get(f"{API}/streams/{sid}?join=true", headers=v2["h"])
        doc = mdb.streams.find_one({"stream_id": sid})
        assert doc["peak_viewers"] == 2 and doc["viewers"] == 2
        requests.post(f"{API}/streams/{sid}/leave", headers=v1["h"])
        requests.post(f"{API}/streams/{sid}/leave", headers=v2["h"])
        doc = mdb.streams.find_one({"stream_id": sid})
        assert doc["viewers"] == 0 and doc["peak_viewers"] == 2
        assert requests.post(f"{API}/streams/{sid}/end", headers=host["h"]).status_code == 200
        doc = mdb.streams.find_one({"stream_id": sid})
        assert doc.get("ended_at") is not None
        r = requests.post(f"{API}/streams/{sid}/save", headers=host["h"], json={})
        assert r.status_code == 200, r.text
        live = r.json()["live"]
        assert live["peak_viewers"] == 2
        assert live["minutes"] == 4


# ended_at is set by the sweep (app_closed / paused_timeout) and admin end; minutes stay frozen
class TestEndedAt:
    def test_sweep_app_closed(self, users):
        host = users["i16host"]
        sid = new_live(host, "TEST_i16 sweep")
        backdate(sid, 3)
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"last_heartbeat": datetime.now(timezone.utc) - timedelta(seconds=90)}})
        requests.get(f"{API}/streams", headers=host["h"])  # triggers sweep
        doc = mdb.streams.find_one({"stream_id": sid})
        assert doc["is_live"] is False and doc["ended_reason"] == "app_closed" and doc.get("ended_at")
        g = requests.get(f"{API}/streams/{sid}", headers=host["h"]).json()
        assert g["is_live"] is False
        time.sleep(2)
        r = requests.post(f"{API}/streams/{sid}/save", headers=host["h"], json={})
        assert r.status_code == 200, r.text
        assert r.json()["live"]["minutes"] == 3
        assert requests.post(f"{API}/streams/{sid}/save", headers=host["h"], json={}).status_code == 409

    def test_sweep_paused_timeout(self, users):
        host = users["i16host"]
        sid = new_live(host, "TEST_i16 paused")
        mdb.streams.update_one({"stream_id": sid}, {"$set": {"paused": True, "paused_reason": "minor_detected",
                                                             "paused_at": datetime.now(timezone.utc) - timedelta(minutes=6)}})
        requests.get(f"{API}/streams", headers=host["h"])
        doc = mdb.streams.find_one({"stream_id": sid})
        assert doc["is_live"] is False and doc["ended_reason"] == "paused_timeout" and doc.get("ended_at")

    def test_admin_end(self, users):
        host = users["i16host"]
        sid = new_live(host, "TEST_i16 admin")
        a = requests.post(f"{API}/auth/login", json={"email": ADMIN[0], "password": ADMIN[1]}).json()
        r = requests.post(f"{API}/admin/streams/{sid}/end", headers={"Authorization": f"Bearer {a['token']}"})
        assert r.status_code == 200
        doc = mdb.streams.find_one({"stream_id": sid})
        assert doc["is_live"] is False and doc["ended_reason"] == "admin" and doc.get("ended_at")

    def test_new_live_ends_previous_with_ended_at(self, users):
        host = users["i16host"]
        old = new_live(host, "TEST_i16 old")
        new = new_live(host, "TEST_i16 new")
        doc = mdb.streams.find_one({"stream_id": old})
        assert doc["is_live"] is False
        assert doc.get("ended_at") is not None, "starting a new live ends the old one without ended_at"
        requests.post(f"{API}/streams/{new}/end", headers=host["h"])
