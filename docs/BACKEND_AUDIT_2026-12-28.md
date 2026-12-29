# VlBΞ backend audit — money, webhooks, gifts, admin, security (2026-12-28)

## Scope and environment

- Audited `backend/server.py` (334 routes): Stripe/Razorpay/RevenueCat webhooks, coin crediting, refunds, payouts, admin coin claims, wallet restore, gifts, admin authorization, file download authorization.
- Tested only against a **disposable local stack**, never production data or production keys:
  - MongoDB `mongodb://127.0.0.1:27118`, database `vlbe_audit_test` (seeded demo data + synthetic test users)
  - Fake object storage proxy on `127.0.0.1:8765`
  - Backend `uvicorn` on `127.0.0.1:8001` with synthetic `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `STRIPE_WEBHOOK_SECRET`, `RC_WEBHOOK_AUTH`; payment API keys empty (no external payment calls)
- No production credentials, live Stripe/PayPal/Razorpay/RevenueCat/Apple/Google/LiveKit accounts, or production data were used.

## Reproduced defects and repairs

All fixes are in `backend/server.py` unless noted. Regression tests: `backend/tests/test_audit_backend_money_security.py`, `backend/tests/test_audit_stripe_status_unit.py` and `backend/tests/test_audit_media_authorization.py`.

1. **Stripe webhook and paid-status polling broken with installed `stripe` 17.2.0 (`StripeObject.get`)**
   - Baseline: signed `checkout.session.completed` and `charge.refunded` webhooks returned **500** (`AttributeError: 'get' is a dict method, but a StripeObject is not a dict`). The event id was already stored, so Stripe's retry got `{"duplicate": true}` and the order stayed uncredited. `payment_status` also called `sess.get("total_details")` on a Stripe object.
   - Fix: added `_stripe_dict()` helper; webhook converts the verified event/object to plain dicts, status polling uses `_stripe_dict(sess)` for all fields.
   - Also fixed webhook idempotency ordering: if handling raises, the reserved `stripe_events` row is deleted so the retry is processed instead of being discarded as duplicate.
   - Verified: failure → `stripe_events` row removed, order uncredited; after fixing the data problem, the same event retry returns 200, credits 100 coins once, records `tax_cents=10`, `amount_total_cents=109`; duplicate delivery returns `duplicate: true` and does not credit again.
   - Verified in-process paid-status polling with a real `StripeObject` (unit test): credits once, records tax/total/payment_intent, second poll idempotent.

2. **`credit_order` marked orders paid before coins moved, and parallel callers could collide**
   - Fix: temporary `crediting` claim on the order; validates coins; settles `coins_owed` and increments wallet coins in one update; only then marks `credited: true, status: paid` and unsets the claim; releases the claim on failure so retry can finish. `wallet/restore` now counts `credited`/`coins` only when `credit_order` returns true; concurrent restore responses no longer overcount.
   - Verified: transient corrupt-wallet failure leaves order uncredited/unclaimed, retry succeeds once; two concurrent `/wallet/restore` calls credit once (550 coins, credited=1 total).

3. **Payout race: two concurrent requests could both pass the pending-payout check**
   - Baseline: 10 concurrent `/wallet/payout` calls produced **2 payouts** and 2x diamond deduction (a request that passed `payouts.find_one` before the first payout existed then acquired the lock after the first released it). `payout_locks` already had a unique `user_id` index from startup.
   - Fix: re-check for an existing `pending`/`sending` payout **under the lock**, releasing the lock and returning 409 if one exists.
   - Verified: 3 rounds × 20 concurrent calls = exactly 1 success + 19 × 409 per round; 1 payout doc, balance debited once; admin reject restores diamonds, refunds fee ledger, second reject returns 404.

4. **Admin coin-claim approve/reject race corrupted claim status vs. credited order**
   - Baseline: 9 of 12 simultaneous approve+reject pairs both returned 200, ending with claim `rejected` while order `rc_<txn>` existed and was credited.
   - Fix: atomic `find_one_and_update({"txn", "status": "open"})` transition (only one admin action wins; loser gets 404); message inserted after success; if crediting fails, the uncredited order is deleted and claim rolled back to `open` so the admin can retry.
   - Verified: 10 race rounds = one 200 + one 404 each, final claim status always matches order existence/credit, user coins equal approved count × pack coins.

5. **Refund reversal could push coins negative / misrecord owed under concurrent spending**
   - Fix: temporary `refunding` claim on the order; loop with exact-balance conditional `$inc` on user `coins` that deducts `take` and records `owed` atomically, retrying if the balance changed; marks order refunded only after wallet settlement; releases claim on failure.
   - Verified: normal shortfall (30 coins vs 100 order) → coins 0, owed 70, ledger -30/owed 70, status refunded; duplicate refund event is a no-op; partial refund (50 of 99) is ignored; concurrent 10× coin spends + full refund keeps coins ≥ 0 and `take + owed = 100`.

6. **`coin_claims` had no unique index on `txn`**
   - Added startup unique index `coin_claims.txn` and DuplicateKeyError handling in `/wallet/restore` claim upsert.
   - Verified: index present; two concurrent unmatched-purchase restores create exactly one open claim.

7. **Gift flow (tested, no new defect reproduced on sequential retries)**
   - Verified: same `event_id` sent twice returns `duplicate: true`, charges sender once, credits recipient diamonds once, inserts one `stream_gifts` row; insufficient coins returns 402 and does not credit.
   - Partial-failure risk remains (see residual risks).

## Unexpected pass / verified controls

- Non-admin access to admin GET routes (`/admin/users`, `/admin/payouts`, `/admin/wallet`, `/admin/gift-studio`, `/admin/coin-claims`, `/admin/reports`, `/admin/support`, `/admin/perf/overview`, `/admin/owner-earnings`) returned 403/404; admin `/admin/users` returned 200.
- Non-admin `POST /api/admin/orders/{id}/refund` returned 403.
- Order status isolation: user B polling user A's order returned 404; owner returned 200.
- Static check: every `/admin*` route has an auth dependency; inline role checks present on admin wallet/mail-payout; `/admin/owner-earnings` gated by owner email (404 for others).
- Index inventory on test DB: `users.email/user_id/apple_sub` unique, `orders.order_id` unique, `stripe_events.event_id` unique, `gift_claims (sender_id,eid)` unique + TTL, `stream_gifts (sender_id,client_event_id)` unique, `payout_locks.user_id` unique.

8. **SEC-02 media download authorization gap (`GET /api/files/{path}`) — fixed**
   - Baseline: user A uploaded an image via `/api/upload`; unrelated signed-in user B downloaded the same bytes with HTTP 200. Files not attached to a post or Glimpse fell through to allow-any-authenticated-user.
   - Fix: added `_media_allowed()` and focused helpers in `backend/server.py`; a file is now readable only by its owner/admin or when referenced by content the viewer may see. `download` keeps its existing auth, 404, range/cache and streaming behavior; only the pre-stream authorization gate changed.
   - Allow rules: visible posts (privacy, blocks, age, LOOPZ audience, not deleted/auto-hidden) for `image`, `thumbnail`, `thumb`, `video`, `live.frames`, `music.path`, and LOOPZ cover/clip/voiceover/sound fields; visible Glimpse media/stickers (including live-Glimpse covers, with kicked stream viewers excluded); visible comments (image/gif/audio); own profile assets (`avatar`, `banner`, `style.bg_image`, `family_emblem.path`, `song.path`/legacy `song.sound_id`) for users who pass `can_see`; DM messages (`image`, `audio`, `gif`, `clip.image`/`clip.thumb`) only for sender/recipient; stream `cover`, `wallpaper`, `thumbnail`, `replay_frames` for viewers who pass `can_see` and are not kicked; in-progress `clip_jobs` frames only for the job's user; assigned streamer `user_sounds` (pads/gift sounds) for viewers who pass `can_see` and are not blocked; published `gift_assets`/`studio_gifts` video/sound/cue paths for signed-in viewers; public `loopz_sounds` paths/covers. Unassigned user sounds, draft gift assets and raw uploads stay owner/admin-only.
   - Bypass prevention: `POST /posts` now rejects local media paths that are not the author's live upload, and `POST /streams` rejects cover paths that are not the streamer's live upload (external `http(s)` URLs remain allowed). This stops a user from re-exposing a leaked path by attaching it to their own post/stream.
   - Verified (8 tests in `backend/tests/test_audit_media_authorization.py`, all passed): unshared upload 200 owner/admin, 404 other, 401 anonymous; media-token query auth works for owner only; foreign path rejected for post and stream cover; post delete/block/private/auto-hidden visibility; avatar/banner/background/family emblem/profile song; legacy saved-sound profile song and cross-user borrow denial; comment image/audio hidden/deleted rules; DM sender/recipient only and removed media denied; published vs draft gift and studio assets; stream cover/wallpaper/replay frames, kicked viewer denial, ended stream; clip job preview frame owner; assigned vs unassigned streamer sounds and blocked viewer; LOOPZ post audience/deletion and public LOOPZ sounds.

## Residual risks / untested / blocked

- **Blocked**: real Stripe/PayPal/Razorpay/RevenueCat/Apple/Google/LiveKit endpoints and production webhook delivery; actual external refund/payout transfers; production data or production MongoDB (transactions/replica set).
- **Untested legacy suites**: existing `backend/tests/` suites rely on hardcoded production admin/owner accounts (`aremasin@gmail.com`, `user_e1fb436ac3f2`) and `/app` paths; they were not run against the disposable stack. Regression coverage for these changes is the focused suites (17 tests total, all passed).
- **SEC-02 residual**: legacy rows that attached arbitrary paths to posts/streams before this fix stay readable through those visible features (paths are unguessable UUIDs); new posts/stream covers are ownership-checked. `GET /api/p/{pid}/media` (public post share image, pre-existing) still serves a post image without authentication by design; it does not use `/api/files` and was left unchanged. The new `upload`/`purpose` metadata approach is still recommended as a stronger long-term model, alongside short-lived signed media URLs.
- **Residual crash window**: `credit_order` and `reverse_order` narrow the failure window with temporary claims and release on exceptions, but without MongoDB replica-set transactions a process crash between wallet update and order state write could still require reconciliation. A startup/periodic reconciliation job for `crediting`/`refunding` claims and ledger-vs-wallet differences is recommended.
- **Gift partial failure**: after `stream_gifts` insert, later ledger/stream updates could fail and the outer handler deletes the claim while coins/recipient diamonds were already moved; a retry could double-charge. Idempotent sequential retries pass, but failure injection after deduction was not implemented. Recommend claim-state/recovery or moving coin move + gift insert into a transaction.
- **Startup unique index creation is wrapped in `suppress(Exception)`**: if production has duplicate `coin_claims.txn` or `payout_locks.user_id` rows, the new/old unique index silently fails to build. Run a duplicate check/dedupe before deploy and verify startup logs/indexes.
- **Auth rate limits**: login has per-email 5-attempt/15-minute lockout (verified in code), but `/auth/register`, `/auth/session`, and `/auth/apple` have no rate limit; adding shared/IP throttling is recommended (not added here to avoid test/behavior regressions).
- **Hardcoded owner identity/PII**: `OWNER_EMAIL` and `OWNER_MAIL` (name/address) are hardcoded; `/admin/wallet` returns `mail_to: OWNER_MAIL`. Operational/PII risk if ownership or address changes.
- **Legacy tests** not updated; new tests skip unless pointed at localhost unless `AUDIT_ALLOW_REMOTE=1`.

## Tests executed

```
# backend syntax + repo verification
python3 -m py_compile backend/server.py     # PASS
python3 -m py_compile backend/server.py backend/tests/test_audit_media_authorization.py  # PASS
bash dev/verify.sh                          # VERIFY: OK (frontend tsc skipped: node_modules absent; backend import skipped by script env)

