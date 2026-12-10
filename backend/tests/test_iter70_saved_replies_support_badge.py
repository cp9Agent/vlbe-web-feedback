# Iteration 70: Admin saved replies (CRUD, admin-only) + support_waiting count on /auth/me
import os
import uuid

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}
CREATED = {"users": [], "replies": []}
ADMIN_EMAIL = "aremasin@gmail.com"
ADMIN_PW = os.environ.get("ADMIN_PASSWORD") or "8643543188"


def reg(name):
    email = f"test_i70_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    CREATED["users"].append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


def me(t):
    r = requests.get(f"{BASE}/auth/me", headers=H(t))
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def ctx():
    adm, u1, u2 = reg("TEST_Adm70"), reg("TEST_U70a"), reg("TEST_U70b")
    db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
    yield {"adm": adm, "u1": u1, "u2": u2}
    ids = CREATED["users"]
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": ids}}, {"sender_id": {"$in": ids}}]})
    db.contact_perms.delete_many({"$or": [{"owner_id": {"$in": ids}}, {"other_id": {"$in": ids}}]})
    db.saved_replies.delete_many({"reply_id": {"$in": CREATED["replies"]}})
    db.users.delete_many({"user_id": {"$in": ids}})


# ---- Saved replies ----
class TestSavedReplies:
    def test_non_admin_403(self, ctx):
        t = ctx["u1"]["token"]
        assert requests.get(f"{BASE}/admin/saved-replies", headers=H(t)).status_code == 403
        assert requests.post(f"{BASE}/admin/saved-replies", headers=H(t), json={"text": "x"}).status_code == 403
        assert requests.delete(f"{BASE}/admin/saved-replies/sr_x", headers=H(t)).status_code == 403

    def test_unauth(self):
        assert requests.get(f"{BASE}/admin/saved-replies").status_code in (401, 403)

    def test_list_has_defaults(self, ctx):
        r = requests.get(f"{BASE}/admin/saved-replies", headers=H(ctx["adm"]["token"]))
        assert r.status_code == 200
        rows = r.json()
        assert isinstance(rows, list) and len(rows) >= 1
        assert all(set(x) == {"reply_id", "text"} and x["text"] for x in rows)

    def test_empty_400(self, ctx):
        r = requests.post(f"{BASE}/admin/saved-replies", headers=H(ctx["adm"]["token"]), json={"text": "   "})
        assert r.status_code == 400
        assert requests.post(f"{BASE}/admin/saved-replies", headers=H(ctx["adm"]["token"]), json={}).status_code == 422

    def test_create_list_delete(self, ctx):
        t = ctx["adm"]["token"]
        txt = f"TEST_saved {uuid.uuid4().hex[:6]}"
        r = requests.post(f"{BASE}/admin/saved-replies", headers=H(t), json={"text": f"  {txt}  "})
        assert r.status_code == 200
        d = r.json()
        CREATED["replies"].append(d["reply_id"])
        assert d["text"] == txt and d["reply_id"].startswith("sr")
        rows = requests.get(f"{BASE}/admin/saved-replies", headers=H(t)).json()
        assert rows[-1]["reply_id"] == d["reply_id"]  # newest last (sorted by created_at asc)
        # shared across admins: real admin sees it too
        lr = requests.post(f"{BASE}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW})
        if lr.status_code == 200:
            rows2 = requests.get(f"{BASE}/admin/saved-replies", headers=H(lr.json()["token"])).json()
            assert any(x["reply_id"] == d["reply_id"] for x in rows2)
        r = requests.delete(f"{BASE}/admin/saved-replies/{d['reply_id']}", headers=H(t))
        assert r.status_code == 200 and r.json() == {"ok": True}
        rows = requests.get(f"{BASE}/admin/saved-replies", headers=H(t)).json()
        assert all(x["reply_id"] != d["reply_id"] for x in rows)
        doc = db.saved_replies.find_one({"reply_id": d["reply_id"]})
        assert doc and doc["deleted"] is True and doc["deleted_by"] == ctx["adm"]["id"]  # soft delete

    def test_long_text_truncated(self, ctx):
        r = requests.post(f"{BASE}/admin/saved-replies", headers=H(ctx["adm"]["token"]), json={"text": "TEST_" + "a" * 700})
        assert r.status_code == 200
        CREATED["replies"].append(r.json()["reply_id"])
        assert len(r.json()["text"]) == 500
        requests.delete(f"{BASE}/admin/saved-replies/{r.json()['reply_id']}", headers=H(ctx["adm"]["token"]))

    def test_delete_unknown_404(self, ctx):
        assert requests.delete(f"{BASE}/admin/saved-replies/sr_nope_{uuid.uuid4().hex[:6]}", headers=H(ctx["adm"]["token"])).status_code == 404


# ---- support_waiting on /auth/me ----
class TestSupportWaiting:
    def test_non_admin_has_no_field(self, ctx):
        assert "support_waiting" not in me(ctx["u1"]["token"])

    def test_real_admin_has_int(self):
        lr = requests.post(f"{BASE}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW})
        if lr.status_code != 200:
            pytest.skip(f"admin login failed {lr.status_code}")
        m = me(lr.json()["token"])
        assert isinstance(m.get("support_waiting"), int) and m["support_waiting"] >= 0

    def test_increment_and_drop(self, ctx):
        adm, u1, u2 = ctx["adm"], ctx["u1"], ctx["u2"]
        base = me(adm["token"])["support_waiting"]
        assert requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u1["token"]), json={"text": "TEST_help1"}).status_code == 200
        assert me(adm["token"])["support_waiting"] == base + 1
        # second message from same user doesn't double count
        requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u1["token"]), json={"text": "TEST_help1b"})
        assert me(adm["token"])["support_waiting"] == base + 1
        assert requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u2["token"]), json={"text": "TEST_help2"}).status_code == 200
        assert me(adm["token"])["support_waiting"] == base + 2
        assert requests.post(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"]), json={"text": "TEST_ans1"}).status_code == 200
        assert me(adm["token"])["support_waiting"] == base + 1
        assert requests.post(f"{BASE}/admin/support/{u2['id']}", headers=H(adm["token"]), json={"text": "TEST_ans2"}).status_code == 200
        assert me(adm["token"])["support_waiting"] == base
        # user follows up -> waiting again
        assert requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u1["token"]), json={"text": "TEST_again"}).status_code == 200
        assert me(adm["token"])["support_waiting"] == base + 1
        requests.post(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"]), json={"text": "TEST_ans3"})
        assert me(adm["token"])["support_waiting"] == base
