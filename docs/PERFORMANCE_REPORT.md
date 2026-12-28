# VlBΞ Performance and Resource Protection Report

## Scope and safety baseline (before changes)

- Baseline commit: `4968fe0` (`perf-baseline-4968fe0` tag, `backup/pre-performance-4968fe0` branch).
- Backup: `backups/backup-20261228-024449-pre-performance-4968fe0.bundle` and
  `backups/backup-20261228-024449-pre-performance-4968fe0-src.tar.gz` (local private backups; do not commit them).
- Rollback: restore the backup or `git revert` the performance commit; see `docs/BACKUP_ROLLBACK.md`.
  No production deployment, push, or paid infrastructure change was performed.
- Feature contract: the complete inventory in `docs/FEATURES.md` was reviewed before edits. Accounts,
  feed, Glimpses, LOOPZ, live/LiveKit audio/video, guest boxes, filters/green screen, gifts, wallet,
  payments/transactions, RΞF, admin, Vision, i18n and accessibility keep their existing routes, fields,
  permissions, layouts, animations and integrations. Changes are additive and opt-in by device/runtime
  pressure only; no feature, route, permission, data field or integration was removed or disabled.
- Reported production baseline (provided by operators, not measured in this workspace):
  - Average response time: 195 ms
  - Peak response time: 2.7 s
  - Error rate: below 1%
  - CPU usage: 11%; peak CPU: 24%
  - Memory usage: 87% (critical)

## Local baseline limitations

The workspace VM has no running production backend, production MongoDB or production credentials.
The Expo/Metro dev process was the only Node process running at baseline (about 477 MB RSS). For
runtime verification a temporary environment was created outside the repository: a temporary Python
virtualenv with the backend packages, a local MongoDB 7.0.14 binary, a local fake object-storage
HTTP server (supporting normal Range and an ignore-Range path), and a minimal stub for
`emergentintegrations` (not available on PyPI; its LLM calls were not exercised). Local measurements
cannot reproduce the production 87% memory figure or production latency. Physical-device, 24-hour,
load, stress, battery, thermal, real LiveKit, real object storage, and payment-production tests
cannot be run here. Every result below is a local check, not a production result. No estimated
improvement is reported as measured.

## Changes applied

Commit `8b5d6fd` contains the main performance change. The fresh-eyes review simplifications below
are in the working tree on top of that commit (uncommitted at the time of writing).

### 1. Backend runtime module — `backend/perf_runtime.py` (new, standard library only)

- `BoundedTTLCache`: thread-safe LRU/byte/item/entry/TTL-bounded cache with resize, eviction,
  expiration, oversized-item rejection (including items larger than the active byte budget) and
  cache efficiency stats. Used for media, wallpapers and any future bounded cache.
- `AdaptiveModeController`: four modes with sustained thresholds, hysteresis and cooldown:
  - `normal`: memory below 60%
  - `optimize`: 60–74% (trim caches, shorten cache lifetime, reduce nonessential preloading)
  - `constrained`: 75–84% (small cache caps, release idle media model, prioritize active work)
  - `protect`: 85%+ (alert admins, keep only essential caches, defer nonessential background work,
    protect active sessions)
  - Upgrading requires 20 s sustained pressure; downgrading steps one mode at a time, requires 60 s
    sustained lower readings below the boundary minus 5% hysteresis, and is separated by a 60 s
    cooldown. Cache caps: 32 / 16 / 8 / 4 MB.
- `PerfRuntime`: bounded request timing deques (4096 samples) and route table (80 routes), P50/P95/P99,
  average, peak, server/client error rates, slow-request count, active/peak request gauge,
  compression counters, background start/finish/failure/dead-letter counters, `/proc` and cgroup
  CPU/memory sampling with peaks and a 360-point history (one point per 10 s), and a bounded RSS
  growth leak indicator. Metrics never store request bodies, tokens, user content or financial data.
