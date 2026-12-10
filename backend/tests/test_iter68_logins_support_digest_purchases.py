# Iteration 68: Unlink logins, Support inbox, Safety digest, Store purchases, coin claims approve/reject DMs, review leaderboard
import os
import uuid
from datetime import datetime, timezone

import pytest
import requests
from pymongo import MongoClient

BASE = (os.environ.get("EXPO_BACKEND_URL") or os.environ["EXPO_PUBLIC_BACKEND_URL"]).rstrip("/") + "/api"
db = MongoClient(os.environ["MONGO_URL"])[os.environ["DB_NAME"]]
H = lambda t: {"Authorization": f"Bearer {t}"}  # noqa: E731
DONE = {"language_set": True, "tutorial": "done", "live_tutorial_done": True, "onboarded": True, "safety_checkin_seen": True}
CREATED = {"users": [], "orders": [], "claims": []}


def reg(name):
    email = f"test_i68_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{BASE}/auth/register", json={"email": email, "password": "test1234", "name": name, "birthdate": "1990-01-01", "language": "English (US)"})
    assert r.status_code == 200, r.text
    d = r.json()
    db.users.update_one({"user_id": d["user"]["user_id"]}, {"$set": DONE})
    CREATED["users"].append(d["user"]["user_id"])
    return {"token": d["token"], "id": d["user"]["user_id"], "email": email}


@pytest.fixture(scope="module")
def ctx():
    adm, u1, u2 = reg("TEST_Adm68"), reg("TEST_U68a"), reg("TEST_U68b")
    db.users.update_one({"user_id": adm["id"]}, {"$set": {"role": "admin"}})
    yield {"adm": adm, "u1": u1, "u2": u2}
    ids = CREATED["users"]
    db.messages.delete_many({"$or": [{"recipient_id": {"$in": ids}}, {"sender_id": {"$in": ids}}]})
    db.orders.delete_many({"order_id": {"$in": CREATED["orders"]}})
    db.coin_claims.delete_many({"txn": {"$in": CREATED["claims"]}})
    db.ledger.delete_many({"user_id": {"$in": ids}})
    db.transactions.delete_many({"user_id": {"$in": ids}})
    db.users.delete_many({"user_id": {"$in": ids}})


def me(t):
    r = requests.get(f"{BASE}/auth/me", headers=H(t))
    assert r.status_code == 200
    return r.json()


