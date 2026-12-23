# Iteration 78: interactive posts (poll/this_or_that/hot_take/quiz/countdown), Vibe Check, threaded comments + reactions, Vibe XP
import os, re, time, uuid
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


def demo_pw():
    txt = open('/app/memory/test_credentials.md').read()
    return re.search(r"all password:\s*(\S+)", txt).group(1)


def login(email, pw=None):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw or demo_pw()}, timeout=30)
    assert r.status_code == 200, r.text
    return r.json()["token"]


def register(tag, birthdate="1995-01-01"):
    email = f"test_{tag}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "TestPass123!", "name": f"TEST_{tag}", "birthdate": birthdate}, timeout=30)
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    return d["token"], d["user"]["user_id"]


def H(t):
    return {"Authorization": f"Bearer {t}"}


def post(t, body):
    r = requests.post(f"{API}/posts", json=body, headers=H(t), timeout=60)
    if r.status_code == 200:
        CREATED_POSTS.append(r.json()["post_id"])
    return r


def xp_of(uid):
    return int((mdb.users.find_one({"user_id": uid}, {"vibe_xp": 1}) or {}).get("vibe_xp", 0))


@pytest.fixture(scope="module")
def users():
    a, aid = register("xpa")
    b, bid = register("xpb")
    c, cid = register("xpc")
    yield {"a": (a, aid), "b": (b, bid), "c": (c, cid)}
    # cleanup: only things we created, by id
    for pid in CREATED_POSTS:
        mdb.comments.delete_many({"post_id": pid})
        mdb.posts.delete_one({"post_id": pid})
        mdb.xp_events.delete_many({"ref": {"$regex": f"^{pid}"}})
    for uid in CREATED_USERS:
        mdb.xp_events.delete_many({"user_id": uid})
        mdb.users.delete_one({"user_id": uid})
        mdb.user_sessions.delete_many({"user_id": uid})


def fut(h=48):
    return (datetime.now(timezone.utc) + timedelta(hours=h)).isoformat()


class TestValidation:
    @pytest.mark.parametrize("inter,msg", [
        ({"kind": "poll", "question": "TEST_q", "options": ["one"]}, "2 to 4"),
        ({"kind": "poll", "question": "TEST_q", "options": ["1", "2", "3", "4", "5"]}, "2 to 4"),
        ({"kind": "this_or_that", "question": "TEST_q", "options": ["1", "2", "3"]}, "exactly 2"),
        ({"kind": "quiz", "question": "TEST_q", "options": ["1", "2"]}, "right answer"),
        ({"kind": "quiz", "question": "TEST_q", "options": ["1", "2"], "answer": 5}, "right answer"),
        ({"kind": "countdown", "question": "TEST_q", "ends_at": "2020-01-01T00:00:00Z"}, "future"),
        ({"kind": "countdown", "question": "TEST_q", "ends_at": "notadate"}, "date"),
        ({"kind": "bogus", "question": "TEST_q", "options": ["1", "2"]}, "Unknown"),
        ({"kind": "poll", "question": "  ", "options": ["1", "2"]}, "question"),
    ])
    def test_invalid_interactive(self, users, inter, msg):
        r = post(users["a"][0], {"caption": "TEST_", "interactive": inter})
        assert r.status_code == 400, r.text
        assert msg.lower() in r.json()["detail"].lower()

    def test_no_image_no_interactive(self, users):
        r = post(users["a"][0], {"caption": "TEST_noimg"})
        assert r.status_code == 400


