# Iteration 80: Live Versus Battles + weekly comment game leaderboard / Game Champ badge
import os
import time
from datetime import datetime, timedelta, timezone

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
    return s


@pytest.fixture(scope="module")
def u():
    return {n: login(n) for n in ("maya", "leo", "ava", "sam")}


@pytest.fixture(scope="module")
def lives(u):
    a = u["maya"].post(f"{API}/streams", json={"title": "TEST_battle A", "category": "Just Chatting"}).json()["stream_id"]
    b = u["leo"].post(f"{API}/streams", json={"title": "TEST_battle B", "category": "Just Chatting"}).json()["stream_id"]
    # sam joins maya's live as a guest (teammate)
    u["sam"].post(f"{API}/streams/{a}/guests/request")
    r = u["maya"].post(f"{API}/streams/{a}/guests/accept", json={"user_id": u["sam"].uid})
    print("guest accept", r.status_code, r.text[:120])
    yield {"a": a, "b": b}
    for n, sid in (("maya", a), ("leo", b)):
        u[n].post(f"{API}/streams/{sid}/end")


def hb(u, lives):
    u["maya"].post(f"{API}/streams/{lives['a']}/heartbeat")
    u["leo"].post(f"{API}/streams/{lives['b']}/heartbeat")


def live(sess, sid):
    r = sess.get(f"{API}/streams/{sid}/live")
    assert r.status_code == 200, r.text
    return r.json()


