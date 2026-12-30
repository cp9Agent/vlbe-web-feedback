"""Transaction-backed purchase/refund primitives for a verified replica-set deployment.

No external requests, messages or emails run inside the transaction callback.
The driver can safely retry the whole callback on a transient transaction error.
Legacy in-flight claims are not guessed at or changed; reconciliation is required.
"""
from __future__ import annotations


class ReconciliationRequired(RuntimeError):
    """An existing or ambiguous financial state needs operator reconciliation."""


async def credit_in_transaction(db, session, request, metadata, ensure_wallet, ledger, now):
    order = await db.orders.find_one({"order_id": request["order_id"]}, {"_id": 0}, session=session)
    if not order or order.get("user_id") != request.get("user_id"):
        raise ReconciliationRequired("Purchase identity does not match persisted order")
    if order.get("credited"):
        return None
    if order.get("crediting") or order.get("refunding") or order.get("refunded"):
        raise ReconciliationRequired("Purchase has an unresolved prior financial state")
    coins = order["coins"]
    if not isinstance(coins, int) or isinstance(coins, bool) or coins <= 0:
        raise ReconciliationRequired("Invalid persisted coin amount")
    user = await ensure_wallet(order["user_id"], session=session)
    if user is None:
        raise ReconciliationRequired("Purchase account unavailable")
    owed = max(0, int(user.get("coins_owed") or 0))
    settled = min(owed, coins)
    increments = {"coins": coins - settled}
    if settled:
        increments["coins_owed"] = -settled
    result = await db.users.update_one({"user_id": order["user_id"]}, {"$inc": increments}, session=session)
    if result.matched_count != 1:
        raise ReconciliationRequired("Purchase account unavailable")
    if settled:
        await ledger(order["user_id"], "owed_settled", -settled, order["order_id"], {}, session=session)
    await ledger(order["user_id"], "purchase", coins, order["order_id"], {"usd": order["usd"]}, session=session)
    # Provider-controlled optional metadata cannot overwrite identity, amount or state.
    extras = {k: metadata[k] for k in ("payment_intent", "amount_total_cents", "tax_cents") if k in metadata}
    updated = await db.orders.update_one({"order_id": order["order_id"], "credited": False},
        {"$set": {"credited": True, "status": "paid", "paid_at": now(), **extras}, "$unset": {"crediting": ""}}, session=session)
    if updated.modified_count != 1:
        raise ReconciliationRequired("Purchase state changed")
    return {**order, **extras}


async def reverse_in_transaction(db, session, request, reason, ledger, now):
    order = await db.orders.find_one({"order_id": request["order_id"]}, {"_id": 0}, session=session)
    if not order or order.get("user_id") != request.get("user_id"):
        raise ReconciliationRequired("Refund identity does not match persisted order")
    if order.get("refunded"):
        return None
    if not order.get("credited") or order.get("refunding") or order.get("crediting"):
        raise ReconciliationRequired("Refund requires purchase reconciliation first")
    coins = order["coins"]
    if not isinstance(coins, int) or isinstance(coins, bool) or coins <= 0:
        raise ReconciliationRequired("Invalid persisted coin amount")
    user = await db.users.find_one({"user_id": order["user_id"]}, {"_id": 0, "coins": 1}, session=session)
    if not user:
        raise ReconciliationRequired("Refund account unavailable")
    available = max(0, int(user.get("coins") or 0))
    taken = min(available, coins)
    debt = coins - taken
    increments = {}
    if taken:
        increments["coins"] = -taken
    if debt:
        increments["coins_owed"] = debt
    if increments:
        result = await db.users.update_one({"user_id": order["user_id"]}, {"$inc": increments}, session=session)
        if result.matched_count != 1:
            raise ReconciliationRequired("Refund account unavailable")
    await ledger(order["user_id"], "purchase_reversed", -taken, order["order_id"],
                 {"usd": order["usd"], "reason": reason, "owed": debt, "coins": coins}, session=session)
    updated = await db.orders.update_one({"order_id": order["order_id"], "credited": True, "refunded": {"$ne": True}},
        {"$set": {"refunded": True, "status": "refunded", "refunded_at": now(), "refund_reason": reason},
         "$unset": {"refunding": ""}}, session=session)
    if updated.modified_count != 1:
        raise ReconciliationRequired("Refund state changed")
    return order


async def run_transaction(db, callback):
    # Imports deferred so offline safety tests can run without a Mongo driver.
    from pymongo.read_concern import ReadConcern
    from pymongo.write_concern import WriteConcern
    async with await db.client.start_session() as session:
        return await session.with_transaction(callback, read_concern=ReadConcern("snapshot"),
                                              write_concern=WriteConcern("majority"))
