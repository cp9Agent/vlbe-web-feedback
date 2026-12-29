# Audit regression suite (money, webhooks, gifts, admin authorization).
# Runs against a disposable local backend + MongoDB only; refuses remote URLs unless AUDIT_ALLOW_REMOTE=1.
import concurrent.futures
import hashlib
import hmac
import json
import os
import threading
import time
import uuid
from datetime import datetime, timezone

import pytest
import requests
from pymongo import MongoClient

BASE_URL = (os.environ.get("EXPO_PUBLIC_BACKEND_URL") or "").rstrip("/")
MONGO_URL = os.environ.get("MONGO_URL") or ""
DB_NAME = os.environ.get("DB_NAME") or ""
LOCAL = any(h in BASE_URL for h in ("127.0.0.1", "localhost")) and any(h in MONGO_URL for h in ("127.0.0.1", "localhost"))
if not BASE_URL or not MONGO_URL or not DB_NAME or (not LOCAL and os.environ.get("AUDIT_ALLOW_REMOTE") != "1"):
    pytest.skip("audit money/security tests need a disposable local backend + MongoDB", allow_module_level=True)

API = f"{BASE_URL}/api"
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
WH_SECRET = os.environ.get("STRIPE_WEBHOOK_SECRET", "")

_created = {"users": [], "orders": [], "events": [], "streams": []}


@pytest.fixture(scope="module")
def db():
    c = MongoClient(MONGO_URL)
    yield c[DB_NAME]
    c.close()


@pytest.fixture(scope="module", autouse=True)
def cleanup(db):
    yield
    for oid in _created["orders"]:
        db.orders.delete_one({"order_id": oid})
        db.transactions.delete_many({"ref": oid})
    for eid in _created["events"]:
        db.stripe_events.delete_one({"event_id": eid})
    for sid in _created["streams"]:
        db.streams.delete_many({"stream_id": sid})
        db.stream_gifts.delete_many({"stream_id": sid})
        db.stream_chat.delete_many({"stream_id": sid})
    for uid in _created["users"]:
        db.users.delete_one({"user_id": uid})
        db.transactions.delete_many({"user_id": uid})
        db.orders.delete_many({"user_id": uid})
        db.payouts.delete_many({"user_id": uid})
        db.payout_locks.delete_many({"user_id": uid})
        db.gift_claims.delete_many({"sender_id": uid})
        db.coin_claims.delete_many({"user_id": uid})
        db.messages.delete_many({"$or": [{"sender_id": uid}, {"recipient_id": uid}]})


def _register(prefix):
    email = f"audit_{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = requests.post(f"{API}/auth/register", json={"email": email, "password": "AuditUser123!", "name": f"AUDIT {prefix}", "birthdate": "1990-01-01"}, timeout=20)
    assert r.status_code == 200, r.text
    d = r.json()
    _created["users"].append(d["user"]["user_id"])
    return {"uid": d["user"]["user_id"], "email": email, "token": d["token"], "h": {"Authorization": f"Bearer {d['token']}"}}


def _admin_h():
    assert ADMIN_EMAIL and ADMIN_PASSWORD, "ADMIN_EMAIL / ADMIN_PASSWORD must be set for audit tests"
    r = requests.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD}, timeout=20)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


def _stripe_post(ev):
    assert WH_SECRET, "STRIPE_WEBHOOK_SECRET must be set for Stripe webhook tests"
    raw = json.dumps(ev, separators=(",", ":")).encode()
    ts = int(time.time())
    sig = hmac.new(WH_SECRET.encode(), str(ts).encode() + b"." + raw, hashlib.sha256).hexdigest()
    return requests.post(f"{API}/webhooks/stripe", data=raw, timeout=20,
                         headers={"Content-Type": "application/json", "Stripe-Signature": f"t={ts},v1={sig}"})


def _stripe_event(ev_type, obj):
    eid = f"evt_audit_{uuid.uuid4().hex[:12]}"
    _created["events"].append(eid)
    return {"id": eid, "type": ev_type, "data": {"object": obj}}


def _order(db, uid, coins=100, usd=0.99, **extra):
    oid = f"ord_audit_{uuid.uuid4().hex[:10]}"
    _created["orders"].append(oid)
    doc = {"order_id": oid, "user_id": uid, "pack_id": "coins_100", "coins": coins, "usd": usd, "status": "pending",
           "credited": False, "provider": "stripe", "created_at": datetime.now(timezone.utc), **extra}
    db.orders.insert_one(doc)
    return doc


