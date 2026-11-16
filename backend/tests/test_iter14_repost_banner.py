# Iteration 14: repost rules (create, repost-of-repost -> root, 409, 400 own, counts, delete decrement) + profile banner PATCH /api/me
import io
import os
import uuid

import pytest
import requests
from PIL import Image
from pymongo import MongoClient

API = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") + "/api"
mdb = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]


def reg(p):
    em = f"test_{p}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": em, "password": "test1234", "name": f"TEST_{p}"})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["user"]["user_id"], {"Authorization": f"Bearer {d['token']}"}


def img_bytes(color=(200, 60, 60)):
    b = io.BytesIO(); Image.new("RGB", (300, 100), color).save(b, "JPEG"); return b.getvalue()


def upload(h, name="b.jpg", data=None, ctype="image/jpeg"):
    r = requests.post(f"{API}/upload", headers=h, files={"file": (name, data or img_bytes(), ctype)})
    assert r.status_code == 200, r.text
    return r.json()["path"]


def post(pid, h):
    return mdb.posts.find_one({"post_id": pid}, {"_id": 0})


@pytest.fixture(scope="module")
def users():
    a, b, c = reg("r14a"), reg("r14b"), reg("r14c")
    yield {"A": a, "B": b, "C": c}
    for uid, _ in (a, b, c):
        mdb.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        mdb.files.delete_many({"owner_id": uid})
        mdb.posts.delete_many({"user_id": uid})
        mdb.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def root(users):
    _, ha = users["A"]
    r = requests.post(f"{API}/posts", headers=ha, json={"image": upload(ha), "caption": "TEST_root14"})
    assert r.status_code == 200
    return r.json()["post_id"]


class TestRepost:
    state = {}

    def test_repost_count_initial(self, users, root):
        r = requests.get(f"{API}/users/{users['A'][0]}/posts", headers=users["A"][1]).json()
        p = next(x for x in r if x["post_id"] == root)
        assert p["repost_count"] == 0 and p["repost_of"] is None

    def test_own_repost_400(self, users, root):
        r = requests.post(f"{API}/posts/{root}/repost", headers=users["A"][1], json={})
        assert r.status_code == 400

    def test_b_reposts(self, users, root):
        r = requests.post(f"{API}/posts/{root}/repost", headers=users["B"][1], json={})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["repost_of"]["post_id"] == root
        assert d["repost_of"]["author"]["user_id"] == users["A"][0]
        assert d["author"]["user_id"] == users["B"][0]
        assert d["caption"] == "TEST_root14"
        TestRepost.state["rb"] = d["post_id"]

    def test_b_duplicate_409(self, users, root):
        r = requests.post(f"{API}/posts/{root}/repost", headers=users["B"][1], json={})
        assert r.status_code == 409

    def test_b_repost_own_repost_409(self, users):
        r = requests.post(f"{API}/posts/{TestRepost.state['rb']}/repost", headers=users["B"][1], json={})
        assert r.status_code == 409

    def test_c_reposts_repost_points_to_root(self, users, root):
        r = requests.post(f"{API}/posts/{TestRepost.state['rb']}/repost", headers=users["C"][1], json={})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["repost_of"]["post_id"] == root
        assert d["repost_of"]["author"]["user_id"] == users["A"][0]
        TestRepost.state["rc"] = d["post_id"]

    def test_c_dup_via_root_409(self, users, root):
        assert requests.post(f"{API}/posts/{root}/repost", headers=users["C"][1], json={}).status_code == 409

    def test_root_count_2(self, root):
        assert post(root, None)["repost_count"] == 2

    def test_a_repost_of_repost_of_own_post(self, users):
        # A should not be able to repost their own post via someone else's repost
        r = requests.post(f"{API}/posts/{TestRepost.state['rb']}/repost", headers=users["A"][1], json={})
        if r.status_code == 200:
            TestRepost.state["ra"] = r.json()["post_id"]
            requests.delete(f"{API}/posts/{TestRepost.state['ra']}", headers=users["A"][1])
        assert r.status_code == 400, f"A reposted own post via B's repost: {r.status_code}"

    def test_repost_on_profile_and_feed(self, users):
        uid, hb = users["B"]
        posts = requests.get(f"{API}/users/{uid}/posts", headers=hb).json()
        assert any(p["post_id"] == TestRepost.state["rb"] and p["repost_of"] for p in posts)
        feed = requests.get(f"{API}/feed", headers=hb).json()
        assert any(p["post_id"] == TestRepost.state["rb"] for p in feed)

    def test_404_and_401(self, users):
        assert requests.post(f"{API}/posts/post_nope/repost", headers=users["B"][1], json={}).status_code == 404
        assert requests.post(f"{API}/posts/post_nope/repost", json={}).status_code in (401, 403)

    def test_delete_c_repost_decrements(self, users, root):
        r = requests.delete(f"{API}/posts/{TestRepost.state['rc']}", headers=users["C"][1])
        assert r.status_code == 200
        assert post(root, None)["repost_count"] == 1

    def test_intermediate_count_after_delete(self):
        # B's repost was incremented when C reposted it; after C deletes, it should return to 0
        assert post(TestRepost.state["rb"], None).get("repost_count", 0) == 0

    def test_delete_b_repost_decrements(self, users, root):
        assert requests.delete(f"{API}/posts/{TestRepost.state['rb']}", headers=users["B"][1]).status_code == 200
        assert post(root, None)["repost_count"] == 0
        assert requests.post(f"{API}/posts/{root}/repost", headers=users["B"][1], json={}).status_code == 200  # can repost again
        np = mdb.posts.find_one({"user_id": users["B"][0], "repost_of": root}, {"post_id": 1})
        requests.delete(f"{API}/posts/{np['post_id']}", headers=users["B"][1])
        assert post(root, None)["repost_count"] == 0


class TestBanner:
    def test_set_banner(self, users):
        uid, h = users["A"]
        path = upload(h)
        r = requests.patch(f"{API}/me", headers=h, json={"banner": path})
        assert r.status_code == 200, r.text
        assert requests.get(f"{API}/users/{uid}", headers=users["B"][1]).json()["banner"] == path

    def test_banner_other_users_file_400(self, users):
        p = upload(users["B"][1])
        assert requests.patch(f"{API}/me", headers=users["A"][1], json={"banner": p}).status_code == 400

    def test_banner_non_image_400(self, users):
        p = upload(users["A"][1], "a.wav", b"RIFF0000WAVEfmt ", "audio/wav")
        assert requests.patch(f"{API}/me", headers=users["A"][1], json={"banner": p}).status_code == 400

    def test_banner_bogus_path_400(self, users):
        assert requests.patch(f"{API}/me", headers=users["A"][1], json={"banner": "uploads/none.jpg"}).status_code == 400

    def test_remove_banner(self, users):
        uid, h = users["A"]
        assert requests.patch(f"{API}/me", headers=h, json={"banner": ""}).status_code == 200
        assert requests.get(f"{API}/users/{uid}", headers=h).json()["banner"] is None
