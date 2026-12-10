# Iteration 60: content reports (POST /api/reports) + admin Reports moderation (list/dismiss/remove/ban)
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
REPORT_IDS: list = []


def reg(name, bd="1990-01-01"):
    email = f"test_it60_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": bd, "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED.append(d["user"]["user_id"])
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": {"language_set": True, "tutorial": "done", "live_tutorial_done": True}})
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def rep(tok, kind, tid, reason="spam", note="TEST_note"):
    return requests.post(f"{BASE}/reports", headers=H(tok), json={"kind": kind, "target_id": tid, "reason": reason, "note": note})


def rid_for(kind, tid, reporter):
    r = db.reports.find_one({"kind": kind, "target_id": tid, "reporter_id": reporter}, {"_id": 0, "id": 1})
    return r and r["id"]


@pytest.fixture(scope="module")
def env():
    a, b, c, t = reg("TEST_A60"), reg("TEST_B60"), reg("TEST_C60"), reg("TEST_Teen60", "2011-03-03")
    adm = requests.post(f"{BASE}/auth/login", json={"email": "aremasin@gmail.com", "password": os.environ.get("ADMIN_PASSWORD") or "8643543188"})
    assert adm.status_code == 200, adm.text
    n = datetime.now(timezone.utc)
    u = uuid.uuid4().hex[:8]
    ids = {k: f"test60_{k}_{u}" for k in ("post", "post2", "comment", "chat", "msg", "msg_ab")}
    db.posts.insert_many([{"post_id": ids["post"], "user_id": b["id"], "caption": "TEST_post60", "image": "https://picsum.photos/400", "media_type": "image", "comment_count": 1, "like_count": 0, "created_at": n},
                          {"post_id": ids["post2"], "user_id": b["id"], "caption": "TEST_post60b", "image": "https://picsum.photos/400", "media_type": "image", "comment_count": 1, "like_count": 0, "created_at": n}])
    db.comments.insert_one({"comment_id": ids["comment"], "post_id": ids["post2"], "user_id": b["id"], "text": "TEST_comment60", "created_at": n})
    db.comments.insert_one({"comment_id": ids["comment"] + "_x", "post_id": ids["post"], "user_id": b["id"], "text": "TEST_comment60x", "created_at": n})
    r = requests.post(f"{BASE}/streams", headers=H(b["token"]), json={"title": "TEST it60 live", "category": "Just Chatting"})
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    db.stream_chat.insert_one({"id": ids["chat"], "stream_id": sid, "user_id": b["id"], "name": "TEST_B60", "text": "TEST_chat60", "created_at": n})
    db.messages.insert_many([{"message_id": ids["msg"], "conv_id": "_".join(sorted([a["id"], b["id"]])), "sender_id": b["id"], "recipient_id": a["id"], "text": "TEST_msg60", "created_at": n},
                             {"message_id": ids["msg_ab"], "conv_id": "_".join(sorted([a["id"], b["id"]])), "sender_id": a["id"], "recipient_id": b["id"], "text": "TEST_msg60ab", "created_at": n}])
    yield {"a": a, "b": b, "c": c, "t": t, "adm": adm.json()["token"], "adm_id": adm.json()["user"]["user_id"], "sid": sid, "ids": ids}
    db.reports.delete_many({"reporter_id": {"$in": CREATED}})
    db.reports.delete_many({"id": {"$in": REPORT_IDS}})
    db.posts.delete_many({"post_id": {"$in": [ids["post"], ids["post2"]]}})
    db.comments.delete_many({"comment_id": {"$in": [ids["comment"], ids["comment"] + "_x"]}})
    db.stream_chat.delete_many({"stream_id": sid})
    db.streams.delete_many({"user_id": {"$in": CREATED}})
    db.messages.delete_many({"message_id": {"$in": [ids["msg"], ids["msg_ab"]]}})
    db.moderation_events.delete_many({"user_id": {"$in": CREATED}})
    db.users.delete_many({"user_id": {"$in": CREATED}})