def test_stripe_webhook_transient_failure_is_retried_and_credited_once(db):
    u = _register("stripefail")
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"coins": "corrupt"}})
    o = _order(db, u["uid"], stripe_session_id=f"cs_{uuid.uuid4().hex[:10]}")
    ev = _stripe_event("checkout.session.completed", {
        "id": o["stripe_session_id"], "client_reference_id": o["order_id"], "payment_status": "paid",
        "amount_subtotal": 99, "amount_total": 109, "payment_intent": "pi_" + o["order_id"],
        "total_details": {"amount_tax": 10}})
    r1 = _stripe_post(ev)
    assert r1.status_code == 500
    assert db.stripe_events.find_one({"event_id": ev["id"]}) is None
    assert (db.orders.find_one({"order_id": o["order_id"]}) or {}).get("credited") is False
    # Fix the transient data problem: the same Stripe event must now be processed and credit exactly once.
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"coins": 0}})
    r2 = _stripe_post(ev)
    assert r2.status_code == 200, r2.text
    assert r2.json() == {"ok": True}
    order = db.orders.find_one({"order_id": o["order_id"]})
    assert order["credited"] is True and order["status"] == "paid"
    assert order["tax_cents"] == 10 and order["amount_total_cents"] == 109
    assert order["payment_intent"] == "pi_" + o["order_id"]
    assert db.users.find_one({"user_id": u["uid"]})["coins"] == 100
    r3 = _stripe_post(ev)
    assert r3.status_code == 200 and r3.json().get("duplicate") is True
    assert db.users.find_one({"user_id": u["uid"]})["coins"] == 100
    assert db.stripe_events.count_documents({"event_id": ev["id"]}) == 1


def test_stripe_refund_partial_duplicate_and_shortfall(db):
    u = _register("refund")
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"coins": 30, "coins_owed": 0}})
    o = _order(db, u["uid"], coins=100, usd=0.99, status="paid", credited=True, payment_intent="pi_" + uuid.uuid4().hex[:10])
    ev = _stripe_event("charge.refunded", {"payment_intent": o["payment_intent"], "amount_refunded": 99})
    r = _stripe_post(ev)
    assert r.status_code == 200, r.text
    user = db.users.find_one({"user_id": u["uid"]})
    order = db.orders.find_one({"order_id": o["order_id"]})
    assert user["coins"] == 0 and user["coins_owed"] == 70
    assert order["refunded"] is True and order["status"] == "refunded"
    tx = db.transactions.find_one({"user_id": u["uid"], "ref": o["order_id"], "type": "purchase_reversed"})
    assert tx["amount"] == -30 and tx["owed"] == 70
    # Duplicate refund event (new event id pointing at the same payment) must not reverse twice.
    r2 = _stripe_post(_stripe_event("charge.refunded", {"payment_intent": o["payment_intent"], "amount_refunded": 99}))
    assert r2.status_code == 200
    user = db.users.find_one({"user_id": u["uid"]})
    assert user["coins"] == 0 and user["coins_owed"] == 70

    # Partial refund below the full order amount leaves coins untouched.
    u2 = _register("partial")
    db.users.update_one({"user_id": u2["uid"]}, {"$set": {"coins": 100, "coins_owed": 0}})
    o2 = _order(db, u2["uid"], coins=100, usd=0.99, status="paid", credited=True, payment_intent="pi_" + uuid.uuid4().hex[:10])
    assert _stripe_post(_stripe_event("charge.refunded", {"payment_intent": o2["payment_intent"], "amount_refunded": 50})).status_code == 200
    assert db.orders.find_one({"order_id": o2["order_id"]}).get("refunded") is not True
    assert db.users.find_one({"user_id": u2["uid"]})["coins"] == 100