- `PerfMiddleware`: pure ASGI request timer; skips media download, TTS, public share previews, health
  and live frame/guest-frame routes; adds a `Server-Timing` header; excludes SSE from request stats.
- `SelectiveGZipMiddleware`: compresses only HTTP 200 JSON/XML/text/JS/CSS responses between 1 KB and
  512 KB; never compresses media, ranges, SSE, HEAD, non-200 or already-encoded responses. Oversized
  streamed responses are flushed uncompressed exactly once and never duplicated.
- `backend/test_perf_runtime.py`: 13 stdlib `unittest` tests for cache bounds/eviction/TTL/resize,
  mode thresholds/hysteresis/cooldown/step-down, percentiles/path normalization, request/error/cache/
  background metrics, leak indicator, selective gzip (including oversize stream no-duplicate case),
  middleware route recording and media bypass, exception counting.

### 2. Backend server — `backend/server.py`

- Motor connection pool is configurable via `MONGO_MAX_POOL_SIZE` (default 50),
  `MONGO_MIN_POOL_SIZE` (default 2), with idle/timeout settings; no existing DB behavior or data changed.
- `put_object_stream()` streams seekable upload spools directly to object storage with `Content-Length`;
  `/api/upload` keeps the same type checks, rate limit, size limits (200 MB video / 40 MB audio /
  15 MB other), error codes and response shape, but no longer reads the whole file into server RAM.
  (Starlette already spools multipart files to disk; non-seekable uploads keep the old fallback.)
- Replaced the unbounded/120 MB media dict cache with `BoundedTTLCache`: 32 MB cap, 8 MB item cap,
  600 s TTL, 96 entries. Wallpaper cache is bounded too (8 MB, 4 MB item, 900 s, 16 entries).
- `/api/files/{path}` keeps the same authentication/media-token and privacy checks (Glimpses,
  posts, blocks, private accounts, admin), and keeps 200 / 206 / 416 semantics and media security
  headers. Small uncached assets (≤1 MB) are cached in the bounded cache. Other media streams from
  object storage via `StreamingResponse`; ranged requests forward upstream Range support, or when
  upstream ignores Range and the file is too large to buffer, spool to a temporary file and stream
  the requested range with exact headers, deleting the temp file afterward. Whole large videos are
  never held in server RAM. Storage failures return 502 `Media storage unavailable` instead of
  falling back to a whole-object read.
- Added additive indexes to `INDEXES` (existing indexes, including 4968fe0 idempotency indexes, are
  unchanged): `users.last_seen`; `posts (user_id, created_at DESC)`; `streams (is_live, viewers DESC)`
  and `(user_id, created_at DESC)`; `live_alerts` user/host lookup indexes; `perf_crashes` indexes;
  `perf_samples` TTL (7 days); `perf_reports` platform/build/time; `gift_gen_tasks` status/time;
  `music_blocks (source, ext_id)`; `user_sounds.sound_id` and `(user_id, created_at DESC)` for the
  batched feed music lookup and sound library queries.
- Removed the feed N+1 music lookup: `_music_output_context()` batches `music_blocks` and
  `user_sounds` queries and prefetches uncached Deezer/Jamendo metadata concurrently; `hydrate_posts`
  shares that context across up to 50 posts. `music_selection_out(sg, ctx=...)` keeps the old
  behavior and outputs when called directly (single-item callers unchanged).
- `bg()` now keeps task counts, records failures and bounded dead-letter diagnostics
  (`_dead_letters`, max 20) without changing fire-and-forget semantics. Cancellation during shutdown
  is not counted as a failure.
- Green-screen model (`_segmenter`) loads lazily behind a lock instead of at startup; idle model is
  released with `gc.collect()` under pressure via `_release_idle_segmenter` (120 s idle in
  constrained/protect). Active frames keep using the model; wallpaper bytes use the bounded cache.