class TestBattleFlow:
    state = {}

    def test_opponents_host_only(self, u, lives):
        r = u["ava"].get(f"{API}/streams/{lives['a']}/battle/opponents")
        assert r.status_code == 403
        r = u["maya"].get(f"{API}/streams/{lives['a']}/battle/opponents")
        assert r.status_code == 200
        ids = [o["stream_id"] for o in r.json()]
        assert lives["b"] in ids and lives["a"] not in ids
        o = next(o for o in r.json() if o["stream_id"] == lives["b"])
        assert o["host"]["user_id"] == u["leo"].uid and "battle_wins" in o

    def test_challenge_validation(self, u, lives):
        r = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 7})
        assert r.status_code == 400
        r = u["ava"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3})
        assert r.status_code == 403
        r = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["a"], "minutes": 3})
        assert r.status_code == 404

    def test_challenge_pending_and_cancel(self, u, lives):
        r = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3})
        assert r.status_code == 200, r.text
        b = r.json()
        assert b["status"] == "pending" and b["i_challenged"] is True and b["my_side"] == 0
        # busy now: not in opponents list, second challenge 409
        ids = [o["stream_id"] for o in u["maya"].get(f"{API}/streams/{lives['a']}/battle/opponents").json()]
        assert lives["b"] not in ids
        r2 = u["leo"].post(f"{API}/streams/{lives['b']}/battle", json={"stream_id": lives["a"], "minutes": 3})
        assert r2.status_code == 409
        lb = live(u["leo"], lives["b"])["battle"]
        assert lb["i_am_invited"] is True and lb["my_side"] == 1 and lb["sides"][0]["host"]["user_id"] == u["maya"].uid
        # sam (guest) appears on maya's team
        assert u["sam"].uid in [t["user_id"] for t in lb["sides"][0]["team"]]
        # challenger can't accept / decline
        assert u["maya"].post(f"{API}/battles/{b['battle_id']}/accept").status_code == 403
        assert u["maya"].post(f"{API}/battles/{b['battle_id']}/decline").status_code == 403
        # outsider 404
        assert u["ava"].post(f"{API}/battles/{b['battle_id']}/accept").status_code == 404
        r = u["maya"].post(f"{API}/battles/{b['battle_id']}/cancel")
        assert r.status_code == 200
        assert db.battles.find_one({"battle_id": b["battle_id"]})["status"] == "cancelled"
        assert live(u["leo"], lives["b"])["battle"] is None

    def test_target_cancel_should_be_denied(self, u, lives):
        """Spec: only the challenger can cancel. Target should use decline."""
        b = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3}).json()
        r = u["leo"].post(f"{API}/battles/{b['battle_id']}/cancel")
        status = db.battles.find_one({"battle_id": b["battle_id"]})["status"]
        if status == "pending":
            u["maya"].post(f"{API}/battles/{b['battle_id']}/cancel")
        assert r.status_code == 403, f"target could cancel ({r.status_code}, status={status})"

    def test_decline(self, u, lives):
        b = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3}).json()
        assert u["leo"].post(f"{API}/battles/{b['battle_id']}/decline").status_code == 200
        assert db.battles.find_one({"battle_id": b["battle_id"]})["status"] == "declined"
        assert u["leo"].post(f"{API}/battles/{b['battle_id']}/accept").status_code == 409

    def test_invite_expiry(self, u, lives):
        b = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 3}).json()
        exp = datetime.fromisoformat(b["expires_at"].replace("Z", "+00:00"))
        assert 55 <= (exp - datetime.now(timezone.utc)).total_seconds() <= 62
        db.battles.update_one({"battle_id": b["battle_id"]}, {"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(seconds=1)}})
        assert u["leo"].post(f"{API}/battles/{b['battle_id']}/accept").status_code == 409
        assert live(u["leo"], lives["b"])["battle"] is None
        assert db.battles.find_one({"battle_id": b["battle_id"]})["status"] == "expired"

    def test_accept_live_battle(self, u, lives):
        hb(u, lives)
        b = u["maya"].post(f"{API}/streams/{lives['a']}/battle", json={"stream_id": lives["b"], "minutes": 5}).json()
        r = u["leo"].post(f"{API}/battles/{b['battle_id']}/accept")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["status"] == "live" and d["minutes"] == 5 and d["ends_at"]
        TestBattleFlow.state["bid"] = b["battle_id"]
        # viewer view
        v = live(u["ava"], lives["a"])["battle"]
        assert v["can_tap"] is True and v["in_battle"] is False and len(v["sides"]) == 2
        # host and guest cannot tap
        assert live(u["sam"], lives["a"])["battle"]["can_tap"] is False

    def test_tap_permissions_and_score(self, u, lives):
        bid = TestBattleFlow.state["bid"]
        for n in ("maya", "leo", "sam"):
            r = u[n].post(f"{API}/battles/{bid}/tap", json={"side": 0, "taps": 5})
            assert r.status_code == 403, f"{n} {r.status_code}"
        assert u["ava"].post(f"{API}/battles/{bid}/tap", json={"side": 2, "taps": 1}).status_code == 400
        r = u["ava"].post(f"{API}/battles/{bid}/tap", json={"side": 1, "taps": 50})
        assert r.status_code == 200, r.text
        assert r.json()["my_taps"] == 10 and r.json()["score"][1] == 10  # clamped to 10
        r = u["ava"].post(f"{API}/battles/{bid}/tap", json={"side": 1, "taps": 3})
        assert r.status_code == 429  # rate limit 0.4s
        time.sleep(0.5)
        r = u["ava"].post(f"{API}/battles/{bid}/tap", json={"side": 0, "taps": 4})
        assert r.status_code == 200 and r.json()["score"] == [4, 10]
        bd = live(u["maya"], lives["a"])["battle"]
        assert bd["sides"][0]["taps"] == 4 and bd["sides"][1]["taps"] == 10 and bd["sides"][1]["score"] == 10

    def test_tap_cap(self, u, lives):
        bid = TestBattleFlow.state["bid"]
        db.battles.update_one({"battle_id": bid}, {"$set": {f"tappers.{u['ava'].uid}": 295}})
        time.sleep(0.5)
        r = u["ava"].post(f"{API}/battles/{bid}/tap", json={"side": 1, "taps": 10})
        assert r.status_code == 200 and r.json()["left"] == 0 and r.json()["my_taps"] == 300
        time.sleep(0.5)
        assert u["ava"].post(f"{API}/battles/{bid}/tap", json={"side": 1, "taps": 1}).status_code == 429

    def test_gift_adds_score(self, u, lives):
        bid = TestBattleFlow.state["bid"]
        before = db.battles.find_one({"battle_id": bid})["score"]
        r = u["ava"].post(f"{API}/streams/{lives['a']}/gift", json={"gift_id": "rose"})
        assert r.status_code == 200, r.text
        bd = db.battles.find_one({"battle_id": bid})
        assert bd["score"][0] == before[0] + 1 and bd["gift_points"][0] == 1

    def test_end_by_host_awards_wins(self, u, lives):
        bid = TestBattleFlow.state["bid"]
        # make maya's side (maya+sam) the clear winner
        db.battles.update_one({"battle_id": bid}, {"$set": {"score": [500, 15]}})
        w0 = {n: u[n].get(f"{API}/users/{u[n].uid}").json().get("battle_wins", 0) for n in ("maya", "sam", "leo")}
        assert u["ava"].post(f"{API}/battles/{bid}/end").status_code == 404
        r = u["leo"].post(f"{API}/battles/{bid}/end")
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "ended" and r.json()["winner"] == 0
        w1 = {n: u[n].get(f"{API}/users/{u[n].uid}").json().get("battle_wins", 0) for n in ("maya", "sam", "leo")}
        assert w1["maya"] == w0["maya"] + 1 and w1["sam"] == w0["sam"] + 1 and w1["leo"] == w0["leo"]
        # ending twice does not double-award
        u["maya"].post(f"{API}/battles/{bid}/end")
        assert u["maya"].get(f"{API}/users/{u['maya'].uid}").json()["battle_wins"] == w1["maya"]
        # battle shows as ended (result) on /live for a short while
        assert live(u["ava"], lives["a"])["battle"]["status"] == "ended"

    def test_time_up_finishes_lazily(self, u, lives):
        time.sleep(13)  # let previous ended battle drop out of /live
        hb(u, lives)
        b = u["leo"].post(f"{API}/streams/{lives['b']}/battle", json={"stream_id": lives["a"], "minutes": 3}).json()
        assert u["maya"].post(f"{API}/battles/{b['battle_id']}/accept").status_code == 200
        db.battles.update_one({"battle_id": b["battle_id"]}, {"$set": {"score": [7, 7], "ends_at": datetime.now(timezone.utc) - timedelta(seconds=1)}})
        d = live(u["ava"], lives["b"])["battle"]
        assert d["status"] == "ended" and d["winner"] == -1
        assert db.battles.find_one({"battle_id": b["battle_id"]})["ended_reason"] == "time"

    def test_user_profile_fields(self, u):
        d = u["ava"].get(f"{API}/users/{u['maya'].uid}").json()
        assert isinstance(d.get("battle_wins"), int) and isinstance(d.get("game_champ"), bool)


class TestLeaderboard:
    def test_leaderboard_shape(self, u):
        r = u["ava"].get(f"{API}/games/leaderboard")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["points"] == {"win": 5, "crown": 1, "solve": 2}
        assert {"rows", "me", "champion", "week_start", "resets_at"} <= set(d)
        for i, row in enumerate(d["rows"]):
            assert row["rank"] == i + 1 and row["points"] == row["wins"] * 5 + row["crowns"] + row["solves"] * 2
            assert "user_id" in row["user"]


class TestLiveEndFinishesBattle:
    def test_live_end_finishes(self, u):
        # fresh lives so other tests are unaffected
        a = u["ava"].post(f"{API}/streams", json={"title": "TEST_battle C"}).json()["stream_id"]
        b = u["sam"].post(f"{API}/streams", json={"title": "TEST_battle D"}).json()["stream_id"]
        try:
            bt = u["ava"].post(f"{API}/streams/{a}/battle", json={"stream_id": b, "minutes": 10}).json()
            assert u["sam"].post(f"{API}/battles/{bt['battle_id']}/accept").status_code == 200
            db.battles.update_one({"battle_id": bt["battle_id"]}, {"$set": {"score": [3, 9]}})
            w0 = u["sam"].get(f"{API}/users/{u['sam'].uid}").json()["battle_wins"]
            u["ava"].post(f"{API}/streams/{a}/end")
            d = live(u["maya"], b)["battle"]
            assert d["status"] == "ended" and d["winner"] == 1
            assert db.battles.find_one({"battle_id": bt["battle_id"]})["ended_reason"] == "live_ended"
            assert u["sam"].get(f"{API}/users/{u['sam'].uid}").json()["battle_wins"] == w0 + 1
        finally:
            u["ava"].post(f"{API}/streams/{a}/end")
            u["sam"].post(f"{API}/streams/{b}/end")


def _week_start():
    d = datetime.now(timezone.utc)
    return (d - timedelta(days=d.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)


def _game_post(owner, kind, created, votes, solved, comments):
    pid = f"post_TEST{int(time.time()*1000)}{kind[:3]}"
    db.posts.insert_one({"post_id": pid, "user_id": owner, "text": "TEST_game", "caption": "TEST_game", "image": None, "media": [], "likes": [], "comment_count": len(comments),
                         "created_at": created, "repost_of": None, "interactive": {"kind": kind, "question": "TEST", "ends_at": created + timedelta(days=1), "game_votes": votes, "solved": solved}})
    for cid, uid in comments.items():
        db.comments.insert_one({"comment_id": cid, "post_id": pid, "user_id": uid, "parent_id": None, "text": "TEST_entry", "created_at": created})
    return pid


class TestLeaderboardScoring:
    def test_scoring_this_week(self, u):
        def pts(d, uid):
            r = next((r for r in d["rows"] if r["user"]["user_id"] == uid), None)
            return (r["points"], r["wins"], r["crowns"], r["solves"]) if r else (0, 0, 0, 0)
        before = u["maya"].get(f"{API}/games/leaderboard").json()
        ava, sam, maya, leo = u["ava"].uid, u["sam"].uid, u["maya"].uid, u["leo"].uid
        c1, c2, c3, c4 = "cmt_TEST_a1", "cmt_TEST_s1", "cmt_TEST_a2", "cmt_TEST_s2"
        now = datetime.now(timezone.utc)
        p1 = _game_post(leo, "caption_this", now, {maya: c1, leo: c1, "x_voter": c2}, [], {c1: ava, c2: sam})
        p2 = _game_post(leo, "wrong_answers", now, {maya: c3, leo: c4}, [], {c3: ava, c4: sam})  # tie -> no winner
        p3 = _game_post(leo, "guess_song", now, {}, [maya, leo], {})  # leo is owner -> not counted
        try:
            after = u["maya"].get(f"{API}/games/leaderboard").json()
            da = tuple(x - y for x, y in zip(pts(after, ava), pts(before, ava)))
            ds = tuple(x - y for x, y in zip(pts(after, sam), pts(before, sam)))
            dm = tuple(x - y for x, y in zip(pts(after, maya), pts(before, maya)))
            dl = tuple(x - y for x, y in zip(pts(after, leo), pts(before, leo)))
            assert da == (8, 1, 3, 0), da   # 1 win (5) + 3 crowns
            assert ds == (2, 0, 2, 0), ds
            assert dm == (2, 0, 0, 1), dm
            assert dl == (0, 0, 0, 0), dl
            me = after["me"]
            mine = next(r for r in after["rows"] if r["user"]["user_id"] == maya)
            assert me["rank"] == mine["rank"] and me["points"] == mine["points"]
        finally:
            db.posts.delete_many({"post_id": {"$in": [p1, p2, p3]}})
            db.comments.delete_many({"comment_id": {"$in": [c1, c2, c3, c4]}})
