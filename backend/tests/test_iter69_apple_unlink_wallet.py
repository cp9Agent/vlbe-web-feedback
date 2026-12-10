# Iteration 69: Apple sign-in authorization_code, DELETE /api/me Apple revoke path, app.json privacy manifest
import json
import os
import uuid

import pytest
import requests
from pymongo import MongoClient


def _env(path, key):
    for line in open(path):
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip().strip('"')
    return None


BASE_URL = (os.environ.get("EXPO_BACKEND_URL") or _env("/app/frontend/.env", "EXPO_PUBLIC_BACKEND_URL")).rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL") or _env("/app/backend/.env", "MONGO_URL")
DB_NAME = os.environ.get("DB_NAME") or _env("/app/backend/.env", "DB_NAME")


@pytest.fixture(scope="module")
def db():
    c = MongoClient(MONGO_URL)
    yield c[DB_NAME]
    c.close()


def _register():
    email = f"test_iter69_{uuid.uuid4().hex[:10]}@example.com"
    r = requests.post(f"{BASE_URL}/api/auth/register", json={"email": email, "password": "test1234", "name": "TEST_iter69", "birthdate": "1995-01-01"}, timeout=20)
    assert r.status_code == 200, r.text
    d = r.json()
    return email, d["token"], d["user"]["user_id"]


# Apple sign-in endpoint
class TestAppleAuth:
    def test_invalid_token_with_authorization_code_401(self):
        r = requests.post(f"{BASE_URL}/api/auth/apple", json={"identity_token": "not.a.jwt", "authorization_code": "c0de123"}, timeout=20)
        assert r.status_code == 401, r.text
        assert "Apple" in r.json().get("detail", "")

    def test_invalid_token_without_code_401(self):
        r = requests.post(f"{BASE_URL}/api/auth/apple", json={"identity_token": "abc"}, timeout=20)
        assert r.status_code == 401

    def test_null_authorization_code_accepted_by_schema(self):
        r = requests.post(f"{BASE_URL}/api/auth/apple", json={"identity_token": "abc", "authorization_code": None, "name": None, "email": None}, timeout=20)
        assert r.status_code == 401  # not 422

    def test_missing_identity_token_422(self):
        r = requests.post(f"{BASE_URL}/api/auth/apple", json={"authorization_code": "x"}, timeout=20)
        assert r.status_code == 422


# DELETE /api/me
class TestDeleteMe:
    def test_delete_plain_registered_user(self, db):
        email, token, uid = _register()
        h = {"Authorization": f"Bearer {token}"}
        assert requests.get(f"{BASE_URL}/api/auth/me", headers=h, timeout=20).status_code == 200
        r = requests.delete(f"{BASE_URL}/api/me", headers=h, timeout=20)
        assert r.status_code == 200, r.text
        assert r.json() == {"deleted": True}
        assert db.users.find_one({"user_id": uid}) is None
        assert requests.get(f"{BASE_URL}/api/auth/me", headers=h, timeout=20).status_code == 401
        assert requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": "test1234"}, timeout=20).status_code in (400, 401)

    def test_delete_with_apple_refresh_token_no_keys(self, db):
        email, token, uid = _register()
        db.users.update_one({"user_id": uid}, {"$set": {"apple_refresh_token": "TEST_fake_refresh", "apple_sub": f"TEST_sub_{uid}"}})
        h = {"Authorization": f"Bearer {token}"}
        r = requests.delete(f"{BASE_URL}/api/me", headers=h, timeout=20)
        assert r.status_code == 200, r.text
        assert r.json().get("deleted") is True
        assert db.users.find_one({"user_id": uid}) is None

    def test_delete_requires_auth(self):
        assert requests.delete(f"{BASE_URL}/api/me", timeout=20).status_code == 401


# app.json privacy manifest
class TestAppJson:
    def test_privacy_manifest(self):
        d = json.load(open("/app/frontend/app.json"))["expo"]["ios"]
        pm = d["privacyManifests"]
        assert pm["NSPrivacyTracking"] is False
        types = {t["NSPrivacyAccessedAPIType"] for t in pm["NSPrivacyAccessedAPITypes"]}
        assert {"NSPrivacyAccessedAPICategoryUserDefaults", "NSPrivacyAccessedAPICategoryFileTimestamp"} <= types
        assert all(t["NSPrivacyAccessedAPITypeReasons"] for t in pm["NSPrivacyAccessedAPITypes"])
        assert d["config"]["usesNonExemptEncryption"] is False


# Regression: wallet APIs used by web pay methods
class TestWalletRegression:
    def test_catalog_and_providers(self):
        email, token, uid = _register()
        h = {"Authorization": f"Bearer {token}"}
        try:
            cat = requests.get(f"{BASE_URL}/api/gifts/catalog", headers=h, timeout=20)
            assert cat.status_code == 200 and len(cat.json()["packs"]) > 0
            prov = requests.get(f"{BASE_URL}/api/payments/providers", headers=h, timeout=20)
            assert prov.status_code == 200 and "paypal" in prov.json()
            w = requests.get(f"{BASE_URL}/api/wallet", headers=h, timeout=20)
            assert w.status_code == 200 and "coins" in w.json()
        finally:
            requests.delete(f"{BASE_URL}/api/me", headers=h, timeout=20)