- Bounded ephemeral map maintenance: `_tr_hits` cleanup and `_last_scan` / `_replay_last` pruning
  (every minute; active streams refresh their entries). Live frames, gifts, calls, uploads and
  payment code paths were not altered.
- New restricted endpoint `GET /api/admin/perf/overview` (`admin_only` dependency) returning
  aggregate metrics: CPU process/host/container current+peak, memory current+peak/RSS/source,
  API avg/P50/P95/P99/peak/error/client-error/slow counts, active/peak requests, recent error
  summaries (route/status/duration only), compression savings, cache stats, background jobs and
  dead letters, history, leak indicator, mode/thresholds/changes/alerts, active users (5 min),
  active livestreams, database ping and connection pool/serverStatus stats (5 s single-flight
  cache with concurrent queries and timeouts to prevent poll stampedes), WebSocket note (this API
  has no WS routes),
  crash counts, media workloads, per-service resource usage, network latency note (measured by the
  admin client), uptime, targets and actionable diagnostics. No private user content, tokens or
  financial rows are returned.
- `_apply_perf_mode()` resizes caches, releases the idle green-screen model under pressure, and
  writes admin `live_alerts` on entering `protect` and on recovery (marking older performance alerts
  seen).
- `perf_monitor_loop()` samples every 5 s, applies mode changes and persists one `perf_samples`
  document per minute (7-day TTL); failures are logged without killing the loop.
- `digest_loop()` defers the weekly digest run while `protect` mode is active; it retries on the next
  hourly tick. Other background work (safety moderation, live frames, gifts/payments, user-visible
  media generation) is intentionally not disabled to preserve features and data integrity.
- Startup creates the monitor task, tracks the changelog task, samples initial CPU/memory and no
  longer warms the segmentation model eagerly. Shutdown cancels/awaits index, perf, digest, reminder
  and changelog tasks, waits up to 3 s for background tasks before cancelling them, and closes the
  Motor client (graceful shutdown; no restart loop added).
- Middleware order (last added = outermost): existing CORS, then lightweight request timing, then
  selective gzip. Existing route decorators remain (verify script counts 334).

### 3. Admin dashboard UI

- `frontend/src/components/AdminPerfDashboard.tsx` (new): admin-only panel polling
  `/api/admin/perf/overview` every 5 s only while mounted; measures device RTT to the API; stops
  polling on leaving the tab. Displays mode and thresholds, alerts/diagnostics, CPU/memory current
  and peak, API avg/P50/P95/P99/error rate/active/peak requests, historical memory/CPU/P95 bar
  graphs from bounded history, active users/livestreams, DB connections/pool/ping, WebSocket note,
  network latency, uptime, background jobs/dead letters, gift/green-screen media workloads, media
  and wallpaper cache usage/hit rate/evictions, compression savings, crash counts, leak indicator,
  per-service resource usage, slowest routes, and recent errors. Uses the existing theme/glass/
  spacing conventions and adds no user/financial data.
- `frontend/app/admin.tsx`: added a `Performance` tab rendering `AdminPerfDashboard`; all existing
  tabs, including the existing `⚡ Vibe Performance Lab` button, remain. Only import/tab/render lines
  were changed.

### 4. Client memory and request hygiene

- `frontend/src/query-client.ts`: inactive React Query cache entries are released after 2 minutes
  (`gcTime`); retries stop on 4xx failures and allow at most one retry for transient failures,
  reducing duplicate requests and retained memory. Window-focus/reconnect behavior was left
  unchanged to preserve freshness expectations.
- `frontend/src/auth.tsx`: logout cancels queries and clears the query cache; the unauthorized
  handler also clears cached account data before dropping the user, so a next account cannot see
  previous cached data and memory is released.
- `frontend/src/media/FeedPlayback.tsx`: existing adaptive playback budget now also reads Chrome's
  JS heap pressure (≥60% lowers decode height and stops neighbor preload; ≥75% uses the lowest
  height/preload budget). Active playback is never stopped; existing data-saver, slow-network and
  low-core behavior is preserved, and non-Chrome platforms ignore the optional heap signal.