# ---- Linked logins ----
class TestLogins:
    def test_me_logins_shape(self, ctx):
        m = me(ctx["u1"]["token"])
        assert m["logins"] == {"email": True, "apple": False, "google": False}
        assert m["logins_off"] == []

    def test_unlink_only_method_blocked(self, ctx):
        r = requests.post(f"{BASE}/me/logins/email/unlink", headers=H(ctx["u1"]["token"]))
        assert r.status_code == 400 and "Keep at least one way to sign in" in r.json()["detail"]

    def test_unlink_not_linked(self, ctx):
        r = requests.post(f"{BASE}/me/logins/google/unlink", headers=H(ctx["u1"]["token"]))
        assert r.status_code == 400 and "isn't linked" in r.json()["detail"]

    def test_unknown_method(self, ctx):
        assert requests.post(f"{BASE}/me/logins/facebook/unlink", headers=H(ctx["u1"]["token"])).status_code == 404
        assert requests.post(f"{BASE}/me/logins/email/delete", headers=H(ctx["u1"]["token"])).status_code == 404

    def test_link_email_400(self, ctx):
        r = requests.post(f"{BASE}/me/logins/email/link", headers=H(ctx["u1"]["token"]))
        assert r.status_code == 400 and "Forgot password" in r.json()["detail"]

    def test_unauth(self):
        assert requests.post(f"{BASE}/me/logins/email/unlink").status_code in (401, 403)

    def test_apple_unlink_link_cycle(self, ctx):
        u = ctx["u2"]
        db.users.update_one({"user_id": u["id"]}, {"$set": {"apple_sub": f"TEST_sub_{uuid.uuid4().hex[:8]}"}})
        assert me(u["token"])["logins"]["apple"] is True
        r = requests.post(f"{BASE}/me/logins/apple/unlink", headers=H(u["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["logins"]["apple"] is False
        m = me(u["token"])
        assert m["logins"]["apple"] is False and "apple" in m["logins_off"]
        assert db.users.find_one({"user_id": u["id"]})["apple_unlinked"] is True
        # now only email remains -> cannot unlink email
        r = requests.post(f"{BASE}/me/logins/email/unlink", headers=H(u["token"]))
        assert r.status_code == 400
        r = requests.post(f"{BASE}/me/logins/apple/link", headers=H(u["token"]))
        assert r.status_code == 200
        m = me(u["token"])
        assert m["logins"]["apple"] is True and m["logins_off"] == []

    def test_unlink_email_when_apple_linked(self, ctx):
        u = ctx["u2"]
        r = requests.post(f"{BASE}/me/logins/email/unlink", headers=H(u["token"]))
        assert r.status_code == 200, r.text
        assert r.json()["logins"] == {"email": False, "apple": True, "google": False}
        # password login now refused
        r = requests.post(f"{BASE}/auth/login", json={"email": u["email"], "password": "test1234"})
        assert r.status_code == 401
        # last remaining (apple) cannot be unlinked
        r = requests.post(f"{BASE}/me/logins/apple/unlink", headers=H(u["token"]))
        assert r.status_code == 400 and "Keep at least one" in r.json()["detail"]


# ---- Support inbox ----
class TestSupport:
    def test_support_admin_only(self, ctx):
        assert requests.get(f"{BASE}/admin/support", headers=H(ctx["u1"]["token"])).status_code == 403

    def test_support_flow(self, ctx):
        adm, u1 = ctx["adm"], ctx["u1"]
        r = requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u1["token"]), json={"text": "TEST_help me please"})
        assert r.status_code == 200, r.text
        rows = requests.get(f"{BASE}/admin/support", headers=H(adm["token"])).json()
        row = next(x for x in rows if x["user"]["user_id"] == u1["id"])
        assert row["needs_reply"] is True and row["last_text"] == "TEST_help me please"
        th = requests.get(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"])).json()
        assert th[-1]["text"] == "TEST_help me please" and th[-1]["from_staff"] is False
        # empty reply rejected
        assert requests.post(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"]), json={"text": "   "}).status_code == 400
        assert requests.post(f"{BASE}/admin/support/nouser_xyz", headers=H(adm["token"]), json={"text": "hi"}).status_code == 400
        r = requests.post(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"]), json={"text": "TEST_we are on it"})
        assert r.status_code == 200
        m = db.messages.find_one({"sender_id": adm["id"], "recipient_id": u1["id"], "text": "TEST_we are on it"})
        assert m["kind"] == "support"
        rows = requests.get(f"{BASE}/admin/support", headers=H(adm["token"])).json()
        row = next(x for x in rows if x["user"]["user_id"] == u1["id"])
        assert row["needs_reply"] is False
        th = requests.get(f"{BASE}/admin/support/{u1['id']}", headers=H(adm["token"])).json()
        assert th[-1]["from_staff"] is True and th[-1]["text"] == "TEST_we are on it"
        convs = requests.get(f"{BASE}/conversations", headers=H(u1["token"])).json()
        c = next(x for x in convs if x["user"]["user_id"] == adm["id"])
        assert c["user"]["name"] == "VlBΞ Admin"
        # user replies again -> needs_reply flips back (BUG: cold first DM stays a pending request; support reply doesn't accept it)
        r = requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u1["token"]), json={"text": "TEST_thanks"})
        assert r.status_code == 200, r.text
        row = next(x for x in requests.get(f"{BASE}/admin/support", headers=H(adm["token"])).json() if x["user"]["user_id"] == u1["id"])
        assert row["needs_reply"] is True and row["last_text"] == "TEST_thanks"


    def test_staff_first_then_user_reply(self, ctx):
        adm, u = ctx["adm"], ctx["u2"]
        db.messages.insert_one({"message_id": f"msg_TEST{uuid.uuid4().hex[:8]}", "conv_id": "x", "sender_id": adm["id"], "recipient_id": u["id"],
                                "kind": "report_update", "text": "TEST_update", "created_at": datetime.now(timezone.utc)})
        r = requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u["token"]), json={"text": "TEST_q1"})
        assert r.status_code == 200, r.text
        row = next(x for x in requests.get(f"{BASE}/admin/support", headers=H(adm["token"])).json() if x["user"]["user_id"] == u["id"])
        assert row["needs_reply"] is True
        assert requests.post(f"{BASE}/admin/support/{u['id']}", headers=H(adm["token"]), json={"text": "TEST_a1"}).status_code == 200
        r = requests.post(f"{BASE}/messages/{adm['id']}", headers=H(u["token"]), json={"text": "TEST_q2"})
        assert r.status_code == 200, r.text
        row = next(x for x in requests.get(f"{BASE}/admin/support", headers=H(adm["token"])).json() if x["user"]["user_id"] == u["id"])
        assert row["needs_reply"] is True and row["last_text"] == "TEST_q2"