class TestInteractiveFlow:
    def test_poll_vote_flow(self, users):
        (a, aid), (b, bid) = users["a"], users["b"]
        r = post(a, {"caption": "TEST_poll", "interactive": {"kind": "poll", "question": "TEST_best?", "options": ["x", "y", " ", "z"]}})
        assert r.status_code == 200, r.text
        p = r.json()
        assert p["image"] == "" and p["interactive"]["options"] == ["x", "y", "z"]
        assert p["interactive"]["counts"] == [0, 0, 0]  # author sees counts
        assert p["vibe"]["total"] == 0 and p["vibe"]["mine"] is None
        pid = p["post_id"]
        g = requests.get(f"{API}/posts/{pid}", headers=H(b), timeout=30)
        assert g.status_code == 200, g.text
        it = g.json()["interactive"]
        assert it["counts"] is None and it["my_vote"] is None and it["total"] == 0
        assert requests.post(f"{API}/posts/{pid}/vote", json={"choice": 9}, headers=H(b)).status_code == 400
        v = requests.post(f"{API}/posts/{pid}/vote", json={"choice": 1}, headers=H(b))
        assert v.status_code == 200, v.text
        assert v.json()["counts"] == [0, 1, 0] and v.json()["my_vote"] == 1 and v.json()["total"] == 1
        v2 = requests.post(f"{API}/posts/{pid}/vote", json={"choice": 0}, headers=H(b))
        assert v2.status_code == 409
        g = requests.get(f"{API}/posts/{pid}", headers=H(b)).json()["interactive"]
        assert g["my_vote"] == 1 and g["counts"] == [0, 1, 0]

    def test_quiz_hides_and_reveals_answer(self, users):
        (a, _), (b, _) = users["a"], users["b"]
        p = post(a, {"caption": "TEST_quiz", "interactive": {"kind": "quiz", "question": "TEST_2+2?", "options": ["3", "4"], "answer": 1}}).json()
        assert p["interactive"]["answer"] == 1  # author sees it
        g = requests.get(f"{API}/posts/{p['post_id']}", headers=H(b)).json()["interactive"]
        assert g["answer"] is None and g["counts"] is None
        v = requests.post(f"{API}/posts/{p['post_id']}/vote", json={"choice": 0}, headers=H(b)).json()
        assert v["answer"] == 1 and v["my_vote"] == 0

    def test_hot_take_and_this_or_that(self, users):
        a = users["a"][0]
        h = post(a, {"caption": "TEST_ht", "interactive": {"kind": "hot_take", "question": "TEST_pineapple pizza", "options": ["foo"]}}).json()
        assert h["interactive"]["options"] == ["Agree", "Disagree"]
        t = post(a, {"caption": "TEST_tot", "interactive": {"kind": "this_or_that", "question": "TEST_cats?", "options": ["Cats", "Dogs"]}})
        assert t.status_code == 200 and t.json()["interactive"]["options"] == ["Cats", "Dogs"]

    def test_countdown(self, users):
        (a, _), (b, _) = users["b"], users["c"]
        r = post(a, {"caption": "TEST_cd", "interactive": {"kind": "countdown", "question": "TEST_launch", "ends_at": fut()}})
        assert r.status_code == 200, r.text
        it = r.json()["interactive"]
        assert it["options"] == [] and it["ends_at"]
        assert requests.post(f"{API}/posts/{r.json()['post_id']}/vote", json={"choice": 0}, headers=H(b)).status_code == 400

    def test_vibe_set_change_clear(self, users):
        (a, _), (b, _) = users["c"], users["b"]
        pid = post(a, {"caption": "TEST_vibe", "interactive": {"kind": "poll", "question": "TEST_v", "options": ["1", "2"]}}).json()["post_id"]
        assert requests.post(f"{API}/posts/{pid}/vibe", json={"mood": "👍"}, headers=H(b)).status_code == 400
        r = requests.post(f"{API}/posts/{pid}/vibe", json={"mood": "🔥"}, headers=H(b)).json()
        assert r["mine"] == "🔥" and r["counts"]["🔥"] == 1 and r["total"] == 1
        r = requests.post(f"{API}/posts/{pid}/vibe", json={"mood": "😂"}, headers=H(b)).json()
        assert r["mine"] == "😂" and r["counts"]["🔥"] == 0 and r["counts"]["😂"] == 1 and r["total"] == 1
        r = requests.post(f"{API}/posts/{pid}/vibe", json={"mood": "😂"}, headers=H(b)).json()
        assert r["mine"] is None and r["total"] == 0
        g = requests.get(f"{API}/posts/{pid}", headers=H(a)).json()["vibe"]
        assert g["total"] == 0


