# VlBΞ — Security, Correctness and Performance Review (initial)

Method: static review of the imported source (backend 10.2k lines / 310 routes, frontend 22.4k lines),
plus dependency/config checks. No runtime exploitation or load test was possible in this workspace
(no MongoDB, no LiveKit/Stripe keys, native builds unavailable). Findings marked **validate** need a
running environment before a fix is written. Nothing in this report was changed in the code.

Do not treat severity labels as final. Each item lists the evidence so it can be checked quickly.

## A. Security findings

### SEC-01 — High — Secrets are tracked in the imported git history
- `backend/.env` and `frontend/.env` are tracked files in the original repository (`git ls-files` in the imported history lists both), and the backup bundle made at import (`backups/vlbe-emergent-original.bundle`) therefore contains them. They hold runtime secrets (database URL, JWT secret, admin email, email key, Apple audience, and third-party client keys).
- In this development branch the `.env` files are kept **local only** (added to `.gitignore`, see section D). They are not committed to the new branch.
- Action: treat everything in those files as exposed to anyone with repo access. Rotate `JWT_SECRET` (logs everyone out), storage/email/LLM keys, and any payment keys stored there. Do not push the backup bundle anywhere. Restrict access to this branch/backup.
- **Never paste key values into chat, docs, commits or tickets.**

### SEC-02 — High — `/api/files` lacks per-object authorization for media outside posts and Glimpses
- Handler: `backend/server.py` `download()` (around line 1340).
- Verified logic: if the file record has `glimpse_id`, the Glimpse audience check runs; if the file is used in a post, the post owner's privacy/blocks/age are checked. Otherwise, any signed-in user with a valid media token can fetch the object as long as they know the storage path (path is a UUID, but paths are shared in chat/DMs and may leak through logs/screenshots).
- Affected examples (validate): DM/glimpse-reply attachments, uploaded voice notes not referenced by a post, custom sound uploads, banner/background uploads before they are attached to a post, studio uploads. The PRD itself lists this as pending "SEC-001".
- Fix direction: store a purpose/owner scope on `db.files` at upload (`chat:<conv>`, `post:<id>`, `sound:<user>`, `glimpse:<id>`, `public`), and enforce scope in `download()`; keep the existing post/Glimpse checks as the fallback. Do not break public share pages `/api/p/{pid}`, `/s/{sid}` or sound board playback.

### SEC-03 — Medium — Rate limits are in-process and incomplete
- `ai_limit()`/`_ai_rate` (around line 1839) and login lockout (`login_attempts`) are per-process memory/Mongo. With multiple workers, limits multiply; memory resets on restart.
- Coverage gaps (static): `POST /api/auth/register`, `POST /api/auth/session`, `POST /api/auth/apple` have no rate limit; login is locked per email, so anyone can lock a known account for 15 minutes with 5 bad passwords.
- Upload limit exists (200/h/user) — good.
- Fix direction: shared limiter (Mongo TTL collection or Redis) and light IP-based limits on auth/register; consider not locking the real owner when failures come from many IPs? Keep lockout but add IP throttle.

### SEC-04 — Medium — Owner identity and mailing details are hardcoded in source
- `OWNER_EMAIL`, `OWNER_MAIL` constants in `backend/server.py` (owner account check at `/admin/owner-earnings`, payout email body, admin wallet payload). These are personal details baked into code and shipped to any client that can call the admin wallet.
- Fix direction: read from environment (`OWNER_EMAIL`, `OWNER_NAME/MAIL_*`), do not return the mailing address to the client.

### SEC-05 — Medium — CORS allowlist is broad
- `CORSMiddleware` regex (end of `server.py`) allows all `http://localhost` and `http://127.0.0.1` with any port in every environment, plus wildcard subdomains of several Emergent domains. `allow_credentials=False` limits the impact (API uses `Authorization: Bearer`, not cookies).
- Fix direction: drop localhost origins when `IS_PROD`; keep the explicit `vibelive.vip` and Emergent hosts.

### SEC-06 — Medium — Password and token policy
- Minimum password length is 6 (register). Acceptable legacy behavior but weak; raising it affects existing users. Recommend enforcing stronger rules for new sign-ups only.
- 7-day JWTs with revocation only via `token_version`; media tokens 2 h in URLs (could show in logs/referrers; `Referrer-Policy: no-referrer` mitigates). Sign-out everywhere and password reset bump `token_version` — keep.

### SEC-07 — Medium — Admin bootstrap depends on env
- `startup()` creates or resets the admin account from `ADMIN_EMAIL` and `ADMIN_PASSWORD`, and forces `username="arelmasin"`, `role="admin"`, `ghost=True` on that email, and gives the owner account admin rights by hardcoded email. If `ADMIN_PASSWORD` is missing, startup fails; if weak, a hidden admin exists. Validate the deployed environment value strength (do not print it). Consider requiring an explicit `ADMIN_GHOST_USERNAME` env instead of the hardcoded name.

### SEC-08 — Low — Moderation depends on external LLM and fails open/closed inconsistently
- `llm_ask()` returns `None` on error; callers decide. On provider outage some checks may be skipped. Confirm the behavior for lives/post images during an LLM outage (validate) and log/alert.

