# Iteration 62: Hidden Post Notice (post_hidden DM + review-request), Comment/Live-chat Auto-Hide (3 reporters), Safety check-in sync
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
STREAMS: list = []


def reg(name):
    email = f"test_it62_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
    return {"token": d["token"], "id": d["user"]["user_id"]}


def mkpost(owner, cap):
    pid = f"test62_{uuid.uuid4().hex[:10]}"
    db.posts.insert_one({"post_id": pid, "user_id": owner, "caption": cap, "image": "https://picsum.photos/400", "media_type": "image",
                         "comment_count": 0, "like_count": 0, "created_at": datetime.now(timezone.utc)})
    POSTS.append(pid)
    return pid


def rep(tok, kind, tid, reason="spam"):
    return requests.post(f"{BASE}/reports", headers=H(tok), json={"kind": kind, "target_id": tid, "reason": reason, "note": "TEST_n"})


def items(resp):
    d = resp.json()
    return d if isinstance(d, list) else (d.get("posts") or d.get("items") or [])


@pytest.fixture(scope="module")
def env():
    # log in admin first so a bad ADMIN_PASSWORD doesn't leave orphan TEST users (run with -n 0: module fixture isn't xdist-safe)
    adm = requests.post(f"{BASE}/auth/login", json={"email": os.environ.get("ADMIN_EMAIL", "aremasin@gmail.com"), "password": os.environ["ADMIN_PASSWORD"]})
    assert adm.status_code == 200, adm.text
    owner = reg("TEST_Own62")
    reps = [reg(f"TEST_R62_{i}") for i in range(5)]
    yield {"o": owner, "r": reps, "adm": adm.json()["token"], "adm_id": adm.json()["user"]["user_id"]}
    db.reports.delete_many({"reporter_id": {"$in": CREATED}})
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": CREATED}}, {"sender_id": {"$in": CREATED}}]})
    db.comments.delete_many({"post_id": {"$in": POSTS}})
    db.posts.delete_many({"post_id": {"$in": POSTS}})
    db.stream_chat.delete_many({"stream_id": {"$in": STREAMS}})
    db.stream_viewers.delete_many({"stream_id": {"$in": STREAMS}})
    db.streams.delete_many({"stream_id": {"$in": STREAMS}})
    db.moderation_events.delete_many({"user_id": {"$in": CREATED}})
    db.notifications.delete_many({"user_id": {"$in": CREATED}})
    db.users.delete_many({"user_id": {"$in": CREATED}})


