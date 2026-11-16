# Iteration 7: GIF/photo/voice comments + toggles, share page, meta status, message requests, blocks, calls, live likes/gift_anim
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
CREATED_USERS, CREATED_POSTS, CREATED_STREAMS = [], [], []
GIF = "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif"
IMG = "https://images.unsplash.com/photo-1494790108377-be9c29b29330"


def _register(prefix):
    sfx = uuid.uuid4().hex[:6]
    r = requests.post(f"{API}/auth/register", json={"email": f"test_{prefix}_{sfx}@example.com", "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    return {"user": d["user"], "id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for pid in CREATED_POSTS:
        mdb.posts.delete_one({"post_id": pid})
        mdb.comments.delete_many({"post_id": pid})
    for sid in CREATED_STREAMS:
        mdb.streams.delete_one({"stream_id": sid})
    for uid in CREATED_USERS:
        for col, f in (("messages", {"$or": [{"sender_id": uid}, {"recipient_id": uid}]}),
                       ("contact_perms", {"$or": [{"owner_id": uid}, {"other_id": uid}]}),
                       ("blocks", {"$or": [{"blocker_id": uid}, {"blocked_id": uid}]}),
                       ("calls", {"$or": [{"caller_id": uid}, {"callee_id": uid}]}),
                       ("follows", {"$or": [{"follower_id": uid}, {"following_id": uid}]})):
            mdb[col].delete_many(f)
        mdb.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def users():
    return _register("a"), _register("b"), _register("c")


@pytest.fixture(scope="module")
def post(users):
    a = users[0]
    r = requests.post(f"{API}/posts", json={"image": IMG, "caption": "TEST_ post", "media_type": "video", "source": "instagram"}, headers=a["h"])
    assert r.status_code == 200, r.text
    CREATED_POSTS.append(r.json()["post_id"])
    return r.json()


# --- GIFs / comments
class TestComments:
    def test_gifs_starter(self, users):
        r = requests.get(f"{API}/gifs", headers=users[0]["h"])
        assert r.status_code == 200
        d = r.json()
        assert d["enabled"] is False and len(d["data"]) > 0 and d["data"][0]["url"].startswith("https://media.giphy.com/")

    def test_post_fields(self, users, post):
        assert post["media_type"] == "video" and post["source"] == "instagram"
        r = requests.get(f"{API}/posts/{post['post_id']}", headers=users[1]["h"])
        assert r.status_code == 200
        d = r.json()
        assert d["comment_opts"] == {"comments": True, "photo": True, "gif": True, "voice": True}
        assert d["media_type"] == "video" and d["source"] == "instagram" and "/api/p/" in d["share_url"]

    def test_comment_types(self, users, post):
        b, pid = users[1], post["post_id"]
        ok = [{"gif": GIF}, {"image": IMG, "text": "TEST_ caption"}, {"audio": "uploads/x.m4a", "audio_ms": 3400}]
        for body in ok:
            r = requests.post(f"{API}/posts/{pid}/comments", json=body, headers=b["h"])
            assert r.status_code == 200, (body, r.text)
        assert r.json()["audio_ms"] == 3400
        r = requests.post(f"{API}/posts/{pid}/comments", json={"gif": "https://evil.example.com/x.gif"}, headers=b["h"])
        assert r.status_code == 400
        r = requests.post(f"{API}/posts/{pid}/comments", json={"text": "  "}, headers=b["h"])
        assert r.status_code == 400
        cs = requests.get(f"{API}/posts/{pid}/comments", headers=b["h"]).json()
        assert sum(1 for c in cs if c["gif"]) == 1 and sum(1 for c in cs if c["image"]) == 1 and sum(1 for c in cs if c["audio"]) == 1

    def test_owner_toggles_403(self, users, post):
        a, b, pid = users[0], users[1], post["post_id"]
        r = requests.patch(f"{API}/me", json={"gif_comments": False, "photo_comments": False, "voice_comments": False}, headers=a["h"])
        assert r.status_code == 200
        me = requests.get(f"{API}/auth/me", headers=a["h"]).json()
        assert me["gif_comments"] is False and me["voice_comments"] is False
        for body in ({"gif": GIF}, {"image": IMG}, {"audio": "uploads/x.m4a", "audio_ms": 100}):
            r = requests.post(f"{API}/posts/{pid}/comments", json=body, headers=b["h"])
            assert r.status_code == 403, (body, r.text)
        d = requests.get(f"{API}/posts/{pid}", headers=b["h"]).json()
        assert d["comment_opts"]["gif"] is False
        r = requests.post(f"{API}/posts/{pid}/comments", json={"text": "TEST_ text ok"}, headers=b["h"])
        assert r.status_code == 200
        requests.patch(f"{API}/me", json={"gif_comments": True, "photo_comments": True, "voice_comments": True}, headers=a["h"])

    def test_viewer_hide(self, users, post):
        c, pid = users[2], post["post_id"]
        requests.patch(f"{API}/me", json={"hide_gif_comments": True, "hide_photo_comments": True, "hide_voice_comments": True}, headers=c["h"])
        cs = requests.get(f"{API}/posts/{pid}/comments", headers=c["h"]).json()
        assert all(not x["gif"] and not x["image"] and not x["audio"] for x in cs)
        # photo comment had caption text so stays visible as text only; pure gif/voice removed
        assert any(x["text"] == "TEST_ caption" for x in cs)

    def test_share_page_public(self, post):
        r = requests.get(f"{API}/p/{post['post_id']}")
        assert r.status_code == 200 and "text/html" in r.headers["content-type"] and "TapIn" in r.text and "<video" in r.text
        r = requests.get(f"{API}/p/{post['post_id']}/media", allow_redirects=False)
        assert r.status_code in (302, 307) and r.headers["location"] == IMG
        assert requests.get(f"{API}/p/post_nope").status_code == 404


# --- Meta
class TestMeta:
    def test_meta(self, users):
        r = requests.get(f"{API}/meta/status", headers=users[0]["h"])
        assert r.status_code == 200 and r.json()["configured"] is False
        assert requests.post(f"{API}/meta/start", headers=users[0]["h"]).status_code == 503


# --- Message requests + blocks
class TestRequests:
    def test_request_accept_flow(self, users):
        a, b = users[0], users[1]
        r = requests.post(f"{API}/messages/{b['id']}", json={"text": "TEST_ hi"}, headers=a["h"])
        assert r.status_code == 200 and r.json()["request"] is True
        r = requests.post(f"{API}/messages/{b['id']}", json={"text": "TEST_ again"}, headers=a["h"])
        assert r.status_code == 403 and "Waiting for" in r.json()["detail"]
        conv = requests.get(f"{API}/conversations", headers=b["h"]).json()
        assert any(c["user"]["user_id"] == a["id"] and c["request"] is True for c in conv)
        rq = requests.get(f"{API}/requests", headers=b["h"]).json()
        assert any(x["kind"] == "chat" and x["user"]["user_id"] == a["id"] for x in rq)
        cs = requests.get(f"{API}/contacts/{a['id']}", headers=b["h"]).json()
        assert cs["chat_in"] == "pending"
        assert requests.post(f"{API}/requests/{a['id']}/chat/accept", headers=b["h"]).status_code == 200
        assert requests.post(f"{API}/messages/{b['id']}", json={"text": "TEST_ yay"}, headers=a["h"]).status_code == 200
        r = requests.post(f"{API}/messages/{a['id']}", json={"text": "TEST_ reply"}, headers=b["h"])
        assert r.status_code == 200 and r.json()["request"] is False
        conv = requests.get(f"{API}/conversations", headers=b["h"]).json()
        assert all(not c["request"] for c in conv if c["user"]["user_id"] == a["id"])

    def test_request_decline_deletes(self, users):
        a, c = users[0], users[2]
        assert requests.post(f"{API}/messages/{c['id']}", json={"text": "TEST_ spam"}, headers=a["h"]).status_code == 200
        assert requests.post(f"{API}/requests/{a['id']}/chat/decline", headers=c["h"]).status_code == 200
        assert requests.get(f"{API}/messages/{a['id']}", headers=c["h"]).json() == []
        assert requests.post(f"{API}/requests/{a['id']}/chat/bogus", headers=c["h"]).status_code == 400

    def test_blocks(self, users):
        a, b = users[0], users[1]
        r = requests.post(f"{API}/blocks/{a['id']}", json={"chat": True, "call": False}, headers=b["h"])
        assert r.status_code == 200 and r.json() == {"chat": True, "call": False}
        r = requests.post(f"{API}/messages/{b['id']}", json={"text": "TEST_ blocked"}, headers=a["h"])
        assert r.status_code == 403
        bl = requests.get(f"{API}/blocks", headers=b["h"]).json()
        assert any(x["user"]["user_id"] == a["id"] and x["chat"] and not x["call"] for x in bl)
        assert requests.post(f"{API}/blocks/{b['id']}", json={}, headers=b["h"]).status_code == 400
        assert requests.delete(f"{API}/blocks/{a['id']}", headers=b["h"]).status_code == 200
        assert requests.get(f"{API}/blocks", headers=b["h"]).json() == []
        assert requests.post(f"{API}/messages/{b['id']}", json={"text": "TEST_ unblocked"}, headers=a["h"]).status_code == 200


# --- Calls
class TestCalls:
    def test_call_flow(self, users):
        a, b = users[0], users[1]
        r = requests.post(f"{API}/calls", json={"callee_id": b["id"], "kind": "video"}, headers=a["h"])
        assert r.status_code == 403 and "Follow" in r.json()["detail"]
        assert requests.post(f"{API}/users/{b['id']}/follow", headers=a["h"]).status_code == 200
        r = requests.post(f"{API}/calls", json={"callee_id": b["id"], "kind": "video"}, headers=a["h"])
        assert r.status_code == 200, r.text
        c1 = r.json()
        assert c1["first_time"] is True and c1["status"] == "ringing" and c1["kind"] == "video" and c1["media_ready"] is False
        inc = requests.get(f"{API}/calls/incoming", headers=b["h"]).json()
        assert inc and inc[0]["call_id"] == c1["call_id"] and inc[0]["incoming"] is True and inc[0]["first_time"] is True
        # caller cannot accept own call
        assert requests.post(f"{API}/calls/{c1['call_id']}/accept", headers=a["h"]).status_code == 409
        r = requests.post(f"{API}/calls/{c1['call_id']}/accept", headers=b["h"])
        assert r.status_code == 200 and r.json()["status"] == "accepted"
        r = requests.post(f"{API}/calls/{c1['call_id']}/end", headers=a["h"])
        assert r.json()["status"] == "ended"
        c2 = requests.post(f"{API}/calls", json={"callee_id": b["id"], "kind": "audio"}, headers=a["h"]).json()
        assert c2["first_time"] is False
        r = requests.post(f"{API}/calls/{c2['call_id']}/decline", headers=b["h"])
        assert r.json()["status"] == "declined"
        # call block
        requests.post(f"{API}/blocks/{a['id']}", json={"chat": False, "call": True}, headers=b["h"])
        r = requests.post(f"{API}/calls", json={"callee_id": b["id"], "kind": "audio"}, headers=a["h"])
        assert r.status_code == 403
        requests.delete(f"{API}/blocks/{a['id']}", headers=b["h"])
        # outsider can't read the call
        assert requests.get(f"{API}/calls/{c1['call_id']}", headers=users[2]["h"]).status_code == 404


# --- Live likes / gift_anim
class TestLive:
    def test_like_and_settings(self, users):
        host, viewer = users[2], users[1]
        r = requests.post(f"{API}/streams", json={"title": "TEST_ live", "category": "IRL"}, headers=host["h"])
        assert r.status_code == 200, r.text
        sid = r.json()["stream_id"]
        CREATED_STREAMS.append(sid)
        r = requests.post(f"{API}/streams/{sid}/like", json={"count": 5}, headers=viewer["h"])
        assert r.status_code == 200 and r.json()["likes"] == 5
        live = requests.get(f"{API}/streams/{sid}/live", headers=viewer["h"]).json()
        assert live["likes"] == 5 and live["gift_anim"] is True
        assert requests.post(f"{API}/streams/{sid}/settings", json={"gift_anim": False}, headers=viewer["h"]).status_code == 404
        r = requests.post(f"{API}/streams/{sid}/settings", json={"gift_anim": False}, headers=host["h"])
        assert r.status_code == 200 and r.json()["gift_anim"] is False
        live = requests.get(f"{API}/streams/{sid}/live", headers=viewer["h"]).json()
        assert live["gift_anim"] is False
        requests.post(f"{API}/streams/{sid}/end", headers=host["h"])
