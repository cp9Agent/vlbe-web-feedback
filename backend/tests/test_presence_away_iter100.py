# Presence / Away Message / Status privacy API tests - iteration 100
# Covers PATCH /me validation (away_message, away_hours, status, presence_privacy), self view, other-user views under
# each privacy level, invisible, expired away, heartbeat, offline when disconnected, glimpse_mention join-alerts.
# Run with -n 0. Cleanup: follows created here deleted by exact pair; ava/maya/leo/sam presence restored; test glimpses deleted.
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
GLIMPSES, FOLLOWS = [], []
MSG = "TEST_ on a beach 🌴🏖️"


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


def _follow(a, b):
    if not DB.follows.find_one({"follower_id": a, "following_id": b}):
        DB.follows.insert_one({"follower_id": a, "following_id": b, "created_at": datetime.now(timezone.utc)})
        FOLLOWS.append((a, b))


@pytest.fixture(scope="module")
def S():
    names = ("ava", "maya", "leo", "sam")
    ss = {n: _login(f"{n}@buddystream.app") for n in names}
    keep = {n: DB.users.find_one({"user_id": ss[n].uid}, {"_id": 0, "status": 1, "away_message": 1, "away_until": 1, "presence_privacy": 1}) for n in names}
    a, m, l = ss["ava"].uid, ss["maya"].uid, ss["leo"].uid
    _follow(m, a); _follow(a, m); _follow(l, a)  # maya<->ava friends, leo follows ava (not followed back), sam none
    yield ss
    for n in names:
        k = keep[n] or {}
        DB.users.update_one({"user_id": ss[n].uid}, {"$set": {"status": "online", "away_message": k.get("away_message", "") if n != "ava" else "",
                                                               "away_until": k.get("away_until") if n != "ava" else None, "presence_privacy": "everyone"}})
    for f, t in FOLLOWS:
        DB.follows.delete_one({"follower_id": f, "following_id": t})
    for gid in GLIMPSES:
        DB.glimpses.delete_one({"glimpse_id": gid})
        DB.glimpse_views.delete_many({"glimpse_id": gid})
        DB.live_alerts.delete_many({"glimpse_id": gid})


def _patch(s, **kw):
    return s.patch(f"{API}/me", json=kw, timeout=30)


def _view(viewer, target):
    r = viewer.get(f"{API}/users/{target.uid}", timeout=30)
    assert r.status_code == 200, r.text
    return r.json()


class TestPatchValidation:
    def test_away_too_long_422(self, S):
        assert _patch(S["ava"], away_message="x" * 151).status_code == 422

    def test_away_150_ok(self, S):
        r = _patch(S["ava"], away_message="y" * 150, away_hours=0)
        assert r.status_code == 200, r.text

    def test_bad_hours_400(self, S):
        r = _patch(S["ava"], away_message=MSG, away_hours=5)
        assert r.status_code == 400 and "hour" in r.json().get("detail", "").lower()

    def test_bad_hours_without_message(self, S):
        # away_hours alone is silently ignored (not 400) - report only
        r = _patch(S["ava"], away_hours=5)
        print("away_hours alone ->", r.status_code)
        assert r.status_code in (200, 400)

    def test_bad_status_400(self, S):
        assert _patch(S["ava"], status="sleeping").status_code == 400

    def test_bad_privacy_400(self, S):
        assert _patch(S["ava"], presence_privacy="aliens").status_code == 400

    @pytest.mark.parametrize("st", ["online", "away", "dnd", "busy", "chat", "invisible"])
    def test_all_statuses(self, S, st):
        assert _patch(S["ava"], status=st).status_code == 200
        me = S["ava"].get(f"{API}/auth/me", timeout=30).json()
        assert me["status_choice"] == st and me["status"] == st


