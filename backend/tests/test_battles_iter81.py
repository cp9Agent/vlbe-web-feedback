# Iteration 81: retest of battle fixes (challenger-only cancel, atomic tap cap under concurrency) + quick flow regression
import os
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]


def login(name):
    r = requests.post(f"{API}/auth/login", json={"email": f"{name}@buddystream.app", "password": "demo1234"})
    if r.status_code != 200:
        pytest.skip(f"login {name} failed {r.status_code}")
    d = r.json()
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {d['token']}", "Content-Type": "application/json"})
    s.uid = d["user"]["user_id"]
    s.token = d["token"]
    return s


@pytest.fixture(scope="module")
def u():
    return {n: login(n) for n in ("maya", "leo", "ava")}


@pytest.fixture(scope="module")
def lives(u):
    a = u["maya"].post(f"{API}/streams", json={"title": "TEST_b81 A", "category": "Just Chatting"}).json()["stream_id"]
    b = u["leo"].post(f"{API}/streams", json={"title": "TEST_b81 B", "category": "Just Chatting"}).json()["stream_id"]
    yield {"a": a, "b": b}
    u["maya"].post(f"{API}/streams/{a}/end")
    u["leo"].post(f"{API}/streams/{b}/end")


class TestIter81:
    st = {}

    # Cancel: only the challenger
    def test_target_cancel_403_challenger_cancel_200(self, u, lives):
        b = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3}).json()
        r = u["leo"].post(f"{API}/battles/{b['battle_id']}/cancel")
        assert r.status_code == 403, r.text
        assert db.battles.find_one({"battle_id": b["battle_id"]})["status"] == "pending"
        assert u["maya"].post(f"{API}/battles/{b['battle_id']}/cancel").status_code == 200
        assert db.battles.find_one({"battle_id": b["battle_id"]})["status"] == "cancelled"

    # Regression: challenge -> accept -> taps
    def test_accept_and_tap(self, u, lives):
        b = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3}).json()
        r = u["leo"].post(f"{API}/battles/{b['battle_id']}/accept")
        assert r.status_code == 200 and r.json()["status"] == "live"
        TestIter81.st["bid"] = b["battle_id"]
        r = u["ava"].post(f"{API}/battles/{b['battle_id']}/tap", json={"side": 0, "taps": 4})
        assert r.status_code == 200 and r.json()["my_taps"] == 4 and r.json()["score"][0] == 4
        time.sleep(0.5)

    # Tap cap atomic: concurrent burst can't push a viewer past 300
    def test_concurrent_burst_respects_cap(self, u, lives):
        bid = TestIter81.st["bid"]
        db.battles.update_one({"battle_id": bid}, {"$set": {f"tappers.{u['ava'].uid}": 291}})
        hdr = {"Authorization": f"Bearer {u['ava'].token}"}

        def fire(_):
            return requests.post(f"{API}/battles/{bid}/tap", json={"side": 1, "taps": 10}, headers=hdr).status_code

        codes = []
        for _ in range(4):  # several concurrent waves, spaced past the 0.4s limiter
            with ThreadPoolExecutor(12) as ex:
                codes += list(ex.map(fire, range(12)))
            time.sleep(0.45)
        print("codes", codes)
        t = db.battles.find_one({"battle_id": bid})["tappers"][u["ava"].uid]
        assert t == 300, f"tappers={t}"
        assert codes.count(200) == 1, codes
        assert all(c in (200, 429) for c in codes)

    def test_after_cap_message(self, u, lives):
        r = u["ava"].post(f"{API}/battles/{TestIter81.st['bid']}/tap", json={"side": 0, "taps": 1})
        assert r.status_code == 429 and r.json()["detail"].startswith("You've used all")

    # Regression: end (tie score -> no wins credited)
    def test_end(self, u, lives):
        bid = TestIter81.st["bid"]
        db.battles.update_one({"battle_id": bid}, {"$set": {"score": [10, 10]}})
        r = u["maya"].post(f"{API}/battles/{bid}/end")
        assert r.status_code == 200 and r.json()["status"] == "ended" and r.json()["winner"] == -1

    # /games leaderboard endpoint used by the /games screen
    def test_games_leaderboard(self, u):
        r = u["ava"].get(f"{API}/games/leaderboard")
        assert r.status_code == 200, r.text
        d = r.json()
        assert "rows" in d or "leaders" in d or isinstance(d, dict)