# --- POST /api/reports validation
class TestReportValidation:
    def test_bad_reason_400(self, env):
        r = rep(env["a"]["token"], "post", env["ids"]["post"], reason="bogus")
        assert r.status_code == 400 and "reason" in r.json()["detail"].lower()

    def test_self_report_400(self, env):
        r = rep(env["b"]["token"], "post", env["ids"]["post"])
        assert r.status_code == 400 and "yourself" in r.json()["detail"]

    def test_missing_404(self, env):
        assert rep(env["a"]["token"], "post", "nope_123").status_code == 404
        assert rep(env["a"]["token"], "bogus_kind", env["ids"]["post"]).status_code == 404

    def test_unseen_teen_404(self, env):
        assert rep(env["t"]["token"], "user", env["b"]["id"]).status_code == 404

    def test_message_only_by_recipient(self, env):
        assert rep(env["b"]["token"], "message", env["ids"]["msg"]).status_code == 404  # sender can't
        assert rep(env["c"]["token"], "message", env["ids"]["msg"]).status_code == 404  # outsider can't
        assert rep(env["a"]["token"], "message", env["ids"]["msg_ab"]).status_code in (400, 404)  # own sent msg
        r = rep(env["a"]["token"], "message", env["ids"]["msg"], reason="harassment")
        assert r.status_code == 200 and r.json() == {"ok": True}

    def test_duplicate_returns_already(self, env):
        r1 = rep(env["a"]["token"], "post", env["ids"]["post"])
        assert r1.status_code == 200 and not r1.json().get("already")
        r2 = rep(env["a"]["token"], "post", env["ids"]["post"])
        assert r2.status_code == 200 and r2.json().get("already") is True
        assert db.reports.count_documents({"kind": "post", "target_id": env["ids"]["post"], "reporter_id": env["a"]["id"], "status": "open"}) == 1
        d = db.reports.find_one({"kind": "post", "target_id": env["ids"]["post"]}, {"_id": 0})
        assert d["owner_id"] == env["b"]["id"] and d["text"] == "TEST_post60" and d["reason"] == "spam"


# --- GET /api/admin/reports
class TestAdminList:
    def test_non_admin_403(self, env):
        assert requests.get(f"{BASE}/admin/reports", headers=H(env["a"]["token"])).status_code == 403

    def test_list_no_reporter_leak(self, env):
        rep(env["c"]["token"], "post", env["ids"]["post"], reason="scam")
        r = requests.get(f"{BASE}/admin/reports", headers=H(env["adm"]))
        assert r.status_code == 200
        mine = [x for x in r.json() if x["target_id"] == env["ids"]["post"]]
        assert len(mine) == 2
        for x in mine:
            assert "reporter_id" not in x and "_id" not in x
            assert x["owner"]["user_id"] == env["b"]["id"] and x["reports"] == 2
            assert x["reason_label"] in ("Spam", "Scam or fraud") and isinstance(x["reporter"], str)