def test_refund_under_concurrent_spend_never_goes_negative(db):
    u = _register("spend")
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"coins": 100, "coins_owed": 0}})
    o = _order(db, u["uid"], coins=100, usd=0.99, status="paid", credited=True, payment_intent="pi_" + uuid.uuid4().hex[:10])

    def spend():
        r = db.users.update_one({"user_id": u["uid"], "coins": {"$gte": 10}}, {"$inc": {"coins": -10}})
        return 10 if r.modified_count else 0

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        futs = [ex.submit(spend) for _ in range(10)]
        time.sleep(0.001)
        wr = _stripe_post(_stripe_event("charge.refunded", {"payment_intent": o["payment_intent"], "amount_refunded": 99}))
        spent = sum(f.result() for f in futs)
    assert wr.status_code == 200, wr.text
    user = db.users.find_one({"user_id": u["uid"]})
    tx = db.transactions.find_one({"user_id": u["uid"], "ref": o["order_id"], "type": "purchase_reversed"})
    take, owed = -tx["amount"], tx["owed"]
    assert user["coins"] >= 0
    assert take + owed == 100
    assert user["coins"] == max(0, 100 - spent - take)
    assert user["coins_owed"] == owed
    assert db.orders.find_one({"order_id": o["order_id"]})["refunded"] is True


def test_admin_coin_claim_approve_reject_race_has_one_winner(db):
    admin = _admin_h()
    u = _register("claim")
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"coins": 0}})
    approved = 0
    pack_coins = 0
    for _ in range(10):
        txn = f"auditclaim_{uuid.uuid4().hex[:10]}"
        db.coin_claims.insert_one({"txn": txn, "user_id": u["uid"], "product_id": "coins_550", "purchase_date": "2026-12-28",
                                   "status": "open", "created_at": datetime.now(timezone.utc)})
        bar = threading.Barrier(2)

        def act(action):
            bar.wait()
            r = requests.post(f"{API}/admin/coin-claims/{txn}/{action}", headers=admin, timeout=20)
            return action, r.status_code

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
            out = [f.result() for f in (ex.submit(act, "approve"), ex.submit(act, "reject"))]
        codes = sorted(c for _, c in out)
        assert codes == [200, 404], out
        claim = db.coin_claims.find_one({"txn": txn})
        order = db.orders.find_one({"order_id": f"rc_{txn}"})
        if claim["status"] == "approved":
            approved += 1
            pack_coins = order["coins"]
            assert order and order["credited"] is True
        else:
            assert claim["status"] == "rejected" and order is None
    assert db.users.find_one({"user_id": u["uid"]})["coins"] == approved * pack_coins


def test_payout_concurrent_requests_create_single_pending_payout(db):
    admin = _admin_h()
    u = _register("payout")
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"diamonds_balance": 200000, "coins": 0}})

    def pay(_):
        r = requests.post(f"{API}/wallet/payout", headers=u["h"],
                          json={"diamonds": 10000, "destination": "cashapp $auditrace", "method": "manual"}, timeout=20)
        return r.status_code

    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as ex:
        statuses = list(ex.map(pay, range(20)))
    assert statuses.count(200) == 1 and statuses.count(409) == 19, statuses
    payouts = list(db.payouts.find({"user_id": u["uid"]}))
    assert len(payouts) == 1 and payouts[0]["status"] == "pending"
    assert db.users.find_one({"user_id": u["uid"]})["diamonds_balance"] == 190000
    assert db.payout_locks.find_one({"user_id": u["uid"]}) is None
    pid = payouts[0]["payout_id"]
    r = requests.post(f"{API}/admin/payouts/{pid}/rejected", headers=admin, timeout=20)
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert db.users.find_one({"user_id": u["uid"]})["diamonds_balance"] == 200000
    assert requests.post(f"{API}/admin/payouts/{pid}/rejected", headers=admin, timeout=20).status_code == 404
    assert db.transactions.find_one({"user_id": u["uid"], "type": "payout_refund", "ref": pid})