## Before/after results

### Fresh-eyes review simplifications (working tree on top of commit `8b5d6fd`, uncommitted)

- `backend/perf_runtime.py`: removed unused cache helpers (`_evict_locked`, `clear`, `set_ttl`),
  unused runtime state (`_last_wall`, `mode_changes`) and duplicate response fields
  (`mode_actions`, redundant host/container memory duplicates); memory keeps current/peak percent,
  RSS, used/limit and source. No metric shown in the dashboard was removed.
- `backend/server.py`: `_perf_db_metrics` now runs its independent queries concurrently instead of
  sequentially (lower worst-case admin overview latency); the monitor loop reads `current_mode()`
  instead of building a full overview every 5 s; removed writes to the unread `perf_alerts`
  collection; `_prune_runtime_maps` is a single bounded trim; removed duplicate startup creation of
  the `orders.order_id` index (`ensure_indexes` owns it, which also removes the index-conflict log
  error seen on startup); `_cache_put` delegates oversize rejection to the bounded cache so the
  rejection counter is accurate.
- Media download: removed the legacy whole-object fallback (it could load a large media file into
  server RAM if storage returned an unexpected status); storage errors now return `502 Media storage
  unavailable`. Shared Content-Length header parsing between the ranged branches.
- `frontend/src/api.ts` and `frontend/src/query-client.ts`: API errors now carry the HTTP status, and
  the query retry rule skips retries for every 4xx response, including responses with a detail
  message. The previous message-regex check only matched generic errors.

### Production metrics

| Metric | Before (operator-reported) | After |
|---|---|---|
| Average API response | 195 ms | Not measured in production |
| Peak response | 2.7 s | Not measured in production |
| Error rate | below 1% | Not measured in production |
| CPU | 11% (peak 24%) | Not measured in production |
| Memory | 87% (critical) | Not measured in production |

No production after-measurement was possible: this workspace has no deployed backend, production
MongoDB, production credentials or project-installed backend dependencies (a temporary local
virtualenv was used only for the runtime checks above), and no deployment was performed.
Performance targets encoded in the dashboard are goals, not measured results. The admin dashboard
will show real current/peak values, P50/P95/P99, history and diagnostics after staged deployment.

### Local checks run (not production measurements)

