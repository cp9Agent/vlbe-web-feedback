"""BuddyStream backend tests - covers auth, feed/posts, users/follow, messages, streams, upload."""
import io
import os
import uuid
import pytest
import requests

BASE_URL = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') if os.environ.get('EXPO_PUBLIC_BACKEND_URL') else os.environ['EXPO_BACKEND_URL'].rstrip('/')
API = f"{BASE_URL}/api"


@pytest.fixture(scope="session")
def maya_token():
    r = requests.post(f"{API}/auth/login", json={"email": "maya@buddystream.app", "password": "demo1234"}, timeout=30)
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="session")
def leo_token():
    r = requests.post(f"{API}/auth/login", json={"email": "leo@buddystream.app", "password": "demo1234"}, timeout=30)
    assert r.status_code == 200
    return r.json()["token"]


@pytest.fixture(scope="session")
def new_user():
    email = f"TEST_user_{uuid.uuid4().hex[:8]}@buddystream.app"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "demo1234", "name": "TEST User"}, timeout=30)
    assert r.status_code == 200, r.text
    d = r.json()
    return {"email": email, "token": d["token"], "user_id": d["user"]["user_id"]}


def h(token):
    return {"Authorization": f"Bearer {token}"}


# ---------------- Auth ----------------
class TestAuth:
    def test_login_wrong_password(self):
        r = requests.post(f"{API}/auth/login", json={"email": "maya@buddystream.app", "password": "wrong"}, timeout=20)
        assert r.status_code == 401

    def test_me_requires_auth(self):
        assert requests.get(f"{API}/auth/me", timeout=20).status_code == 401

    def test_me_ok(self, maya_token):
        r = requests.get(f"{API}/auth/me", headers=h(maya_token), timeout=20)
        assert r.status_code == 200
        assert r.json()["email"] == "maya@buddystream.app"

    def test_register_duplicate(self, new_user):
        r = requests.post(f"{API}/auth/register", json={"email": new_user["email"], "password": "demo1234", "name": "X"}, timeout=20)
        assert r.status_code == 409

    def test_register_short_password(self):
        r = requests.post(f"{API}/auth/register", json={"email": f"TEST_{uuid.uuid4().hex[:6]}@x.com", "password": "123", "name": "X"}, timeout=20)
        assert r.status_code == 400


