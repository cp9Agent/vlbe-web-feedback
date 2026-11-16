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

## Iteration 17-18 (Jun 2026)
- Profile style editor: colour wheel (reanimated-color-picker) for name/@ colours, 8 name fonts, glow, page background (theme/solid/gradient/photo, AI art), card/border/button/text colours, reorder/hide sections, "show name style everywhere" toggle (posts, comments, live chat, buddy list).
- AI (Emergent key): writer for captions/bios/live titles (Claude Sonnet 5.5 / GPT-5.6 Terra / Gemini 3.1 Pro), TapIn Buddy AI chat (+Perplexity sonar — needs PERPLEXITY_API_KEY), Nano Banana images for banners/post art/live covers/backgrounds.
- Speech: STT gpt-4o-mini-transcribe (/api/stt) — dictation in chat & captions, talk to Buddy, transcripts under voice comments. TTS ElevenLabs (/api/tts) — host live-chat comment reader (on/off), read posts aloud, Buddy voice — needs ELEVENLABS_API_KEY.
- Jev: spam/scam flag on message requests, auto live category, hide spammy live chat, best comments first, post topic tags + Home topic filter.
- Live: 5 guest boxes (request→accept or host invite; snapshot video), host/security mute & kick guests, kick viewers from the live, "Make security" from chat name sheet.
- Age: birthday at sign-up (13+), one-time birthday gate for existing users; 18+ and 13-17 fully separated; teens can't buy coins/gift/cash out/subscribe/go live/join guest boxes; "report age" → admin Age tab → permanent ban + evidence record for authorities (filing is manual).
## Pending
- ELEVENLABS_API_KEY, PERPLEXITY_API_KEY, LiveKit keys, valid Stripe key, Meta keys; ID verification provider (user chose birthday + ID check — ID check not built); push notifications & Apple Sign-In (need Firebase file / Apple setup).

## Iteration 19-20 (Jun 2026)
- "Buddies" tab renamed "Interactions".
- Streamer family name (Subscriptions card → family-name-input); shows on streamer profile; subscribers show "👪 X family" in the live-chat profile sheet (GET /users/{uid}?family_of=host).
- Age separation extended to stream chat, comments, messages, frames, like, repost; teens hidden from Go Live/wallet/cash-out/subs/gifts/streamer level; register returns is_minor.
## Pending / next
- ELEVENLABS_API_KEY and PERPLEXITY_API_KEY saved values are INVALID (13 chars, 401) — re-request via secrets card.
- User asked to add SendGrid, PayPal, Razorpay, Twilio — purposes being confirmed (proposed: SendGrid welcome/reset/receipt emails; PayPal+Razorpay coin purchases (+optional cash-outs); Twilio phone verification (+optional text alerts)). Call integration_expert for each.
- Family name stays when subscriptions are turned off (field hidden) — minor.