# focused regression suites (local disposable backend 127.0.0.1:8001 + MongoDB 127.0.0.1:27118)
pytest -c /dev/null -q backend/tests/test_audit_backend_money_security.py backend/tests/test_audit_stripe_status_unit.py
# 9 passed, 5 warnings
pytest -c /dev/null -q backend/tests/test_audit_media_authorization.py
# 8 passed
pytest -c /dev/null -q backend/tests/test_audit_backend_money_security.py backend/tests/test_audit_stripe_status_unit.py backend/tests/test_audit_media_authorization.py
# 17 passed, 5 warnings
```

Test env names used (values synthetic, not shown): `EXPO_PUBLIC_BACKEND_URL`, `MONGO_URL`, `DB_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `STRIPE_WEBHOOK_SECRET`, `PYTHONPATH` (stub for unused `emergentintegrations` import in local venv).

## Backup and rollback

- Pre-money-hardening backend snapshot (from commit `7d2d0a4`): `backups/backend-server-pre-money-hardening-20261228.py`.
- Pre-SEC-02 backend snapshot (from commit `a7fe8df`): `backups/backend-server-pre-sec02-20261228.py`.
- Handoff patch/zip created after the local commits: `backups/vlbe-backend-audit-20261228.patch`, `backups/vlbe-backend-audit-20261228.zip`, plus SEC-02 snapshots `backups/vlbe-sec02-20261228.patch` and `backups/vlbe-sec02-20261228.zip`.
- Rollback SEC-02 only: `git revert <SEC-02 commit>` or copy `backups/backend-server-pre-sec02-20261228.py` back to `backend/server.py`, and delete/keep `backend/tests/test_audit_media_authorization.py` as preferred. No push/deploy performed.
