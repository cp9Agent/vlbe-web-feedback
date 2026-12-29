# In-process regression: paid Stripe status polling must not call dict.get() on a StripeObject (stripe-python 12+).
# Uses only a disposable local MongoDB; skips on non-local DB or when backend dependencies are unavailable.
import asyncio
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

import pytest
from pymongo import MongoClient

MONGO_URL = os.environ.get("MONGO_URL") or ""
DB_NAME = os.environ.get("DB_NAME") or ""
if not (any(h in MONGO_URL for h in ("127.0.0.1", "localhost")) and DB_NAME):
    pytest.skip("stripe status unit test needs a disposable local MongoDB", allow_module_level=True)

os.environ.setdefault("JWT_SECRET", "audit_test_secret_0123456789abcdef")
os.environ["STRIPE_API_KEY"] = "sk_test_fakeaudit"


def test_paid_stripe_status_poll_credits_and_records_tax(monkeypatch):
    backend = str(Path(__file__).resolve().parents[1])
    if backend not in sys.path:
        sys.path.insert(0, backend)
    try:
        import stripe
        import server
    except Exception as e:
        pytest.skip(f"backend import unavailable for unit test: {type(e).__name__}: {e}")

    c = MongoClient(MONGO_URL)
    db = c[DB_NAME]
    uid, oid = f"user_unit_{uuid.uuid4().hex[:8]}", f"ord_unit_{uuid.uuid4().hex[:8]}"
    db.users.insert_one({"user_id": uid, "email": f"{uid}@example.com", "name": "Unit", "coins": 0, "created_at": datetime.now(timezone.utc)})
    db.orders.insert_one({"order_id": oid, "user_id": uid, "pack_id": "coins_100", "coins": 100, "usd": 0.99, "status": "pending",
                          "credited": False, "provider": "stripe", "stripe_session_id": f"cs_{oid}", "created_at": datetime.now(timezone.utc)})
    session_obj = stripe.StripeObject.construct_from({
        "id": f"cs_{oid}", "payment_status": "paid", "amount_subtotal": 99, "amount_total": 109,
        "payment_intent": f"pi_{oid}", "status": "open", "total_details": {"amount_tax": 10}}, None)
    monkeypatch.setattr(stripe.checkout.Session, "retrieve", lambda *a, **k: session_obj)
    async def run():
        first = await server.payment_status(oid, user={"user_id": uid})
        second = await server.payment_status(oid, user={"user_id": uid})  # idempotent poll must not add coins again
        return first, second

    try:
        res, res2 = asyncio.run(run())
        order = db.orders.find_one({"order_id": oid})
        user = db.users.find_one({"user_id": uid})
        assert res["status"] == "paid" and res["balance"] == 100
        assert order["credited"] is True and order["status"] == "paid"
        assert order["tax_cents"] == 10 and order["amount_total_cents"] == 109
        assert order["payment_intent"] == f"pi_{oid}"
        assert user["coins"] == 100
        assert res2["balance"] == 100
    finally:
        db.orders.delete_one({"order_id": oid})
        db.transactions.delete_many({"ref": oid})
        db.users.delete_one({"user_id": uid})
        c.close()