# ---------------- Feed / Posts ----------------
class TestPosts:
    def test_feed(self, maya_token):
        r = requests.get(f"{API}/feed", headers=h(maya_token), timeout=20)
        assert r.status_code == 200
        posts = r.json()
        assert isinstance(posts, list) and len(posts) > 0
        assert "post_id" in posts[0] and "author" in posts[0]

    def test_create_like_comment(self, maya_token):
        # Create
        r = requests.post(f"{API}/posts", headers=h(maya_token), json={"image": "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=800", "caption": "TEST post"}, timeout=20)
        assert r.status_code == 200
        pid = r.json()["post_id"]
        # Like toggle on
        r = requests.post(f"{API}/posts/{pid}/like", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and r.json()["liked"] is True and r.json()["like_count"] == 1
        # Like toggle off
        r = requests.post(f"{API}/posts/{pid}/like", headers=h(maya_token), timeout=20)
        assert r.json()["liked"] is False and r.json()["like_count"] == 0
        # Comment
        r = requests.post(f"{API}/posts/{pid}/comments", headers=h(maya_token), json={"text": "TEST comment"}, timeout=20)
        assert r.status_code == 200
        # Verify persistence via GET
        r = requests.get(f"{API}/posts/{pid}/comments", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and any(c["text"] == "TEST comment" for c in r.json())
        # Get post shows comment_count=1
        r = requests.get(f"{API}/posts/{pid}", headers=h(maya_token), timeout=20)
        assert r.json()["comment_count"] == 1

    def test_create_requires_image(self, maya_token):
        r = requests.post(f"{API}/posts", headers=h(maya_token), json={"image": "", "caption": "x"}, timeout=20)
        assert r.status_code == 400


# ---------------- Users / Follows ----------------
class TestUsers:
    def test_list_users(self, maya_token):
        r = requests.get(f"{API}/users", headers=h(maya_token), timeout=20)
        assert r.status_code == 200
        us = r.json()
        assert len(us) > 0 and "is_following" in us[0]

    def test_follow_toggle(self, maya_token, leo_token):
        me = requests.get(f"{API}/auth/me", headers=h(leo_token), timeout=20).json()
        leo_id = me["user_id"]
        # Follow
        r = requests.post(f"{API}/users/{leo_id}/follow", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and r.json()["is_following"] is True
        r = requests.get(f"{API}/users/{leo_id}", headers=h(maya_token), timeout=20)
        assert r.json()["is_following"] is True
        # Unfollow
        r = requests.post(f"{API}/users/{leo_id}/follow", headers=h(maya_token), timeout=20)
        assert r.json()["is_following"] is False

    def test_cannot_follow_self(self, maya_token):
        me = requests.get(f"{API}/auth/me", headers=h(maya_token), timeout=20).json()
        r = requests.post(f"{API}/users/{me['user_id']}/follow", headers=h(maya_token), timeout=20)
        assert r.status_code == 400

    def test_user_posts(self, maya_token):
        me = requests.get(f"{API}/auth/me", headers=h(maya_token), timeout=20).json()
        r = requests.get(f"{API}/users/{me['user_id']}/posts", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and isinstance(r.json(), list)

    def test_patch_me(self, new_user):
        r = requests.patch(f"{API}/me", headers=h(new_user["token"]), json={"bio": "TEST bio", "away_message": "brb"}, timeout=20)
        assert r.status_code == 200
        r = requests.get(f"{API}/auth/me", headers=h(new_user["token"]), timeout=20)
        assert r.json()["bio"] == "TEST bio" and r.json()["away_message"] == "brb"


# ---------------- Messages ----------------
class TestMessages:
    def test_send_and_get(self, maya_token, leo_token):
        leo_id = requests.get(f"{API}/auth/me", headers=h(leo_token), timeout=20).json()["user_id"]
        r = requests.post(f"{API}/messages/{leo_id}", headers=h(maya_token), json={"text": "TEST hi leo"}, timeout=20)
        assert r.status_code == 200
        msg_id = r.json()["message_id"]
        maya_id = requests.get(f"{API}/auth/me", headers=h(maya_token), timeout=20).json()["user_id"]
        r = requests.get(f"{API}/messages/{maya_id}", headers=h(leo_token), timeout=20)
        assert r.status_code == 200
        assert any(m["message_id"] == msg_id for m in r.json())
        r = requests.get(f"{API}/conversations", headers=h(leo_token), timeout=20)
        assert r.status_code == 200 and len(r.json()) > 0

    def test_empty_message(self, maya_token, leo_token):
        leo_id = requests.get(f"{API}/auth/me", headers=h(leo_token), timeout=20).json()["user_id"]
        r = requests.post(f"{API}/messages/{leo_id}", headers=h(maya_token), json={"text": "   "}, timeout=20)
        assert r.status_code == 400


# ---------------- Streams ----------------
class TestStreams:
    def test_list_streams(self, maya_token):
        r = requests.get(f"{API}/streams", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and len(r.json()) > 0

    def test_go_live_join_chat_end(self, new_user, maya_token):
        token = new_user["token"]
        r = requests.post(f"{API}/streams", headers=h(token), json={"title": "TEST stream", "category": "IRL"}, timeout=20)
        assert r.status_code == 200
        sid = r.json()["stream_id"]
        # Another user joins -> viewers increments
        r = requests.get(f"{API}/streams/{sid}?join=true", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and r.json()["viewers"] == 1
        # Stream chat
        r = requests.post(f"{API}/streams/{sid}/chat", headers=h(maya_token), json={"text": "TEST hello"}, timeout=20)
        assert r.status_code == 200
        r = requests.get(f"{API}/streams/{sid}/chat", headers=h(maya_token), timeout=20)
        assert r.status_code == 200 and any(c["text"] == "TEST hello" for c in r.json())
        # Leave
        r = requests.post(f"{API}/streams/{sid}/leave", headers=h(maya_token), timeout=20)
        assert r.status_code == 200
        # Non-host cannot end
        r = requests.post(f"{API}/streams/{sid}/end", headers=h(maya_token), timeout=20)
        assert r.status_code == 404
        # Host ends
        r = requests.post(f"{API}/streams/{sid}/end", headers=h(token), timeout=20)
        assert r.status_code == 200

    def test_go_live_empty_title(self, maya_token):
        r = requests.post(f"{API}/streams", headers=h(maya_token), json={"title": "   "}, timeout=20)
        assert r.status_code == 400


# ---------------- Upload ----------------
class TestUpload:
    def test_upload_requires_auth(self):
        r = requests.post(f"{API}/upload", files={"file": ("x.jpg", b"data", "image/jpeg")}, timeout=30)
        assert r.status_code == 401

    def test_upload_and_download(self, maya_token):
        # 1x1 PNG
        png = bytes.fromhex("89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D49444154789C6300010000000500010D0A2DB40000000049454E44AE426082")
        r = requests.post(f"{API}/upload", headers=h(maya_token), files={"file": ("test.png", io.BytesIO(png), "image/png")}, timeout=60)
        if r.status_code == 402:
            pytest.skip("Storage credits exhausted")
        assert r.status_code == 200, r.text
        path = r.json()["path"]
        # Download without token
        r = requests.get(f"{API}/files/{path}", timeout=30)
        assert r.status_code == 401
        # Download with token param
        r = requests.get(f"{API}/files/{path}?token={maya_token}", timeout=30)
        assert r.status_code == 200 and r.content.startswith(b"\x89PNG")
