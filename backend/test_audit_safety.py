"""Isolated regression tests. No production services, accounts or payment providers."""
import ast
import asyncio
import hmac
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
import unittest

from fastapi import HTTPException

from audit_safety import (
    UploadTooLarge, SlidingWindowLimiter, SustainedAlerts, read_upload_limited,
    verified_apple_email, wallet_admin_allowed,
)
from payment_integrity_audit import reconcile_recent_orders

SOURCE = Path(__file__).with_name("server.py").read_text()


def server_functions(names, **globals_):
    """Compile exact endpoint bodies without importing/connecting to production dependencies."""
    tree = ast.parse(SOURCE)
    nodes = [node for node in tree.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name in names]
    assert len(nodes) == len(names)
    for node in nodes:
        node.decorator_list = []
    scope = {"HTTPException": HTTPException, "Depends": lambda _: None,
             "current_user": None, "adult_user": None, "Header": lambda: None,
             "wallet_admin_allowed": wallet_admin_allowed, "verified_apple_email": verified_apple_email,
             "OWNER_EMAIL": "owner@example.test", "os": os, "hmac": hmac, "logger": logging.getLogger("audit-test"), **globals_}
    module = ast.Module(body=[ast.parse("from __future__ import annotations").body[0], *nodes], type_ignores=[])
    exec(compile(ast.fix_missing_locations(module), "server.py", "exec"), scope)
    return scope


class Upload:
    def __init__(self, length, max_chunk=None):
        self.remaining, self.consumed, self.max_chunk = length, 0, max_chunk
    async def read(self, n=-1):
        n = self.remaining if n < 0 else min(n, self.remaining)
        if self.max_chunk:
            n = min(n, self.max_chunk)
        self.remaining -= n
        self.consumed += n
        return b"x" * n


