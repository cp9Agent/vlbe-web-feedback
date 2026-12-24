# Glimpse interactive stickers API tests - iteration 99
# Covers poll/question/mention/countdown/gif/music validation, vote/answer/answers rules, audience on vote/answer.
# Run with -n 0. Cleanup: glimpses/answers/alerts deleted by the ids created here; ava's close_friends restored.
import os
from datetime import datetime, timedelta, timezone

import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL').rstrip('/')
API = f"{BASE_URL}/api"
DB = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
CREATED = []


def _login(email, pw="demo1234"):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw}, timeout=30)
    if r.status_code != 200:
        pytest.skip(f"login failed {email}: {r.status_code}")
    d = r.json()
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {d['token']}"})
    s.uid = d["user"]["user_id"]
    s.username = d["user"].get("username")
    return s


@pytest.fixture(scope="module")
def S():
    ava, maya, leo = _login("ava@buddystream.app"), _login("maya@buddystream.app"), _login("leo@buddystream.app")
    cf = (DB.users.find_one({"user_id": ava.uid}, {"close_friends": 1}) or {}).get("close_friends")
    yield {"ava": ava, "maya": maya, "leo": leo}
    DB.users.update_one({"user_id": ava.uid}, {"$set": {"close_friends": cf or []}})
    for gid in CREATED:
        DB.glimpses.delete_one({"glimpse_id": gid})
        DB.glimpse_answers.delete_many({"glimpse_id": gid})
        DB.glimpse_views.delete_many({"glimpse_id": gid})
        DB.live_alerts.delete_many({"glimpse_id": gid})


def _create(s, stickers, **kw):
    r = s.post(f"{API}/glimpses", json={"text": kw.get("text", ""), "bg": "gold", "audience": kw.get("audience", "all"), "stickers": stickers}, timeout=60)
    if r.status_code == 200:
        CREATED.append(r.json()["glimpse_id"])
    return r


def _future(**d):
    return (datetime.now(timezone.utc) + timedelta(**d)).isoformat()


POLL = {"type": "poll", "question": "TEST_ Pizza or tacos?", "options": ["Pizza", "Tacos", "Both"]}


class TestCreateValidation:
    def test_sticker_only_glimpse_all_types(self, S):
        tracks = S["ava"].get(f"{API}/music/search", params={"q": "daft punk"}, timeout=30)
        assert tracks.status_code == 200, tracks.text
        t = tracks.json()["items"][0]
        did = t.get("ext_id") or t.get("deezer_id") or t.get("id")
        stickers = [POLL, {"type": "question", "prompt": "TEST_ Ask me"}, {"type": "mention", "username": S["maya"].username},
                    {"type": "countdown", "title": "TEST_ Party", "ends_at": _future(days=2)},
                    {"type": "gif", "url": "https://media1.giphy.com/media/abc123/giphy.gif", "aspect": 1.5},
                    {"type": "music", "deezer_id": str(did)}]
        r = _create(S["ava"], stickers)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["media_type"] == "text" and len(d["stickers"]) == 6
        assert [s["type"] for s in d["stickers"]] == ["poll", "question", "mention", "countdown", "gif", "music"]
        assert all(s["id"].startswith("st") for s in d["stickers"])
        m = d["stickers"][2]
        assert m["user_id"] == S["maya"].uid
        music = d["stickers"][5]
        assert music["title"] and music["artist"]
        S["full"] = d["glimpse_id"]
        a = DB.live_alerts.find_one({"glimpse_id": d["glimpse_id"], "kind": "glimpse_mention"}, {"_id": 0})
        assert a and a["user_id"] == S["maya"].uid

    def test_max_six(self, S):
        r = _create(S["ava"], [{"type": "mention", "username": S["maya"].username}] * 7)
        assert r.status_code in (400, 422), r.text

    @pytest.mark.parametrize("dup", ["poll", "question", "countdown"])
    def test_one_each(self, S, dup):
        st = {"poll": POLL, "question": {"type": "question", "prompt": "q"}, "countdown": {"type": "countdown", "title": "x", "ends_at": _future(hours=3)}}[dup]
        r = _create(S["ava"], [st, st])
        assert r.status_code == 400 and dup in r.json()["detail"], r.text

    @pytest.mark.parametrize("bad", [
        {"type": "poll", "question": "Q", "options": ["only"]},
        {"type": "poll", "question": "", "options": ["a", "b"]},
        {"type": "mention", "username": "nobody_xyz_zz999"},
        {"type": "countdown", "title": "past", "ends_at": "2020-01-01T00:00:00Z"},
        {"type": "countdown", "title": "far", "ends_at": "FAR"},
        {"type": "countdown", "title": "bad", "ends_at": "not-a-date"},
        {"type": "gif", "url": "https://evil.com/x.gif"},
        {"type": "gif", "url": "http://media.giphy.com/media/x/giphy.gif"},
        {"type": "music", "deezer_id": "999999999999"},
        {"type": "weird"},
    ])
    def test_invalid_sticker_400(self, S, bad):
        if bad.get("ends_at") == "FAR":
            bad = {**bad, "ends_at": _future(days=400)}
        r = _create(S["ava"], [bad])
        assert r.status_code == 400, f"{bad} -> {r.status_code} {r.text}"

    def test_poll_options_capped_at_4(self, S):
        r = _create(S["ava"], [{"type": "poll", "question": "TEST_ many", "options": ["a", "b", "c", "d", "e"]}])
        assert r.status_code == 200 and len(r.json()["stickers"][0]["options"]) == 4
        DB.glimpses.update_one({"glimpse_id": r.json()["glimpse_id"]}, {"$set": {"deleted": True}})

    def test_gif_bad_aspect_not_500(self, S):
        r = _create(S["ava"], [{"type": "gif", "url": "https://media.giphy.com/media/a/giphy.gif", "aspect": "wide"}])
        assert r.status_code < 500, f"non-numeric aspect -> {r.status_code}"
        if r.status_code == 200:
            DB.glimpses.update_one({"glimpse_id": r.json()["glimpse_id"]}, {"$set": {"deleted": True}})


