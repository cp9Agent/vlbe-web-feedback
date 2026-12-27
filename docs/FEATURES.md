# VlBΞ: Multistream — Feature Inventory

Every feature found in the imported code is listed here with its main code locations.
The source of truth for history is `memory/PRD.md` (iterations 1–107). This list is the
contract of functionality that must keep working.

Legend: ✅ fully present in code; ⚙️ present but needs external keys/native build; 🧪 present but
not verified in this Linux workspace.

## Accounts, auth and identity
- ✅ Email + password sign-up (18+ / 13–17 age capture, language capture, Argon2 hashing, password ≥ 6 chars) — `server.py` `/auth/register`, `app/login.tsx`, `src/auth.tsx`.
- ✅ Email + password login with 5-failure/15-minute lockout — `/auth/login`.
- ✅ Google sign-in via Emergent OAuth session exchange — `/auth/session`, `auth.tsx`.
- ⚙️ Sign in with Apple (JWKS verify, token revoke, unlink) — `/auth/apple`, `AppleSignIn.tsx`; needs `APPLE_TEAM_ID/KEY_ID/PRIVATE_KEY`.
- ✅ Password reset by emailed 6-digit code (15 min, 5 tries, sessions revoked) — `/auth/forgot`, `/auth/reset`.
- ✅ Phone verification gate — ⚙️ Twilio.
- ✅ Linked login management (email/google/apple link/unlink with one-method-minimum), sign out everywhere (`token_version`), account deletion (+ Apple revoke), data export.
- ✅ Demo accounts (`@buddystream.app`) only outside production.
- ✅ Session: 7-day JWT, short-lived (2 h) media-only tokens; secure storage.

## Profiles, social graph and presence
- ✅ Profiles (`GET /users/{uid}`), edit profile, avatar editor (gallery/camera, crop/rotate, 1024 JPEG), bio, name/@ colors, name style/fonts/glow, page style editor (backgrounds, theme/AI art, card/border/button/text colors, section order/hide).
- ✅ Follow / unfollow, follow requests for private accounts (`is_private`), follow lists.
- ✅ Private accounts: locked profiles/posts/media/Glimpses/feed for non-approved users.
- ✅ Blocks (chat, call, general), block list.
- ✅ Presence: online/away/dnd/busy/chat/invisible, away messages with expiry, presence privacy (everyone/followers/friends/nobody), heartbeat, status dots (`src/presence.ts`, `Presence.tsx`).
- ✅ Theme song (Deezer preview / upload), Family emblem + emoji + family name, Family leaderboard, Family badge tiers (bronze/silver/gold), anniversary silver/gold gifts.
- ✅ Top 8 friends, profile trophies, VibeLevel card, badges, gifter medals (🥇🥈🥉), game champ pill.

## Home feed, posts and comments
- ✅ Feed (For you / Following, topic filter, blocked/private filtering), post detail, user posts, saved lives / replays, public share pages `/api/p/{pid}`, `/api/s/{sid}`.
- ✅ Posts: photo, video (with generated thumbnail), text/short take, live replay, clips (`clipped_by`), repost, source tag.
- ✅ Comments: text, GIF (GIPHY client-side), picture, voice note (with transcript), replies (`parent_id`), emoji reactions, best-comment sort, per-owner comment toggles.
- ✅ Interactive posts: poll, this-or-that, hot take, quiz, countdown, Vibe Versus (opponent consent, 24 h vote), comment games (caption_this, wrong_answers, guess_song, pick/vote), Vibe Check meter.
- ✅ Explore: trending, schedule calendar, streaks leaderboard, tribes leaderboard, scheme gallery, games leaderboard, YouTube trending (⚙️ key), news alerts.
- ✅ Themes/schemes: palettes, seasonal schemes, custom scheme editor, shared schemes gallery/votes, Scheme of the Month, scheme gifting, in-live scheme match.

## Chat, calls and safety in messaging
- ✅ 1:1 chat, conversation list, message requests (accept/decline), typing/read functionality per PRD, message media/voice notes.
- ✅ Clip reaction/reply DMs, rating admin replies, report_update DMs, staff support threads.
- ✅ Audio/video calls: signaling, incoming call polling, first-call approval, LiveKit media (⚙️), live calls (`/streams/{sid}/call`), call watcher overlay.
- ✅ Safety: spam/scam checking (Jev), text moderation, auto-hide on reports, banned account read-only mode, appeal chat.

