# Iteration 60b-61: My reports (/me/reports), report_update DMs, repeat offenders, auto-hide (5 reporters), admin report-stats
import os
import uuid
from datetime import datetime, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
CREATED: list = []
POSTS: list = []


def reg(name):
    email = f"test_it61_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
    return {"token": d["token"], "id": d["user"]["user_id"]}


def mkpost(owner, cap):
    pid = f"test61_{uuid.uuid4().hex[:10]}"
    db.posts.insert_one({"post_id": pid, "user_id": owner, "caption": cap, "image": "https://picsum.photos/400", "media_type": "image",
                         "comment_count": 0, "like_count": 0, "created_at": datetime.now(timezone.utc)})
    POSTS.append(pid)
    return pid


def rep(tok, kind, tid, reason="spam"):
    return requests.post(f"{BASE}/reports", headers=H(tok), json={"kind": kind, "target_id": tid, "reason": reason, "note": "TEST_n"})


def rid(kind, tid, reporter):
    return db.reports.find_one({"kind": kind, "target_id": tid, "reporter_id": reporter, "status": "open"}, {"_id": 0, "id": 1})["id"]


def pids(resp):
    d = resp.json()
    items = d if isinstance(d, list) else (d.get("posts") or d.get("items") or [])
    return {p.get("post_id") for p in items}


@pytest.fixture(scope="module")
def env():
    owner = reg("TEST_Own61")
    reps = [reg(f"TEST_R61_{i}") for i in range(5)]
    adm = requests.post(f"{BASE}/auth/login", json={"email": os.environ.get("ADMIN_EMAIL", "aremasin@gmail.com"), "password": os.environ["ADMIN_PASSWORD"]})
    assert adm.status_code == 200, adm.text
    yield {"o": owner, "r": reps, "adm": adm.json()["token"], "adm_id": adm.json()["user"]["user_id"]}
    db.reports.delete_many({"reporter_id": {"$in": CREATED}})
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": CREATED}}, {"sender_id": {"$in": CREATED}}]})
    db.posts.delete_many({"post_id": {"$in": POSTS}})
    db.moderation_events.delete_many({"user_id": {"$in": CREATED}})
    db.users.delete_many({"user_id": {"$in": CREATED}})


# --- Auto-hide at 5 distinct reporters + feed visibility + dismiss restores
class TestAutoHide:
    def test_auto_hide_flow(self, env):
        o, rs, adm = env["o"], env["r"], env["adm"]
        pid = mkpost(o["id"], "TEST_autohide61")
        viewer = rs[0]["token"]
        assert pid in pids(requests.get(f"{BASE}/explore/vybe", headers=H(viewer)))
        for r in rs[:4]:
            assert rep(r["token"], "post", pid).status_code == 200
        # duplicate report from same person doesn't count twice
        assert rep(rs[0]["token"], "post", pid).json().get("already") is True
        assert not db.posts.find_one({"post_id": pid}).get("auto_hidden"), "hidden at 4 reporters"
        assert rep(rs[4]["token"], "post", pid).status_code == 200
        assert db.posts.find_one({"post_id": pid}).get("auto_hidden") is True
        assert pid not in pids(requests.get(f"{BASE}/feed", headers=H(viewer)))
        assert pid not in pids(requests.get(f"{BASE}/explore/vybe", headers=H(viewer)))
        assert pid not in pids(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(viewer)))
        assert pid in pids(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(o["token"])))
        # admin list: auto_hidden flag + repeat flag (5 distinct reporters on this owner)
        lst = requests.get(f"{BASE}/admin/reports", headers=H(adm)).json()
        mine = [x for x in lst if x["target_id"] == pid]
        assert len(mine) == 1 and mine[0]["reports"] == 5 and mine[0]["auto_hidden"]  # grouped: one card per post
        assert all(x["repeat"] and x["owner_reporters"] >= 5 for x in mine)
        assert "reporter_id" not in mine[0]
        reps_flags = [x["repeat"] for x in lst]
        assert reps_flags == sorted(reps_flags, reverse=True), "repeat-flagged not first"
        # dismiss -> unhidden + back in feeds, all 5 reports closed, 5 report_update DMs
        r = requests.post(f"{BASE}/admin/reports/{mine[0]['id']}/dismiss", headers=H(adm))
        assert r.status_code == 200 and r.json()["status"] == "dismissed"
        assert "auto_hidden" not in db.posts.find_one({"post_id": pid})
        assert pid in pids(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(viewer)))
        assert db.reports.count_documents({"target_id": pid, "status": "open"}) == 0
        msgs = list(db.messages.find({"kind": "report_update", "recipient_id": {"$in": [x["id"] for x in rs]}, "sender_id": env["adm_id"]}))
        assert len(msgs) >= 5 and "didn't find a rule break" in msgs[0]["text"]


