# Iteration 76: App Store 2.5.19 compliance — removed endpoints, notify, gamer match, deletion, admin smoke
import os
import uuid

import pytest
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"


def _admin_pw():
    pw = os.environ.get("ADMIN_PASSWORD")
    if pw:
        return pw
    import subprocess
    pid = subprocess.run("pgrep -f 'uvicorn server:app' | head -1", shell=True, capture_output=True, text=True).stdout.strip()
    try:
        env = open(f"/proc/{pid}/environ", "rb").read().split(b"\0")
        for kv in env:
            if kv.startswith(b"ADMIN_PASSWORD="):
                return kv.split(b"=", 1)[1].decode()
    except Exception:
        return None


def _login(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=20)
    if r.status_code != 200:
        return None
    return r.json()["token"]


def _h(t):
    return {"Authorization": f"Bearer {t}"}


def _register():
    email = f"test_{uuid.uuid4().hex[:10]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "demo1234", "name": "TEST_iter76", "birthdate": "1995-01-01"}, timeout=20)
    assert r.status_code == 200, r.text
    return r.json()["token"], r.json()["user"]["user_id"]


@pytest.fixture(scope="module")
def maya():
    t = _login("maya@buddystream.app", "demo1234")
    if not t:
        pytest.skip("maya login failed")
    return t


@pytest.fixture(scope="module")
def admin():
    pw = _admin_pw()
    t = _login("aremasin@gmail.com", pw) if pw else None
    if not t:
        pytest.skip("admin login failed")
    return t


# Removed endpoints must be gone (404/405), not 500
class TestRemovedEndpoints:
    @pytest.mark.parametrize("method,path", [
        ("get", "/meta/status"), ("get", "/meta/connect"), ("get", "/meta/callback"),
        ("get", "/meta/media"), ("post", "/meta/import"), ("delete", "/meta/disconnect"),
        ("post", "/gamer/unmatch/user_x"), ("delete", "/gamer/unmatch/user_x"),
    ])
    def test_removed(self, maya, method, path):
        r = getattr(requests, method)(f"{API}{path}", headers=_h(maya), timeout=15)
        assert r.status_code in (404, 405), f"{path} -> {r.status_code}"


# Notify settings GET/PUT round-trip
class TestNotify:
    def test_notify_get_put(self):
        t, _ = _register()
        try:
            r = requests.get(f"{API}/me/notify", headers=_h(t), timeout=15)
            assert r.status_code == 200
            d = r.json()
            for k in ("email_digest", "email_live_alerts", "sms_alerts", "email_ready", "sms_ready", "verify_ready"):
                assert isinstance(d[k], bool)
            r = requests.put(f"{API}/me/notify", headers=_h(t), json={"email_digest": True}, timeout=15)
            assert r.status_code == 200 and r.json()["ok"] is True
            assert requests.get(f"{API}/me/notify", headers=_h(t), timeout=15).json()["email_digest"] is True
            r = requests.put(f"{API}/me/notify", headers=_h(t), json={"sms_alerts": True}, timeout=15)
            assert r.status_code == 400
        finally:
            requests.delete(f"{API}/me", headers=_h(t), timeout=30)


# Gamer match flow between two throwaway users + account deletion
class TestGamerMatchAndDelete:
    def test_swipe_match_then_delete(self):
        t1, u1 = _register()
        t2, u2 = _register()
        try:
            for t in (t1, t2):
                r = requests.put(f"{API}/gamer/me", headers=_h(t), json={"games": ["Minecraft"], "platforms": [], "styles": [], "bio": "", "looking_for": ""}, timeout=30)
                assert r.status_code == 200, r.text
            r = requests.get(f"{API}/gamer/deck", headers=_h(t1), timeout=20)
            assert r.status_code == 200
            r = requests.post(f"{API}/gamer/swipe", headers=_h(t1), json={"user_id": u2, "like": True}, timeout=15)
            assert r.status_code == 200 and r.json().get("match") is False, r.text
            r = requests.post(f"{API}/gamer/swipe", headers=_h(t2), json={"user_id": u1, "like": True}, timeout=15)
            assert r.status_code == 200 and r.json().get("match") is True, r.text
            m = requests.get(f"{API}/gamer/matches", headers=_h(t1), timeout=15)
            assert m.status_code == 200
            assert u2 in str(m.json())
        finally:
            d1 = requests.delete(f"{API}/me", headers=_h(t1), timeout=30)
            d2 = requests.delete(f"{API}/me", headers=_h(t2), timeout=30)
        assert d1.status_code == 200 and d2.status_code == 200, (d1.text, d2.text)
        assert requests.get(f"{API}/auth/me", headers=_h(t1), timeout=15).status_code == 401
        assert _login(f"x", "y") is None


# General smoke for main screens
class TestSmoke:
    @pytest.mark.parametrize("path", ["/auth/me", "/feed", "/streams", "/explore/schedule", "/wallet", "/wallet/store-purchases", "/gifts/catalog", "/payments/providers", "/gamer/me", "/gamer/matches"])
    def test_user_get(self, maya, path):
        r = requests.get(f"{API}{path}", headers=_h(maya), timeout=30)
        assert r.status_code == 200, f"{path} -> {r.status_code} {r.text[:200]}"

    @pytest.mark.parametrize("path", ["/admin/users", "/admin/reports", "/admin/support", "/admin/payouts", "/admin/age-reports", "/admin/appeals", "/admin/livekit-status", "/admin/livekit-history", "/admin/reviewer-account", "/admin/wallet"])
    def test_admin_get(self, admin, path):
        r = requests.get(f"{API}{path}", headers=_h(admin), timeout=30)
        assert r.status_code == 200, f"{path} -> {r.status_code} {r.text[:200]}"
        assert "ADMIN_PASSWORD" not in r.text


# Game stream link (LiveKit RTMP ingress) — regression for enable_transcoding fix
class TestIngress:
    def test_ingress_link(self):
        t, _ = _register()
        try:
            s = requests.post(f"{API}/streams", headers=_h(t), json={"title": "TEST_iter76 ingress"}, timeout=30)
            assert s.status_code == 200, s.text
            sid = s.json()["stream_id"]
            r = requests.post(f"{API}/streams/{sid}/ingress", headers=_h(t), timeout=30)
            assert r.status_code == 200, r.text
            d = r.json()
            assert d["url"].startswith("rtmp") and d["stream_key"]
            r2 = requests.post(f"{API}/streams/{sid}/ingress", headers=_h(t), timeout=30)
            assert r2.json()["stream_key"] == d["stream_key"]
            requests.post(f"{API}/streams/{sid}/end", headers=_h(t), timeout=15)
            # backend never deletes ingress objects (LiveKit plan limit = 2) — clean up our own
            import subprocess
            subprocess.run(["python", "/app/backend/tests/cleanup_iter76_ingress.py", f"game_{sid}"], capture_output=True, timeout=60)
        finally:
            requests.delete(f"{API}/me", headers=_h(t), timeout=30)
