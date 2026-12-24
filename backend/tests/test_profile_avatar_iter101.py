# Profile picture (avatar) API tests - iteration 101
# PATCH /me avatar: remove (""), only own uploaded image/* path accepted, other user's / missing / non-image -> 400,
# unchanged value accepted, new path syncs to /users/{uid}, follows list, posts author, feed.
# Run with -n 0. Restores ava's original avatar; deletes test follow by exact pair; uploaded test files soft-deleted by path.
import io
import os
from datetime import datetime, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
UPLOADED, FOLLOWS = [], []


def _login(email, pw="demo1234"):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {email}: {r.status_code}")
    d = r.json()
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {d['token']}"})
    s.uid = d["user"]["user_id"]
    return s


def _jpg():
    from PIL import Image
    b = io.BytesIO()
    Image.new("RGB", (64, 48), (200, 40, 90)).save(b, "JPEG")
    return b.getvalue()


def _upload(s, data, name, ctype):
    r = s.post(f"{API}/upload", files={"file": (name, data, ctype)}, timeout=60)
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    UPLOADED.append(p)
    return p


@pytest.fixture(scope="module")
def S():
    ava, maya = _login("ava@buddystream.app"), _login("maya@buddystream.app")
    orig = DB.users.find_one({"user_id": ava.uid}, {"_id": 0, "avatar": 1}).get("avatar")
    if not DB.follows.find_one({"follower_id": maya.uid, "following_id": ava.uid}):
        DB.follows.insert_one({"follower_id": maya.uid, "following_id": ava.uid, "created_at": datetime.now(timezone.utc)})
        FOLLOWS.append((maya.uid, ava.uid))
    yield {"ava": ava, "maya": maya, "orig": orig}
    DB.users.update_one({"user_id": ava.uid}, {"$set": {"avatar": orig}})
    for a, b in FOLLOWS:
        DB.follows.delete_one({"follower_id": a, "following_id": b})
    for p in UPLOADED:
        DB.files.update_one({"storage_path": p}, {"$set": {"is_deleted": True}})


class TestAvatar:
    def test_remove_avatar(self, S):
        ava = S["ava"]
        r = ava.patch(f"{API}/me", json={"avatar": ""}, timeout=30)
        assert r.status_code == 200, r.text
        me = ava.get(f"{API}/auth/me", timeout=30).json()
        assert me.get("avatar") is None
        u = S["maya"].get(f"{API}/users/{ava.uid}", timeout=30).json()
        assert u.get("avatar") is None

    def test_own_image_upload_accepted_and_syncs(self, S):
        ava, maya = S["ava"], S["maya"]
        p = _upload(ava, _jpg(), "avatar.jpg", "image/jpeg")
        r = ava.patch(f"{API}/me", json={"avatar": p}, timeout=30)
        assert r.status_code == 200, r.text
        assert ava.get(f"{API}/auth/me", timeout=30).json().get("avatar") == p
        assert maya.get(f"{API}/users/{ava.uid}", timeout=30).json().get("avatar") == p
        fl = maya.get(f"{API}/users/{maya.uid}/follows", params={"kind": "following"}, timeout=30).json()
        row = next((x for x in fl if x["user_id"] == ava.uid), None)
        assert row and row.get("avatar") == p
        fol = maya.get(f"{API}/users/{ava.uid}/follows", params={"kind": "followers"}, timeout=30).json()
        assert any(x["user_id"] == maya.uid for x in fol)
        posts = maya.get(f"{API}/users/{ava.uid}/posts", timeout=30)
        if posts.status_code == 200 and isinstance(posts.json(), list) and posts.json():
            assert posts.json()[0]["author"]["avatar"] == p
        feed = maya.get(f"{API}/feed", timeout=30).json()
        for it in feed:
            if (it.get("author") or {}).get("user_id") == ava.uid:
                assert it["author"]["avatar"] == p
        # file is downloadable by another user
        f = maya.get(f"{API}/files/{p}", timeout=30)
        assert f.status_code == 200 and f.headers["content-type"].startswith("image/") and len(f.content) > 0

    def test_unchanged_value_accepted(self, S):
        ava = S["ava"]
        cur = ava.get(f"{API}/auth/me", timeout=30).json().get("avatar")
        r = ava.patch(f"{API}/me", json={"avatar": cur, "bio": DB.users.find_one({"user_id": ava.uid})["bio"]}, timeout=30)
        assert r.status_code == 200, r.text

    def test_other_users_upload_rejected(self, S):
        p = _upload(S["maya"], _jpg(), "m.jpg", "image/jpeg")
        r = S["ava"].patch(f"{API}/me", json={"avatar": p}, timeout=30)
        assert r.status_code == 400
        assert "Upload a photo" in r.json().get("detail", "")

    def test_nonexistent_path_rejected(self, S):
        r = S["ava"].patch(f"{API}/me", json={"avatar": f"vybe/uploads/{S['ava'].uid}/nope.jpg"}, timeout=30)
        assert r.status_code == 400
        r2 = S["ava"].patch(f"{API}/me", json={"avatar": "https://evil.example.com/x.jpg"}, timeout=30)
        assert r2.status_code == 400

    def test_non_image_upload_rejected(self, S):
        p = _upload(S["ava"], b"hello world", "notes.txt", "text/plain")
        r = S["ava"].patch(f"{API}/me", json={"avatar": p}, timeout=30)
        assert r.status_code == 400

    def test_original_seed_url_still_accepted_as_unchanged(self, S):
        # restoring the original value through the API only works while it is the current value
        ava = S["ava"]
        DB.users.update_one({"user_id": ava.uid}, {"$set": {"avatar": S["orig"]}})
        r = ava.patch(f"{API}/me", json={"avatar": S["orig"]}, timeout=30)
        assert r.status_code == 200
        assert ava.get(f"{API}/auth/me", timeout=30).json().get("avatar") == S["orig"]

    def test_unauth_patch(self):
        r = requests.patch(f"{API}/me", json={"avatar": ""}, timeout=30)
        assert r.status_code in (401, 403)
