# VlBΞ staged audit release gate

This branch is a review candidate, not a production deployment. Preserve the release branch and verified pre-audit rollback checkpoint. No account, balance or production database modifications are part of the source upload.

## Verification
- Run `python -m unittest discover -s backend -p 'test*.py'` on the backend Python environment and `yarn test:audit` from frontend on Node 22.18+ or 24.
- Run `yarn tsc --noEmit` (or the installed TypeScript binary), full Expo web export and native builds with the release configuration.
- Verify the original API/feature inventory, supported platforms, visual design, gold borders/theme exclusions, and permissions with end-to-end cases.
- Take and restore-test a protected MongoDB snapshot; confirm staging and production are different databases, credentials and provider modes. Do not export real user data into development.
- On an explicitly isolated replica set with synthetic accounts only, set `VIBE_TEST_MONGO_URL` and `VIBE_CONFIRM_ISOLATED_TEST_DB=1`, run `python -m unittest discover -s backend -p 'test_payment_atomic.py' -v`. The test generates its own unique database and removes only that synthetic database after execution. A skipped test is not a pass.
- The transaction-backed credit/refund path is gated by `VIBE_ATOMIC_WALLET_WRITES=1`. Do not activate until actual topology, concurrency tests, reconciliation and rollback rehearsal are approved; never mix enabled and disabled workers during activation. No fallback to non-transaction writes on transaction failure when enabled.
- For a restored isolated database only, configure `VIBE_AUDIT_MONGO_URL` and `VIBE_AUDIT_DB_NAME`, and run `python backend/payment_integrity_audit.py --confirm-isolated-db --limit 200`. Investigate anomalous counts using private operator tools. Never automatically alter any legitimate balance.
- Verify Apple/Google/Stripe/PayPal/Razorpay test-mode purchases, refund/retry, verified restore and gifts using provider sandbox credentials. Do not send real charges or payouts.

## Production release decisions
Require specific approval for financial-write activation, database/index migrations and any high-risk production changes. Use an isolated staging deployment; no test charge, payout, refund or media load against production without a defined test plan. Rollback if unauthorized access, duplicate ledger entries, payment reconciliation failures, crashes, sustained degradation or regression in critical flows is observed. Re-deploy the verified prior code; never roll back or erase live user data as a software rollback.

Track actual workload and release identifiers for metrics. Local allocation benchmarks and mocked unit tests are not evidence of full production SLA, mobile frame rates or device audio behavior.
