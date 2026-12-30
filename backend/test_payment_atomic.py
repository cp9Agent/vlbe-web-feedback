"""Payment transaction callback unit tests plus an explicit isolated replica-set test."""
import asyncio
import copy
from datetime import datetime, timezone
import os
from types import SimpleNamespace
import unittest
from uuid import uuid4

from payment_atomic import (
    ReconciliationRequired, credit_in_transaction, reverse_in_transaction, run_transaction,
)

NOW = lambda: datetime.now(timezone.utc)


class TestCollection:
    def __init__(self, row):
        self.row = copy.deepcopy(row)
    async def find_one(self, query, projection, *, session):
        assert session is not None
        return copy.deepcopy(self.row)
    async def update_one(self, query, update, *, session):
        assert session is not None
        for key, value in update.get("$inc", {}).items():
            self.row[key] = self.row.get(key, 0) + value
        self.row.update(update.get("$set", {}))
        for key in update.get("$unset", {}):
            self.row.pop(key, None)
        return SimpleNamespace(matched_count=1, modified_count=1)


class CallbackTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.session = object()
        self.order = {"order_id":"test-order","user_id":"test-user","coins":100,"usd":1,"credited":False,"status":"pending"}
        self.db = SimpleNamespace(orders=TestCollection(self.order), users=TestCollection({"user_id":"test-user","coins":20,"coins_owed":30}))
        self.entries=[]
    async def wallet(self, uid, *, session):
        self.assertIs(session,self.session)
        return copy.deepcopy(self.db.users.row)
    async def ledger(self, uid, typ, amount, ref, extra, *, session):
        self.assertIs(session,self.session)
        self.entries.append((typ,amount))
    async def credit(self, request=None, metadata=None):
        return await credit_in_transaction(self.db,self.session,request or self.order,metadata or {},self.wallet,self.ledger,NOW)
    async def reverse(self, request=None):
        return await reverse_in_transaction(self.db,self.session,request or self.order,"refund",self.ledger,NOW)
    async def test_credit_uses_authoritative_amount_and_settles_debt_once(self):
        self.assertIsNotNone(await self.credit({**self.order,"coins":999999},{"status":"wrong","payment_intent":"test"}))
        self.assertEqual(self.db.users.row["coins"],90)
        self.assertEqual(self.db.users.row["coins_owed"],0)
        self.assertEqual(self.entries,[("owed_settled",-30),("purchase",100)])
        self.assertEqual(self.db.orders.row["status"],"paid")
        self.assertIsNone(await self.credit())
        self.assertEqual(self.db.users.row["coins"],90)
    async def test_ambiguous_legacy_claim_is_not_recredited(self):
        self.db.orders.row["crediting"]=True
        with self.assertRaises(ReconciliationRequired): await self.credit()
        self.assertEqual(self.entries,[])
        self.assertEqual(self.db.users.row["coins"],20)
    async def test_mismatched_identity_rejected(self):
        with self.assertRaises(ReconciliationRequired): await self.credit({**self.order,"user_id":"another"})
        self.assertEqual(self.entries,[])
    async def test_reversal_never_makes_balance_negative_and_is_idempotent(self):
        await self.credit()
        self.db.users.row["coins"]=25  # a prior legitimate spend (fixture only)
        self.assertIsNotNone(await self.reverse())
        self.assertEqual(self.db.users.row["coins"],0)
        self.assertEqual(self.db.users.row["coins_owed"],75)
        self.assertEqual(self.entries[-1],("purchase_reversed",-25))
        self.assertIsNone(await self.reverse())
        self.assertEqual(self.db.users.row["coins_owed"],75)


@unittest.skipUnless(os.environ.get("VIBE_TEST_MONGO_URL") and os.environ.get("VIBE_CONFIRM_ISOLATED_TEST_DB") == "1",
                     "requires explicitly authorized isolated MongoDB replica set")
class RealMongoTransactions(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        from motor.motor_asyncio import AsyncIOMotorClient
        self.client=AsyncIOMotorClient(os.environ["VIBE_TEST_MONGO_URL"],serverSelectionTimeoutMS=5000)
        # Unique synthetic database; never operate on any configured application database.
        self.name="vibe_audit_test_"+uuid4().hex
        self.db=self.client[self.name]
        hello=await self.client.admin.command("hello")
        if not (hello.get("setName") or hello.get("msg")=="isdbgrid"):
            self.client.close()
            self.skipTest("isolated MongoDB does not support transactions")
        await self.db.orders.create_index("order_id",unique=True)
        await self.db.users.create_index("user_id",unique=True)
        await self.db.create_collection("transactions")
        self.order={"order_id":"fixture-order","user_id":"fixture-user","coins":100,"usd":1,"status":"pending","credited":False}
        await self.db.orders.insert_one(self.order.copy())
        await self.db.users.insert_one({"user_id":"fixture-user","coins":5,"coins_owed":0})
    async def asyncTearDown(self):
        if hasattr(self,"name"):
            await self.client.drop_database(self.name)
            self.client.close()
    async def wallet(self, uid, *, session):
        return await self.db.users.find_one({"user_id":uid},session=session)
    async def ledger(self, uid, typ, amount, ref, extra, *, session):
        await self.db.transactions.insert_one({"user_id":uid,"type":typ,"amount":amount,"ref":ref},session=session)
    async def test_concurrent_duplicate_and_failure_rollback_real_database(self):
        async def fail_after_wallet(*args,**kwargs):
            raise RuntimeError("injected ledger failure")
        with self.assertRaises(RuntimeError):
            await run_transaction(self.db,lambda sess:credit_in_transaction(self.db,sess,self.order,{},self.wallet,fail_after_wallet,NOW))
        self.assertEqual((await self.db.users.find_one({"user_id":"fixture-user"}))["coins"],5)
        self.assertFalse((await self.db.orders.find_one({"order_id":"fixture-order"}))["credited"])
        async def credit():
            return await run_transaction(self.db,lambda sess:credit_in_transaction(self.db,sess,self.order,{},self.wallet,self.ledger,NOW))
        results=await asyncio.gather(*(credit() for _ in range(8)))
        self.assertEqual(sum(r is not None for r in results),1)
        self.assertEqual((await self.db.users.find_one({"user_id":"fixture-user"}))["coins"],105)
        self.assertEqual(await self.db.transactions.count_documents({"type":"purchase"}),1)
        async def reverse():
            return await run_transaction(self.db,lambda sess:reverse_in_transaction(self.db,sess,self.order,"refund",self.ledger,NOW))
        reversed_=await asyncio.gather(*(reverse() for _ in range(8)))
        self.assertEqual(sum(r is not None for r in reversed_),1)
        self.assertEqual((await self.db.users.find_one({"user_id":"fixture-user"}))["coins"],5)
        self.assertEqual(await self.db.transactions.count_documents({"type":"purchase_reversed"}),1)


if __name__=="__main__":unittest.main()