| Check | Result |
|---|---|
| `python3 -m py_compile backend/server.py backend/perf_runtime.py backend/test_perf_runtime.py` | Pass (`PY=0`) |
| `cd backend && python3 -m unittest -v test_perf_runtime` | 13 tests pass (`TEST=0`) |
| `bash dev/verify.sh` | `VERIFY: OK` (python compile, shell syntax, JSON parse, 334 route decorators, no tracked/staged `.env`, required files; frontend tsc skip because `yarn` missing; backend import skip because Python deps missing) |
| `cd frontend && npx tsc --noEmit` | Pass (`TSC=0`) |
| `npx eslint src/components/AdminPerfDashboard.tsx src/query-client.ts src/media/FeedPlayback.tsx` | Pass (`ESLINT=0`) |
| ESLint on `frontend/app/admin.tsx` and `frontend/src/auth.tsx` | Existing baseline errors remain: unescaped quotes in admin copy lines and React Compiler/hook memoization errors in auth; the performance edits added no new reported errors in those files |
| Browser smoke test of admin Performance tab (Expo web via Playwright, mocked `/api` + sample overview payload) | Rendered mode (`Protect active sessions`), memory `87.4%`, CPU `42.5%`, P50 `84 ms`, P95 `612 ms`, P99 `1350 ms`, error rate `0.076%`, history graphs, service rows (`612 MB RSS · 42.5% CPU`, media cache, DB, LiveKit), diagnostics, alerts; overview fetched once initially, once more after 5 s polling, and did not increase after leaving the tab; zero captured page errors. This verifies the UI against mocked data, not the real backend. |
| Runtime startup on local MongoDB 7.0.14 + fake object storage (FastAPI app via uvicorn) | Fresh DB: `/health` 200, demo seed, all new indexes created, `perf_samples` TTL = 604800 s, zero `ERROR`/traceback lines. Restart on the existing DB: zero index/startup errors. Graceful SIGTERM shutdown: "Application shutdown complete", zero log errors, zero temp spool files left. |
| Runtime uploads (`/api/upload`) | 401 without auth; 415 for `text/html`; 413 for 15 MB + 1 image with no object written; small PNG stored byte-exact with `files` row; 12 MB video stored byte-exact through streaming upload; server RSS 82.3 → 82.3 MB across the 12 MB upload. |
| Runtime ranged media (`/api/files/{path}`) | 401 without auth; 200 full video and media-token download; 206 exact bytes/`Content-Range`/`Content-Length` for `0-99`, `100-199`, `100-`, and suffix `-64`; 416 with `bytes */size` for an invalid range; media route has no `Server-Timing`; private-account post media hidden from other users (404) but visible to owner and admin; deleted Glimpse media 404; ignored-Range 10 MB object spooled to disk and returned exact 206 with temp file removed and RSS 82.4 → 82.4 MB; full 10 MB GET streamed 200; storage stopped → 502; storage restored → 200; deleted file 404. |
| Runtime admin overview (`/api/admin/perf/overview`) | 401 without auth, 403 for a normal user, 200 for admin; all required fields present; API count excludes media/health routes; normalized route labels; cache stats (`entries: 2`, `hits: 3`); active livestreams 3; DB `serverStatus`/connections/ping available; diagnostics present; no password, email, storage key or JWT secret in payload; `Server-Timing` present; gzip JSON 3879 → 1606 bytes; `/health` not compressed or timed; 8 concurrent polls all 200; monitor persisted `perf_samples` with request counts and P50. |
| Simplification checks | `python3 -m py_compile` pass; 13 `test_perf_runtime` tests pass; `npx tsc --noEmit` pass; ESLint pass on `AdminPerfDashboard.tsx`, `query-client.ts`, `FeedPlayback.tsx`, `api.ts`; `bash dev/verify.sh` OK; `git diff --check` clean. |

### What could not be verified locally

- Real production/staging object storage (including real CDN/Range behavior), production MongoDB
  size/replica behavior, real admin account data, physical iOS/Android/web devices, real LiveKit
  rooms, 24-hour/load/stress/battery/thermal tests, and production payment/wallet flows.
- Runtime verification used a stub for `emergentintegrations` and did not call external LLM/email
  services; the fake object storage and local MongoDB are not the production services.
- Any production latency/memory/error-rate improvement. No before/after server measurement is
  claimed.

## Feature preservation verification

- No existing route decorator was removed (verify script: 334 route decorators).
- Auth, media-token signing, privacy checks, admin/owner checks, RΞF/ambassador permissions, wallet,
  purchases, payouts, gifts, and LiveKit integrations were not modified or bypassed. Backend
  changes are additive/streaming/cache/index changes plus the new admin endpoint; existing
  idempotency/index definitions and payment/wallet handlers are intact.
- Existing API response shapes are preserved; the new perf endpoint and the optional `resources_by_
  service` field are additive. The media endpoint preserves 200/206/416 and existing headers/errors.
- Existing frontend tabs, Perf Lab, playback manager, settings, designs and animations remain;
  the Performance tab is an addition inside the existing admin screen.
- Media cache is never used to bypass access checks: every `/api/files/{path}` request runs the
  existing permission checks before serving cached or streamed bytes, and metrics/dashboard expose
  only aggregate counters and normalized route labels.

## Remaining bottlenecks and infrastructure limitations

