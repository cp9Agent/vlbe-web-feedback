# BuddyStream — PRD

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
