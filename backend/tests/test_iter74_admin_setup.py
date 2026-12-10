# Iteration 74: Admin Setup — LiveKit status check + App Store reviewer demo account
import os
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", os.environ.get("EXPO_BACKEND_URL", "")).rstrip("/")
ADMIN_EMAIL = "aremasin@gmail.com"
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD")
REVIEWER = "appreview@vibelive.vip"


def _login(email, pw):
    return requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": pw}, timeout=30)


@pytest.fixture(scope="module")
def admin_h():
    if not ADMIN_PASSWORD:
        pytest.skip("ADMIN_PASSWORD not set")
    r = _login(ADMIN_EMAIL, ADMIN_PASSWORD)
    if r.status_code != 200:
        pytest.skip(f"admin login failed {r.status_code}")
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def user_h():
    r = _login("maya@buddystream.app", "demo1234")
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['token']}"}


# ---- LiveKit status ----
class TestLiveKitStatus:
    def test_admin_gets_status(self, admin_h):
        r = requests.get(f"{BASE_URL}/api/admin/livekit-status", headers=admin_h, timeout=30)
        assert r.status_code == 200
        d = r.json()
        assert set(["ready", "configured", "message"]) <= set(d)
        assert d["ready"] is False and d["configured"] is False  # preview keys are invalid
        assert isinstance(d["message"], str) and d["message"]

    def test_non_admin_forbidden(self, user_h):
        r = requests.get(f"{BASE_URL}/api/admin/livekit-status", headers=user_h, timeout=30)
        assert r.status_code == 403

    def test_no_auth(self):
        r = requests.get(f"{BASE_URL}/api/admin/livekit-status", timeout=30)
        assert r.status_code in (401, 403)


# ---- Reviewer account ----
class TestReviewer:
    def test_non_admin_forbidden(self, user_h):
        assert requests.get(f"{BASE_URL}/api/admin/reviewer-account", headers=user_h, timeout=30).status_code == 403
        assert requests.post(f"{BASE_URL}/api/admin/reviewer-account", headers=user_h, timeout=30).status_code == 403

    def test_reset_flow(self, admin_h):
        r1 = requests.post(f"{BASE_URL}/api/admin/reviewer-account", headers=admin_h, timeout=30)
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["email"] == REVIEWER and len(d1["password"]) >= 10
        l1 = _login(REVIEWER, d1["password"])
        assert l1.status_code == 200
        old_token = l1.json()["token"]
        r2 = requests.post(f"{BASE_URL}/api/admin/reviewer-account", headers=admin_h, timeout=30)
        assert r2.status_code == 200
        p2 = r2.json()["password"]
        assert p2 != d1["password"]
        # old password stops working
        assert _login(REVIEWER, d1["password"]).status_code == 401
        # old token invalidated (token_version bump)
        assert requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {old_token}"}, timeout=30).status_code == 401
        l2 = _login(REVIEWER, p2)
        assert l2.status_code == 200
        u = l2.json()["user"]
        assert u["is_minor"] is False
        assert not u.get("needs_birthday")
        h = {"Authorization": f"Bearer {l2.json()['token']}"}
        uid = u["user_id"]
        posts = requests.get(f"{BASE_URL}/api/users/{uid}/posts", headers=h, timeout=30)
        assert posts.status_code == 200
        assert len(posts.json()) == 3
        sch = requests.get(f"{BASE_URL}/api/users/{uid}/scheduled-lives", headers=h, timeout=30)
        assert sch.status_code == 200 and len(sch.json()) >= 1
        assert requests.get(f"{BASE_URL}/api/feed", headers=h, timeout=30).status_code == 200
        g = requests.get(f"{BASE_URL}/api/admin/reviewer-account", headers=admin_h, timeout=30).json()
        assert g == {"email": REVIEWER, "exists": True, "posts": 3}
        # idempotent: no duplicate posts/schedules after multiple resets
        assert len(sch.json()) == 1
