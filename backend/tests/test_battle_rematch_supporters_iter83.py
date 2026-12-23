# Iteration 83: Battle rematch (POST /api/battles/{bid}/rematch) + Top Battle Supporters (supporters/i_host in /api/streams/{sid}/live)
import os
import threading
from datetime import datetime, timedelta, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + "/api"
db = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]


def login(n):
    r = requests.post(f"{API}/auth/login", json={"email": f"{n}@buddystream.app", "password": "demo1234"})
    if r.status_code != 200:
        pytest.skip(f"login failed for {n}")
    d = r.json()
    return {"Authorization": f"Bearer {d['token']}"}, d["user"]["user_id"]


@pytest.fixture(scope="module")
def ctx():
    U = {n: login(n) for n in ("maya", "leo", "ava", "sam")}
    wins = {n: (db.users.find_one({"user_id": U[n][1]}) or {}).get("battle_wins") for n in U}
    a = requests.post(f"{API}/streams", headers=U["maya"][0], json={"title": "TEST_I83 Maya", "category": "Just Chatting"}).json()["stream_id"]
    b = requests.post(f"{API}/streams", headers=U["leo"][0], json={"title": "TEST_I83 Leo", "category": "Just Chatting"}).json()["stream_id"]
    c = {"U": U, "a": a, "b": b, "inserted": [], "battles": []}
    yield c
    for bid in c["battles"]:
        bb = db.battles.find_one({"battle_id": bid}) or {}
        if bb.get("status") == "pending":
            requests.post(f"{API}/battles/{bid}/cancel", headers=U["maya"][0] if bb["challenger_id"] == U["maya"][1] else U["leo"][0])
        elif bb.get("status") == "live":
            requests.post(f"{API}/battles/{bid}/end", headers=U["maya"][0])
    requests.post(f"{API}/streams/{a}/end", headers=U["maya"][0])
    requests.post(f"{API}/streams/{b}/end", headers=U["leo"][0])
    for gid in c["inserted"]:
        db.stream_gifts.delete_one({"id": gid})
    for n, w in wins.items():
        if w is None:
            db.users.update_one({"user_id": U[n][1]}, {"$unset": {"battle_wins": ""}})
        else:
            db.users.update_one({"user_id": U[n][1]}, {"$set": {"battle_wins": w}})


def live(c, who, sid):
    r = requests.get(f"{API}/streams/{sid}/live", headers=c["U"][who][0])
    assert r.status_code == 200, r.text
    return r.json().get("battle")


