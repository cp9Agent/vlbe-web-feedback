# Iteration 8: ghost admin invisibility + admin control endpoints, admin test gifts, post delete, subscriptions, comment path validation, share og:image
import os
import uuid
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL").rstrip("/")
API = f"{BASE_URL}/api"
mdb = MongoClient(os.environ.get("MONGO_URL"))[os.environ.get("DB_NAME")]
ADMIN = {"email": "aremasin@gmail.com", "password": "8643543188"}
CREATED_USERS, CREATED_POSTS, CREATED_STREAMS, CREATED_PAYOUTS = [], [], [], []
IMG = "https://images.unsplash.com/photo-1494790108377-be9c29b29330"


def _register(prefix):
    sfx = uuid.uuid4().hex[:6]
    r = requests.post(f"{API}/auth/register", json={"email": f"test_{prefix}_{sfx}@example.com", "password": "test1234", "name": f"TEST_{prefix}"})
    assert r.status_code == 200, r.text
    d = r.json()
    CREATED_USERS.append(d["user"]["user_id"])
    d["user"]["email"] = f"test_{prefix}_{sfx}@example.com"
    return {"user": d["user"], "id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _login(email, pw):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    d = r.json()
    return {"user": d["user"], "id": d["user"]["user_id"], "h": {"Authorization": f"Bearer {d['token']}"}}


@pytest.fixture(scope="module", autouse=True)
def cleanup():
    yield
    for pid in CREATED_POSTS:
        mdb.posts.delete_one({"post_id": pid})
        mdb.comments.delete_many({"post_id": pid})
    for sid in CREATED_STREAMS:
        mdb.streams.delete_one({"stream_id": sid})
        for c in ("stream_gifts", "stream_chat"):
            mdb[c].delete_many({"stream_id": sid})
    for pay in CREATED_PAYOUTS:
        mdb.payouts.delete_one({"payout_id": pay})
        mdb.admin_ledger.delete_one({"payout_id": pay})
    for uid in CREATED_USERS:
        mdb.subscriptions.delete_many({"$or": [{"subscriber_id": uid}, {"streamer_id": uid}]})
        mdb.follows.delete_many({"$or": [{"follower_id": uid}, {"following_id": uid}]})
        mdb.transactions.delete_many({"user_id": uid})
        mdb.files.delete_many({"owner_id": uid})
        mdb.moderation_events.delete_many({"user_id": uid})
        mdb.users.delete_one({"user_id": uid})


@pytest.fixture(scope="module")
def admin():
    return _login(ADMIN["email"], ADMIN["password"])


@pytest.fixture(scope="module")
def users():
    return _register("a8"), _register("b8")


class TestGhostAdmin:
    def test_admin_login_role(self, admin):
        me = requests.get(f"{API}/auth/me", headers=admin["h"]).json()
        assert me.get("role") == "admin"
        assert admin["user"].get("username") == "arelmasin"

    def test_hidden_from_profile_and_search(self, admin, users):
        a = users[0]
        assert requests.get(f"{API}/users/{admin['id']}", headers=a["h"]).status_code == 404
        r = requests.get(f"{API}/users", params={"q": "arelmasin"}, headers=a["h"]).json()
        assert all(u["user_id"] != admin["id"] for u in r)
        r = requests.get(f"{API}/users", headers=a["h"]).json()
        assert all(u["user_id"] != admin["id"] for u in r)
        # admin sees own profile
        assert requests.get(f"{API}/users/{admin['id']}", headers=admin["h"]).status_code == 200

    def test_admin_post_and_comment_hidden(self, admin, users):
        a = users[0]
        p = requests.post(f"{API}/posts", headers=admin["h"], json={"image": IMG, "caption": "TEST_ admin post"}).json()
        CREATED_POSTS.append(p["post_id"])
        feed = requests.get(f"{API}/feed", headers=a["h"]).json()
        assert all(x["post_id"] != p["post_id"] for x in feed)
        ap = requests.post(f"{API}/posts", headers=a["h"], json={"image": IMG, "caption": "TEST_ a post"}).json()
        CREATED_POSTS.append(ap["post_id"])
        c = requests.post(f"{API}/posts/{ap['post_id']}/comments", headers=admin["h"], json={"text": "TEST_ admin comment"})
        assert c.status_code == 200, c.text
        cs = requests.get(f"{API}/posts/{ap['post_id']}/comments", headers=a["h"]).json()
        assert all(x["text"] != "TEST_ admin comment" for x in cs)
        cs_admin = requests.get(f"{API}/posts/{ap['post_id']}/comments", headers=admin["h"]).json()
        assert any(x["text"] == "TEST_ admin comment" for x in cs_admin)
        # leak check: profile posts by id
        lp = requests.get(f"{API}/users/{admin['id']}/posts", headers=a["h"])
        print("LEAK /users/{admin}/posts ->", lp.status_code, len(lp.json()) if lp.status_code == 200 else lp.text)

    def test_non_admin_403(self, users):
        a = users[0]
        for m, path in (("get", "/admin/users"), ("get", "/admin/payouts"), ("post", f"/admin/users/{users[1]['id']}/ban"),
                        ("post", "/admin/streams/x/end"), ("post", "/admin/payouts/x/paid")):
            r = getattr(requests, m)(f"{API}{path}", headers=a["h"], json={})
            assert r.status_code == 403, (path, r.status_code)


class TestAdminActions:
    def test_ban_unban(self, admin):
        v = _register("ban8")
        lst = requests.get(f"{API}/admin/users", params={"q": v["user"]["email"]}, headers=admin["h"]).json()
        assert len(lst) == 1 and lst[0]["user_id"] == v["id"] and lst[0]["suspended"] is False
        assert requests.post(f"{API}/admin/users/{v['id']}/ban", headers=admin["h"], json={"reason": "TEST_"}).json()["banned"] is True
        assert requests.get(f"{API}/auth/me", headers=v["h"]).status_code in (401, 403)
        lr = requests.post(f"{API}/auth/login", json={"email": v["user"]["email"], "password": "test1234"})
        assert lr.status_code in (401, 403), lr.status_code
        lst = requests.get(f"{API}/admin/users", params={"q": v["user"]["email"]}, headers=admin["h"]).json()
        assert lst[0]["suspended"] is True
        assert requests.post(f"{API}/admin/users/{v['id']}/unban", headers=admin["h"]).json()["banned"] is False
        assert requests.post(f"{API}/auth/login", json={"email": v["user"]["email"], "password": "test1234"}).status_code == 200
        # frontend sends POST with no body -> must not 422
        r = requests.post(f"{API}/admin/users/{v['id']}/ban", headers=admin["h"])
        assert r.status_code == 200, r.text
        assert requests.post(f"{API}/admin/users/{v['id']}/unban", headers=admin["h"]).status_code == 200

    def test_end_stream(self, admin):
        v = _register("live8")
        s = requests.post(f"{API}/streams", headers=v["h"], json={"title": "TEST_ live8", "category": "IRL"}).json()
        CREATED_STREAMS.append(s["stream_id"])
        assert requests.post(f"{API}/admin/streams/{s['stream_id']}/end", headers=admin["h"]).status_code == 200
        assert requests.get(f"{API}/streams/{s['stream_id']}/live", headers=v["h"]).json()["is_live"] is False

    def test_admin_free_test_gift(self, admin, users):
        b = users[1]
        s = requests.post(f"{API}/streams", headers=b["h"], json={"title": "TEST_ gift8", "category": "IRL"}).json()
        CREATED_STREAMS.append(s["stream_id"])
        before = requests.get(f"{API}/wallet", headers=admin["h"]).json()
        bw = requests.get(f"{API}/wallet", headers=b["h"]).json()
        g = requests.get(f"{API}/gifts/catalog", headers=b["h"]).json()
        gid = (g[0] if isinstance(g, list) else g["gifts"][0])["id"]
        r = requests.post(f"{API}/streams/{s['stream_id']}/gift", headers=admin["h"], json={"gift_id": gid})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["coins"] == 0 and d["test"] is True and d["sender_name"] == "Test gift"
        assert requests.get(f"{API}/wallet", headers=admin["h"]).json().get("coins") == before.get("coins")
        assert requests.get(f"{API}/wallet", headers=b["h"]).json().get("diamonds_balance") == bw.get("diamonds_balance")
        live = requests.get(f"{API}/streams/{s['stream_id']}/live", headers=b["h"]).json()
        assert live["gift_total"] == 0 and live["top_gifters"] == []
        # admin chat name
        requests.post(f"{API}/streams/{s['stream_id']}/chat", headers=admin["h"], json={"text": "TEST_ hello from admin"})
        live = requests.get(f"{API}/streams/{s['stream_id']}/live", headers=b["h"]).json()
        assert any(c["name"] == "TapIn Team" for c in live["chat"])

    def test_payout_reject_refunds_and_fee(self, admin):
        v = _register("pay8")
        mdb.users.update_one({"user_id": v["id"]}, {"$set": {"coins": 50, "gifted_total": 0, "diamonds_balance": 12000, "diamonds_earned": 12000}})
        w0 = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()
        r = requests.post(f"{API}/wallet/payout", headers=v["h"], json={"diamonds": 10000, "destination": "$TESTcash"})
        assert r.status_code == 200, r.text
        pay = r.json(); CREATED_PAYOUTS.append(pay["payout_id"])
        assert pay["platform_fee_usd"] == 5.0
        w1 = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()
        assert round(w1["balance_usd"] - w0["balance_usd"], 2) == 5.0
        lst = requests.get(f"{API}/admin/payouts", headers=admin["h"]).json()
        assert any(p["payout_id"] == pay["payout_id"] and p["status"] == "pending" for p in lst)
        assert requests.post(f"{API}/admin/payouts/{pay['payout_id']}/rejected", headers=admin["h"]).json()["status"] == "rejected"
        assert requests.post(f"{API}/admin/payouts/{pay['payout_id']}/rejected", headers=admin["h"]).status_code == 404
        assert requests.post(f"{API}/admin/payouts/{pay['payout_id']}/bogus", headers=admin["h"]).status_code == 400
        assert requests.get(f"{API}/wallet", headers=v["h"]).json().get("diamonds_balance") == 12000
        w2 = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()
        assert round(w2["balance_usd"], 2) == round(w0["balance_usd"], 2)
        # second payout marked paid keeps fee
        r = requests.post(f"{API}/wallet/payout", headers=v["h"], json={"diamonds": 10000, "destination": "$TESTcash"}).json()
        CREATED_PAYOUTS.append(r["payout_id"])
        assert requests.post(f"{API}/admin/payouts/{r['payout_id']}/paid", headers=admin["h"]).json()["status"] == "paid"
        w3 = requests.get(f"{API}/admin/wallet", headers=admin["h"]).json()
        assert round(w3["balance_usd"] - w0["balance_usd"], 2) == 5.0
        # restore admin wallet to pre-test totals (test-only fee)
        mdb.admin_wallet.update_one({"_id": "platform"}, {"$inc": {"balance_usd": -5.0, "lifetime_usd": -5.0}})


class TestPostDelete:
    def test_owner_other_admin(self, admin, users):
        a, b = users
        p1 = requests.post(f"{API}/posts", headers=a["h"], json={"image": IMG, "caption": "TEST_ del1"}).json()
        p2 = requests.post(f"{API}/posts", headers=a["h"], json={"image": IMG, "caption": "TEST_ del2"}).json()
        CREATED_POSTS.extend([p1["post_id"], p2["post_id"]])
        assert requests.delete(f"{API}/posts/{p1['post_id']}", headers=b["h"]).status_code == 403
        assert requests.delete(f"{API}/posts/{p1['post_id']}", headers=a["h"]).json()["deleted"] is True
        assert requests.get(f"{API}/posts/{p1['post_id']}", headers=a["h"]).status_code == 404
        assert requests.delete(f"{API}/posts/{p2['post_id']}", headers=admin["h"]).json()["deleted"] is True
        assert requests.get(f"{API}/posts/{p2['post_id']}", headers=a["h"]).status_code == 404
        assert requests.delete(f"{API}/posts/nope", headers=a["h"]).status_code == 404


class TestSubscriptions:
    def test_setup_validation(self, users):
        b = users[1]
        assert requests.put(f"{API}/me/subscription", headers=b["h"], json={"enabled": True, "price_coins": 5}).status_code == 400
        assert requests.put(f"{API}/me/subscription", headers=b["h"], json={"enabled": True, "price_coins": 100001}).status_code == 400
        r = requests.put(f"{API}/me/subscription", headers=b["h"], json={"enabled": True, "price_coins": 50, "perks": "TEST_ badge"})
        assert r.status_code == 200 and r.json()["sub_enabled"] is True and r.json()["sub_price"] == 50

    def test_subscribe_flow(self, users):
        a, b = users
        mdb.users.update_one({"user_id": a["id"]}, {"$set": {"coins": 120}})
        bw = requests.get(f"{API}/wallet", headers=b["h"]).json().get("diamonds_balance", 0)
        r = requests.post(f"{API}/users/{b['id']}/subscribe", headers=a["h"])
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["balance"] == 70 and d["is_subscribed"] is True and d["subscribers"] == 1
        assert requests.get(f"{API}/wallet", headers=b["h"]).json().get("diamonds_balance") == bw + 50
        prof = requests.get(f"{API}/users/{b['id']}", headers=a["h"]).json()
        for k in ("sub_enabled", "sub_price", "subscribers", "is_subscribed", "sub_expires"):
            assert k in prof
        exp1 = prof["sub_expires"]
        r2 = requests.post(f"{API}/users/{b['id']}/subscribe", headers=a["h"]).json()
        assert r2["balance"] == 20 and r2["sub_expires"] > exp1 and r2["subscribers"] == 1
        assert requests.post(f"{API}/users/{b['id']}/subscribe", headers=a["h"]).status_code == 402
        assert requests.post(f"{API}/users/{a['id']}/subscribe", headers=a["h"]).status_code == 404
        assert requests.post(f"{API}/users/{a['id']}/subscribe", headers=b["h"]).status_code == 400

    def test_sub_chat_badge(self, users):
        a, b = users
        s = requests.post(f"{API}/streams", headers=b["h"], json={"title": "TEST_ sub8", "category": "IRL"}).json()
        CREATED_STREAMS.append(s["stream_id"])
        c = _register("c8")
        requests.post(f"{API}/streams/{s['stream_id']}/chat", headers=a["h"], json={"text": "TEST_ from sub"})
        requests.post(f"{API}/streams/{s['stream_id']}/chat", headers=c["h"], json={"text": "TEST_ from nonsub"})
        chat = requests.get(f"{API}/streams/{s['stream_id']}/live", headers=b["h"]).json()["chat"]
        m = {x["text"]: x["sub"] for x in chat}
        assert m["TEST_ from sub"] is True and m["TEST_ from nonsub"] is False


class TestRetestNits:
    def test_comment_paths_validated(self, users):
        a, b = users
        ap = requests.post(f"{API}/posts", headers=a["h"], json={"image": IMG, "caption": "TEST_ cpath"}).json()
        CREATED_POSTS.append(ap["post_id"])
        for body in ({"image": "randomstring"}, {"audio": "uploads/x.m4a", "audio_ms": 100}, {"image": IMG}):
            r = requests.post(f"{API}/posts/{ap['post_id']}/comments", headers=b["h"], json=body)
            assert r.status_code == 400, (body, r.status_code)
        up = requests.post(f"{API}/upload", headers=a["h"], files={"file": ("t.png", b"\x89PNG\r\n\x1a\n" + b"0" * 64, "image/png")})
        assert up.status_code == 200, up.text
        path = up.json()["path"]
        # someone else's path -> 400; own path -> 200
        assert requests.post(f"{API}/posts/{ap['post_id']}/comments", headers=b["h"], json={"image": path}).status_code == 400
        r = requests.post(f"{API}/posts/{ap['post_id']}/comments", headers=a["h"], json={"image": path})
        assert r.status_code == 200 and r.json()["image"] == path

    def test_share_og_absolute(self, users):
        a = users[0]
        ap = requests.post(f"{API}/posts", headers=a["h"], json={"image": IMG, "caption": "TEST_ share"}).json()
        CREATED_POSTS.append(ap["post_id"])
        html = requests.get(f"{API}/p/{ap['post_id']}").text
        assert f"og:image' content='https://" in html and f"/api/p/{ap['post_id']}/media" in html
        assert requests.get(f"{API}/p/{ap['post_id']}/media", allow_redirects=False).status_code in (200, 302, 307)