# --- Hidden Post Notice: post_hidden DM from ghost admin, visible as VlBΞ Admin
class TestHiddenPostNotice:
    def test_post_hidden_dm_and_review_request(self, env):
        o, rs, adm = env["o"], env["r"], env["adm"]
        pid = mkpost(o["id"], "TEST_hidden62")
        for r in rs[:4]:
            assert rep(r["token"], "post", pid).status_code == 200
        assert db.messages.count_documents({"recipient_id": o["id"], "kind": "post_hidden"}) == 0
        # review-request before hidden -> 404
        assert requests.post(f"{BASE}/posts/{pid}/review-request", headers=H(o["token"])).status_code == 404
        assert rep(rs[4]["token"], "post", pid).status_code == 200
        assert db.posts.find_one({"post_id": pid})["auto_hidden"] is True
        msgs = list(db.messages.find({"recipient_id": o["id"], "kind": "post_hidden"}, {"_id": 0}))
        assert len(msgs) == 1, msgs
        aid = msgs[0]["sender_id"]
        assert db.users.find_one({"user_id": aid})["role"] == "admin"
        # conversations shows VlBΞ Admin
        convs = requests.get(f"{BASE}/conversations", headers=H(o["token"])).json()
        c = [x for x in convs if x["user"]["user_id"] == aid]
        assert c and c[0]["user"]["name"] == "VlBΞ Admin", convs
        assert "second look" in c[0]["last_message"]["text"]
        # messages readable
        m = requests.get(f"{BASE}/messages/{aid}", headers=H(o["token"]))
        assert m.status_code == 200, m.text
        assert any("second look" in x.get("text", "") for x in m.json())
        # a non-owner cannot read the ghost admin's chat
        assert requests.get(f"{BASE}/messages/{aid}", headers=H(rs[0]["token"])).status_code == 404
        # owner's posts list flags
        mine = [p for p in items(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(o["token"]))) if p["post_id"] == pid]
        assert mine and mine[0].get("auto_hidden") is True and mine[0].get("review_requested") is False, mine
        # other viewer doesn't get it, and no flags leak
        assert pid not in {p["post_id"] for p in items(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(rs[0]["token"])))}
        # review-request: non-owner 404, owner ok, again already
        assert requests.post(f"{BASE}/posts/{pid}/review-request", headers=H(rs[0]["token"])).status_code == 404
        r1 = requests.post(f"{BASE}/posts/{pid}/review-request", headers=H(o["token"]))
        assert r1.status_code == 200 and r1.json().get("ok") is True and "eta_hours" in r1.json(), r1.text
        r2 = requests.post(f"{BASE}/posts/{pid}/review-request", headers=H(o["token"]))
        assert r2.status_code == 200 and r2.json().get("already") is True
        assert requests.post(f"{BASE}/posts/nonexistent_x/review-request", headers=H(o["token"])).status_code == 404
        mine = [p for p in items(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(o["token"]))) if p["post_id"] == pid]
        assert mine[0]["review_requested"] is True
        # admin list: review_requested true and sorted first
        ar = requests.get(f"{BASE}/admin/reports", headers=H(adm)).json()
        mine_rows = [r for r in ar if r["target_id"] == pid]
        assert mine_rows and all(r["review_requested"] and r["auto_hidden"] for r in mine_rows)
        first_false = next((i for i, r in enumerate(ar) if not r["review_requested"]), len(ar))
        assert all(not r["review_requested"] for r in ar[first_false:]), "review_requested rows not sorted first"
        # normal user forbidden
        assert requests.get(f"{BASE}/admin/reports", headers=H(o["token"])).status_code in (401, 403)
        # Second auto-hide notification not duplicated on 6th reporter (post already hidden)
        # dismiss restores and clears review_requested
        rid_ = mine_rows[0]["id"]
        d = requests.post(f"{BASE}/admin/reports/{rid_}/dismiss", headers=H(adm))
        assert d.status_code == 200, d.text
        p = db.posts.find_one({"post_id": pid})
        assert not p.get("auto_hidden") and not p.get("review_requested")
        assert pid in {p["post_id"] for p in items(requests.get(f"{BASE}/users/{o['id']}/posts", headers=H(rs[0]["token"])))}
        # owner can still read admin chat after dismiss (and reporters got report_update)
        assert requests.get(f"{BASE}/messages/{aid}", headers=H(o["token"])).status_code == 200


# --- Comment Auto-Hide at 3 distinct reporters
class TestCommentAutoHide:
    def test_comment_hidden_at_3(self, env):
        o, rs, adm = env["o"], env["r"], env["adm"]
        pid = mkpost(rs[4]["id"], "TEST_cpost62")
        cr = requests.post(f"{BASE}/posts/{pid}/comments", headers=H(o["token"]), json={"text": "TEST_comment hello there"})
        assert cr.status_code == 200, cr.text
        cid = cr.json().get("comment_id") or db.comments.find_one({"post_id": pid, "user_id": o["id"]})["comment_id"]
        ids = lambda tok: {c["comment_id"] for c in items(requests.get(f"{BASE}/posts/{pid}/comments", headers=H(tok)))}  # noqa: E731
        assert cid in ids(rs[0]["token"])
        for r in rs[:2]:
            assert rep(r["token"], "comment", cid).status_code == 200
        assert rep(rs[0]["token"], "comment", cid).json().get("already") is True
        assert not db.comments.find_one({"comment_id": cid}).get("auto_hidden"), "hidden at 2"
        assert cid in ids(rs[3]["token"])
        assert rep(rs[2]["token"], "comment", cid).status_code == 200
        assert db.comments.find_one({"comment_id": cid}).get("auto_hidden") is True
        assert cid not in ids(rs[3]["token"])
        assert cid not in ids(rs[4]["token"])  # post owner too
        assert cid in ids(o["token"])  # commenter still sees it
        ar = [r for r in requests.get(f"{BASE}/admin/reports", headers=H(adm)).json() if r["target_id"] == cid]
        assert ar and all(r["auto_hidden"] for r in ar) and not any(r["review_requested"] for r in ar)
        assert requests.post(f"{BASE}/admin/reports/{ar[0]['id']}/dismiss", headers=H(adm)).status_code == 200
        assert not db.comments.find_one({"comment_id": cid}).get("auto_hidden")
        assert cid in ids(rs[3]["token"])