class TestSelfAndOthers:
    def test_self_view_fields_and_expiry(self, S):
        assert _patch(S["ava"], status="busy", away_message=MSG, away_hours=8, presence_privacy="everyone").status_code == 200
        me = S["ava"].get(f"{API}/auth/me", timeout=30).json()
        assert me["status"] == "busy" and me["status_choice"] == "busy" and me["away_message"] == MSG and me["presence_privacy"] == "everyone"
        until = datetime.fromisoformat(me["away_until"].replace("Z", "+00:00"))
        assert timedelta(hours=7.9) < until - datetime.now(timezone.utc) < timedelta(hours=8.1)

    def test_until_removed_has_no_expiry(self, S):
        _patch(S["ava"], away_message=MSG, away_hours=0)
        me = S["ava"].get(f"{API}/auth/me", timeout=30).json()
        assert me["away_message"] == MSG and me["away_until"] is None

    def test_heartbeat(self, S):
        r = S["ava"].post(f"{API}/me/heartbeat", timeout=30)
        assert r.status_code == 200
        d = r.json()
        assert d["status"] == "busy" and d["status_choice"] == "busy" and d["away_message"] == MSG and d["presence_privacy"] == "everyone"

    def test_everyone_privacy(self, S):
        S["ava"].post(f"{API}/me/heartbeat", timeout=30)
        for n in ("maya", "leo", "sam"):
            u = _view(S[n], S["ava"])
            assert u["status"] == "busy" and u["online"] is True and u["away_message"] == MSG, (n, u)
            assert "presence_privacy" not in u and "status_choice" not in u

    def test_followers_privacy(self, S):
        _patch(S["ava"], presence_privacy="followers")
        assert _view(S["maya"], S["ava"])["away_message"] == MSG
        assert _view(S["leo"], S["ava"])["status"] == "busy"
        u = _view(S["sam"], S["ava"])
        assert u["away_message"] == "" and u["status"] == "offline" and u["online"] is False

    def test_friends_privacy(self, S):
        _patch(S["ava"], presence_privacy="friends")
        u = _view(S["maya"], S["ava"])
        assert u["away_message"] == MSG and u["status"] == "busy"
        for n in ("leo", "sam"):
            u = _view(S[n], S["ava"])
            assert u["away_message"] == "" and u["status"] == "offline", (n, u)

    def test_nobody_privacy(self, S):
        _patch(S["ava"], presence_privacy="nobody")
        for n in ("maya", "leo", "sam"):
            u = _view(S[n], S["ava"])
            assert u["away_message"] == "" and u["status"] == "offline" and u["online"] is False, (n, u)
        me = S["ava"].get(f"{API}/auth/me", timeout=30).json()
        assert me["away_message"] == MSG and me["status"] == "busy"

    def test_invisible(self, S):
        _patch(S["ava"], presence_privacy="everyone", status="invisible")
        u = _view(S["maya"], S["ava"])
        assert u["status"] == "offline" and u["online"] is False and u["last_seen"] is None, u
        me = S["ava"].get(f"{API}/auth/me", timeout=30).json()
        assert me["status"] == "invisible"
        _patch(S["ava"], status="busy")

    def test_expired_away_hidden(self, S):
        _patch(S["ava"], away_message=MSG, away_hours=1)
        DB.users.update_one({"user_id": S["ava"].uid}, {"$set": {"away_until": datetime.now(timezone.utc) - timedelta(minutes=1)}})
        assert _view(S["maya"], S["ava"])["away_message"] == ""
        assert S["ava"].get(f"{API}/auth/me", timeout=30).json()["away_message"] == ""

    def test_offline_when_disconnected(self, S):
        _patch(S["ava"], away_message=MSG, away_hours=0)
        DB.users.update_one({"user_id": S["ava"].uid}, {"$set": {"last_seen": datetime.now(timezone.utc) - timedelta(minutes=5)}})
        u = _view(S["maya"], S["ava"])
        assert u["status"] == "offline" and u["online"] is False and u["away_message"] == MSG

    def test_delete_away(self, S):
        assert _patch(S["ava"], away_message="").status_code == 200
        me = S["ava"].get(f"{API}/auth/me", timeout=30).json()
        assert me["away_message"] == "" and me["away_until"] is None


class TestLists:
    def test_follows_list_presence(self, S):
        _patch(S["ava"], status="dnd", away_message=MSG, away_hours=0, presence_privacy="friends")
        r = S["sam"].get(f"{API}/users/{S['maya'].uid}/follows", params={"kind": "followers"}, timeout=30)
        assert r.status_code == 200
        rows = r.json() if isinstance(r.json(), list) else r.json().get("users", r.json())
        ava = [x for x in rows if (x.get("user_id") or (x.get("user") or {}).get("user_id")) == S["ava"].uid]
        assert ava, rows
        a = ava[0].get("user", ava[0])
        assert a["status"] == "offline" and a["away_message"] == "", a  # sam isn't ava's friend
        r = S["maya"].get(f"{API}/users/{S['maya'].uid}/follows", params={"kind": "followers"}, timeout=30)
        rows = r.json() if isinstance(r.json(), list) else r.json().get("users", r.json())
        a = [x for x in rows if (x.get("user_id") or (x.get("user") or {}).get("user_id")) == S["ava"].uid][0]
        a = a.get("user", a)
        assert a["status"] == "dnd" and a["away_message"] == MSG, a

    def test_conversations_presence(self, S):
        r = S["maya"].get(f"{API}/conversations", timeout=30)
        assert r.status_code == 200, r.text
        print("conversations rows:", len(r.json()))


class TestMentionAlert:
    def test_glimpse_mention_alert(self, S):
        maya = S["maya"]
        r = S["ava"].post(f"{API}/glimpses", json={"text": "TEST_ mention", "bg": "gold", "audience": "all",
                                                  "stickers": [{"type": "mention", "username": maya.username, "x": 0.5, "y": 0.5}]}, timeout=60)
        assert r.status_code == 200, r.text
        gid = r.json()["glimpse_id"]
        GLIMPSES.append(gid)
        alerts = maya.get(f"{API}/me/join-alerts", timeout=30).json()
        hit = [a for a in alerts if a.get("glimpse_id") == gid]
        assert hit and hit[0]["kind"] == "glimpse_mention" and hit[0]["host"]["user_id"] == S["ava"].uid, alerts

    def test_poll_options_non_list_400(self, S):
        r = S["ava"].post(f"{API}/glimpses", json={"text": "", "bg": "gold", "audience": "all",
                                                  "stickers": [{"type": "poll", "question": "TEST_ q", "options": "abc"}]}, timeout=60)
        if r.status_code == 200:
            GLIMPSES.append(r.json()["glimpse_id"])
        assert r.status_code == 400, r.text

    def test_gif_aspect_non_numeric_ok(self, S):
        r = S["ava"].post(f"{API}/glimpses", json={"text": "TEST_ gif", "bg": "gold", "audience": "all",
                                                  "stickers": [{"type": "gif", "url": "https://media.giphy.com/media/abc/giphy.gif", "aspect": "wide"}]}, timeout=60)
        if r.status_code == 200:
            GLIMPSES.append(r.json()["glimpse_id"])
        assert r.status_code in (200, 400) and r.status_code != 500, r.text
        print("gif non-numeric aspect ->", r.status_code, r.text[:200])