class TestComments:
    def test_threads_and_reactions(self, users):
        (a, _), (b, _), (c, _) = users["a"], users["b"], users["c"]
        pid = post(a, {"caption": "TEST_cm", "interactive": {"kind": "poll", "question": "TEST_c", "options": ["1", "2"]}}).json()["post_id"]
        top = requests.post(f"{API}/posts/{pid}/comments", json={"text": "TEST_top comment"}, headers=H(b)).json()
        assert top["parent_id"] is None
        r1 = requests.post(f"{API}/posts/{pid}/comments", json={"text": "TEST_reply one", "parent_id": top["comment_id"]}, headers=H(c)).json()
        assert r1["parent_id"] == top["comment_id"]
        r2 = requests.post(f"{API}/posts/{pid}/comments", json={"text": "TEST_reply two", "parent_id": r1["comment_id"]}, headers=H(a)).json()
        assert r2["parent_id"] == top["comment_id"]  # reply to reply attaches to top
        bad = requests.post(f"{API}/posts/{pid}/comments", json={"text": "TEST_x", "parent_id": "cmt_nope"}, headers=H(a))
        assert bad.status_code == 404
        assert requests.post(f"{API}/comments/{top['comment_id']}/react", json={"emoji": "👍"}, headers=H(c)).status_code == 400
        rx = requests.post(f"{API}/comments/{top['comment_id']}/react", json={"emoji": "🔥"}, headers=H(c)).json()
        assert rx["reactions"] == {"🔥": 1} and rx["my_reactions"] == ["🔥"]
        rx = requests.post(f"{API}/comments/{top['comment_id']}/react", json={"emoji": "💯"}, headers=H(a)).json()
        assert rx["reactions"] == {"🔥": 1, "💯": 1} and rx["my_reactions"] == ["💯"]
        lst = requests.get(f"{API}/posts/{pid}/comments", headers=H(c)).json()
        t = next(x for x in lst if x["comment_id"] == top["comment_id"])
        assert t["reactions"] == {"🔥": 1, "💯": 1} and t["my_reactions"] == ["🔥"]
        assert {x["comment_id"]: x["parent_id"] for x in lst}[r2["comment_id"]] == top["comment_id"]
        rx = requests.post(f"{API}/comments/{top['comment_id']}/react", json={"emoji": "🔥"}, headers=H(c)).json()
        assert rx["reactions"] == {"💯": 1} and rx["my_reactions"] == []
        assert requests.post(f"{API}/comments/cmt_nope/react", json={"emoji": "🔥"}, headers=H(c)).status_code == 404


