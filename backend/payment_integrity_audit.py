"""Read-only, bounded reconciliation of orders and their ledger entries.

Run against an authorized isolated database or restored backup, not live data by
default. Outputs aggregate counts only; it never repairs balances, retries
payments, calls provider APIs or exposes account identifiers.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
from datetime import datetime, timedelta, timezone

MAX_ORDERS = 1000


async def reconcile_recent_orders(db, *, limit=MAX_ORDERS, now=None):
    if not 1 <= limit <= MAX_ORDERS:
        raise ValueError("limit must be between 1 and 1000")
    now = now or datetime.now(timezone.utc)
    cutoff = now - timedelta(minutes=15)
    orders = await db.orders.find({}, {
        "_id": 0, "order_id": 1, "user_id": 1, "coins": 1, "status": 1,
        "credited": 1, "refunded": 1, "crediting": 1, "refunding": 1, "created_at": 1,
    }).sort("_id", -1).limit(limit).to_list(limit)
    report = dict(orders_examined=len(orders), possible_credit_in_progress=0,
                  possible_refund_in_progress=0, pending_older_than_15m=0,
                  credited_missing_purchase_ledger=0, duplicate_purchase_ledger=0,
                  purchase_ledger_amount_mismatch=0, refunded_missing_reversal_ledger=0,
                  paid_not_credited=0, credited_status_mismatch=0)
    for order in orders:
        created = order.get("created_at")
        if created is not None and created.tzinfo is None:
            created = created.replace(tzinfo=timezone.utc)
        old = created is not None and created < cutoff
        report["possible_credit_in_progress"] += int(bool(order.get("crediting") and old))
        report["possible_refund_in_progress"] += int(bool(order.get("refunding") and old))
        report["pending_older_than_15m"] += int(bool(order.get("status") == "pending" and old))
        report["paid_not_credited"] += int(bool(order.get("status") == "paid" and not order.get("credited")))
        if not order.get("credited"):
            continue
        report["credited_status_mismatch"] += int(order.get("status") not in ("paid", "refunded"))
        # Existing transactions.user_created index supports the user prefix.
        q = {"user_id": order["user_id"], "ref": order["order_id"], "type": "purchase"}
        entries = await db.transactions.find(q, {"_id": 0, "amount": 1}).limit(2).to_list(2)
        if not entries:
            report["credited_missing_purchase_ledger"] += 1
        elif len(entries) > 1:
            report["duplicate_purchase_ledger"] += 1
        elif entries[0].get("amount") != order.get("coins"):
            report["purchase_ledger_amount_mismatch"] += 1
        if order.get("refunded"):
            reversal = await db.transactions.find_one({**q, "type": "purchase_reversed"}, {"_id": 1})
            report["refunded_missing_reversal_ledger"] += int(reversal is None)
    return report


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit", type=int, default=200)
    parser.add_argument("--confirm-isolated-db", action="store_true", required=True)
    args = parser.parse_args()
    from motor.motor_asyncio import AsyncIOMotorClient
    # Explicit isolated connection only; deliberately never inherit production MONGO_URL/DB_NAME.
    uri, name = os.environ["VIBE_AUDIT_MONGO_URL"], os.environ["VIBE_AUDIT_DB_NAME"]
    client = AsyncIOMotorClient(uri, maxPoolSize=2, serverSelectionTimeoutMS=5000)
    try:
        print(json.dumps(await reconcile_recent_orders(client[name], limit=args.limit), indent=2))
    finally:
        client.close()


if __name__ == "__main__":
    asyncio.run(main())
