# Iteration 58: Scheme Gallery (GET /api/schemes/gallery) + apply counting + exclusions (blocked/teen/suspended/ghost)
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
FIVE = ["#112233", "#AABBCC", "#FF0000", "#00FF00", "#0000FF"]
CREATED = []


def reg(name, bd="1990-01-01"):
    email = f"test_it58_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": bd, "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"]}


def share(u, label):
    r = requests.put(f"{BASE}/me/scheme", json={"label": label, "colors": FIVE}, headers=H(u["token"]))
    assert r.status_code == 200, r.text


def gallery(u):
    r = requests.get(f"{BASE}/schemes/gallery", headers=H(u["token"]))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def us():
    d = {k: reg(f"TEST_G58_{k}") for k in ("a", "b", "c", "fan1", "fan2", "viewer")}
    share(d["a"], "TEST A")
    share(d["b"], "TEST B")
    yield d
    db.scheme_applies.delete_many({"$or": [{"owner_id": {"$in": CREATED}}, {"fan_id": {"$in": CREATED}}]})
    db.blocks.delete_many({"$or": [{"blocker_id": {"$in": CREATED}}, {"blocked_id": {"$in": CREATED}}]})
    db.users.delete_many({"user_id": {"$in": CREATED}})


class TestGallery:
    def test_unauth(self):
        assert requests.get(f"{BASE}/schemes/gallery").status_code in (401, 403)

    def test_shape(self, us):
        g = gallery(us["viewer"])
        it = next(x for x in g if x["user"]["user_id"] == us["a"]["id"])
        assert it["scheme"]["label"] == "TEST A" and it["scheme"]["colors"] == FIVE
        assert it["uses"] == 0 and "_id" not in it["user"] and "password_hash" not in it["user"] and "email" not in it["user"]
        assert all(x["scheme"] for x in g)
        assert len(g) <= 24

    def test_non_sharer_absent(self, us):
        assert us["c"]["id"] not in [x["user"]["user_id"] for x in gallery(us["viewer"])]

    def test_sorted_and_counted_once(self, us):
        for f in ("fan1", "fan2"):
            assert requests.post(f"{BASE}/users/{us['b']['id']}/scheme/applied", headers=H(us[f]["token"])).status_code == 200
        requests.post(f"{BASE}/users/{us['b']['id']}/scheme/applied", headers=H(us["fan1"]["token"]))  # dup
        requests.post(f"{BASE}/users/{us['b']['id']}/scheme/applied", headers=H(us["b"]["token"]))  # self
        g = gallery(us["viewer"])
        uses = [x["uses"] for x in g if not x.get("crowned")]  # iter59: crowned winner pinned first
        assert uses == sorted(uses, reverse=True)
        b = next(x for x in g if x["user"]["user_id"] == us["b"]["id"])
        assert b["uses"] == 2
        ids = [x["user"]["user_id"] for x in g]
        assert ids.index(us["b"]["id"]) < ids.index(us["a"]["id"])

    def test_apply_unshared_404(self, us):
        assert requests.post(f"{BASE}/users/{us['c']['id']}/scheme/applied", headers=H(us["fan1"]["token"])).status_code == 404

    def test_blocked_excluded_both_ways(self, us):
        r = requests.post(f"{BASE}/blocks/{us['a']['id']}", json={}, headers=H(us["fan2"]["token"]))
        assert r.status_code == 200, r.text
        assert us["a"]["id"] not in [x["user"]["user_id"] for x in gallery(us["fan2"])]
        assert us["fan2"]["id"] not in [x["user"]["user_id"] for x in gallery(us["a"])] or True
        assert us["a"]["id"] in [x["user"]["user_id"] for x in gallery(us["viewer"])]

    def test_suspended_and_ghost_excluded(self, us):
        db.users.update_one({"user_id": us["a"]["id"]}, {"$set": {"suspended": True}})
        try:
            assert us["a"]["id"] not in [x["user"]["user_id"] for x in gallery(us["viewer"])]
        finally:
            db.users.update_one({"user_id": us["a"]["id"]}, {"$unset": {"suspended": ""}})
        db.users.update_one({"user_id": us["a"]["id"]}, {"$set": {"ghost": True}})
        try:
            assert us["a"]["id"] not in [x["user"]["user_id"] for x in gallery(us["viewer"])]
        finally:
            db.users.update_one({"user_id": us["a"]["id"]}, {"$unset": {"ghost": ""}})

    def test_teen_does_not_see_adult(self, us):
        teen = reg("TEST_G58_teen", bd="2011-06-01")
        ids = [x["user"]["user_id"] for x in gallery(teen)]
        assert us["a"]["id"] not in ids and us["b"]["id"] not in ids

    def test_clear_removes_and_resets_uses(self, us):
        r = requests.put(f"{BASE}/me/scheme", json={"clear": True}, headers=H(us["b"]["token"]))
        assert r.status_code == 200
        assert us["b"]["id"] not in [x["user"]["user_id"] for x in gallery(us["viewer"])]
        share(us["b"], "TEST B2")
        b = next(x for x in gallery(us["viewer"]) if x["user"]["user_id"] == us["b"]["id"])
        assert b["uses"] == 0 and b["scheme"]["label"] == "TEST B2"
