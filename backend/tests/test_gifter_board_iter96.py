# Iteration 96: Gifter board API - GET /api/users/{uid}/top-supporters?period=live|week|all[&stream_id=]
import os, uuid
import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env'); load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]


def reg(tag):
    email = f"test_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": f"TEST_{tag}", "birthdate": "1995-01-01"})
    assert r.status_code == 200, r.text
    d = r.json()
    return d["token"], d["user"]["user_id"]


def login(email):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": "demo1234"})
    assert r.status_code == 200, r.text
    return r.json()["token"]


@pytest.fixture(scope="module")
def env():
    ht, hid = reg("gbhost"); v1t, v1 = reg("gbv1"); v2t, v2 = reg("gbv2")
    db.users.update_many({"user_id": {"$in": [v1, v2]}}, {"$set": {"coins": 100000}})
    H = lambda t: {"Authorization": f"Bearer {t}"}
    r = requests.post(f"{API}/streams", json={"title": "TEST_ gifter board"}, headers=H(ht))
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    cat = requests.get(f"{API}/gifts/catalog", headers=H(v1t)).json()
    gl = cat if isinstance(cat, list) else cat.get("gifts", [])
    gl = sorted([g for g in gl if isinstance(g, dict) and g.get("coins")], key=lambda g: g["coins"])
    cheap, pricier = gl[0], next(g for g in gl if g["coins"] > gl[0]["coins"])
    r1 = requests.post(f"{API}/streams/{sid}/gift", json={"gift_id": cheap["id"]}, headers=H(v1t))
    r2 = requests.post(f"{API}/streams/{sid}/gift", json={"gift_id": pricier["id"]}, headers=H(v2t))
    print("gift statuses", r1.status_code, r1.text[:200], r2.status_code, r2.text[:200])
    yield dict(ht=ht, hid=hid, v1t=v1t, v1=v1, v2t=v2t, v2=v2, sid=sid, cheap=cheap, pricier=pricier, g1=r1.status_code, g2=r2.status_code, H=H)
    requests.post(f"{API}/streams/{sid}/end", headers=H(ht))
    db.stream_gifts.delete_many({"stream_id": sid})
    db.streams.delete_one({"stream_id": sid})
    for uid in (hid, v1, v2):
        for c in ("xp_events", "user_sessions", "ledger", "live_alerts", "wallets", "notifications"):
            db[c].delete_many({"user_id": uid})
        db.users.delete_one({"user_id": uid})


class TestGifterBoard:
    def test_gifts_sent(self, env):
        assert env["g1"] == 200 and env["g2"] == 200

    @pytest.mark.parametrize("period", ["live", "week", "all"])
    def test_ranked_rows(self, env, period):
        r = requests.get(f"{API}/users/{env['hid']}/top-supporters", params={"period": period}, headers=env["H"](env["v1t"]))
        assert r.status_code == 200, r.text
        rows = r.json()
        assert [x["user"]["user_id"] for x in rows] == [env["v2"], env["v1"]], rows
        assert rows[0]["coins"] >= rows[1]["coins"]
        assert rows[0]["coins"] == env["pricier"]["coins"] and rows[1]["coins"] == env["cheap"]["coins"]
        assert "fb" in rows[0] and "_id" not in rows[0]["user"]
        assert "password_hash" not in rows[0]["user"] and "email" not in rows[0]["user"]

    def test_live_with_stream_id(self, env):
        r = requests.get(f"{API}/users/{env['hid']}/top-supporters", params={"period": "live", "stream_id": env["sid"]}, headers=env["H"](env["ht"]))
        assert r.status_code == 200 and len(r.json()) == 2

    def test_live_with_wrong_stream_id_empty(self, env):
        r = requests.get(f"{API}/users/{env['hid']}/top-supporters", params={"period": "live", "stream_id": "nope_123"}, headers=env["H"](env["ht"]))
        assert r.status_code == 200 and r.json() == []

    def test_unknown_user(self, env):
        r = requests.get(f"{API}/users/user_doesnotexist/top-supporters", params={"period": "all"}, headers=env["H"](env["ht"]))
        assert r.status_code in (200, 404)
        if r.status_code == 200:
            assert r.json() == []

    def test_requires_auth(self, env):
        r = requests.get(f"{API}/users/{env['hid']}/top-supporters", params={"period": "all"})
        assert r.status_code == 401

    def test_invalid_period(self, env):
        r = requests.get(f"{API}/users/{env['hid']}/top-supporters", params={"period": "bogus"}, headers=env["H"](env["ht"]))
        print("invalid period ->", r.status_code, r.text[:200])
        assert r.status_code in (200, 400, 422)


class TestDemoUsersBoard:
    @pytest.mark.parametrize("period", ["live", "week", "all"])
    def test_maya_board(self, period):
        t = login("ava@buddystream.app")
        me = requests.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {t}"}).json()
        maya = db.users.find_one({"email": "maya@buddystream.app"}, {"user_id": 1})
        r = requests.get(f"{API}/users/{maya['user_id']}/top-supporters", params={"period": period}, headers={"Authorization": f"Bearer {t}"})
        assert r.status_code == 200, r.text
        rows = r.json()
        print(period, [(x["user"].get("username"), x["coins"]) for x in rows])
        assert isinstance(rows, list) and len(rows) <= 10
        coins = [x["coins"] for x in rows]
        assert coins == sorted(coins, reverse=True)
        assert me.get("user_id") is not None