class SafetyTests(unittest.IsolatedAsyncioTestCase):
    async def test_oversized_frame_only_reads_limit_plus_one(self):
        file = Upload(32 * 1024 * 1024)
        limit = 400 * 1024
        with self.assertRaises(UploadTooLarge):
            await read_upload_limited(file, limit)
        self.assertEqual(file.consumed, limit + 1)

    async def test_exact_limit_short_reads_and_empty(self):
        for length in [0, 1, 4096]:
            file = Upload(length, max_chunk=31)
            self.assertEqual(await read_upload_limited(file, 4096), b"x" * length)
        with self.assertRaises(UploadTooLarge):
            await read_upload_limited(Upload(4097, max_chunk=31), 4096)

    def test_limiter_preserves_active_limits_and_bounds_distinct_keys(self):
        clock = [0.]
        limiter = SlidingWindowLimiter(5, 2, lambda: clock[0])
        self.assertTrue(limiter.allow("a", 1))
        self.assertTrue(limiter.allow("b", 1))
        self.assertFalse(limiter.allow("c", 1))
        self.assertFalse(limiter.allow("a", 1))
        self.assertEqual(len(limiter.hits), 2)
        clock[0] = 5
        self.assertTrue(limiter.allow("c", 1))
        self.assertTrue(limiter.allow("a", 1))
        self.assertEqual(len(limiter.hits), 2)

    def test_rate_window_sliding_not_reset_by_other_accounts(self):
        clock = [0.]
        limiter = SlidingWindowLimiter(10, 100, lambda: clock[0])
        for _ in range(20):
            self.assertTrue(limiter.allow("hot", 20))
        for i in range(500):
            limiter.allow(str(i), 1)
        self.assertFalse(limiter.allow("hot", 20))
        self.assertEqual(len(limiter.hits), 100)

    def test_wallet_policy_role_and_designated_identity_required(self):
        for email in ["owner@example.test", "admin@example.test"]:
            self.assertTrue(wallet_admin_allowed({"role": "admin", "email": email}, "owner@example.test", "admin@example.test"))
            self.assertFalse(wallet_admin_allowed({"role": "user", "email": email}, "owner@example.test", "admin@example.test"))
        for user in [{"role": "admin", "email": "delegate@example.test"}, {"role": "admin", "username": "admin"}, {"role": "admin"}]:
            self.assertFalse(wallet_admin_allowed(user, "owner@example.test", "admin@example.test"))

    async def test_unauthorized_wallet_routes_never_access_database(self):
        s = server_functions(["admin_wallet", "admin_mail_payout"], db=None)
        for route in ("admin_wallet", "admin_mail_payout"):
            with self.assertRaises(HTTPException) as exc:
                await s[route]({"role": "admin", "email": "delegated@example.test"})
            self.assertEqual(exc.exception.status_code, 403)

    def test_apple_email_must_come_from_verified_claim(self):
        self.assertIsNone(verified_apple_email({"email_verified": True}))
        self.assertIsNone(verified_apple_email({"email": "test@example.test", "email_verified": False}))
        self.assertEqual(verified_apple_email({"email": " User@example.test ", "email_verified": "true"}), "user@example.test")

    async def test_unknown_birthdate_cannot_access_adult_features(self):
        s = server_functions(["adult_user"], is_minor=lambda u: u.get("birthdate") == "teen")
        for user in [{}, {"birthdate": "teen"}]:
            with self.assertRaises(HTTPException) as exc:
                await s["adult_user"](user)
            self.assertEqual(exc.exception.status_code, 403)
        user = {"birthdate": "adult"}
        self.assertIs(await s["adult_user"](user), user)
        admin = {"role": "admin"}
        self.assertIs(await s["adult_user"](admin), admin)

    async def test_individual_visibility_uses_targeted_indexed_query(self):
        calls = []
        class Users:
            async def find_one(self, query, projection):
                calls.append((query, projection))
                return {"_id": 1} if query["user_id"] == "hidden" else None
        s = server_functions(["hidden_user_conditions", "can_see"], db=SimpleNamespace(users=Users()),
                             adult_cutoff=lambda: "2008-12-29", IS_PROD=True)
        user = {"user_id": "me", "birthdate": "2000-01-01"}
        self.assertTrue(await s["can_see"](user, "other"))
        self.assertFalse(await s["can_see"](user, "hidden"))
        self.assertTrue(await s["can_see"](user, "me"))
        self.assertTrue(await s["can_see"]({"role":"admin","user_id":"staff"}, "hidden"))
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0]["$or"], s["hidden_user_conditions"](user))
        self.assertEqual(calls[0][0]["user_id"], "other")
        self.assertEqual(calls[0][1], {"_id": 1})

    async def test_password_reset_code_claim_is_single_use(self):
        now = datetime.now(timezone.utc)
        writes = []
        class Resets:
            used = False
            async def find_one(self, *args, **kwargs):
                await asyncio.sleep(0)
                return {"_id": "reset", "attempts": 0, "code_hash": "code", "used": False}
            async def update_one(self, query, update):
                if self.used:
                    return SimpleNamespace(modified_count=0)
                self.used = True
                self.query = query
                return SimpleNamespace(modified_count=1)
        class Users:
            async def find_one(self, *args): return {"user_id": "test"}
            async def update_one(self, query, update): writes.append(update)
        class Sessions:
            async def delete_many(self, q): pass
        async def hash_work(*args):
            await asyncio.sleep(0)
            return "new-hash"
        resets = Resets()
        s = server_functions(["reset_password"], db=SimpleNamespace(users=Users(), password_resets=resets, user_sessions=Sessions()),
            ig=SimpleNamespace(code_hash=lambda x:x), pwd=SimpleNamespace(hash=None), run_password_work=hash_work, now=lambda:now)
        b=SimpleNamespace(email="person@example.test",password="long-test-password",code="code")
        result=await asyncio.gather(s["reset_password"](b),s["reset_password"](b),return_exceptions=True)
        self.assertEqual(sum(isinstance(x,dict) for x in result),1)
        self.assertEqual(sum(isinstance(x,HTTPException) for x in result),1)
        self.assertEqual(len(writes),1)
        self.assertEqual(resets.query["used"],False)
        self.assertEqual(resets.query["attempts"],{"$lt":5})
        self.assertEqual(resets.query["expires_at"],{"$gt":now})

    async def test_revenuecat_duplicate_uses_original_order_or_rejects_identity(self):
        class DuplicateKeyError(Exception): pass
        class Request:
            async def body(self):
                return json.dumps({"event":{"type":"NON_RENEWING_PURCHASE","product_id":"coins_100","app_user_id":"u1","transaction_id":"txn","store":"APP_STORE"}}).encode()
        class Users:
            async def find_one(self,*a): return {"_id":"existing"}
        class Orders:
            persisted = {"order_id":"rc_txn","user_id":"u1","pack_id":"coins_100","coins":150,"credited":True}
            async def insert_one(self,*a): raise DuplicateKeyError()
            async def find_one(self,*a): return self.persisted.copy()
        orders = Orders()
        credited = []
        async def credit(o): credited.append(o)
        s=server_functions(["revenuecat_webhook"],db=SimpleNamespace(users=Users(),orders=orders),
            ig=SimpleNamespace(env=lambda n:"verified-auth" if n=="RC_WEBHOOK_AUTH" else ""), now=lambda:datetime.now(timezone.utc),
            PACK_MAP={"coins_100":{"id":"coins_100","coins":100,"bonus":0,"usd":1}},DuplicateKeyError=DuplicateKeyError,
            credit_order=credit)
        await s["revenuecat_webhook"](Request(),"verified-auth",None)
        self.assertEqual(credited[0]["coins"],150)
        orders.persisted["user_id"]="different-user"
        with self.assertRaises(HTTPException) as exc:
            await s["revenuecat_webhook"](Request(),"verified-auth",None)
        self.assertEqual(exc.exception.status_code,409)
        self.assertEqual(len(credited),1)

    def test_sustained_alerts_sparse_samples_and_recovery(self):
        tracker=SustainedAlerts()
        def sample(n, e, cpu, p95=500):
            return {"requests":{"count":n,"errors":e,"p95_ms":p95},"cpu":{"process_pct":cpu}}
        self.assertEqual(tracker.observe(sample(0,0,90)),[])
        self.assertEqual(tracker.observe(sample(100,1,90)),[])
        alerts=tracker.observe(sample(200,2,90))
        self.assertEqual([k for k,_ in alerts],["cpu"])
        tracker.mark_delivered("cpu")
        alerts=tracker.observe(sample(300,3,90))
        self.assertEqual({k for k,_ in alerts},{"api_errors","api_latency"})
        for k,_ in alerts: tracker.mark_delivered(k)
        self.assertEqual(tracker.observe(sample(400,4,90)),[])
        self.assertEqual(tracker.observe(sample(500,4,30,100)),[])
        self.assertEqual(tracker.observe(sample(501,4,90)),[]) # insufficient requests
        self.assertEqual(tracker.observe(sample(502,4,90)),[])
        self.assertEqual([k for k,_ in tracker.observe(sample(503,4,90))],["cpu"])

    async def test_reconciliation_is_aggregate_only(self):
        now=datetime.now(timezone.utc)
        class Cursor:
            def __init__(self,rows): self.rows=rows
            def sort(self,*args): return self
            def limit(self,n): self.rows=self.rows[:n]; return self
            async def to_list(self,n): return self.rows[:n]
        class Orders:
            def find(self,*args):
                return Cursor([{"order_id":"a","user_id":"u","coins":100,"status":"paid","credited":True},
                               {"order_id":"b","user_id":"u","coins":200,"status":"pending","crediting":True,"created_at":now-timedelta(hours=1)},
                               {"order_id":"c","user_id":"u","coins":300,"status":"refunded","credited":True,"refunded":True}])
        class Transactions:
            def find(self,q,p):
                return Cursor([{"amount":299}] if q["ref"]=="c" else [])
            async def find_one(self,q,p):return None
        report=await reconcile_recent_orders(SimpleNamespace(orders=Orders(),transactions=Transactions()),now=now)
        self.assertEqual(report["orders_examined"],3)
        self.assertEqual(report["credited_missing_purchase_ledger"],1)
        self.assertEqual(report["possible_credit_in_progress"],1)
        self.assertEqual(report["purchase_ledger_amount_mismatch"],1)
        self.assertEqual(report["refunded_missing_reversal_ledger"],1)
        self.assertTrue(all(isinstance(v,int) for v in report.values()))


if __name__=="__main__":
    unittest.main()