class TestReadVoteAnswer:
    def _get(self, s, owner, gid):
        r = s.get(f"{API}/glimpses/user/{owner}", timeout=60)
        assert r.status_code == 200, r.text
        return next(g for g in r.json() if g["glimpse_id"] == gid)

    def test_counts_hidden_until_vote_and_music_url(self, S):
        gid = S.get("full") or pytest.skip("no full glimpse")
        g = self._get(S["maya"], S["ava"].uid, gid)
        poll = g["stickers"][0]
        assert poll["counts"] is None and poll["total"] is None and poll["my_vote"] is None
        assert "answer_count" not in g["stickers"][1]
        music = next(s for s in g["stickers"] if s["type"] == "music")
        assert music.get("url") and music["url"].startswith("http")
        own = self._get(S["ava"], S["ava"].uid, gid)
        assert own["stickers"][0]["counts"] == [0, 0, 0] and own["stickers"][1]["answer_count"] == 0

    def test_vote_once_and_owner_cant(self, S):
        gid = S["full"]
        pid = self._get(S["maya"], S["ava"].uid, gid)["stickers"][0]["id"]
        r = S["maya"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": pid, "option": 1}, timeout=30)
        assert r.status_code == 200 and r.json()["my_vote"] == 1 and r.json()["counts"] == [0, 1, 0] and r.json()["total"] == 1
        r2 = S["maya"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": pid, "option": 0}, timeout=30)
        assert r2.status_code == 200 and r2.json()["my_vote"] == 1 and r2.json()["counts"] == [0, 1, 0]
        assert S["ava"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": pid, "option": 0}, timeout=30).status_code == 400
        assert S["leo"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": pid, "option": 9}, timeout=30).status_code == 400
        assert S["leo"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": "st_bad", "option": 0}, timeout=30).status_code == 400
        g = self._get(S["maya"], S["ava"].uid, gid)
        assert g["stickers"][0]["counts"] == [0, 1, 0]

    def test_answer_private(self, S):
        gid = S["full"]
        r = S["maya"].post(f"{API}/glimpses/{gid}/answer", json={"text": "TEST_ my answer"}, timeout=30)
        assert r.status_code == 200 and r.json()["ok"] is True
        assert S["ava"].post(f"{API}/glimpses/{gid}/answer", json={"text": "self"}, timeout=30).status_code == 400
        assert S["leo"].post(f"{API}/glimpses/{gid}/answer", json={"text": "   "}, timeout=30).status_code == 400
        own = S["ava"].get(f"{API}/glimpses/{gid}/answers", timeout=30).json()
        assert any(a["text"] == "TEST_ my answer" and a["user"]["user_id"] == S["maya"].uid for a in own)
        assert S["maya"].get(f"{API}/glimpses/{gid}/answers", timeout=30).json() == []
        assert S["leo"].get(f"{API}/glimpses/{gid}/answers", timeout=30).json() == []
        g = self._get(S["ava"], S["ava"].uid, gid)
        assert g["stickers"][1]["answer_count"] == 1

    def test_answer_needs_question(self, S):
        r = _create(S["ava"], [POLL])
        assert r.status_code == 200
        assert S["maya"].post(f"{API}/glimpses/{r.json()['glimpse_id']}/answer", json={"text": "hi"}, timeout=30).status_code == 400

    def test_close_friends_audience(self, S):
        DB.users.update_one({"user_id": S["ava"].uid}, {"$set": {"close_friends": [S["maya"].uid]}})
        r = _create(S["ava"], [POLL, {"type": "question", "prompt": "TEST_ cf"}], audience="close")
        assert r.status_code == 200, r.text
        gid, pid = r.json()["glimpse_id"], r.json()["stickers"][0]["id"]
        assert S["leo"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": pid, "option": 0}, timeout=30).status_code == 404
        assert S["leo"].post(f"{API}/glimpses/{gid}/answer", json={"text": "x"}, timeout=30).status_code == 404
        assert S["maya"].post(f"{API}/glimpses/{gid}/vote", json={"sticker_id": pid, "option": 0}, timeout=30).status_code == 200
