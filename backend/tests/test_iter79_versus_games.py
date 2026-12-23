# Iteration 79: Vibe Versus (consent, voting, ending/winner) + comment games (caption_this / wrong_answers / guess_song, 👑 picks)
import os, re, uuid
from datetime import datetime, timedelta, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]

CREATED_POSTS, CREATED_USERS = [], []
DEMO = {}


def demo_pw():
    return re.search(r"all password:\s*(\S+)", open('/app/memory/test_credentials.md').read()).group(1)


def login(email):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": demo_pw()}, timeout=30)
    assert r.status_code == 200, r.text
    return r.json()["token"], r.json()["user"]["user_id"]


def register(tag):
    email = f"test_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": f"TEST_{tag}", "birthdate": "1995-01-01"}, timeout=30)
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    return d["token"], d["user"]["user_id"], d["user"].get("username")


def H(t):
    return {"Authorization": f"Bearer {t}"}


def post(t, body):
    r = requests.post(f"{API}/posts", json=body, headers=H(t), timeout=60)
    if r.status_code == 200:
        CREATED_POSTS.append(r.json()["post_id"])
    return r


def comment(t, pid, text):
    r = requests.post(f"{API}/posts/{pid}/comments", json={"text": text}, headers=H(t), timeout=60)
    assert r.status_code == 200, r.text
    return r.json()["comment_id"]


def comments(t, pid):
    r = requests.get(f"{API}/posts/{pid}/comments", headers=H(t), timeout=30)
    assert r.status_code == 200, r.text
    return {c["comment_id"]: c for c in r.json()}


def getp(t, pid):
    r = requests.get(f"{API}/posts/{pid}", headers=H(t), timeout=30)
    assert r.status_code == 200, r.text
    return r.json()["interactive"]


@pytest.fixture(scope="module")
def u():
    out = {k: register(k) for k in ("va", "vb", "vc")}
    for name in ("maya", "leo"):
        DEMO[name] = login(f"{name}@buddystream.app")
    yield out
    for pid in CREATED_POSTS:
        mdb.comments.delete_many({"post_id": pid})
        mdb.posts.delete_one({"post_id": pid})
        mdb.live_alerts.delete_many({"post_id": pid})
        mdb.xp_events.delete_many({"ref": {"$regex": f"^{re.escape(pid)}"}})
    for uid in CREATED_USERS:
        mdb.xp_events.delete_many({"user_id": uid})
        mdb.live_alerts.delete_many({"$or": [{"user_id": uid}, {"host_id": uid}]})
        mdb.users.delete_one({"user_id": uid})
        mdb.user_sessions.delete_many({"user_id": uid})
    for _, uid in DEMO.values():  # restore demo vibe_xp to the sum of their xp_events
        tot = sum(e.get("points", e.get("xp", 0)) or 0 for e in mdb.xp_events.find({"user_id": uid}))
        mdb.users.update_one({"user_id": uid}, {"$set": {"vibe_xp": tot}})