# ---- Safety digest ----
class TestDigest:
    def test_digest_numbers(self, ctx):
        r = requests.get(f"{BASE}/admin/safety-digest", headers=H(ctx["adm"]["token"]))
        assert r.status_code == 200
        d = r.json()
        for k in ("new", "reasons", "reviewed", "avg_hours", "overdue", "open", "claims"):
            assert k in d
        assert "sent" not in d and isinstance(d["reasons"], list)  # GET never sends

    def test_digest_non_admin(self, ctx):
        assert requests.get(f"{BASE}/admin/safety-digest", headers=H(ctx["u1"]["token"])).status_code == 403
        assert requests.post(f"{BASE}/admin/safety-digest", headers=H(ctx["u1"]["token"])).status_code == 403

    def test_digest_send(self, ctx):
        r = requests.post(f"{BASE}/admin/safety-digest", headers=H(ctx["adm"]["token"]))
        assert r.status_code in (200, 503), r.text
        if r.status_code == 200:
            assert isinstance(r.json()["sent"], int)
        print("digest send:", r.status_code, r.text)


# ---- Store purchases, restore, claims ----
class TestPurchases:
    def test_empty(self, ctx):
        r = requests.get(f"{BASE}/wallet/store-purchases", headers=H(ctx["u1"]["token"]))
        assert r.status_code == 200 and r.json() == []

    def test_orders_and_claims(self, ctx):
        u, adm = ctx["u1"], ctx["adm"]
        txn = f"TEST{uuid.uuid4().hex[:10]}"
        oid = f"rc_{txn}"
        CREATED["orders"].append(oid)
        db.orders.insert_one({"order_id": oid, "user_id": u["id"], "pack_id": "coins_550", "coins": 550, "usd": 4.99, "status": "paid",
                              "credited": True, "provider": "google play", "created_at": datetime.now(timezone.utc)})
        # restore: already credited
        r = requests.post(f"{BASE}/wallet/restore", headers=H(u["token"]), json={"transactions": [{"transaction_id": txn, "product_id": "coins_550"}]})
        assert r.status_code == 200 and r.json()["already"] == 1
        # restore: unknown -> claim
        c1, c2 = f"TESTc{uuid.uuid4().hex[:8]}", f"TESTc{uuid.uuid4().hex[:8]}"
        CREATED["claims"] += [c1, c2]
        CREATED["orders"] += [f"rc_{c1}", f"rc_{c2}"]
        r = requests.post(f"{BASE}/wallet/restore", headers=H(u["token"]), json={"transactions": [
            {"transaction_id": c1, "product_id": "coins_100"}, {"transaction_id": c2, "product_id": "coins_1200"}, {"transaction_id": "x", "product_id": "bogus"}]})
        assert r.status_code == 200 and r.json()["pending"] == 2 and r.json()["credited"] == 0
        lst = requests.get(f"{BASE}/wallet/store-purchases", headers=H(u["token"])).json()
        by = {x["id"]: x for x in lst}
        assert by[oid]["status"] == "Added to wallet" and by[oid]["store"] == "Google Play" and by[oid]["ok"] is True and by[oid]["coins"] == 550
        assert by[f"claim_{c1}"]["status"] == "Being checked by our team" and by[f"claim_{c1}"]["coins"] == 100
        # admin sees claims
        cl = requests.get(f"{BASE}/admin/coin-claims", headers=H(adm["token"])).json()
        assert {c1, c2} <= {c["txn"] for c in cl}
        db.users.update_one({"user_id": u["id"]}, {"$set": {"coins": 1000, "gifted_total": 0, "diamonds_earned": 0, "diamonds_balance": 0}})
        coins0 = 1000
        # approve c2
        r = requests.post(f"{BASE}/admin/coin-claims/{c2}/approve", headers=H(adm["token"]))
        assert r.status_code == 200, r.text
        assert db.users.find_one({"user_id": u["id"]}).get("coins", 0) == coins0 + 1200
        # reject c1
        assert requests.post(f"{BASE}/admin/coin-claims/{c1}/reject", headers=H(adm["token"])).status_code == 200
        assert requests.post(f"{BASE}/admin/coin-claims/{c1}/reject", headers=H(adm["token"])).status_code == 404
        msgs = list(db.messages.find({"sender_id": adm["id"], "recipient_id": u["id"], "kind": "report_update"}))
        texts = " ".join(m["text"] for m in msgs)
        assert "1,200 coins" in texts and "couldn't find a matching paid purchase" in texts
        lst = requests.get(f"{BASE}/wallet/store-purchases", headers=H(u["token"])).json()
        by = {x["id"]: x for x in lst}
        assert by[f"claim_{c1}"]["status"] == "Not found in the store" and by[f"claim_{c1}"]["ok"] is False
        assert by[f"rc_{c2}"]["status"] == "Added to wallet" and by[f"rc_{c2}"]["restored"] is True
        print("approved claim store label:", by[f"rc_{c2}"]["store"])

    def test_review_leaderboard(self, ctx):
        r = requests.get(f"{BASE}/admin/review-leaderboard", headers=H(ctx["adm"]["token"]))
        assert r.status_code == 200 and isinstance(r.json(), list)
        assert requests.get(f"{BASE}/admin/review-leaderboard", headers=H(ctx["u1"]["token"])).status_code == 403
