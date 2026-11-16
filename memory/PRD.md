# TapIn — PRD

## Original problem statement
Make an app similar to Skype, AIM by AOL, Facebook and Instagram. User friendly, simple yet elegant. Make it similar to Twitch where people can also live stream.

## User choices
Feed with photos + 1:1 chat + profiles/follow, AIM-style chat-first, photo-first; email/password and Google login; photo uploads (Emergent Object Storage); chat refreshes every few seconds; light + dark theme with a retro AIM yellow accent.

## Architecture
- Expo Router (SDK 58) frontend: tabs Home / Live / Buddies / Profile (NativeTabs on iOS 26+), stack screens chat/[id], user/[id], post/new, post/[id], stream/new, stream/[id], edit-profile, login.
- FastAPI + MongoDB backend (/api), JWT + Emergent Google sessions share one Bearer token, Emergent Object Storage for images (/api/upload, /api/files/{path}?token=).
- Seeded demo users (password demo1234): maya, leo, ava, sam @buddystream.app.

## Implemented (2026-06)
- Sign up / log in with email, Google login
- Photo feed with buddies row, double-tap like, comments, photo posts
- AIM-style buddy list (recent chats, online/offline, discover), away messages, last seen, 1:1 chat
- Profiles: stats, follow/unfollow, photo grid, edit profile with avatar upload, logout
- Live: 2-column live grid, go live (title, category, cover), viewer counts, live chat, end stream
- **MOCKED**: live video (cover image shown instead of a real video stream)

## Backlog
- P0: Real live video streaming (e.g. LiveKit/Agora/Mux, needs a development build)
- P1: Stories (24h), photo/video in chat, voice & video calls (Skype-like), read receipts/typing indicator
- P2: Notifications inbox, tipping/subscriptions for streamers, explore/search page, blocking/reporting

## Iteration 7-8 additions (Jun 2026)
- 3D-rendered gift artwork (assets/gifts/*.png, generated via Gemini Nano Banana + rembg) with idle 3D motion; video-game style full-screen reveal (shake, rays, shockwave rings, tier title). Streamer toggles for gift sound and gift animations.
- Live: press-and-hold heart likes (POST /streams/{sid}/like, likes in live state).
- Feed: video posts (expo-video), "via Instagram/Facebook" source tag, share sheet + copy link (public share page /api/p/{pid}), owner/admin delete.
- Comments: GIF (GIPHY search when GIPHY_API_KEY set, starter pack otherwise; GIF from phone), pictures with captions, voice notes (expo-audio). Owner toggles + viewer "what I see" toggles in Settings.
- Instagram/Facebook linking screen (/import) via Meta Graph API — needs META_APP_ID/META_APP_SECRET (not set).
- Message requests (accept/decline), audio/video calls only to people you follow with first-call "Allow & answer" (signaling only — real media needs LiveKit keys), blocks for chat/calls with Settings > Blocked list.
- Ghost admin @arelmasin: invisible, admin control screen, free test gifts.
- Streamer subscriptions: price in coins per 30 days, subscriber ★ badge in live chat; TapIn's 10% taken at cash-out.
## Pending
- LiveKit keys for real call/live media (needs native build), GIPHY key, Meta app keys, valid Stripe key; ring-when-closed needs push notifications; nudity-warning persistence + post-login final warning retest.
## Iteration 9 (Jun 2026)
- Subscriber-only live chat toggle (host ★ button); non-subscribers get 403 with a friendly message.
- Nudity warning persisted (warning_until on stream); ban applied by sweep/login even if host ends or restarts the live; login returns notice so the final-warning modal shows immediately.
- LiveKit wired: POST /api/livekit/token, LiveRoom.native.tsx (calls: audio+video; live streams: host mic audio to viewers; video still snapshot-based so AI safety scans keep working). Needs LIVEKIT_URL/API_KEY/API_SECRET + native build. Web/Expo Go fall back gracefully.
- Stripe key still invalid (user skipped key entry).