# --- Live chat auto-hide at 3 distinct reporters
class TestStreamChatAutoHide:
    def test_stream_chat_hidden_at_3(self, env):
        o, rs, adm = env["o"], env["r"], env["adm"]
        host = rs[4]
        sid = f"test62s_{uuid.uuid4().hex[:8]}"
        STREAMS.append(sid)
        db.streams.insert_one({"stream_id": sid, "user_id": host["id"], "title": "TEST_live62", "category": "Chat", "is_live": True,
                               "viewer_count": 0, "likes": 0, "last_heartbeat": datetime.now(timezone.utc), "created_at": datetime.now(timezone.utc),
                               "started_at": datetime.now(timezone.utc)})
        cm = requests.post(f"{BASE}/streams/{sid}/chat", headers=H(o["token"]), json={"text": "TEST_live hello"})
        assert cm.status_code == 200, cm.text
        mid = cm.json()["id"]

        def live_ids(tok):
            r = requests.get(f"{BASE}/streams/{sid}/live", headers=H(tok))
            assert r.status_code == 200, r.text
            return {c["id"] for c in r.json()["chat"]}

        def chat_ids(tok):
            return {c["id"] for c in requests.get(f"{BASE}/streams/{sid}/chat", headers=H(tok)).json()}
        assert mid in live_ids(rs[3]["token"])
        for r in rs[:2]:
            assert rep(r["token"], "stream_chat", mid).status_code == 200
        assert mid in live_ids(rs[3]["token"])
        assert rep(rs[2]["token"], "stream_chat", mid).status_code == 200
        assert db.stream_chat.find_one({"id": mid}).get("auto_hidden") is True
        assert mid not in live_ids(rs[3]["token"])
        assert mid not in chat_ids(rs[3]["token"])
        assert mid in live_ids(o["token"])  # author still sees own
        ar = [r for r in requests.get(f"{BASE}/admin/reports", headers=H(adm)).json() if r["target_id"] == mid]
        assert ar and all(r["auto_hidden"] for r in ar)
        assert requests.post(f"{BASE}/admin/reports/{ar[0]['id']}/dismiss", headers=H(adm)).status_code == 200
        doc = db.stream_chat.find_one({"id": mid})
        assert doc.get("hidden") is False and not doc.get("auto_hidden")
        assert mid in live_ids(rs[3]["token"])


# --- Safety check-in seen stored on account
class TestSafetyCheckin:
    def test_safety_checkin_flag(self, env):
        u = env["r"][3]
        me = requests.get(f"{BASE}/auth/me", headers=H(u["token"])).json()
        assert me.get("safety_checkin_seen") is False, me.get("safety_checkin_seen")
        r = requests.post(f"{BASE}/me/safety-checkin", headers=H(u["token"]))
        assert r.status_code == 200 and r.json() == {"ok": True}
        assert requests.get(f"{BASE}/auth/me", headers=H(u["token"])).json().get("safety_checkin_seen") is True
        assert requests.post(f"{BASE}/me/safety-checkin").status_code in (401, 403)
