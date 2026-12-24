# Iteration 88: live screen redesign backend checks (share page, chat av/is_host fields, live state)
import os
import pytest
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'


def login(n):
    r = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"})
    if r.status_code != 200:
        pytest.skip(f"login {n} failed")
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture(scope="module")
def ctx():
    maya, ava = login("maya"), login("ava")
    sid = os.environ.get("ITER88_SID")
    started = False
    if not sid:
        r = requests.post(f"{API}/streams", headers=maya, json={"title": "TEST_iter88 live", "category": "Just Chatting"})
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        started = True
    yield {"maya": maya, "ava": ava, "sid": sid}
    if started:
        requests.post(f"{API}/streams/{sid}/end", headers=maya)


class TestLiveRedesignBackend:
    # share page
    def test_share_page(self, ctx):
        r = requests.get(f"{API}/s/{ctx['sid']}")
        assert r.status_code == 200
        assert "<html" in r.text.lower() or "og:" in r.text

    def test_share_page_unknown(self, ctx):
        r = requests.get(f"{API}/s/live_doesnotexist")
        assert r.status_code in (200, 404)

    # chat av + is_host
    def test_chat_fields_host_and_viewer(self, ctx):
        sid = ctx["sid"]
        assert requests.post(f"{API}/streams/{sid}/chat", headers=ctx["maya"], json={"text": "TEST_ host hello"}).status_code == 200
        assert requests.post(f"{API}/streams/{sid}/chat", headers=ctx["ava"], json={"text": "TEST_ viewer hello"}).status_code == 200
        lv = requests.get(f"{API}/streams/{sid}/live", headers=ctx["ava"]).json()
        host_msgs = [c for c in lv["chat"] if c["text"] == "TEST_ host hello"]
        view_msgs = [c for c in lv["chat"] if c["text"] == "TEST_ viewer hello"]
        assert host_msgs and host_msgs[-1]["is_host"] is True
        assert view_msgs and view_msgs[-1]["is_host"] is False
        assert "av" in host_msgs[-1] and "av" in view_msgs[-1]

    def test_live_state_shape(self, ctx):
        lv = requests.get(f"{API}/streams/{ctx['sid']}/live", headers=ctx["ava"]).json()
        for k in ("is_live", "chat", "gifts", "viewers", "guests", "top_gifters"):
            assert k in lv, k
        assert lv["is_live"] is True

    def test_empty_chat_rejected(self, ctx):
        r = requests.post(f"{API}/streams/{ctx['sid']}/chat", headers=ctx["ava"], json={"text": "   "})
        assert r.status_code in (400, 422)
