# VlBΞ: Multistream — Architecture Analysis

Source imported from the Emergent IDE at `/app` on 2026-12-27.
Original git state: branch `main`, commit `0373af1` (91 commits, 2026-12-25) plus uncommitted working-tree edits.
This analysis covers the imported code as-is. No application behavior was changed.

## 1. Product summary

VlBΞ is a social + livestreaming app with a single FastAPI/MongoDB backend and one Expo
(React Native + web) frontend. The same frontend code runs on:

- **iOS and Android** (Expo native builds, bundle id `com.emergent.socialglow.wfyyco`, native tabs, custom native module `vlbe-vision`, LiveKit WebRTC, RevenueCat, Apple sign-in).
- **Web / www.vibelive.vip** (Expo web via Metro, React Native Web; browser webcam/WebGL vision engine; Stripe/PayPal/Razorpay web checkout).

### Size at import

| Area | Size |
|---|---|
| Backend Python | 10,191 lines (`server.py` 9,708; `integrations.py` 280; `gift_media.py` 158; `jev.py` 45) |
| Backend API routes | 311 route decorators = 310 unique paths (161 POST, 121 GET incl. media, 17 PUT, 11 DELETE, 1 PATCH, 1 HEAD; `/health` has GET+HEAD) under `/api` plus `/health` |
| Frontend source | 22,428 lines of `.ts/.tsx` in `frontend/src` + `frontend/app` |
| Screens (expo-router) | 44 route files under `frontend/app` |
| Components | 98 files in `frontend/src/components` (+ `live/`, `vision/`, `glass/` subtrees) |
| Backend tests | 94 `test_*.py` files in `backend/tests` (older iteration helpers and suites) |

## 2. Repository layout

```
/app
  backend/          FastAPI app (server.py), integrations.py, gift_media.py, jev.py
    tests/          94 historical pytest suites / iteration prep scripts
    scripts/        gen_gifts.py (gift art generation)
    .env            runtime config (kept local, never committed in this branch)
  frontend/         Expo SDK 58 app
    app/            expo-router screens (tabs, live, chat, admin, wallet, ...)
    src/            api, auth, theme, glass/, i18n/, vision/, perf/, components/
    modules/vlbe-vision/   native module (iOS ObjC/Swift, Android Kotlin GLES2/ML Kit)
    assets/         images, fonts, sounds, gifts, brand marks (~17 MB)
    scripts/        build-time helpers (template-protected, do not edit)
  memory/           product notes: PRD.md (full iteration history), APP_REVIEW_NOTES.md,
                    COMPLIANCE_2_5_19.md, revenuecat.md, test_credentials.md (ignored)
  tests/            small JS visual audits + tests/iter94 probes
  test_reports/     historical frontend test reports (iteration_*.json)
  docs/             this analysis (added in this branch)
  dev/              local verification/backup helpers (added in this branch)
```

## 3. Backend architecture

- **Framework:** FastAPI 0.110 on uvicorn, async handlers, Pydantic v2 models, Motor (async MongoDB) + PyMongo indexes.
- **Entry point:** `backend/server.py`. One module defines `app`, `api = APIRouter(prefix="/api")`, all models/helpers and all routes; `app.include_router(api)` at the end. `/health` is on `app` directly.
- **Database:** `MONGO_URL` / `DB_NAME` from `backend/.env`; `IS_PROD` is true when `MONGO_URL` is not localhost. Document ids are string `uuid4`-style ids (`new_id(prefix)`), `_id` excluded from responses.
- **Collections** are declared in `INDEXES` (users, user_sessions, follows, posts, comments, messages, streams, stream_chat, stream_gifts, stream_frames, stripe_events, gift_claims, orders, transactions, payouts, subscriptions, files, contact_perms, blocks, calls, oauth_states, ui_translations, content_translations, gamer_profiles, gamer_swipes, tribes, scheme_applies/votes/winners, reports, xp_events, tribe_trophies/events/messages/members, battles, studio_gifts, game_champs, follow_requests, vision_market) and created at startup (`startup()` + `ensure_indexes()`); additional runtime collections exist (glimpses, glimpse_gifts, alerts, feedback, password_resets, login_attempts, gift_assets, gift_gen_tasks, sounds, support rows, admin_wallet, etc.).
- **Startup tasks** (`@app.on_event("startup")`):
  - `ensure_indexes()`, `digest_loop()`, `reminder_loop()`, `sync_changelog()` background asyncio tasks.
  - Warm-up of the green-screen segmentation model in a thread executor.
  - Admin bootstrap: finds/creates the admin account from `ADMIN_EMAIL` + `ADMIN_PASSWORD`, forces role `admin`/`ghost`, renames conflicting username, marks owner account admin.
  - Demo seeding **only when not `IS_PROD`** (demo users `@buddystream.app`, password is public demo-only).
