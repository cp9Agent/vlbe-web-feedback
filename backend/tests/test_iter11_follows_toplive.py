# Iteration 11: followers/following list endpoint, follow toggle counts, ghost hidden, streams ordering for TOP 10 LIVE, regression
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


def _register(prefix):
    email = f"test_{prefix}_{uuid.uuid4().hex[:6]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _login(email, pw=PW):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for uid in CREATED:
        for f in mdb.follows.find({"$or": [{"follower_id": uid}, {"following_id": uid}]}, {"_id": 1}):
            mdb.follows.delete_one({"_id": f["_id"]})
        mdb.users.delete_one({"user_id": uid})


class TestFollows:
    """GET /api/users/{uid}/follows + follow toggle reflecting in lists/counts"""

    def test_flow(self):
        maya = _login("maya@buddystream.app")
        a = _register("iter11a")
        b = _register("iter11b")
        before = requests.get(f"{API}/users/{maya['id']}", headers=a["h"]).json()["followers"]
        # a follows maya
        r = requests.post(f"{API}/users/{maya['id']}/follow", headers=a["h"])
        assert r.status_code == 200 and r.json()["is_following"] is True
        after = requests.get(f"{API}/users/{maya['id']}", headers=a["h"]).json()
        assert after["followers"] == before + 1 and after["is_following"] is True
        # maya's followers contains a, first (sorted by created_at desc)
        r = requests.get(f"{API}/users/{maya['id']}/follows?kind=followers", headers=b["h"])
        assert r.status_code == 200
        rows = r.json()
        assert rows[0]["user_id"] == a["id"]
        assert rows[0]["is_following"] is False and rows[0]["is_me"] is False
        assert "_id" not in rows[0] and "password_hash" not in rows[0] and "email" not in rows[0], rows[0].keys()
        # a's own following list
        r = requests.get(f"{API}/users/{a['id']}/follows?kind=following", headers=a["h"])
        assert [x["user_id"] for x in r.json()] == [maya["id"]]
        # viewed by a: is_me flag on self row in maya's followers
        rows = requests.get(f"{API}/users/{maya['id']}/follows?kind=followers", headers=a["h"]).json()
        me_row = [x for x in rows if x["user_id"] == a["id"]][0]
        assert me_row["is_me"] is True
        # b follows a, then a's followers for a show b with is_following False (a doesn't follow b)
        requests.post(f"{API}/users/{a['id']}/follow", headers=b["h"])
        rows = requests.get(f"{API}/users/{a['id']}/follows?kind=followers", headers=a["h"]).json()
        assert rows[0]["user_id"] == b["id"] and rows[0]["is_following"] is False
        # a follows back b -> is_following True
        requests.post(f"{API}/users/{b['id']}/follow", headers=a["h"])
        rows = requests.get(f"{API}/users/{a['id']}/follows?kind=followers", headers=a["h"]).json()
        assert rows[0]["is_following"] is True
        # unfollow maya -> count restored
        r = requests.post(f"{API}/users/{maya['id']}/follow", headers=a["h"])
        assert r.json()["is_following"] is False
        assert requests.get(f"{API}/users/{maya['id']}", headers=a["h"]).json()["followers"] == before
        assert a["id"] not in [x["user_id"] for x in requests.get(f"{API}/users/{maya['id']}/follows?kind=followers", headers=b["h"]).json()]

    def test_errors(self):
        a = _register("iter11c")
        assert requests.get(f"{API}/users/nope_unknown/follows?kind=followers", headers=a["h"]).status_code == 404
        assert requests.get(f"{API}/users/{a['id']}/follows?kind=bogus", headers=a["h"]).status_code == 422
        assert requests.get(f"{API}/users/{a['id']}/follows?kind=followers").status_code == 401
        assert requests.get(f"{API}/users/{a['id']}/follows", headers=a["h"]).json() == []

    def test_ghost_hidden(self):
        ghost = mdb.users.find_one({"email": "aremasin@gmail.com"}, {"user_id": 1})
        a = _register("iter11g")
        # ghost profile list is 404 for normal users
        assert requests.get(f"{API}/users/{ghost['user_id']}/follows?kind=followers", headers=a["h"]).status_code == 404
        # ghost admin hidden from any followers/following lists for normal users
        gid = ghost["user_id"]
        ghost_follows = list(mdb.follows.find({"$or": [{"follower_id": gid}, {"following_id": gid}]}, {"_id": 0}))
        for f in ghost_follows[:5]:
            other = f["following_id"] if f["follower_id"] == gid else f["follower_id"]
            kind = "followers" if f["follower_id"] == gid else "following"
            rows = requests.get(f"{API}/users/{other}/follows?kind={kind}", headers=a["h"]).json()
            assert gid not in [x["user_id"] for x in rows]
        # insert a temporary ghost->a follow to be sure (deleted by cleanup via a's id)
        mdb.follows.insert_one({"follower_id": gid, "following_id": a["id"], "created_at": "2026-01-01T00:00:00+00:00"})
        rows = requests.get(f"{API}/users/{a['id']}/follows?kind=followers", headers=a["h"]).json()
        assert gid not in [x["user_id"] for x in rows]
        adm = _login("aremasin@gmail.com", "8643543188")
        rows = requests.get(f"{API}/users/{a['id']}/follows?kind=followers", headers=adm["h"]).json()
        assert gid in [x["user_id"] for x in rows]


class TestStreams:
    """/api/streams feeding TOP 10 LIVE banner"""

    def test_streams_list(self):
        a = _register("iter11s")
        r = requests.get(f"{API}/streams", headers=a["h"])
        assert r.status_code == 200
        data = r.json()
        assert isinstance(data, list)
        for st in data:
            assert isinstance(st["viewers"], int) and "host" in st and "username" in st["host"] and "stream_id" in st
        print("streams:", [(s["host"]["username"], s["viewers"]) for s in data])
