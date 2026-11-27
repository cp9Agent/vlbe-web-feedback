# Iteration 57: Shared colour schemes (PUT /me/scheme, GET /users/{uid}, POST /users/{uid}/scheme/applied)
import os
import uuid

import pytest
import requests

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
FIVE = ["#112233", "#aabbcc", "#FF0000", "#00ff00", "#0000FF"]


def reg(name):
    email = f"test_it57_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"token": d["token"], "id": d["user"]["user_id"]}


@pytest.fixture(scope="module")
def users():
    a, b = reg("TEST_Streamer57"), reg("TEST_Fan57")
    yield a, b
    from pymongo import MongoClient
    db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
    db.users.delete_many({"user_id": {"$in": [a["id"], b["id"]]}})


# Share scheme validation + persistence
class TestShareScheme:
    def test_share_valid(self, users):
        a, _ = users
        r = requests.put(f"{BASE}/me/scheme", json={"label": "  TEST   Neon  ", "colors": FIVE}, headers=H(a["token"]))
        assert r.status_code == 200, r.text
        sc = r.json()["shared_scheme"]
        assert sc["label"] == "TEST Neon"
        assert sc["colors"] == [c.upper() for c in FIVE]

    @pytest.mark.parametrize("cols", [FIVE[:4], FIVE + ["#000000"], ["#12345", *FIVE[1:]], ["red", *FIVE[1:]], ["#GGGGGG", *FIVE[1:]], []])
    def test_share_invalid(self, users, cols):
        a, _ = users
        r = requests.put(f"{BASE}/me/scheme", json={"label": "x", "colors": cols}, headers=H(a["token"]))
        assert r.status_code == 400, r.text

    def test_default_label(self, users):
        a, _ = users
        r = requests.put(f"{BASE}/me/scheme", json={"label": "   ", "colors": FIVE}, headers=H(a["token"]))
        assert r.status_code == 200
        assert r.json()["shared_scheme"]["label"].endswith("scheme")

    def test_label_truncated(self, users):
        a, _ = users
        r = requests.put(f"{BASE}/me/scheme", json={"label": "TEST_" + "y" * 60, "colors": FIVE}, headers=H(a["token"]))
        assert r.status_code == 200 and len(r.json()["shared_scheme"]["label"]) == 30

    def test_unauth(self):
        assert requests.put(f"{BASE}/me/scheme", json={"colors": FIVE}).status_code in (401, 403)

    def test_visible_to_fan_without_uses(self, users):
        a, b = users
        requests.put(f"{BASE}/me/scheme", json={"label": "TEST Neon", "colors": FIVE}, headers=H(a["token"]))
        r = requests.get(f"{BASE}/users/{a['id']}", headers=H(b["token"]))
        assert r.status_code == 200
        d = r.json()
        assert d["shared_scheme"]["label"] == "TEST Neon"
        assert "shared_scheme_uses" not in d

    def test_owner_sees_uses(self, users):
        a, _ = users
        d = requests.get(f"{BASE}/users/{a['id']}", headers=H(a["token"])).json()
        assert d["shared_scheme_uses"] == 0

    def test_applied_increments(self, users):
        a, b = users
        assert requests.post(f"{BASE}/users/{a['id']}/scheme/applied", headers=H(b["token"])).json() == {"ok": True}
        requests.post(f"{BASE}/users/{a['id']}/scheme/applied", headers=H(b["token"]))
        assert requests.get(f"{BASE}/users/{a['id']}", headers=H(a["token"])).json()["shared_scheme_uses"] == 1  # each fan counted once

    def test_self_apply_no_increment(self, users):
        a, _ = users
        requests.post(f"{BASE}/users/{a['id']}/scheme/applied", headers=H(a["token"]))
        assert requests.get(f"{BASE}/users/{a['id']}", headers=H(a["token"])).json()["shared_scheme_uses"] == 1

    def test_auth_me_exposes_shared_scheme(self, users):
        # Settings share switch reads user.shared_scheme from /auth/me
        a, _ = users
        d = requests.get(f"{BASE}/auth/me", headers=H(a["token"])).json()
        assert (d.get("shared_scheme") or {}).get("label") == "TEST Neon", f"/auth/me keys missing shared_scheme: {sorted(d)[:60]}"

    def test_clear(self, users):
        a, b = users
        r = requests.put(f"{BASE}/me/scheme", json={"clear": True}, headers=H(a["token"]))
        assert r.status_code == 200 and r.json() == {"shared_scheme": None}
        assert requests.get(f"{BASE}/users/{a['id']}", headers=H(b["token"])).json()["shared_scheme"] is None

    def test_applied_after_clear_no_increment(self, users):
        a, b = users
        requests.post(f"{BASE}/users/{a['id']}/scheme/applied", headers=H(b["token"]))
        assert requests.get(f"{BASE}/users/{a['id']}", headers=H(a["token"])).json()["shared_scheme_uses"] == 0  # clearing resets the count

    def test_applied_unknown_user(self, users):
        _, b = users
        r = requests.post(f"{BASE}/users/nonexistent_xyz/scheme/applied", headers=H(b["token"]))
        print("unknown uid applied ->", r.status_code, r.text)
        assert r.status_code in (200, 404)