# --- POST /api/admin/reports/{id}/{action}
class TestAdminActions:
    def test_non_admin_action_403(self, env):
        rid = rid_for("post", env["ids"]["post"], env["a"]["id"])
        assert requests.post(f"{BASE}/admin/reports/{rid}/dismiss", headers=H(env["a"]["token"])).status_code == 403

    def test_invalid_action_404(self, env):
        rid = rid_for("post", env["ids"]["post"], env["a"]["id"])
        assert requests.post(f"{BASE}/admin/reports/{rid}/explode", headers=H(env["adm"])).status_code == 404
        assert requests.post(f"{BASE}/admin/reports/nope/dismiss", headers=H(env["adm"])).status_code == 404

    def test_remove_post_closes_all(self, env):
        rid = rid_for("post", env["ids"]["post"], env["a"]["id"])
        r = requests.post(f"{BASE}/admin/reports/{rid}/remove", headers=H(env["adm"]))
        assert r.status_code == 200 and r.json()["status"] == "actioned"
        assert db.posts.find_one({"post_id": env["ids"]["post"]}) is None
        assert db.comments.find_one({"comment_id": env["ids"]["comment"] + "_x"}) is None
        assert db.reports.count_documents({"kind": "post", "target_id": env["ids"]["post"], "status": "open"}) == 0
        assert requests.get(f"{BASE}/posts/{env['ids']['post']}", headers=H(env["a"]["token"])).status_code == 404

    def test_remove_comment_decrements(self, env):
        assert rep(env["a"]["token"], "comment", env["ids"]["comment"], reason="hate").status_code == 200
        rid = rid_for("comment", env["ids"]["comment"], env["a"]["id"])
        assert requests.post(f"{BASE}/admin/reports/{rid}/remove", headers=H(env["adm"])).status_code == 200
        assert db.comments.find_one({"comment_id": env["ids"]["comment"]}) is None
        assert db.posts.find_one({"post_id": env["ids"]["post2"]})["comment_count"] == 0

    def test_remove_stream_chat_hidden(self, env):
        assert rep(env["a"]["token"], "stream_chat", env["ids"]["chat"]).status_code == 200
        rid = rid_for("stream_chat", env["ids"]["chat"], env["a"]["id"])
        assert requests.post(f"{BASE}/admin/reports/{rid}/remove", headers=H(env["adm"])).status_code == 200
        assert db.stream_chat.find_one({"id": env["ids"]["chat"]})["hidden"] is True
        chat = requests.get(f"{BASE}/streams/{env['sid']}/chat", headers=H(env["a"]["token"])).json()
        assert all(m["id"] != env["ids"]["chat"] for m in chat)
        live = requests.get(f"{BASE}/streams/{env['sid']}/live", headers=H(env["a"]["token"])).json()
        assert all(m.get("id") != env["ids"]["chat"] for m in live.get("chat", [])), "hidden chat still in /live state"

    def test_remove_message_replaced(self, env):
        rid = rid_for("message", env["ids"]["msg"], env["a"]["id"])
        assert requests.post(f"{BASE}/admin/reports/{rid}/remove", headers=H(env["adm"])).status_code == 200
        m = db.messages.find_one({"message_id": env["ids"]["msg"]})
        assert m["removed"] is True and "moderation" in m["text"]

    def test_remove_stream_ends(self, env):
        assert rep(env["a"]["token"], "stream", env["sid"], reason="violence").status_code == 200
        rid = rid_for("stream", env["sid"], env["a"]["id"])
        assert requests.post(f"{BASE}/admin/reports/{rid}/remove", headers=H(env["adm"])).status_code == 200
        assert db.streams.find_one({"stream_id": env["sid"]})["is_live"] is False

    def test_dismiss(self, env):
        assert rep(env["b"]["token"], "user", env["c"]["id"], reason="other").status_code == 200
        rid = rid_for("user", env["c"]["id"], env["b"]["id"])
        r = requests.post(f"{BASE}/admin/reports/{rid}/dismiss", headers=H(env["adm"]))
        assert r.status_code == 200 and r.json()["status"] == "dismissed"
        assert db.reports.find_one({"id": rid})["status"] == "dismissed"
        assert not db.users.find_one({"user_id": env["c"]["id"]}).get("suspended")

    def test_ban_owner_refused(self, env):
        owner = db.users.find_one({"email": "arelmasin@gmail.com"}, {"_id": 0, "user_id": 1})
        assert owner
        rid = f"rep_test60_{uuid.uuid4().hex[:6]}"
        REPORT_IDS.append(rid)
        db.reports.insert_one({"id": rid, "kind": "user", "target_id": owner["user_id"], "reporter_id": env["a"]["id"], "owner_id": owner["user_id"],
                               "status": "open", "reason": "spam", "note": "", "text": "", "created_at": datetime.now(timezone.utc)})
        r = requests.post(f"{BASE}/admin/reports/{rid}/ban", headers=H(env["adm"]))
        assert r.status_code == 400
        assert not db.users.find_one({"user_id": owner["user_id"]}).get("suspended")

    def test_ban_closes_all_for_target(self, env):
        assert rep(env["a"]["token"], "user", env["b"]["id"], reason="harassment").status_code == 200
        assert rep(env["c"]["token"], "user", env["b"]["id"], reason="spam").status_code == 200
        rid = rid_for("user", env["b"]["id"], env["a"]["id"])
        r = requests.post(f"{BASE}/admin/reports/{rid}/ban", headers=H(env["adm"]))
        assert r.status_code == 200 and r.json()["status"] == "actioned"
        assert db.reports.count_documents({"kind": "user", "target_id": env["b"]["id"], "status": "open"}) == 0
        u = db.users.find_one({"user_id": env["b"]["id"]})
        assert u.get("suspended") is True and u.get("suspended_reason") == "admin"
        r2 = rep(env["b"]["token"], "user", env["c"]["id"]); assert r2.status_code == 403 and "appeal" in r2.json()["detail"]