class TestBattleRematchSupporters:
    def test_01_battle_start(self, ctx):
        c = ctx
        r = requests.post(f"{API}/streams/{c['a']}/battle", headers=c["U"]["maya"][0], json={"stream_id": c["b"], "minutes": 3})
        assert r.status_code == 200, r.text
        c["bid"] = r.json()["battle_id"]
        c["battles"].append(c["bid"])
        bt = live(c, "maya", c["a"])
        assert bt["status"] == "pending" and bt["supporters"] == [[], []] and bt["i_host"] is True
        r = requests.post(f"{API}/battles/{c['bid']}/accept", headers=c["U"]["leo"][0])
        assert r.status_code == 200 and r.json()["status"] == "live", r.text

    def test_02_rematch_while_live_409(self, ctx):
        r = requests.post(f"{API}/battles/{ctx['bid']}/rematch", headers=ctx["U"]["maya"][0])
        assert r.status_code == 409, r.text

    def test_03_supporters_during_battle(self, ctx):
        c = ctx
        bb = db.battles.find_one({"battle_id": c["bid"]})
        # gift before battle start must be excluded (DB-inserted, removed in teardown)
        gid = "TEST_gift_i83_before"
        db.stream_gifts.insert_one({"id": gid, "stream_id": c["b"], "sender_id": c["U"]["sam"][1], "coins": 999, "gift_id": "rose", "combo": 1,
                                    "test": False, "created_at": bb["started_at"] - timedelta(seconds=30)})
        c["inserted"].append(gid)
        for _ in range(2):
            r = requests.post(f"{API}/streams/{c['a']}/gift", headers=c["U"]["ava"][0], json={"gift_id": "rose"})
            assert r.status_code == 200, r.text
        r = requests.post(f"{API}/streams/{c['b']}/gift", headers=c["U"]["sam"][0], json={"gift_id": "rose"})
        assert r.status_code == 200, r.text
        bt = live(c, "ava", c["a"])
        sup = bt["supporters"]
        assert isinstance(sup, list) and len(sup) == 2
        left = sup[bt["my_side"]]
        right = sup[1 - bt["my_side"]]
        assert left[0]["user"]["user_id"] == c["U"]["ava"][1] and left[0]["coins"] == 2 and left[0]["mvp"] is True
        assert right[0]["user"]["user_id"] == c["U"]["sam"][1] and right[0]["coins"] == 1 and right[0]["mvp"] is False, right
        assert bt["i_host"] is False

    def test_04_end_and_supporters_after_end(self, ctx):
        c = ctx
        r = requests.post(f"{API}/battles/{c['bid']}/end", headers=c["U"]["maya"][0])
        assert r.status_code == 200 and r.json()["status"] == "ended", r.text
        bb = db.battles.find_one({"battle_id": c["bid"]})
        gid = "TEST_gift_i83_after"
        db.stream_gifts.insert_one({"id": gid, "stream_id": c["a"], "sender_id": c["U"]["sam"][1], "coins": 999, "gift_id": "rose", "combo": 1,
                                    "test": False, "created_at": bb["ended_at"] + timedelta(seconds=2)})
        c["inserted"].append(gid)
        bt = live(c, "leo", c["b"])
        assert bt["status"] == "ended" and bt["i_host"] is True
        ids = [x["user"]["user_id"] for side in bt["supporters"] for x in side]
        assert ids.count(c["U"]["sam"][1]) == 1  # the post-ended 999 gift is ignored
        assert len(bt["supporters"][0]) <= 3 and len(bt["supporters"][1]) <= 3

    def test_05_viewer_rematch_404(self, ctx):
        r = requests.post(f"{API}/battles/{ctx['bid']}/rematch", headers=ctx["U"]["ava"][0])
        assert r.status_code == 404, r.text

    def test_06_target_host_requests_rematch(self, ctx):
        c = ctx
        r = requests.post(f"{API}/battles/{c['bid']}/rematch", headers=c["U"]["leo"][0])
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["status"] == "pending" and d["rematch_of"] == c["bid"] and d["i_challenged"] is True and d["battle_id"] != c["bid"]
        c["rid"] = d["battle_id"]
        c["battles"].append(c["rid"])
        nb = db.battles.find_one({"battle_id": c["rid"]})
        assert nb["challenger_id"] == c["U"]["leo"][1] and nb["target_id"] == c["U"]["maya"][1] and nb["stream_ids"] == [c["b"], c["a"]]
        assert nb["minutes"] == 3
        mv = live(c, "maya", c["a"])
        assert mv["battle_id"] == c["rid"] and mv["i_am_invited"] is True and mv["rematch_of"] == c["bid"]
        chat = db.stream_chat.find_one({"stream_id": c["a"], "kind": "battle", "text": {"$regex": "wants a rematch"}})
        assert chat is not None

    def test_07_duplicate_rematch_409(self, ctx):
        r = requests.post(f"{API}/battles/{ctx['bid']}/rematch", headers=ctx["U"]["maya"][0])
        assert r.status_code == 409, r.text

    def test_08_accept_rematch_then_concurrent_rematch_race(self, ctx):
        c = ctx
        r = requests.post(f"{API}/battles/{c['rid']}/accept", headers=c["U"]["maya"][0])
        assert r.status_code == 200 and r.json()["status"] == "live", r.text
        r = requests.post(f"{API}/battles/{c['rid']}/end", headers=c["U"]["maya"][0])
        assert r.status_code == 200, r.text
        # both hosts tap Rematch at the same moment -> only one pending battle should exist
        res = []
        def go(n):
            res.append(requests.post(f"{API}/battles/{c['rid']}/rematch", headers=c["U"][n][0]).status_code)
        ts = [threading.Thread(target=go, args=(n,)) for n in ("maya", "leo")]
        [t.start() for t in ts]
        [t.join() for t in ts]
        pend = list(db.battles.find({"rematch_of": c["rid"]}, {"_id": 0, "battle_id": 1, "status": 1}))
        c["battles"] += [p["battle_id"] for p in pend]
        print("concurrent rematch codes", res, "pending created", len(pend))
        assert len(pend) == 1, f"race created {len(pend)} pending rematches (codes {res})"

    def test_09_rematch_window_expired_409(self, ctx):
        c = ctx
        for p in db.battles.find({"rematch_of": c["rid"], "status": "pending"}):
            requests.post(f"{API}/battles/{p['battle_id']}/cancel", headers=c["U"]["maya"][0] if p["challenger_id"] == c["U"]["maya"][1] else c["U"]["leo"][0])
        db.battles.update_one({"battle_id": c["bid"]}, {"$set": {"ended_at": datetime.now(timezone.utc) - timedelta(seconds=120)}})
        r = requests.post(f"{API}/battles/{c['bid']}/rematch", headers=c["U"]["maya"][0])
        assert r.status_code == 409, r.text

    def test_10_rematch_when_other_live_ended_409(self, ctx):
        c = ctx
        requests.post(f"{API}/streams/{c['b']}/end", headers=c["U"]["leo"][0])
        r = requests.post(f"{API}/battles/{c['rid']}/rematch", headers=c["U"]["maya"][0])
        assert r.status_code == 409, r.text
