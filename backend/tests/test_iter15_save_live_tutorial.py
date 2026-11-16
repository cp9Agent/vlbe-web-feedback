# Iteration 15: POST /api/streams/{sid}/save (save ended live to page, kind 'live'), profile kind filtering, PATCH /api/me tutorial
import io
import os
import uuid

import pytest
import requests
from PIL import Image

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"


def reg(p):
    em = f"test_{p}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{p}"})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["user"], {"Authorization": f"Bearer {d['token']}"}


def jpg(color=(40, 120, 200)):
    b = io.BytesIO(); Image.new("RGB", (320, 240), color).save(b, "JPEG"); return b.getvalue()


@pytest.fixture(scope="module")
def users():
    a, b = reg("s15a"), reg("s15b")
    yield {"A": a, "B": b}
    for _, h in (a, b):
        requests.delete(f"{API}/me", headers=h)  # erases the TEST_ user's own data by user id


class TestTutorial:
    def test_fresh_user_tutorial_empty(self, users):
        u, h = users["A"]
        me = requests.get(f"{API}/auth/me", headers=h).json()
        assert (me.get("tutorial") or "") == "", me.get("tutorial")

    def test_bad_value_400(self, users):
        assert requests.patch(f"{API}/me", headers=users["A"][1], json={"tutorial": "bogus"}).status_code == 400

    @pytest.mark.parametrize("val,expect", [("skipped", "skipped"), ("reset", ""), ("done", "done")])
    def test_values_persist(self, users, val, expect):
        h = users["B"][1]
        r = requests.patch(f"{API}/me", headers=h, json={"tutorial": val})
        assert r.status_code == 200, r.text
        assert (requests.get(f"{API}/auth/me", headers=h).json().get("tutorial") or "") == expect


class TestSaveLive:
    st = {}

    def test_go_live_with_frame(self, users):
        _, h = users["A"]
        r = requests.post(f"{API}/streams", headers=h, json={"title": "TEST_live15", "category": "Just Chatting"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        TestSaveLive.st["sid"] = sid
        f = requests.post(f"{API}/streams/{sid}/frame", headers=h, files={"file": ("f.jpg", jpg(), "image/jpeg")})
        assert f.status_code == 200, f.text

    def test_save_while_live_409(self, users):
        r = requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/save", headers=users["A"][1], json={})
        assert r.status_code == 409, r.text

    def test_end_live(self, users):
        assert requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/end", headers=users["A"][1]).status_code == 200

    def test_non_host_404(self, users):
        assert requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/save", headers=users["B"][1], json={}).status_code == 404

    def test_unknown_404_and_noauth(self, users):
        assert requests.post(f"{API}/streams/live_nope/save", headers=users["A"][1], json={}).status_code == 404
        assert requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/save", json={}).status_code in (401, 403)

    def test_save_creates_live_post(self, users):
        u, h = users["A"]
        r = requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/save", headers=h, json={})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["kind"] == "live"
        assert d["author"]["user_id"] == u["user_id"]
        assert d["caption"] == "TEST_live15"
        assert d["image"]  # snapshot path
        lv = d["live"]
        assert lv["stream_id"] == TestSaveLive.st["sid"]
        for k in ("minutes", "peak_viewers", "likes", "gift_total", "title"):
            assert k in lv, k
        assert isinstance(lv["minutes"], int) and lv["minutes"] >= 0
        TestSaveLive.st["pid"] = d["post_id"]

    def test_save_twice_409(self, users):
        r = requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/save", headers=users["A"][1], json={})
        assert r.status_code == 409, r.text

    def test_profile_lists_live_post_kind(self, users):
        u, h = users["A"]
        requests.post(f"{API}/posts", headers=h, json={"image": "https://example.com/x.jpg", "caption": "TEST_post15"})
        posts = requests.get(f"{API}/users/{u['user_id']}/posts", headers=users["B"][1]).json()
        kinds = {p["post_id"]: p["kind"] for p in posts}
        assert kinds.get(TestSaveLive.st["pid"]) == "live"
        assert "post" in kinds.values()

    def test_live_post_in_follower_feed(self, users):
        u, _ = users["A"]
        _, hb = users["B"]
        requests.post(f"{API}/users/{u['user_id']}/follow", headers=hb)
        feed = requests.get(f"{API}/feed", headers=hb).json()
        assert any(p["post_id"] == TestSaveLive.st["pid"] and p["kind"] == "live" for p in feed)

    def test_repost_live_keeps_kind(self, users):
        _, hb = users["B"]
        r = requests.post(f"{API}/posts/{TestSaveLive.st['pid']}/repost", headers=hb, json={})
        assert r.status_code == 200, r.text
        assert r.json()["kind"] == "live" and r.json()["live"]["stream_id"] == TestSaveLive.st["sid"]
        root = [p for p in requests.get(f"{API}/users/{users['A'][0]['user_id']}/posts", headers=hb).json() if p["post_id"] == TestSaveLive.st["pid"]][0]
        assert root["repost_count"] == 1 and root["reposted"] is True

    def test_delete_then_resave(self, users):
        h = users["A"][1]
        assert requests.delete(f"{API}/posts/{TestSaveLive.st['pid']}", headers=h).status_code == 200
        r = requests.post(f"{API}/streams/{TestSaveLive.st['sid']}/save", headers=h, json={"caption": "TEST_again"})
        assert r.status_code == 200, r.text
        assert r.json()["caption"] == "TEST_again"