- **Auth model:**
  - `issue_token()`: HS256 JWT (`JWT_SECRET`), 7-day expiry, `sub` = user id, `tv` = `token_version`; bumping `token_version` (password reset / sign out everywhere / deletion) revokes all JWTs.
  - `resolve_token()`: accepts app JWT, media JWT (`typ=media`, rejected as login), and Google session tokens stored in `user_sessions` (TTL index). Rejects deleted users and demo accounts in prod.
  - Dependencies: `current_user` (any signed-in user; updates `last_seen`, sets per-request `_viewer` context with follow sets for privacy-aware `public_user`), `adult_user` (18+), `admin_only` (`role == "admin"`, 49 routes). Three `/admin/*` routes and owner endpoints use inline role/owner checks.
  - `BANNED_OK` allowlist: banned users stay signed in read-only and can only appeal/export/ack/sign out.
  - Media links: `issue_media_token()` = 2-hour media-only JWT (`/api/files`, `/api/tts`, live frames).
- **Uploads / media:** `POST /api/upload` validates MIME allowlist (images jpeg/png/webp/heic/heif/gif, video/*, audio/*, application/pdf), size caps (10/20/60 MB), per-user 200/h in-memory limit, stores in Emergent Object Storage via the integration proxy, records `db.files`. `GET /api/files/{path}` streams from object storage with 120 MB in-memory cache, HTTP Range (206) support, `nosniff` + sandbox CSP headers; access rules exist for Glimpse media (audience/expiry) and post-contained media (owner privacy/blocks/age). See audit for the remaining gap on other media types.
- **Realtime inside the API:**
  - SSE for AI chat streaming (`streamSSE` client helper).
  - Live snapshots: hosts upload frames, viewers poll by `frame_seq` (SmartStream auto mode, ~2–3 fps captures, 400 ms polls) with moderation pauses.
  - LiveKit (WebRTC) for real audio/video: `/api/livekit/token`, guest boxes, calls, live battles, grid layout, ingress for external cameras/OBS. Falls back to snapshot mode when LiveKit is not configured.
- **External integrations** (clients live in `server.py`, `integrations.py`, `gift_media.py`, `jev.py`):
  - Emergent LLM key → OpenAI/Gemini/Claude via `emergentintegrations` for moderation, AI writer, AI images, translation, category detection, support triage helpers.
  - Emergent managed email (Resend proxy) — welcome, reset, receipts, digests, alerts.
  - Stripe (Managed Payments, webhook with `STRIPE_WEBHOOK_SECRET`, dedupe in `stripe_events`), PayPal Orders, Razorpay Payment Links + RazorpayX payouts, RevenueCat webhook (App Store/Google Play coin packs).
  - Twilio Verify/SMS (phone gate, live alerts), Deezer (theme songs), Freesound (sound board), YouTube trending, GIPHY (client-side), fal (gift AI clips/sounds via Universal Key), Apple Sign In (JWKS + token exchange/revoke), Perplexity (AI buddy), ElevenLabs (TTS), LiveKit.
  - Each integration reports "not ready" and its UI is hidden when keys are missing.
- **CORS:** regex allowlist for `*.emergent.host`, `*.emergentagent.com`, `*.emergent.sh`, `*.exp.direct`, `*.vibelive.vip` over https plus `http://localhost` / `http://127.0.0.1` with any port; `allow_credentials=False`.
- **Moderation & safety:** regex + LLM text/image checks (`check_text`, `image_is_safe`, `llm_ask`), frame moderation for lives, autopauses, auto-hide thresholds for reported posts/comments/chat, ban types (`BAN_MSGS`), appeals, age separation (minor vs adult), AI usage rate helper `ai_limit()` (in-memory).

## 4. Frontend architecture

- **Stack:** Expo SDK 58 (`expo-router` file routes), React 19.3, React Native 0.88, React Native Web 0.21, TypeScript strict (`tsconfig.json` extends Expo base), TanStack Query, Reanimated 4.7, expo-video/audio/image, LiveKit (`livekit-client`, `@livekit/react-native`), `react-native-purchases` (RevenueCat), `expo-apple-authentication`, `@mediapipe/tasks-vision`.
- **Routing:** `app/_layout.tsx` wraps ErrorBoundary → QueryClientProvider → KeyboardProvider → AuthProvider → Stack and global overlays (PresenceBeat, CallWatcher, AlertsBell watcher, i18n patch, etc.). Tabs: `(tabs)/index` Home, `explore`, `live`, `buddies` (Interactions/chats), `profile`. Stack screens include `stream/[id]`, `stream/new`, `post/[id]`, `post/new`, `chat/[id]`, `call/[id]`, `glimpse/[uid]`, `glimpse/new`, `tribe/[tag]`, `wallet`, `rewards`, `games`, `admin`, `settings`, `edit-profile`, `edit-page`, `contacts`, `alerts`, `feedback`, `safety`, `my-reports`, `follow-requests`, `replay/[id]`, `sounds`, `gift-studio`, `gift-media`, `vision-lab`, `perf-lab`, `ai-buddy`, `tutorial`, `import`, `privacy`, `forgot`, `login`, `user/[id]`, `user/follows`.
- **API layer:** `src/api.ts` — `BASE = EXPO_PUBLIC_BACKEND_URL`, bearer token in secure storage (`loadToken/saveToken/clearToken`), automatic media-token refresh hourly, 401 handling, 403 banned handling, typed models mirrored from Pydantic (no codegen), `uploadForm` helper (`src/utils/upload.ts`), `imgSrc()` builds media URLs with the short-lived media token, SSE helper. `src/auth.tsx` holds session state for email/password, Google (Emergent OAuth session exchange), Apple, registration with birthday/language.
- **Design system (must preserve):**
  - Brand: VlBΞ name, `BrandName.tsx` (holographic gold shimmer on native via MaskedView, CSS gradient on web), `GoldLogo.tsx` (flowing gold logo with gyro/touch parallax), gold ribbon for security, launch intro, logo loader.
  - Liquid glass: `src/glass/` (materials, `Surface.tsx` with iOS 26 `expo-glass-effect`, web blur, Android/low-power non-blur fallback, haptics off by default, FPS-aware tier, Reduce Transparency/Motion), `controls.tsx`, `containers.tsx`, `social.tsx`, `TabBar.tsx`, `AppearancePicker.tsx`; `theme.makeStyles` auto-glassifies legacy styles.
  - Theme: `src/theme.ts` light/dark tokens, 12 selectable palettes + 7 seasonal schemes + custom palette + shared schemes + "VlBΞ Sync" temp palette; default palette "jewel".
  - Note: `design_guidelines.json` is an older TapIn neo-brutalist template and no longer matches the live brand. Treat `theme.ts` + `glass/` + BrandName/GoldLogo as the source of truth.
- **Key client modules:** `src/presence.ts` (online/away/DND/invisible, heartbeat), `src/liveSession.ts`, `src/liveCamera.ts` (lens/mirror/zoom store), `src/liveTiles.ts` (rect registry so LiveKit tracks are not remounted when layout changes), `src/liveUI.ts` (live modes), `src/liveMixer.ts`, `src/videoQuality.ts` + `src/smartStream.ts` (SmartStream modes, adaptive fallback), `src/giftSound.ts`, `src/glimpses.ts`, `src/vision/` (engine.web.ts WebGL+MediaPipe, engine.native.ts bridge; types/store), `src/vibe`-related helpers, `src/iap.ts` (RevenueCat consumables), `src/perf/` (performance lab), `src/i18n/` (runtime Text/TextInput patch + 1,376 strings), `src/share*.ts`, `src/addToCalendar.ts`, `src/navigation.ts`.
- **Native module `modules/vlbe-vision`:** iOS (`VLBVisionProcessor.m`, `VlbeVisionModule.swift`, podspec) and Android (`VisionFrameProcessor.kt`, `VisionStore.kt`, `CamCtl.kt`, GLES2 fragment shader asset, Expo module config) — beauty/filters/background/silhouette, camera controls (zoom/torch/exposure via CamCtl), device vitals. Requires a new native build; not exercisable in Expo Go or this Linux VM.
- **Build config:** `frontend/app.json` — display name `VlBΞ`, scheme `frontend`, iOS `com.emergent.socialglow.wfyyco` build 3 with privacy manifest, Apple Sign In, permission strings, LiveKit/WebRTC plugins + ProGuard rules; Android package same id, versionCode 3, adaptive icon, permissions. **Do not change bundle/package ids.**
- **Protected template files** (per `README.md`): `frontend/metro.config.js`, `frontend/scripts/**`, `frontend/tsconfig.json`, `frontend/eslint.config.js`, platform keys in `.env`, `backend/pytest.ini`. Never create `eas.json`.
- **Web build:** served by Metro (`yarn expo start --port 3000`); public host maps `/api/*` → backend 8001, everything else → Metro 3000. All API paths must go through `/api`.

## 5. Configuration map (names only; values are never recorded here)

Backend env names read by code:
`MONGO_URL`, `DB_NAME`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `OWNER_*` (owner constants are in code),
`EMERGENT_LLM_KEY`, `EMERGENT_EMAIL_KEY`, `EMAIL_FROM_NAME`, `APPLE_AUDIENCES`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`,
`INTEGRATION_PROXY_URL`, `PUBLIC_APP_URL`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (see `.emergent/stripped_env_names`),
`STRIPE_API_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYPAL_*`, `RAZORPAY*`, `RC_WEBHOOK_*`, `TWILIO_*`, `ELEVENLABS_API_KEY`, `FREESOUND_API_KEY`,
`GIPHY_API_KEY`, `YOUTUBE_API_KEY`, `PERPLEXITY_API_KEY`, `FAL_KEY`/Universal Key (gift media), `SENDGRID_API_KEY`/`SENDER_EMAIL` (legacy path in `integrations.py`).

Frontend env names (only `EXPO_PUBLIC_*` reach the app bundle):
`EXPO_PUBLIC_BACKEND_URL`, `EXPO_PUBLIC_GIPHY_API_KEY`, `EXPO_PUBLIC_REVENUECAT_TEST_API_KEY`, `EXPO_PUBLIC_REVENUECAT_IOS_API_KEY`, `EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY`
(plus Metro/tunnel settings `EXPO_TUNNEL_SUBDOMAIN`, `EXPO_PACKAGER_HOSTNAME`, `EXPO_PACKAGER_PROXY_URL`, `METRO_CACHE_ROOT`, `EXPO_USE_FAST_RESOLVER`).
`EXPO_PUBLIC_RC_ANDROID_KEY` exists in `.env` but is not read by code — unused legacy name.

Backend `.env` at import contains only: `MONGO_URL`, `DB_NAME`, `JWT_SECRET`, `ADMIN_EMAIL`, `EMERGENT_EMAIL_KEY`, `EMAIL_FROM_NAME`, `APPLE_AUDIENCES`.
Everything else is either injected by the Emergent runtime (e.g. `EMERGENT_LLM_KEY`, `ADMIN_PASSWORD`, LiveKit/Stripe keys in production) or not configured in this preview → those features stay hidden/disabled, as designed.

## 6. Data flow examples

- **Login:** `POST /api/auth/login` → Argon2 verify → JWT → `saveToken` → `GET /api/auth/me` → React Query caches user. 15-min lockout after 5 failed attempts per email.
- **Post media:** upload → `POST /api/upload` → path → `POST /api/posts` stores path → `<Image source={imgSrc(path)}>` → `/api/files/{path}?token=<media JWT>` → visibility check → object storage.
- **Live:** host creates stream → optional LiveKit room + token → native camera track via vlbe-vision processor → viewers join LiveKit or snapshot polling → chat/gifts via REST + polling `/streams/{sid}/live` → gifts atomically debit coins, credit diamonds, ledger entries, realtime gift events → end live → replay/clip posts.
- **Money:** coins packs (RevenueCat webhook on phones; Stripe/PayPal/Razorpay on web; admin coin-claims for missing store purchases) → coin wallet → gifts/subscriptions/boosts → diamonds → adult creators request cash-out (PayPal/Cash App/UPI/manual) → admin review → 10% platform fee to owner diamonds.

## 7. Existing operational notes

- Preview pod runs `mongodb`, `backend` (uvicorn port 8001, `--reload`), `expo` (Metro port 3000) under supervisord; API public preview sits in front of both (`/api/*` → 8001).
- `.emergent/cron/*` are Emergent platform cron helpers for webhook dispatch; not used locally.
- The imported working tree had uncommitted edits in `.emergent/*`, `backend/.env`, `frontend/.env`, `frontend/modules/vlbe-vision/**`, `frontend/src/liveCamera.ts`, `frontend/src/vision/engine.*.ts`, `frontend/yarn.lock` (matches the latest "Camera tools" iteration 107 work). Those edits are included in the baseline import commit.