# ---- Vibe Versus ----
class TestVersus:
    def test_validation(self, u):
        a = u["va"][0]
        assert post(a, {"caption": "TEST_", "interactive": {"kind": "versus", "question": "TEST_q"}}).status_code == 400
        assert post(a, {"caption": "TEST_", "interactive": {"kind": "versus", "question": "TEST_q", "opponent": "nobody_" + uuid.uuid4().hex}}).status_code == 404
        assert post(a, {"caption": "TEST_", "interactive": {"kind": "versus", "question": "TEST_q", "opponent": u["va"][2]}}).status_code == 404  # self

    def test_demo_maya_vs_leo_alert(self, u):
        mt, mid = DEMO["maya"]
        lt, lid = DEMO["leo"]
        r = post(mt, {"caption": "TEST_versus", "interactive": {"kind": "versus", "question": "TEST_ who wins?", "opponent": "@Leo"}})
        assert r.status_code == 200, r.text
        it = r.json()["interactive"]
        assert it["status"] == "pending" and it["opponent"] == "leo" and it["options"] == []
        pid = r.json()["post_id"]
        import time; time.sleep(1.5)
        al = mdb.live_alerts.find_one({"post_id": pid, "kind": "versus", "user_id": lid})
        assert al and "Vibe Versus" in al["title"]
        # alert reaches leo via feed endpoint?
        assert requests.post(f"{API}/posts/{pid}/vote", json={"choice": 0}, headers=H(lt), timeout=30).status_code == 400
        assert getp(lt, pid)["i_am_opponent"] is True  # opponent sees Accept/Decline while pending
        r = requests.post(f"{API}/posts/{pid}/versus/accept", headers=H(lt), timeout=30)
        assert r.status_code == 200, r.text
        it = r.json()
        assert it["status"] == "open" and it["options"] == ["@maya", "@leo"] and it["i_am_opponent"] is True
        ends = datetime.fromisoformat(it["ends_at"].replace("Z", "+00:00"))
        assert timedelta(hours=23, minutes=58) < ends - datetime.now(timezone.utc) <= timedelta(hours=24)
        assert requests.post(f"{API}/posts/{pid}/versus/decline", headers=H(lt), timeout=30).status_code == 409
        time.sleep(1.5)
        assert mdb.live_alerts.find_one({"post_id": pid, "kind": "versus", "user_id": mid})

    def test_only_opponent_can_answer_and_decline(self, u):
        (a, _, _), (b, _, bname), (c, _, _) = u["va"], u["vb"], u["vc"]
        r = post(a, {"caption": "TEST_vs2", "interactive": {"kind": "versus", "question": "TEST_ q2", "opponent": bname}})
        assert r.status_code == 200, r.text
        pid = r.json()["post_id"]
        assert requests.post(f"{API}/posts/{pid}/versus/accept", headers=H(c), timeout=30).status_code == 404
        assert requests.post(f"{API}/posts/{pid}/versus/accept", headers=H(a), timeout=30).status_code == 404
        assert requests.post(f"{API}/posts/{pid}/versus/bogus", headers=H(b), timeout=30).status_code == 400
        r = requests.post(f"{API}/posts/{pid}/versus/decline", headers=H(b), timeout=30)
        assert r.status_code == 200 and r.json()["status"] == "declined"
        assert requests.post(f"{API}/posts/{pid}/versus/accept", headers=H(b), timeout=30).status_code == 409
        assert getp(c, pid)["status"] == "declined"

    def test_vote_and_end_winner_and_tie(self, u):
        (a, _, aname), (b, _, bname), (c, _, _) = u["va"], u["vb"], u["vc"]
        r = post(a, {"caption": "TEST_vs3", "interactive": {"kind": "versus", "question": "TEST_ q3", "opponent": bname}})
        pid = r.json()["post_id"]
        assert requests.post(f"{API}/posts/{pid}/versus/accept", headers=H(b), timeout=30).status_code == 200
        r = requests.post(f"{API}/posts/{pid}/vote", json={"choice": 1}, headers=H(c), timeout=30)
        assert r.status_code == 200 and r.json()["counts"] == [0, 1]
        assert requests.post(f"{API}/posts/{pid}/vote", json={"choice": 0}, headers=H(c), timeout=30).status_code == 409
        mdb.posts.update_one({"post_id": pid}, {"$set": {"interactive.ends_at": datetime.now(timezone.utc) - timedelta(minutes=1)}})
        it = getp(c, pid)
        assert it["status"] == "ended" and it["winner"] == 1
        # outsider who never voted sees results once ended
        t2, _, _ = register("vd")
        it2 = getp(t2, pid)
        assert it2["counts"] == [0, 1] and it2["winner"] == 1
        # voting after the battle ended should be refused
        rv = requests.post(f"{API}/posts/{pid}/vote", json={"choice": 0}, headers=H(t2), timeout=30)
        assert rv.status_code in (400, 409), f"vote after end accepted: {rv.status_code} {rv.text}"

    def test_tie_winner_none(self, u):
        (a, _, _), (b, _, bname) = u["va"], u["vb"]
        pid = post(a, {"caption": "TEST_vs4", "interactive": {"kind": "versus", "question": "TEST_ q4", "opponent": bname}}).json()["post_id"]
        requests.post(f"{API}/posts/{pid}/versus/accept", headers=H(b), timeout=30)
        mdb.posts.update_one({"post_id": pid}, {"$set": {"interactive.ends_at": datetime.now(timezone.utc) - timedelta(minutes=1)}})
        it = getp(a, pid)
        assert it["status"] == "ended" and it["winner"] is None


