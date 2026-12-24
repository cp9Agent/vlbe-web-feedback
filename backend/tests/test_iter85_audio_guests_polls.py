# Iteration 85: audio-only guests, server-side LiveKit publish rights (mute/kick), live polls
import base64, json, os, time
import pytest
import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'


def login(n):
    r = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"]


def jwt_video(tok):
    p = tok.split(".")[1]
    p += "=" * (-len(p) % 4)
    return json.loads(base64.urlsafe_b64decode(p)).get("video", {})


def lk(h, sid):
    r = requests.post(f"{API}/livekit/token", headers=h, json={"room_type": "stream", "id": sid})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["publish"], jwt_video(d["token"])


@pytest.fixture(scope="module")
def S():
    U = {n: login(n) for n in ("maya", "leo", "ava", "sam")}
    r = requests.post(f"{API}/streams", headers=U["maya"][0], json={"title": "TEST_iter85 audio", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    yield U, sid
    requests.post(f"{API}/streams/{sid}/end", headers=U["maya"][0])


def live(U, n, sid):
    r = requests.get(f"{API}/streams/{sid}/live", headers=U[n][0])
    assert r.status_code == 200, r.text
    return r.json()


# ---- Guests & LiveKit permissions ----
class TestGuestPermissions:
    def test_viewer_no_publish(self, S):
        U, sid = S
        pub, v = lk(U["sam"][0], sid)
        assert pub is False and v.get("canPublish") in (False, None)

    def test_host_sources(self, S):
        U, sid = S
        pub, v = lk(U["maya"][0], sid)
        assert pub is True and set(v["canPublishSources"]) >= {"camera", "microphone"}

    def test_audio_only_guest(self, S):
        U, sid = S
        r = requests.post(f"{API}/streams/{sid}/guests/request", headers=U["leo"][0], json={"audio_only": True})
        assert r.status_code == 200 and r.json().get("requested"), r.text
        r = requests.post(f"{API}/streams/{sid}/guests/accept", headers=U["maya"][0], json={"user_id": U["leo"][1]})
        assert r.status_code == 200, r.text
        g = [g for g in live(U, "sam", sid)["guests"] if g["user_id"] == U["leo"][1]]
        assert g and g[0]["audio_only"] is True
        pub, v = lk(U["leo"][0], sid)
        assert pub is True and v["canPublishSources"] == ["microphone"], v

    def test_video_guest(self, S):
        U, sid = S
        r = requests.post(f"{API}/streams/{sid}/guests/request", headers=U["ava"][0], json={})
        assert r.status_code == 200, r.text
        r = requests.post(f"{API}/streams/{sid}/guests/accept", headers=U["maya"][0], json={"user_id": U["ava"][1]})
        assert r.status_code == 200, r.text
        g = [g for g in live(U, "sam", sid)["guests"] if g["user_id"] == U["ava"][1]]
        assert g and g[0]["audio_only"] is False
        pub, v = lk(U["ava"][0], sid)
        assert pub is True and set(v["canPublishSources"]) == {"camera", "microphone"}, v

    def test_request_no_body_default_video(self, S):
        U, sid = S  # backward compat: no body at all
        r = requests.post(f"{API}/streams/{sid}/guests/request", headers=U["sam"][0])
        assert r.status_code == 200, r.text
        requests.post(f"{API}/streams/{sid}/guests/decline", headers=U["maya"][0], json={"user_id": U["sam"][1]})

    def test_host_mute_removes_mic(self, S):
        U, sid = S
        r = requests.post(f"{API}/streams/{sid}/guests/{U['ava'][1]}/mute", headers=U["maya"][0], json={"muted": True})
        assert r.status_code == 200, r.text
        pub, v = lk(U["ava"][0], sid)
        assert "microphone" not in v.get("canPublishSources", []) and "camera" in v["canPublishSources"]
        r = requests.post(f"{API}/streams/{sid}/guests/me/mute", headers=U["ava"][0], json={"muted": False})
        assert r.status_code == 403
        # audio-only guest muted by host -> nothing to publish
        requests.post(f"{API}/streams/{sid}/guests/{U['leo'][1]}/mute", headers=U["maya"][0], json={"muted": True})
        pub, v = lk(U["leo"][0], sid)
        assert pub is False, v
        requests.post(f"{API}/streams/{sid}/guests/{U['leo'][1]}/mute", headers=U["maya"][0], json={"muted": False})
        pub, v = lk(U["leo"][0], sid)
        assert pub is True and v["canPublishSources"] == ["microphone"]
        requests.post(f"{API}/streams/{sid}/guests/{U['ava'][1]}/mute", headers=U["maya"][0], json={"muted": False})
        pub, v = lk(U["ava"][0], sid)
        assert "microphone" in v["canPublishSources"]

    def test_kicked_guest_no_publish(self, S):
        U, sid = S
        r = requests.post(f"{API}/streams/{sid}/guests/{U['ava'][1]}/kick", headers=U["maya"][0])
        assert r.status_code == 200, r.text
        pub, v = lk(U["ava"][0], sid)
        assert pub is False
        assert all(g["user_id"] != U["ava"][1] for g in live(U, "sam", sid)["guests"])

    def test_viewer_kick_removes_guest_publish(self, S):
        U, sid = S  # /kick (remove from live) on a guest
        r = requests.post(f"{API}/streams/{sid}/kick", headers=U["maya"][0], json={"user_id": U["leo"][1]})
        assert r.status_code == 200, r.text
        r = requests.post(f"{API}/livekit/token", headers=U["leo"][0], json={"room_type": "stream", "id": sid})
        print("kicked viewer token status", r.status_code, r.text[:120])
        if r.status_code == 200:
            assert r.json()["publish"] is False
        r = requests.post(f"{API}/streams/{sid}/guests/request", headers=U["leo"][0], json={"audio_only": True})
        assert r.status_code == 403


# ---- Live polls ----
class TestPolls:
    def test_validation(self, S):
        U, sid = S
        h = U["maya"][0]
        P = f"{API}/streams/{sid}/poll"
        assert requests.post(P, headers=h, json={"question": "Q?", "options": ["a"], "seconds": 60}).status_code == 400
        assert requests.post(P, headers=h, json={"question": "Q?", "options": ["a", "b", "c", "d", "e"], "seconds": 60}).status_code == 400
        assert requests.post(P, headers=h, json={"question": "Q?", "options": ["Yes", "yes"], "seconds": 60}).status_code == 400
        assert requests.post(P, headers=h, json={"question": "Q?", "options": ["a", "b"], "seconds": 10}).status_code == 400
        assert requests.post(P, headers=h, json={"question": "Q?", "options": ["a", "b"], "seconds": 301}).status_code == 400
        assert requests.post(P, headers=h, json={"question": "  ", "options": ["a", "b"], "seconds": 60}).status_code == 400
        r = requests.post(P, headers=U["sam"][0], json={"question": "Q?", "options": ["a", "b"], "seconds": 60})
        assert r.status_code == 403
        print("non-host msg:", r.text)

    def test_flow(self, S):
        U, sid = S
        h = U["maya"][0]
        P = f"{API}/streams/{sid}/poll"
        r = requests.post(P, headers=h, json={"question": "TEST_ Fav color?", "options": ["Red", "Blue", "Green"], "seconds": 60})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["open"] is True and len(d["options"]) == 3 and d["total"] == 0
        assert requests.post(P, headers=h, json={"question": "Another?", "options": ["a", "b"], "seconds": 60}).status_code == 409
        r = requests.post(f"{P}/vote", headers=U["sam"][0], json={"option": 1})
        assert r.status_code == 200, r.text
        assert r.json()["my_vote"] == 1 and r.json()["options"][1]["votes"] == 1
        assert requests.post(f"{P}/vote", headers=U["sam"][0], json={"option": 0}).status_code == 409
        assert requests.post(f"{P}/vote", headers=U["ava"][0], json={"option": 9}).status_code == 400
        assert requests.post(f"{P}/vote", headers=h, json={"option": 0}).status_code == 403
        lv = live(U, "sam", sid)["poll"]
        assert lv["my_vote"] == 1 and lv["total"] == 1 and lv["open"] is True
        assert live(U, "ava", sid)["poll"]["my_vote"] is None
        assert requests.post(f"{P}/end", headers=U["sam"][0]).status_code == 403
        assert requests.post(f"{P}/end", headers=h).status_code == 200
        assert requests.post(f"{P}/end", headers=h).status_code == 409
        assert requests.post(f"{P}/vote", headers=U["ava"][0], json={"option": 0}).status_code == 409
        lv = live(U, "sam", sid)["poll"]
        assert lv is not None and lv["open"] is False and lv["options"][1]["votes"] == 1
        # new poll allowed right after closing
        r = requests.post(P, headers=h, json={"question": "TEST_ second", "options": ["x", "y"], "seconds": 15})
        assert r.status_code == 200, r.text
        requests.post(f"{P}/end", headers=h)
        time.sleep(17)
        assert live(U, "sam", sid)["poll"] is None