## Live streaming (core)
- ✅ Go live (`/streams`), scheduled lives + reminders + .ics/calendar sync, best-time tips, join alerts, weekly highlights, streak rewards/shields/nudges, missed recap, live recap share cards/PNGs, recap emails.
- ✅ Host controls: titles/categories/covers, pause, end, guests (up to 8 guest boxes / audio-only speakers), host invite/approve/kick/mute, make security, viewer kicks, subscriber-only chat, gift goals, wallpapers with AI safety check, green-screen wallpapers (rembg), filters, sound board pads, gift sound/anim toggles, live polls, full-screen mode, clean mode, Auto layout modes.
- ✅ Streaming engine: snapshot mode (frame-seq polling, SmartStream auto/ultra/hd/balanced/saver/audio with hysteresis, adaptive quality, host recovery window, StreamHealth diagnostics, ConnectionTest `/net/ping|probe`).
- ⚙️ LiveKit media: tokens, host/guest tracks, audio mode, simulcast/dynacast, adaptive stream, E2EE-style audio settings, camera controls (flip, mirror, pinch zoom, tap focus, presets, torch, exposure, webcam picker), external ingress (OBS/any camera), guest sync (`lk_guest_sources`), LiveKit status/history admin tools.
- ✅ Live split-screen grid (`LiveGrid.tsx`): auto/split_v/split_h/spotlight/classic, host-synced order/spotlight, per-tile mic/quality/gift totals, double-tap spotlight, gold speaking glow, tap tile to gift.
- ✅ Live battles: challenge another live host (3/5/10 min), accept/decline/cancel/end, rematch, shared vote bar (taps + gifted coins), teams (guests), battle wins, supporters/MVP.
- ✅ Lives keep running while browsing (LiveDock), away pause, auto-end 2 h/no heartbeat/app close.
- ✅ Clips: record host frames (background upload), ClipEditor (range or highlights), post clip, early stop, 2+ user auto-clip guard, clip preview thumbnail.
- ✅ Live chat: text, gifts, likes, reactions, translations (long-press), tier celebration confetti, family colors/avatar frames, translated chat, hidden spam, security gold ribbon.
- ✅ Viewer list, followers list, top supporters/gifters boards (live/week/all-time), Gifter Board sheet.
- ✅ VlBΞ Sync (share vision look with guests), live vision sync, gift-triggered flare/fusion.

## VlBΞ Vision (camera engine)
- ✅ Web engine: LiveKit `TrackProcessor` + WebGL shader + MediaPipe selfie segmenter/landmarks (CDN), grades, beauty, makeup, background blur/color/photo/scenes, silhouettes, virtual lighting, depth blur, AI Director, Fusion, adaptive quality, fail-safe, `/vision-lab` (admin).
- 🧪 Native engines: iOS Core Image/Vision processor, Android GLES2 + ML Kit; beauty, grades, backgrounds, lighting, no landmarks on Android.
- ✅ Settings persistence (`/me/vision`), custom filters, signature look, every-live preset, marketplace (`/vision/market`), favorites/recent/search, hold-to-compare, master off.
- ✅ Camera controls shared across host/guest/calls (`src/liveCamera.ts`, native `CamCtl.kt`, Swift module).

## Gifts, wallet, monetization
- ✅ Virtual gifts (14 built-in + studio/AI assets): tiers/rarities, combos, 3D art/sounds, gifting in lives (to host or guest), Glimpses, gift goals, gift claims idempotency (`event_id`), top gifters, weekly gifter rewards/shout-outs, thank-you DMs.
- ✅ Cinematic Gift Engine: 7 rarities, stinger sounds, quality levels, Gift Studio admin CRUD/publish/versioning, CinematicOverlay video cues, Gift Media AI generation (⚙️ fal key), showroom, sender spotlight.
- ✅ Wallet: coins, diamond balance (private to self/admin), transactions ledger, receipts, store purchase list, "Missing coins?" restore + admin claims.
- ✅ Buying coins: RevenueCat consumables on iOS/Android (⚙️ store products + keys), Stripe Managed Payments on web (⚙️ key + webhook secret), PayPal, Razorpay (⚙️ keys), coin packs `coins_100/550/1200/6500`.
- ✅ Creator earnings: diamonds from gifts, 10% platform fee, cash-out requests (PayPal/UPI/Cash App/manual), admin review/payout locks, owner earnings report/check request, admin wallet.
- ✅ Subscriptions: monthly coin-priced subscriptions, subscriber badges/chat access, family names/colors/emblems, tiers, celebrate, anniversary gifts, admin gift conversion.