# ---- Comment games ----
class TestGames:
    def test_guess_song_requires_secret(self, u):
        a = u["va"][0]
        assert post(a, {"caption": "TEST_", "interactive": {"kind": "guess_song", "question": "TEST_ la la"}}).status_code == 400
        assert post(a, {"caption": "TEST_", "interactive": {"kind": "guess_song", "question": "TEST_ la la", "secret": " a!"}}).status_code == 400

    def test_caption_this_crown_votes(self, u):
        (a, _, _), (b, _, _), (c, _, _) = u["va"], u["vb"], u["vc"]
        r = post(a, {"caption": "TEST_cap", "interactive": {"kind": "caption_this", "question": "TEST_ caption this", "options": ["x"]}})
        assert r.status_code == 200, r.text
        pid, it = r.json()["post_id"], r.json()["interactive"]
        assert it["kind"] == "caption_this" and it["options"] == [] and it["entries_voted"] == 0 and it["my_pick"] is None
        cb = comment(b, pid, "TEST_ b caption")
        cc = comment(c, pid, "TEST_ c caption")
        assert requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cb}, headers=H(b), timeout=30).status_code == 400
        assert requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": "nope"}, headers=H(b), timeout=30).status_code == 404
        assert requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cc}, headers=H(b), timeout=30).status_code == 200
        assert requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cc}, headers=H(a), timeout=30).status_code == 200
        cs = comments(b, pid)
        assert cs[cc]["game_votes"] == 2 and cs[cc]["my_pick"] is True and cs[cb]["game_votes"] == 0
        assert getp(b, pid)["my_pick"] == cc and getp(b, pid)["entries_voted"] == 2
        # move vote
        requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cb}, headers=H(a), timeout=30)
        cs = comments(a, pid)
        assert cs[cc]["game_votes"] == 1 and cs[cb]["game_votes"] == 1 and cs[cb]["my_pick"] is True
        # tap again removes
        requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cb}, headers=H(a), timeout=30)
        assert comments(a, pid)[cb]["game_votes"] == 0
        assert "correct" not in cs[cb]

    def test_wrong_answers_pick(self, u):
        (a, _, _), (b, _, _) = u["va"], u["vb"]
        pid = post(a, {"caption": "TEST_wa", "interactive": {"kind": "wrong_answers", "question": "TEST_ capital of France?"}}).json()["post_id"]
        cb = comment(b, pid, "TEST_ Narnia")
        assert requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cb}, headers=H(a), timeout=30).status_code == 200
        assert comments(b, pid)[cb]["game_votes"] == 1

    def test_game_pick_on_non_game(self, u):
        a, b = u["va"][0], u["vb"][0]
        pid = post(a, {"caption": "TEST_poll", "interactive": {"kind": "poll", "question": "TEST_ p", "options": ["1", "2"]}}).json()["post_id"]
        cb = comment(b, pid, "TEST_ hi")
        assert requests.post(f"{API}/posts/{pid}/game-pick", json={"comment_id": cb}, headers=H(a), timeout=30).status_code == 404

    def test_guess_song_flow(self, u):
        (a, _, _), (b, _, _), (c, _, _) = u["va"], u["vb"], u["vc"]
        r = post(a, {"caption": "TEST_gs", "interactive": {"kind": "guess_song", "question": "TEST_ da da dum", "secret": "Bohemian Rhapsody"}})
        assert r.status_code == 200, r.text
        pid, it = r.json()["post_id"], r.json()["interactive"]
        assert it["secret"] == "Bohemian Rhapsody"  # author sees it
        ib = getp(b, pid)
        assert ib["secret"] is None and ib["solved"] == 0 and ib["i_solved"] is False
        wrong = comment(c, pid, "TEST_ wonderwall")
        right = comment(b, pid, "bohemian rhapsody!!")
        ib = getp(b, pid)
        assert ib["i_solved"] is True and ib["secret"] == "Bohemian Rhapsody" and ib["solved"] == 1
        ic = getp(c, pid)
        assert ic["secret"] is None and ic["solved"] == 1
        cs_c = comments(c, pid)
        assert cs_c[right]["correct"] is True and cs_c[right]["text"] == "✅ Guessed it!"
        assert cs_c[wrong]["correct"] is False
        assert comments(b, pid)[right]["text"] == "bohemian rhapsody!!"
        assert comments(a, pid)[right]["text"] == "bohemian rhapsody!!"
        # author guessing own song doesn't count as solved
        comment(a, pid, "Bohemian Rhapsody")
        assert getp(c, pid)["solved"] == 1


# ---- Regression: poll vote still works ----
def test_regression_poll_vote(u):
    a, b = u["va"][0], u["vb"][0]
    pid = post(a, {"caption": "TEST_reg", "interactive": {"kind": "poll", "question": "TEST_ r", "options": ["1", "2", "3"]}}).json()["post_id"]
    r = requests.post(f"{API}/posts/{pid}/vote", json={"choice": 2}, headers=H(b), timeout=30)
    assert r.status_code == 200 and r.json()["counts"] == [0, 0, 1]