def test_wallet_restore_counts_credit_once_and_claims_are_unique(db):
    u = _register("restore")
    db.users.update_one({"user_id": u["uid"]}, {"$set": {"coins": 0}})
    txn = f"restoretxn_{uuid.uuid4().hex[:10]}"
    oid = f"rc_{txn}"
    _created["orders"].append(oid)
    db.orders.insert_one({"order_id": oid, "user_id": u["uid"], "pack_id": "coins_550", "coins": 550, "usd": 4.99,
                          "status": "pending", "credited": False, "provider": "app store", "created_at": datetime.now(timezone.utc)})
    bar = threading.Barrier(2)

    def restore():
        bar.wait()
        return requests.post(f"{API}/wallet/restore", headers=u["h"],
                             json={"transactions": [{"transaction_id": txn, "product_id": "coins_550"}]}, timeout=20)

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        rs = list(ex.map(lambda _: restore(), range(2)))
    assert all(r.status_code == 200 for r in rs), [r.text for r in rs]
    assert sum(r.json().get("credited", 0) for r in rs) == 1
    assert db.users.find_one({"user_id": u["uid"]})["coins"] == 550
    assert db.orders.find_one({"order_id": oid})["credited"] is True
    idx = [(dict(i["key"]), i.get("unique", False)) for i in db.coin_claims.list_indexes()]
    assert any(keys.get("txn") == 1 and unique for keys, unique in idx)
    # a new unmatched purchase opens exactly one open claim, even when restored twice at once
    txn2 = f"unmatched_{uuid.uuid4().hex[:10]}"
    bar2 = threading.Barrier(2)

    def open_claim():
        bar2.wait()
        return requests.post(f"{API}/wallet/restore", headers=u["h"],
                             json={"transactions": [{"transaction_id": txn2, "product_id": "coins_550"}]}, timeout=20)

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:
        out = list(ex.map(lambda _: open_claim(), range(2)))
    assert all(r.status_code == 200 for r in out), [r.text for r in out]
    assert db.coin_claims.count_documents({"txn": txn2}) == 1


def test_admin_authorization_and_order_isolation(db):
    a = _register("authzA")
    b = _register("authzB")
    admin = _admin_h()
    for path in ("/admin/users", "/admin/payouts", "/admin/wallet", "/admin/gift-studio", "/admin/coin-claims",
                 "/admin/reports", "/admin/support", "/admin/perf/overview", "/admin/owner-earnings"):
        assert requests.get(f"{API}{path}", headers=a["h"], timeout=20).status_code in (403, 404), path
    assert requests.post(f"{API}/admin/orders/ord_x/refund", headers=a["h"], json={"reason": "requested_by_customer"}, timeout=20).status_code == 403
    assert requests.get(f"{API}/admin/users", headers=admin, timeout=20).status_code == 200
    o = _order(db, a["uid"], status="paid", credited=True)
    assert requests.get(f"{API}/payments/status/{o['order_id']}", headers=b["h"], timeout=20).status_code == 404
    assert requests.get(f"{API}/payments/status/{o['order_id']}", headers=a["h"], timeout=20).status_code == 200


def test_gift_idempotency_and_insufficient_coins(db):
    host = _register("gifthost")
    sender = _register("giftsender")
    poor = _register("giftpoor")
    r = requests.post(f"{API}/streams", headers=host["h"], json={"title": "AUDIT gift test", "category": "Just Chatting"}, timeout=20)
    assert r.status_code == 200, r.text
    sid = r.json()["stream_id"]
    _created["streams"].append(sid)
    try:
        gifts = requests.get(f"{API}/gifts/catalog", headers=sender["h"], timeout=20).json()["gifts"]
        g = sorted(gifts, key=lambda x: x["coins"])[0]
        db.users.update_one({"user_id": sender["uid"]}, {"$set": {"coins": g["coins"] * 2 + 10}})
        db.users.update_one({"user_id": poor["uid"]}, {"$set": {"coins": 0}})
        before_host = db.users.find_one({"user_id": host["uid"]})
        eid = f"giftevt_{uuid.uuid4().hex[:10]}"
        payload = {"gift_id": g["id"], "event_id": eid}
        r1 = requests.post(f"{API}/streams/{sid}/gift", headers=sender["h"], json=payload, timeout=20)
        r2 = requests.post(f"{API}/streams/{sid}/gift", headers=sender["h"], json=payload, timeout=20)
        assert r1.status_code == 200 and r2.status_code == 200, (r1.text, r2.text)
        assert r2.json().get("duplicate") is True
        assert db.users.find_one({"user_id": sender["uid"]})["coins"] == g["coins"] + 10
        after_host = db.users.find_one({"user_id": host["uid"]})
        assert after_host.get("diamonds_balance", 0) - before_host.get("diamonds_balance", 0) == g["coins"]
        assert db.stream_gifts.count_documents({"stream_id": sid, "client_event_id": eid}) == 1
        poor_r = requests.post(f"{API}/streams/{sid}/gift", headers=poor["h"], json={"gift_id": g["id"], "event_id": "poor_" + uuid.uuid4().hex[:8]}, timeout=20)
        assert poor_r.status_code == 402
    finally:
        requests.post(f"{API}/streams/{sid}/end", headers=host["h"], timeout=20)