### SEC-09 — Low — Misc
- `X-Content-Type-Options: nosniff` + sandbox CSP are set on `/api/files` — good.
- Upload MIME allowlist blocks SVG/HTML — good.
- Demo accounts are guarded by `IS_PROD` — good; ensure `IS_PROD` is true in production (`MONGO_URL` non-local).
- Error responses sometimes include raw external messages; review admin-only diagnostics for stack traces before enabling verbose logs in prod.
- No `eval`/`exec`/`pickle`/`os.system` found; only safe list-argument `ffmpeg` subprocess calls in `gift_media.py` and thumbnail code.

## B. Correctness / compatibility observations

### BUG-01 — Test layout mismatch
- `README.md` says pytest specs live in root `tests/`, but root `tests/` contains only three JS visual audits and `tests/iter94/*.py` probes. The 94 real suites are in `backend/tests/` and target a **live** preview backend with shared state.
- `pytest -c backend/pytest.ini tests` from the repo root collects almost nothing. Run `pytest -c backend/pytest.ini backend/tests` against a running backend instead. Do not edit `backend/pytest.ini` (protected: fixed `-n 2 --dist loadscope`).

### BUG-02 — Stale design document
- `design_guidelines.json` still describes an old "TapIn" neo-brutalist theme (lime/black, no glass), contradicting the real VlBΞ holographic-gold + liquid-glass system in `frontend/src/theme.ts`, `frontend/src/glass/` and `BrandName`/`GoldLogo`.
- Risk: anyone (human or agent) following it would damage the brand. Keep it as history only; treat `theme.ts` + `glass/` as truth (or replace its content in a dedicated change after approval).

### BUG-03 — Unused/duplicate env name in frontend
- `frontend/.env` defines `EXPO_PUBLIC_RC_ANDROID_KEY`, but `src/iap.ts` reads `EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY`. Harmless, but can confuse setup; keep both or clean up with approval.

### BUG-04 — Native camera/vision work is unverified
- The working tree at import includes uncommitted edits in `frontend/src/liveCamera.ts`, `frontend/src/vision/engine.native.ts`/`.web.ts`, and `frontend/modules/vlbe-vision/**` (Android `CamCtl.kt`, `VlbeVisionModule.kt`; iOS `VlbeVisionModule.swift`). These are Kotlin/Swift changes that need a new native build and real-device checks (flip, mirror, zoom, focus, torch, guest boxes).

### BUG-05 — iOS target name with `Ξ`
- The PRD notes an iOS build failure caused by the non-ASCII display name when Xcode derives the target name. Keep `CFBundleDisplayName` as `VlBΞ` but ensure the ASCII target/product name used in Publish settings stays ASCII. `app.json` bundle id/package must not change.

### BUG-06 — Preview domain `vibelive.vip`
- From this VM, `https://vibelive.vip` and `https://www.vibelive.vip` did not serve the app; plain HTTP returned a domain verification page. The backend CORS already allows it. Confirm DNS/hosting before claiming web availability.

### BUG-07 — Missing configuration in the current preview env
- Backend `.env` at import contains only Mongo/JWT/admin/email/Apple audience settings. Not configured here (features auto-hide): LiveKit (`LIVEKIT_URL/API_KEY/API_SECRET`), Stripe/PayPal/Razorpay, RevenueCat webhook auth, Twilio, ElevenLabs, Perplexity, Freesound, YouTube, GIPHY server-side, fal gift-media key, Apple private keys. Production may hold real values in the Emergent runtime; confirm before testing those flows.

## C. Performance observations

| # | Location | Observation | Suggested action |
|---|---|---|---|
| PERF-01 | `current_user` in `server.py` (~L552) | Two `distinct()` follow queries run on **every** authenticated request, even routes that never use `_viewer` | Skip or lazily load viewer follow sets; cache briefly per user |
| PERF-02 | Many list endpoints | Per-row `public_user()` and per-row `await` calls (e.g. follow list, top supporters, explore) | Batch queries; precompute viewer-relative flags |
| PERF-03 | `download()` | In-memory `_MEDIA_CACHE` up to 120 MB per worker, eviction by insertion order (not LRU) | Use OrderedDict LRU or leave (bounded); measure memory in prod |
| PERF-04 | `sweep_streams`, `reminder_loop`, `digest_loop` | Periodic loops + viewer polls; sweep already throttled to 10 s | Confirm loops don't stack under worker replication |
| PERF-05 | `server.py` size | 9.7k-line single module with 310 routes | Split into routers incrementally (models + routers) **without changing paths**, so app/website keep working |
| PERF-06 | Live snapshots | 2–3 fps captures + 1 s polls per viewer; SmartStream reduces quality | Already adaptive; monitor egress |
| PERF-07 | Frontend bundle | 98 components + 44 screens; no `console.log` in `src/app` (clean) | Measure web bundle size and first-load on phone hardware |

## D. Branch hygiene and secret handling (done in this branch)

- `.env` and env variants added to `.gitignore`; local env files are preserved for development but never committed.
- `_transfer/`, `_incoming/`, `backups/` excluded from git.
- Backup bundle + baseline tag created (see `docs/BACKUP_ROLLBACK.md`).

## E. What to verify first when a test environment exists

1. `GET /api/health` and `GET /api/auth/me` smoke.
2. Start backend with a local Mongo and a dev-only `.env`; run the 94 `backend/tests` suites against it (use a disposable DB; never point tests at production).
3. `yarn tsc --noEmit` after installing frontend deps from `yarn.lock`.
4. Playwright web preview at a phone viewport for the core journey (login → feed → post → live → chat → wallet).
5. Native build (EAS/Publish) on device for LiveKit, vision module and camera controls.