# --- /me/reports: peek, unseen, outcomes per action, new flag
class TestMyReports:
    def test_my_reports_outcomes_and_seen(self, env):
        o, adm = env["o"], env["adm"]
        me = reg("TEST_Me61")
        p_open, p_dis, p_rem = mkpost(o["id"], "TEST_open61"), mkpost(o["id"], "TEST_dis61"), mkpost(o["id"], "TEST_rem61")
        for p, why in ((p_open, "hate"), (p_dis, "spam"), (p_rem, "scam")):
            assert rep(me["token"], "post", p, why).status_code == 200
        d = requests.get(f"{BASE}/me/reports?peek=true", headers=H(me["token"])).json()
        assert d["unseen"] == 0 and len(d["items"]) == 3 and all(i["outcome"] == "Under review" and not i["new"] for i in d["items"])
        assert requests.post(f"{BASE}/admin/reports/{rid('post', p_dis, me['id'])}/dismiss", headers=H(adm)).status_code == 200
        assert requests.post(f"{BASE}/admin/reports/{rid('post', p_rem, me['id'])}/remove", headers=H(adm)).status_code == 200
        for _ in range(2):  # peek twice: still unseen
            d = requests.get(f"{BASE}/me/reports?peek=true", headers=H(me["token"])).json()
            assert d["unseen"] == 2
        by = {i["snippet"]: i for i in d["items"]}
        assert by["TEST_open61"]["outcome"] == "Under review" and not by["TEST_open61"]["new"]
        assert by["TEST_dis61"]["outcome"].endswith("didn't find a rule break") and by["TEST_dis61"]["new"] and by["TEST_dis61"]["closed_at"]
        assert by["TEST_rem61"]["outcome"].endswith("content was removed") and by["TEST_rem61"]["new"] and by["TEST_rem61"]["status"] == "actioned"
        assert by["TEST_rem61"]["kind_label"] == "Post" and by["TEST_rem61"]["reason_label"] == "Scam or fraud"
        # non-peek returns new flags once, then they clear
        d = requests.get(f"{BASE}/me/reports", headers=H(me["token"])).json()
        assert d["unseen"] == 2
        d = requests.get(f"{BASE}/me/reports?peek=true", headers=H(me["token"])).json()
        assert d["unseen"] == 0 and not any(i["new"] for i in d["items"])
        # DMs for the 2 reviewed reports
        texts = [m["text"] for m in db.messages.find({"recipient_id": me["id"], "kind": "report_update"})]
        assert len(texts) == 2 and any("content was removed" in t for t in texts)

    def test_ban_outcome(self, env, request):
        me, bad = reg("TEST_Me61b"), reg("TEST_Bad61")
        p = mkpost(bad["id"], "TEST_ban61")
        rep(me["token"], "post", p, "violence")
        assert requests.post(f"{BASE}/admin/reports/{rid('post', p, me['id'])}/ban", headers=H(env["adm"])).status_code == 200
        d = requests.get(f"{BASE}/me/reports?peek=true", headers=H(me["token"])).json()
        assert d["items"][0]["outcome"] == "Reviewed — the content was removed and the account was restricted"
        m = db.messages.find_one({"recipient_id": me["id"], "kind": "report_update"})
        assert m and "account was restricted" in m["text"]
        db.users.update_one({"user_id": bad["id"]}, {"$unset": {"banned": ""}})


# --- report_update DMs visible to the reporter through the API (ghost admin sender)
class TestReportAlertVisibility:
    def test_reporter_sees_dm(self, env):
        me = reg("TEST_Me61c")
        p = mkpost(env["o"]["id"], "TEST_dm61")
        rep(me["token"], "post", p)
        requests.post(f"{BASE}/admin/reports/{rid('post', p, me['id'])}/dismiss", headers=H(env["adm"]))
        convs = requests.get(f"{BASE}/conversations", headers=H(me["token"])).json()
        kinds = [c["last_message"].get("text", "") for c in convs]
        msgs = requests.get(f"{BASE}/messages/{env['adm_id']}", headers=H(me["token"]))
        print("conversations:", kinds, "| /messages/admin:", msgs.status_code)
        assert any("VlBΞ Safety" in t for t in kinds), "report_update DM not in reporter's /api/conversations"
        assert msgs.status_code == 200 and any(m.get("kind") == "report_update" or "Safety" in m.get("text", "") for m in msgs.json())


# --- Repeat offenders threshold (3 distinct reporters), admin report-stats
class TestRepeatAndStats:
    def test_repeat_threshold(self, env):
        own, rs = reg("TEST_Own61r"), env["r"]
        p1 = mkpost(own["id"], "TEST_rp1")
        rep(rs[0]["token"], "post", p1)
        rep(rs[1]["token"], "user", own["id"], "harassment")
        lst = [x for x in requests.get(f"{BASE}/admin/reports", headers=H(env["adm"])).json() if x["owner"]["user_id"] == own["id"]]
        assert len(lst) == 2 and all(not x["repeat"] and x["owner_reporters"] == 2 for x in lst)
        rep(rs[2]["token"], "post", p1, "hate")
        lst = [x for x in requests.get(f"{BASE}/admin/reports", headers=H(env["adm"])).json() if x["owner"]["user_id"] == own["id"]]
        assert len(lst) == 2 and all(x["repeat"] and x["owner_reporters"] == 3 for x in lst)  # grouped: post card + profile card
        assert all(not x["auto_hidden"] for x in lst)

    def test_report_stats(self, env):
        assert requests.get(f"{BASE}/admin/report-stats", headers=H(env["r"][0]["token"])).status_code == 403
        assert requests.get(f"{BASE}/admin/report-stats").status_code in (401, 403)
        d = requests.get(f"{BASE}/admin/report-stats", headers=H(env["adm"])).json()
        assert set(d) >= {"total", "prev_total", "reasons"} and len(d["reasons"]) == 8
        counts = [r["count"] for r in d["reasons"]]
        assert counts == sorted(counts, reverse=True) and sum(counts) == d["total"]
        week = db.reports.count_documents({"created_at": {"$gte": datetime.now(timezone.utc).replace(microsecond=0) - __import__("datetime").timedelta(days=7)}})
        assert abs(d["total"] - week) <= 1
        assert {"reason", "label", "count", "prev"} <= set(d["reasons"][0])