class TestXP:
    def test_xp_rules(self):
        a, aid = register("xpd")
        b, bid = register("xpe")
        # A posts 4 times: only 3 pay; 2 posts complete 'create' challenge (+25)
        pids = [post(a, {"caption": f"TEST_xp{i}", "interactive": {"kind": "poll", "question": f"TEST_q{i}", "options": ["1", "2"]}}).json()["post_id"] for i in range(4)]
        time.sleep(2)
        assert xp_of(aid) == 30 + 25, xp_of(aid)
        base_a = xp_of(aid)
        # self-like / self-comment / self-vote: nothing
        requests.post(f"{API}/posts/{pids[0]}/like", headers=H(a))
        requests.post(f"{API}/posts/{pids[0]}/comments", json={"text": "TEST_self comment"}, headers=H(a))
        requests.post(f"{API}/posts/{pids[0]}/vote", json={"choice": 0}, headers=H(a))
        time.sleep(1.5)
        assert xp_of(aid) == base_a
        # B: like, unlike, relike -> A +1 once
        for _ in range(3):
            requests.post(f"{API}/posts/{pids[0]}/like", headers=H(b))
        # B comments twice on same post -> B +2 once, A +2 once
        requests.post(f"{API}/posts/{pids[0]}/comments", json={"text": "TEST_nice one"}, headers=H(b))
        requests.post(f"{API}/posts/{pids[0]}/comments", json={"text": "TEST_again"}, headers=H(b))
        requests.post(f"{API}/posts/{pids[0]}/comments", json={"text": "ok"}, headers=H(b))  # <3 chars on another post would earn nothing
        # B votes on A's poll -> +1
        requests.post(f"{API}/posts/{pids[1]}/vote", json={"choice": 0}, headers=H(b))
        time.sleep(2)
        assert xp_of(aid) == base_a + 1 + 2, xp_of(aid)
        assert xp_of(bid) == 2 + 1, xp_of(bid)
        me = requests.get(f"{API}/me/xp", headers=H(a)).json()
        assert me["xp"] == 58 and me["level"] == 2 and me["rank"] == "Spark"
        assert me["week_xp"] == 58 and 0 <= me["progress"] <= 1 and me["next_level_at"] > me["xp"]
        assert len(me["challenges"]) == 3
        ch = {c["id"]: c for c in me["challenges"]}
        assert ch["create"]["done"] is True and ch["create"]["progress"] == 2 and ch["talk"]["done"] is False
        today = {t["action"]: t for t in me["today"]}
        assert today["post"]["done"] == 3 and today["post"]["cap"] == 3 and "challenge" not in today
        assert me["badges"] == []
        # leaderboard: A appears with 58; teen user is excluded for adult viewers
        t, tid = register("xpteen", birthdate="2011-06-01")
        post(t, {"caption": "TEST_teen", "interactive": {"kind": "poll", "question": "TEST_teen q", "options": ["1", "2"]}})
        time.sleep(1.5)
        lb = requests.get(f"{API}/xp/leaderboard", headers=H(b)).json()
        ids = {r["user"]["user_id"]: r for r in lb}
        assert tid not in ids
        if len(lb) < 20:
            assert ids[aid]["week_xp"] == 58 and ids[aid]["level"] == 2
        lbt = requests.get(f"{API}/xp/leaderboard", headers=H(t)).json()
        assert all(r["user"]["user_id"] not in (aid, bid) for r in lbt)


class TestRegression:
    def test_photo_post_like_comment_gif(self):
        tok = login("maya@buddystream.app")
        img = (mdb.posts.find_one({"image": {"$regex": "."}, "media_type": "image"}, {"image": 1}) or {}).get("image")
        ids = [u["user_id"] for u in mdb.users.find({"email": {"$in": ["maya@buddystream.app", "leo@buddystream.app"]}}, {"user_id": 1})]
        before = {u: xp_of(u) for u in ids}
        before_ch = {x["_id"] for x in mdb.xp_events.find({"action": "challenge", "user_id": {"$in": ids}})}
        r = post(tok, {"image": img, "caption": "TEST_photo regression"})
        assert r.status_code == 200, r.text
        pid = r.json()["post_id"]
        assert r.json()["interactive"] is None and r.json()["vibe"]["total"] == 0
        leo = login("leo@buddystream.app")
        assert requests.post(f"{API}/posts/{pid}/like", headers=H(leo)).json()["liked"] is True
        c = requests.post(f"{API}/posts/{pid}/comments", json={"gif": "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif"}, headers=H(leo))
        assert c.status_code == 200, c.text
        lst = requests.get(f"{API}/posts/{pid}/comments", headers=H(tok)).json()
        assert any(x["gif"] for x in lst)
        time.sleep(1.5)
        # clean up XP minted for demo users by this post (events + vibe_xp counters + any challenge it completed)
        for e in mdb.xp_events.find({"$or": [{"ref": {"$regex": f"^{pid}"}}, {"_id": {"$in": [x["_id"] for x in mdb.xp_events.find({"action": "challenge", "user_id": {"$in": list(before)}}) if x["_id"] not in before_ch]}}]}):
            mdb.users.update_one({"user_id": e["user_id"]}, {"$inc": {"vibe_xp": -e["xp"]}})
            mdb.xp_events.delete_one({"_id": e["_id"]})
        for uid, v in before.items():
            assert xp_of(uid) == v
