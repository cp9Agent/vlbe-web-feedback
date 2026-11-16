# Iteration 12: MySpace profile fields (PATCH /api/me), theme song upload/ownership, top_friends filtering, profile_views
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
PW = "demo1234"
CREATED = []
FILES = []
# minimal valid-ish mp3 bytes (ID3 header + frame sync)
MP3 = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\xff\xfb\x90\x64" + b"\x00" * 2048


def _register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}, "token": d["token"]}


def _login(email, pw=PW):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _upload(u, data=MP3, name="song.mp3", ctype="audio/mpeg"):
    r = requests.post(f"{API}/upload", headers=u["h"], files={"file": (name, data, ctype)})
    assert r.status_code == 200, r.text
    p = r.json()["path"]
    FILES.append(p)
    return p


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for uid in CREATED:
        for f in mdb.follows.find({"$or": [{"follower_id": uid}, {"following_id": uid}]}, {"_id": 1}):
            mdb.follows.delete_one({"_id": f["_id"]})
        mdb.users.delete_one({"user_id": uid})
    for p in FILES:
        mdb.files.delete_one({"storage_path": p})


@pytest.fixture(scope="module")
def a():
    return _register("msA")


@pytest.fixture(scope="module")
def b():
    return _register("msB")


@pytest.fixture(scope="module")
def maya():
    return _login("maya@buddystream.app")


class TestMySpaceFields:
    def test_patch_text_fields_and_theme(self, a):
        r = requests.patch(f"{API}/me", headers=a["h"], json={"headline": "  TEST_hello world  ", "mood": "chillin", "about_me": "TEST_about",
                                                              "want_to_meet": "TEST_gamers", "profile_theme": "ocean"})
        assert r.status_code == 200, r.text
        g = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()
        assert g["headline"] == "TEST_hello world"
        assert g["mood"] == "chillin" and g["about_me"] == "TEST_about" and g["want_to_meet"] == "TEST_gamers"
        assert g["profile_theme"] == "ocean"

    def test_length_truncation(self, a):
        r = requests.patch(f"{API}/me", headers=a["h"], json={"headline": "x" * 200, "mood": "m" * 100})
        assert r.status_code == 200
        g = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()
        assert len(g["headline"]) == 80 and len(g["mood"]) == 40
        requests.patch(f"{API}/me", headers=a["h"], json={"headline": "TEST_hello world", "mood": "chillin"})

    def test_bad_theme_400(self, a):
        r = requests.patch(f"{API}/me", headers=a["h"], json={"profile_theme": "neon"})
        assert r.status_code == 400
        assert "theme" in r.json()["detail"].lower()
        assert requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_theme"] == "ocean"

    def test_default_theme_for_fresh_user(self, b):
        g = requests.get(f"{API}/users/{b['id']}", headers=b["h"]).json()
        assert g["profile_theme"] == "midnight" and g["song"] is None and g["top_friends"] == []