- **Production memory pressure (87%) is not solved by local changes alone.** The bounded caches,
  lazy model, streaming media path and mode actions reduce known retained allocations, but the
  production process/container must be deployed and observed with the new overview/history/leak
  indicator to confirm sustained memory below 65%. A production memory profile (worker count,
  duplicate processes, model/library allocations, LiveKit client/server) is still required.
- **Backend runtime was verified only in the temporary local environment** (local MongoDB 7.0.14,
  fake object storage, stubbed `emergentintegrations`). Staging must still repeat startup/shutdown,
  index builds on the real database copy, upload/download with real storage (including the
  ignored-Range temp spool path), `/api/admin/perf/overview` authorization, and background logs.
- **Infrastructure scaling is not automated.** There is no cloud provider/orchestrator access in
  this workspace and no paid upgrades were made. Mode `protect` / `constrained` app-side actions and
  admin alerts are implemented; horizontal/vertical scaling and connection draining depend on the
  deployment platform (load balancer drain/readiness). No auto-scaling or automatic rollback
  controller was added; rollback is via the backup/tag/git revert and staged deployment. FastAPI
  shutdown handling was improved, but no orchestrator-level drain hook exists.
- **LiveKit/livestream and 3D gift rendering were preserved but not tuned or device-tested in this
  pass.** Existing audio/video, guest layouts, filters, green screen, soundboards, gifts and
  moderation remain; LiveKit room CPU/bandwidth and WebSocket connections are external to this API
  (dashboard shows active livestream count and a note). Adaptive bitrate/simulcast/dynamic
  subscriptions, GPU asset disposal and 3D gift queue/audio priority need a real LiveKit deployment
  and iOS/Android/web device profiling. The new backend only tracks green-screen jobs and releases
  the idle segmentation model under pressure.
- **Background jobs:** in-process tasks now have failure/dead-letter diagnostics and `/health`, but
  there is no durable external queue/retry worker. Retrying non-idempotent payment, gift, email or
  notification jobs blindly could duplicate side effects, so retry policy was not added without
  idempotency review. A durable queue with per-job idempotency keys is the next step when
  infrastructure is approved.
- **Media pipeline:** original uploads are preserved; existing thumbnail/video preview generation
  remains. No new transcoding/CDN pipeline was introduced. Ranged requests from clients work best
  when object storage honors `Range`; if it ignores Range for a large file, the safe fallback
  downloads once to a temporary disk file per request, which costs bandwidth/disk I/O and should be
  replaced by storage-side range/CDN support.
- **WebSocket count:** this API has no WebSocket routes, so the dashboard reports 0 with a note;
  LiveKit realtime connections need LiveKit metrics integration for exact counts.
- **Testing gaps (not run here):** full feature regression across all screens, memory-leak soak,
  extended livestream soaks, concurrent-user load/stress, 24-hour endurance, low-end device tests,
  battery/thermal tests, slow-network tests, production payment/wallet integrity tests, and physical
  iOS/Android testing. Run these on staging/devices after deployment; do not treat local mocked UI
  and stdlib unit tests as a substitute.

## Staged deployment and rollback plan

1. Deploy this branch/commit to a staging backend with a staging MongoDB/object-storage copy;
   allow `ensure_indexes` to finish and check logs for index errors. No destructive data change.
2. Verify `/health`, login/admin permissions, media 200/206/416 with range and privacy checks,
   upload size/type errors, wallet/payment smoke checks, live join, and `/api/admin/perf/overview`
   as admin vs non-admin. Open Admin → Performance and confirm live metrics, history, alerts and
   polling stop on tab leave.
3. Canary a small share of traffic/staging devices; watch memory/CPU/P95/P99/error rate and
   background dead letters before wider rollout. No paid infrastructure change without admin
   approval.
4. Rollback if performance, stability or functionality regresses: restore the pre-change backup or
   switch to `perf-baseline-4968fe0` / revert this commit; additive MongoDB indexes/collections can
   remain or be dropped manually after review. The local rollback artifacts are listed at the top.
