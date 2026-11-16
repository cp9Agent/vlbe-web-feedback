# Iteration 19: retest of iter18 fixes - cross-age 404s on stream chat / comments / messages / frames, kicked 403s, report-age idempotency
# Run: set -a; . frontend/.env; set +a; pytest backend/tests/test_iter19_age_kick_fixes.py -n 0 -v   (tests share module state)
import io
import os
import uuid
from datetime import date

import pytest
import requests

BASE = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")).rstrip("/") + "/api"
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")
S = {}
CREATED = []


def h(tok):
    return {"Authorization": f"Bearer {tok}"}


def yrs_ago(n):
    t = date.today()
    return t.replace(year=t.year - n, day=min(t.day, 28)).isoformat()


def reg(tag, bd):
    email = f"test_{tag}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{tag}", "birthdate": bd})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["token"])
    return {"token": d["token"], "id": d["user"]["user_id"]}


def post_with_image(tok, caption):
    up = requests.post(f"{BASE}/upload", headers=h(tok), files={"file": ("a.png", io.BytesIO(PNG), "image/png")})
    assert up.status_code == 200, up.text
    path = up.json().get("path") or up.json().get("storage_path")
    p = requests.post(f"{BASE}/posts", headers=h(tok), json={"image": path, "caption": caption})
    assert p.status_code == 200, p.text
    return p.json()["post_id"]


def beat():
    requests.post(f"{BASE}/streams/{S['sid']}/frame", headers=h(S["host"]["token"]), files={"file": ("f.jpg", io.BytesIO(PNG), "image/jpeg")})


@pytest.fixture(scope="module", autouse=True)
def setup_teardown():
    S["host"] = reg("host", "1995-01-01")
    S["viewer"] = reg("viewer", "1994-01-01")
    S["teen"] = reg("teen", yrs_ago(15))
    S["teen2"] = reg("teen2", yrs_ago(16))
    r = requests.post(f"{BASE}/streams", headers=h(S["host"]["token"]), json={"title": "TEST iter19 live"})
    assert r.status_code == 200, r.text
    S["sid"] = r.json()["stream_id"]
    beat()
    # viewer posts chat + then gets kicked
    assert requests.post(f"{BASE}/streams/{S['sid']}/chat", headers=h(S["viewer"]["token"]), json={"text": "TEST hello"}).status_code == 200
    k = requests.post(f"{BASE}/streams/{S['sid']}/kick", headers=h(S["host"]["token"]), json={"user_id": S["viewer"]["id"]})
    assert k.status_code == 200, k.text
    S["adult_pid"] = post_with_image(S["host"]["token"], "TEST_adult post")
    S["teen_pid"] = post_with_image(S["teen"]["token"], "TEST_teen post")
    yield
    requests.post(f"{BASE}/streams/{S['sid']}/end", headers=h(S["host"]["token"]))
    for t in CREATED:
        requests.delete(f"{BASE}/me", headers=h(t))


@pytest.fixture(autouse=True)
def heartbeat():
    if S.get("sid"):
        beat()


# stream chat: teen on adult live -> 404, kicked -> 403
class TestStreamChat:
    def test_teen_post_chat_404(self):
        r = requests.post(f"{BASE}/streams/{S['sid']}/chat", headers=h(S["teen"]["token"]), json={"text": "TEST teen"})
        assert r.status_code == 404, r.text

    def test_teen_get_chat_404(self):
        assert requests.get(f"{BASE}/streams/{S['sid']}/chat", headers=h(S["teen"]["token"])).status_code == 404

    def test_kicked_post_chat_403(self):
        r = requests.post(f"{BASE}/streams/{S['sid']}/chat", headers=h(S["viewer"]["token"]), json={"text": "TEST again"})
        assert r.status_code == 403 and "removed" in r.json()["detail"].lower()

    def test_kicked_get_chat_403(self):
        assert requests.get(f"{BASE}/streams/{S['sid']}/chat", headers=h(S["viewer"]["token"])).status_code == 403

    def test_host_get_chat_ok(self):
        r = requests.get(f"{BASE}/streams/{S['sid']}/chat", headers=h(S["host"]["token"]))
        assert r.status_code == 200 and any(c["text"] == "TEST hello" for c in r.json())