class TestTopFriends:
    def test_filters_self_ghost_unknown_dupes_and_max8(self, a, b, maya):
        ghost = mdb.users.find_one({"ghost": True}, {"user_id": 1})
        for t in (maya["id"], b["id"]):  # iter13 spec: Top 8 must be people you follow
            if not requests.get(f"{API}/users/{t}", headers=a["h"]).json()["is_following"]:
                requests.post(f"{API}/users/{t}/follow", headers=a["h"])
        ids = [maya["id"], maya["id"], a["id"], "user_doesnotexist", b["id"]] + ([ghost["user_id"]] if ghost else [])
        r = requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": ids})
        assert r.status_code == 200, r.text
        tf = [u["user_id"] for u in requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["top_friends"]]
        assert a["id"] not in tf and "user_doesnotexist" not in tf
        if ghost:
            assert ghost["user_id"] not in tf
        assert tf.count(maya["id"]) == 1
        assert set(tf) == {maya["id"], b["id"]}

    def test_order_preserved(self, a, b, maya):
        # Top 8 rank order chosen by the user should be returned in that order
        requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": [b["id"], maya["id"]]})
        tf1 = [u["user_id"] for u in requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["top_friends"]]
        requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": [maya["id"], b["id"]]})
        tf2 = [u["user_id"] for u in requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["top_friends"]]
        assert tf1 == [b["id"], maya["id"]] and tf2 == [maya["id"], b["id"]], f"order lost: {tf1} / {tf2}"

    def test_only_followed_users_allowed(self, a, b):
        # Spec: top_friends limited to people you follow. a does not follow b.
        requests.post(f"{API}/users/{b['id']}/follow", headers=a["h"])  # ensure state known
        st = requests.get(f"{API}/users/{b['id']}", headers=a["h"]).json()["is_following"]
        if st:
            requests.post(f"{API}/users/{b['id']}/follow", headers=a["h"])  # unfollow
        requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": [b["id"]]})
        tf = [u["user_id"] for u in requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["top_friends"]]
        assert b["id"] not in tf, "non-followed user accepted into Top 8"

    def test_max_8(self, a):
        others = [u["user_id"] for u in mdb.users.find({"ghost": {"$ne": True}, "user_id": {"$ne": a["id"]}}, {"user_id": 1}).limit(12)]
        requests.patch(f"{API}/me", headers=a["h"], json={"top_friends": others})
        tf = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["top_friends"]
        assert len(tf) <= 8


class TestThemeSong:
    def test_upload_audio_and_set_song(self, a, b):
        p = _upload(a)
        r = requests.patch(f"{API}/me", headers=a["h"], json={"song": {"path": p, "title": "TEST_Song", "artist": "TEST_Artist"}})
        assert r.status_code == 200, r.text
        g = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()
        assert g["song"] == {"path": p, "title": "TEST_Song", "artist": "TEST_Artist"}
        f = requests.get(f"{API}/files/{p}", params={"token": b["token"]})
        assert f.status_code == 200 and f.headers["content-type"].startswith("audio/")
        assert f.content == MP3

    def test_song_path_not_owned_400(self, a, b):
        p = _upload(b)
        r = requests.patch(f"{API}/me", headers=a["h"], json={"song": {"path": p, "title": "x"}})
        assert r.status_code == 400 and "upload" in r.json()["detail"].lower()
        r = requests.patch(f"{API}/me", headers=a["h"], json={"song": {"path": "tapin/uploads/fake/none.mp3"}})
        assert r.status_code == 400

    def test_song_default_title(self, b):
        p = _upload(b)
        requests.patch(f"{API}/me", headers=b["h"], json={"song": {"path": p}})
        g = requests.get(f"{API}/users/{b['id']}", headers=b["h"]).json()
        assert g["song"]["title"] == "My theme song" and g["song"]["artist"] == ""

    def test_remove_song(self, b):
        r = requests.patch(f"{API}/me", headers=b["h"], json={"song": {}})
        assert r.status_code == 200
        assert requests.get(f"{API}/users/{b['id']}", headers=b["h"]).json()["song"] is None

    def test_audio_limit_20mb(self, a):
        big = b"\x00" * (21 * 1024 * 1024)
        r = requests.post(f"{API}/upload", headers=a["h"], files={"file": ("big.mp3", big, "audio/mpeg")})
        assert r.status_code == 413 and "20MB" in r.json()["detail"]


class TestProfileViews:
    def test_views_increment_for_visitors_only(self, a):
        b = _register("msV")  # fresh visitor: views are throttled to 1 per visitor / 6h (iter13)
        v0 = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_views"]
        v_self = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_views"]
        assert v_self == v0, "self view incremented"
        v1 = requests.get(f"{API}/users/{a['id']}", headers=b["h"]).json()["profile_views"]
        assert v1 == v0 + 1
        v2 = requests.get(f"{API}/users/{a['id']}", headers=a["h"]).json()["profile_views"]
        assert v2 == v1

    def test_unauth_401(self, a):
        assert requests.patch(f"{API}/me", json={"headline": "x"}).status_code == 401