## Glimpses (24 h stories)
- ✅ Create text/photo/video/ReVibe Glimpse, audience all/close friends, expiry, rate limit; feed, per-user, viewers analytics, likes/reactions/replies(DM)/mentions, delete, mute, report, gifts to Glimpses, thank-you DMs.
- ✅ Stickers: poll, question (private answers), mention, countdown, GIF (GIPHY), music (Deezer); max 6 rules.
- ✅ Live Glimpse auto-posted on go-live and hidden when live ends; GlimpsesRow rings; Highlights/archive phases not yet built (Roadmap).

## Interactions tab: Gamer Match, Tribes, Games
- ✅ Gamer Match: gamer card (games/platforms/style/clip), swipe deck with filters, matches → chat, Squad Up Live, block/report.
- ✅ Tribes: hashtag communities, create/join/leave/browse, group chat, tribe events (game nights, RSVP, reminders, ICS/device calendar), tribe leaderboards, weekly trophies/shelf, tribe badges.
- ✅ Comment games leaderboard (`/games`), weekly winners, Game Champ pill.

## Rewards and levels
- ✅ Vibe XP: levels 1–100, ranks, badges, daily caps, 3 weekly challenges, weekly XP leaderboard (`/rewards`, `/me/xp`).
- ✅ Weekly highlights, streak leaders, streak milestone coins, streak shield, shoutouts, top supporters.

## AI features (Emergent LLM + partners)
- ✅ AI writer (captions/bios/live titles), AI images (banners, post art, live covers, wallpapers, AI icons/splash), AI category and topics, AI Buddy chat (⚙️ Perplexity), Speech-to-text (⚙️ OpenAI via Emergent), TTS voices (⚙️ ElevenLabs), translations (UI + content cache).
- ✅ Jev helpers: spam/scam flags, best comments, chat filtering.

## Safety, moderation and admin
- ✅ Reports for post/comment/chat/message/user/stream/Glimpse (8 reasons), grouped admin report cards, repeat-offender flags, auto-hide thresholds, second-look requests, review ETA, reporter DMs/My Reports/Safety center.
- ✅ Age rules: 13+ registration, teen/adult separation everywhere, one-time birthday gate, report-age → admin ban + authority evidence record, teen feature restrictions.
- ✅ Automatic moderation: regex + LLM for solicitation/hate/threats/nudity, image safety for wallpapers/avatars/covers, live frame moderation with auto-pause, bot/fake-viewer detection, login ban sweeps.
- ✅ Admin control screen: Users, Setup (LiveKit status/history, reviewer account), reports, support inbox (tags, saved replies, reply stats/trend, ratings, overdue alerts), live monitoring, payouts, age reports, appeals, coin claims, review leaderboard, security digest, feedback list, gift studio, perf lab, vision lab.
- ✅ Admin permissions enforced server-side (`admin_only`/role checks); ghost admin hidden from users; owner private earnings.
- ✅ Compliance pass for App Store 2.5.19: removed unconfigured features/UI, hid unavailable payment/notification/sound options.

## Notifications, alerts, email, i18n, appearance
- ✅ Alerts center + bell, join alerts/nudges/support overdue, DMs from VlBΞ Admin, digest emails, weekly safety digest, Discord go-live webhook, push not implemented (roadmap).
- ✅ i18n: 1,376 UI strings, runtime translation patch, language gate/picker, translated posts/DMs/chat, AI translation cache.
- ✅ Appearance: light/dark, 12 palettes, 7 seasonal schemes, custom schemes, shared schemes, Liquid Glass settings, haptics, Reduce Motion/Transparency, wallpapers.

## Performance Lab (admin)
- ✅ `/perf-lab`, FPS/frame time/drop/heap/thermal/startup stats, network probe, floating PerfOverlay, stress tests, reports verdicts, crash/freeze logging (`/api/perf/crash`, admin perf routes), Smart Live Quality caps.

## Platform / compatibility surface
- ✅ iOS + Android native builds via Expo config (`app.json`), bundle ids preserved, native tabs on iOS 26, permission strings, privacy manifest.
- ✅ Web at www.vibelive.vip target: Expo web, browser camera/mic via WebRTC, web checkout; backend CORS allowlist includes `vibelive.vip` (note: the domain itself currently showed a parked/verification page when checked from this VM — DNS/hosting to be confirmed by you).
- ✅ Accessibility/visual audits: existing JS audit scripts `tests/glass_audit.js`, `contrast_audit.js`, `rim_audit.js`.
- ✅ Backend: 310 routes (see `docs/API_ROUTES.md`).