# comments cross-age
class TestComments:
    def test_teen_comment_on_adult_post_404(self):
        r = requests.post(f"{BASE}/posts/{S['adult_pid']}/comments", headers=h(S["teen"]["token"]), json={"text": "TEST teen c"})
        assert r.status_code == 404, r.text

    def test_adult_comment_on_teen_post_404(self):
        r = requests.post(f"{BASE}/posts/{S['teen_pid']}/comments", headers=h(S["viewer"]["token"]), json={"text": "TEST adult c"})
        assert r.status_code == 404, r.text

    def test_same_age_comment_ok(self):
        r = requests.post(f"{BASE}/posts/{S['teen_pid']}/comments", headers=h(S["teen2"]["token"]), json={"text": "TEST nice"})
        assert r.status_code == 200, r.text

    def test_teen_like_adult_post(self):
        r = requests.post(f"{BASE}/posts/{S['adult_pid']}/like", headers=h(S["teen"]["token"]))
        assert r.status_code == 404, f"like cross-age allowed: {r.status_code}"

    def test_teen_repost_adult_post(self):
        r = requests.post(f"{BASE}/posts/{S['adult_pid']}/repost", headers=h(S["teen"]["token"]), json={})
        if r.status_code == 200 and r.json().get("post_id"):
            requests.delete(f"{BASE}/posts/{r.json()['post_id']}", headers=h(S["teen"]["token"]))
        assert r.status_code in (404, 422), f"repost cross-age allowed: {r.status_code} {r.text[:200]}"


# messages cross-age
class TestMessages:
    def test_get_messages_teen_to_adult_404(self):
        assert requests.get(f"{BASE}/messages/{S['host']['id']}", headers=h(S["teen"]["token"])).status_code == 404

    def test_get_messages_adult_to_teen_404(self):
        assert requests.get(f"{BASE}/messages/{S['teen']['id']}", headers=h(S["host"]["token"])).status_code == 404

    def test_same_age_messages_ok(self):
        assert requests.get(f"{BASE}/messages/{S['teen2']['id']}", headers=h(S["teen"]["token"])).status_code == 200


# frames
class TestFrames:
    def test_host_frame_ok_for_adult(self):
        r = requests.get(f"{BASE}/streams/{S['sid']}/frame", params={"token": S["host"]["token"]})
        assert r.status_code == 200 and r.headers["content-type"].startswith("image/")

    def test_frame_teen_404(self):
        assert requests.get(f"{BASE}/streams/{S['sid']}/frame", params={"token": S["teen"]["token"]}).status_code == 404

    def test_frame_kicked_403(self):
        assert requests.get(f"{BASE}/streams/{S['sid']}/frame", headers=h(S["viewer"]["token"])).status_code == 403

    def test_guest_frame_teen_404_kicked_403(self):
        url = f"{BASE}/streams/{S['sid']}/guest-frame/{S['host']['id']}"
        assert requests.get(url, params={"token": S["teen"]["token"]}).status_code == 404
        assert requests.get(url, params={"token": S["viewer"]["token"]}).status_code == 403

    def test_frame_no_token_401(self):
        assert requests.get(f"{BASE}/streams/{S['sid']}/frame").status_code == 401


# report-age idempotency (teen2 reports teen)
class TestReportAge:
    def test_report_twice(self):
        r1 = requests.post(f"{BASE}/users/{S['teen']['id']}/report-age", headers=h(S["teen2"]["token"]), json={"note": "TEST looks older"})
        r2 = requests.post(f"{BASE}/users/{S['teen']['id']}/report-age", headers=h(S["teen2"]["token"]), json={"note": "TEST again"})
        assert r1.status_code == 200 and not r1.json().get("already")
        assert r2.status_code == 200 and r2.json().get("already") is True

    def test_cross_age_report_404(self):
        assert requests.post(f"{BASE}/users/{S['teen']['id']}/report-age", headers=h(S["host"]["token"]), json={}).status_code == 404

    def test_no_duplicate_in_admin_list(self):
        a = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": "8643543188"}).json()["token"]
        rs = requests.get(f"{BASE}/admin/age-reports", headers=h(a)).json()
        mine = [r for r in rs if r["target_id"] == S["teen"]["id"] and r["reporter_id"] == S["teen2"]["id"]]
        assert len(mine) == 1, mine
        # dismiss our own report so admin list stays clean
        for r in mine:
            requests.post(f"{BASE}/admin/age-reports/{r['id']}/dismiss", headers=h(a))
