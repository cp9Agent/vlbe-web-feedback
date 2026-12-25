# VYBE (formerly TapIn) — PRD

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

## Iteration 21 (Jun 2026) — SendGrid, PayPal, Razorpay, Twilio (code in backend/integrations.py)
- SendGrid (SENDGRID_API_KEY, SENDER_EMAIL): welcome email, /auth/forgot + /auth/reset (6-digit code, 15 min, 5 tries, sessions cleared), purchase receipts, weekly activity digest (opt-in, Settings).
- PayPal (PAYPAL_CLIENT_ID, PAYPAL_SECRET, PAYPAL_MODE=sandbox|live): coin checkout (Orders v2, capture on status poll), automatic payouts when admin approves a PayPal cash-out.
- Razorpay (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, INR_PER_USD): ₹ Payment Links, credited via status poll or /api/payments/razorpay/webhook; RazorpayX UPI payouts (RAZORPAYX_KEY_ID/SECRET/ACCOUNT_NUMBER).
- Twilio (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE, TWILIO_FROM_NUMBER): phone verification gate for new sign-ups, "text me when people I follow go live" (max 1 per streamer per 6h).
- All are inactive until keys are set (UI shows "isn't set up yet"). Emergent Google sign-in already present (login "Continue with Google").
- RevenueCat (Iteration 22): App Store / Google Play coin packs (store product IDs = pack ids coins_100/coins_550/coins_1200/coins_6500). Frontend src/iap.ts (EXPO_PUBLIC_RC_IOS_KEY / EXPO_PUBLIC_RC_ANDROID_KEY, native builds only), wallet "App Store/Google Play" method; coins granted only by POST /api/webhooks/revenuecat (RC_WEBHOOK_AUTH header + optional RC_WEBHOOK_HMAC_SECRET), idempotent via order_id rc_{transaction_id}.
- Iteration 23: app renamed TapIn → VYBE (display name + all user-facing text; slug/bundle IDs unchanged). Family name tag (👪X) beside subscriber names in live chat (stored as `fam` on chat message). Weekly Top Supporters board on profiles (GET /api/users/{uid}/top-supporters, last 7 days of gifts, top 10).
- Iteration 24: logo now red (theme token 'logo' #C8322F light / #E04A43 dark); palette softened to muted jewel tones (sage, terracotta, dusty rose, ochre, teal); family tag in chat = white on dark pill; top-supporters filters hidden users before the top-10 limit; data export file renamed vybe-my-data.json.
- Iteration 25: Owner account arelmasin@gmail.com (OWNER_EMAIL in server.py) is now an admin (hidden) and gets 10,000 free coins per second (lazy top-up on sign-in / wallet use, capped at 1e12). Admin wallet: "Mail my profits" creates a check request to Arel Cain-Levy, 511 W. Main Street, Appalachia, VA 24216 (db.owner_payouts; mailing is done manually — no check-mailing service connected). Existing ADMIN_EMAIL admin kept.
- Settings: colour schemes (Muted jewel default, Ocean, Sunset, Forest, Berry, Classic neon; theme.ts PALETTES, saved in storage palette_pref) and app wallpaper (PUT /api/me/wallpaper, AI vision check rejects nudity/violence/racism; shown behind the 4 tabs with a tint).
- Live: host "Wallpaper from gallery" in the filter panel (PUT /api/streams/{sid}/wallpaper, same safety check); viewers see the wallpaper full-screen with the host video in a framed window.
- Iteration 26: per-gift synthesized sounds (assets/sounds/g_<giftid>.wav, src/giftSound.ts maps by gift id); bigger gift animations (rays+glow pulse for all tiers, extra rings, signature moves for star/diamond/trophy/world/universe, longer durations). Palette picker highlight now syncs after reload.
- Iteration 27: viewer Clip button on lives (clip-live-button) → POST /api/streams/{sid}/clip records next ~15s of host frames (1/s) into storage and posts straight to the streamer's Saved Lives (kind live, live.clip=true, frames[], clipped_by); PostCard plays frames as a slideshow with '🎬 CLIP · clipped by: @user' strip (tap opens clipper's profile). 30s cooldown per viewer per stream.
- Iteration 28: admin (@user_34ee88) = security on every live; cannot be blocked/kicked/muted (403). Admin gifts credit streamer admin_gift_coins -> POST /api/wallet/convert-admin-gifts {to: coins|boost}; boost = priority cash-out review. Kick button hidden for VYBE security.
- Iteration 29: custom gift sounds + 8-pad sound board (Freesound sound effects, Deezer song previews, upload/record; AI transcribes + title check for hate), /sounds screen; guest request cancel; lives keep running while browsing app (LiveDock pill, away pause, ends on app close/2h no heartbeat); green-screen wallpapers (rembg u2net_human_seg composites each frame server-side).
- Iteration 30: real-sounding gift sounds regenerated (14 g_*.wav), viewer can stop a clip early (POST /streams/{sid}/clip/stop), privacy: media-only short-lived tokens in media URLs (session token no longer in URLs), per-user Data sharing switches (AI/voice/alerts + master off; safety checks always on), sign out everywhere (token_version), improved export, privacy policy page /privacy.
- Iteration 31: gold 3D ribbon for live security (chat + join notice), sound board tap play/stop (10s auto-stop, stop broadcast), custom gift sounds 5s max, admin block button = permanent ban/unban, banned accounts read-only + Contact admin appeal (POST /api/appeal -> DM to admin), streamer viewer list (tap view count, GET /streams/{sid}/viewers), gift sounds loudness-normalized, media tokens carry token_version.
- Iteration 33: lower-latency snapshot lives (back-to-back capture ~2-3fps, 400ms frame-seq poll), host keeps live camera (green-screen result in small 'Viewers see' box), LiveKit voice-chat audio mode w/ echo cancellation/noise suppression, effects don't override live audio session; viewer counts = active viewers (ghost excluded); appeal admin chat header.
- Iteration 35: replay frames skip paused lives + drop recent frames on moderation pause; appeals list for all admins; auto-clip needs 2+ distinct users; feedback button (/feedback, admin review list), alerts bell (/alerts, auto changelog CHANGELOG synced on startup + admin events), Discord go-live webhook (Settings), OBS/any camera/Meta glasses guidance in game sheet.
- Iteration 36: edit-profile name/@username colour (PUT /me/name-colors), viewer clips untimed (5-min cap) + ClipEditor (pick range or VYBE highlights; GET /streams/{sid}/clip/{job}, POST .../post), feedback idea voting (GET /feedback/ideas, POST /feedback/{id}/vote; admin list sorted by votes), 3 new changelog alerts.
- Iteration 37: hidden 10% cash-out fee in diamonds credited to owner (@user_34ee88) diamonds_balance/platform_diamonds (owner exempt); clip capture uploads in background (steady 1fps), stop after live end returns job_id, editor opens when live ends mid-clip, name-colors null style fix + uppercase, kicked check on clip post.

## Iteration 39 (contacts, live calls, join alerts)
- /contacts/match (5/hr), /streams/{sid}/followers, /streams/{sid}/call (accept ?mode=on|off), /streams/{sid}/join-alert (15 min caps; live users skipped), /me/join-alerts. Email via Emergent managed Resend (EMERGENT_EMAIL_KEY, EMAIL_FROM_NAME). Live calls auto-end with live/guest box/offstream slot.
- Explore tab, diamonds visible, top-3 trophies, bot detection (warn then ban), owner weekly earnings chart, rename to VYBΞ.
- Pending: valid LIVEKIT_URL/KEY/SECRET, FREESOUND_API_KEY (401), YOUTUBE_API_KEY, Twilio for SMS.
- Iter 42: best-time tips (/me/best-times, 1 vote per follower per date+hour, min 3), live countdown on profile, recap share. Keys: all 8 secrets hold the same 13-char value (invalid).
- Renamed app to VlBΞ (BrandName component draws lowercase l in regular font since graffiti font is caps-only). Store listing name: 'VIBΞ: multimedia'. Remind me, recap PNG, streak badge built (iter 43).
- Iter 44: streak leaderboard (/explore/streaks), remind-me users get join alert at scheduled start, AI graffiti icon/splash, iso() now always UTC offset.
- Iter 45: streak milestone coins (3:100,6:250,12:600,26:1500,52:4000; streak_rewards unique idx), /explore/schedule calendar tab, /brand-preview admin screen.
- Iter 46: streak shield (200 coins, 1 per 8 wks, /me/streak-shield), calendar sync (expo-calendar native, .ics web), weekly highlights card (/me/weekly-highlights).
- Iter 47: weekly highlights PNG, fan shoutouts (/me/shoutout posts card, alerts fan), Sunday streak nudges (kind nudge in /me/join-alerts).
- Iter 49: logo neon orange #FF5F1F, profile header @username uses handle_color, gift banners/fullscreen show sender avatar+name with top-3 trophy. Nudge used-once, shoutout lock released on failure.


## Iteration 50 (Nov 2026)
- Interactions › Gamer Match: gamer card (games/platforms/style), swipe deck (left pass / right match), matches → chat, hashtag tribes (create/join/leave/browse, swipe within tribe). Collections: gamer_profiles, gamer_swipes, tribes, tribe_members.
- Family emblem (upload or custom shape/colours/letters) + family emoji in subscription setup (PUT /api/me/family); badge next to host & subscriber names in live chat, profile and live user sheet.
- Host taps gift banner to thank gifter in chat; recap PNG shows Top 3 gifters podium; neon glow toggle for @username (style.handle_glow).
- App language: default English (US); any language AI-translated (POST /api/i18n/translate, cached in ui_translations, rate limited); sign up asks language (device language preselected); LanguageGate once for users without language_set; Settings › Language. Translate button on posts/DMs, long-press stream chat to translate (POST /api/translate).
- i18n works via src/i18n/patch.ts (routes RN Text/TextInput placeholder through tr()); only strings in src/i18n/strings.json are translated — run `node scripts/extract-strings.js` after changing UI text.

## Iteration 51 (Nov 2026)
- Tribe group chat: /tribe/[tag] screen; GET/POST /api/tribes/{tag}/messages (members only, rate limited, blocked/suspended hidden). Collection tribe_messages.
- Squad Up Live: POST /api/gamer/squad/{uid} (mutual match only, adults): joins match's live guest box (posts a chat notice to host) or invites match into your live (live_alert kind "squad"). Matches list shows LIVE + Join live / Squad up.
- Family Leaderboard: top-supporters rows include family badge `fb` for subscribers; board titled "FAMILY LEADERBOARD".
- LiveKit keys still invalid (identical placeholder values) — awaiting real values.

## Iteration 52 (Nov 2026)
- Family emoji: type/paste any emoji (whole-emoji capped, backend validates emoji-only, UTF-8 safe). Family perk: streamer picks a family chat colour; subscribers' live chat bubbles use it with an emblem-framed avatar (chat item `fav`).
- Tribe events (game nights): create/RSVP/cancel/ICS + add to phone calendar (addEventToCalendar). Collection tribe_events.
- Gamer deck filters: game, platform, play style.

## Iteration 53 (Nov 2026)
- Game night reminders: reminder_loop pings RSVP'd members 15 min before (live_alerts kind "game_night", banner opens /tribe/{tag}).
- Family badge tiers: subscriptions track `since` (unbroken run); bronze <90d, silver 90d+, gold 180d+ (sub_tier). Tier ring on framed chat avatar and family badge; subscribe sheet shows tier + days to next.
- Gamer card clips: pin own video/live-clip post (GET /api/gamer/my-clips, PUT /api/gamer/me/clip); swipe card shows clip tile → opens post.

## Iteration 54 (Nov 2026)
- Clip previews: video posts get a still frame (imageio-ffmpeg, cached in posts.thumb, generated on video post creation or lazily in clip_out).
- Tier celebrations: tier_celebrate() on live join/chat posts chat kind "tier_up" once per tier (subscriptions.celebrated_tier, reset on lapse); stream screen shows TierConfetti overlay.
- Tribe leaderboard: GET /api/tribes-leaderboard (active members 7d ×3 + game nights ×5 + members); Tribes tab "🔥 Liveliest" toggle.

## Iteration 55 (Nov 2026)
- Tribe badges: tribe_champions() (rolling 7-day leaderboard top 3, refreshed hourly) → gamer cards include tribe_badges; shown on swipe cards and Matches rows.
- Clip reactions: POST /api/gamer/clip-react {user_id, emoji} (matches only, emoji from fixed set) sends a DM referencing the clip and opens the chat; Matches clip tile opens react sheet.
- Anniversary gifts: streamer picks family_gold_gift (PUT /api/me/family gold_gift); when a subscriber's gold celebration fires, send_gold_gift atomically moves coins host→subscriber once (subscriptions.gold_gift_sent), ledger entries, chat line kind "thank_gift" and a DM; skipped if host lacks coins.

## Iteration 56 (Nov 2026)
- Tribe trophy shelf: award_weekly_trophies (reminder_loop, once per week) stores top 3 in tribe_trophies (week = Monday of finished week); GET /api/tribes/{tag} returns trophies + trophy_counts; TrophyShelf in tribe detail + compact in tribe chat.
- Reaction replies: clip reaction DMs carry kind/clip; recipient taps "Reply with my clip" → POST /api/gamer/clip-reply sends their pinned clip (rate limited).
- Silver thank-you: family_silver_gift (must cost less than gold); send_tier_gift handles silver/gold once each with retry.
- Settings colour schemes: added 6 bolder/masculine palettes (Gunmetal, Midnight navy, Tactical olive, Racing carbon, Leather & bourbon, Arctic steel) in src/theme.ts PALETTES.
- Small fixes: trophy shelf "1 night" plural; "Reply with my clip" hides after you've replied.

## Iteration 57 (Nov 2026)
- Scheme preview: tapping any colour scheme opens SchemePreviewModal (sample screen) with Apply / Not now.
- Custom scheme: CustomSchemeEditor (5 colour-wheel pickers + live sample); stored locally (custom_palette) as palette id "custom" (theme.ts accentsFrom/setCustomPalette).
- Scheme sharing: Settings switch → PUT /api/me/scheme {label, colors[5]} / {clear}; profile shows "Use X's scheme" (SharedSchemeButton) → preview → applies as custom; POST /api/users/{uid}/scheme/applied counts uses (shown to owner).

## Iteration 58 (Nov 2026)
- Scheme gallery: GET /api/schemes/gallery (most-used shared schemes) → Explore SchemeGallery cards → preview → apply as custom.
- Live scheme match: viewers tap 🎨 (stream-scheme-match) to borrow the host's shared scheme via theme.ts setTempPalette (never saved; cleared on leaving the live).
- Seasonal schemes: theme.ts SEASONAL (Lunar New Year, Valentine's, Spring bloom, Summer fireworks, Halloween, Autumn harvest, Winter holidays) with month/day windows; locked tiles show "Unlocks …", active show "Limited · ends …"; expired selection falls back to Muted jewel.

## Iteration 59 (Nov 2026)
- Scheme Gift: free seasonal-scheme gifts in lives (POST /api/streams/{sid}/scheme-gift); recipient keeps it unlocked all year (users.gifted_schemes).
- Season Countdown: Settings teaser for next seasonal scheme within 30 days + "in N days" on locked cards.
- Scheme of the month: GET /api/schemes/contest, POST /api/schemes/contest/vote (1 vote/month); last month's winner crowned lazily (👑, top spot in gallery, +500 coins).
- Security: diamonds balance private (self/admin only), LiveKit stream token enforces age groups, password reset revokes all JWTs (token_version).
- Production: IS_PROD = remote Mongo → no demo seeding, demo logins/sessions refused & hidden; CORS restricted to emergent domains + localhost.
- Pending: real LiveKit Cloud keys; strong ADMIN_PASSWORD secret.

## Iteration 60 (Dec 2026)
- Google Play billing: Android wallet shows only Google Play (RevenueCat); Card/PayPal/UPI hidden on Android. Needs EXPO_PUBLIC_RC_ANDROID_KEY + RC_WEBHOOK_AUTH (+ RC_WEBHOOK_HMAC_SECRET) and Play products coins_100/550/1200/6500.
- Report content: POST /api/reports (post, comment, stream_chat, message, user, stream; 8 reasons); admin Reports tab (GET /api/admin/reports, POST /api/admin/reports/{id}/dismiss|remove|ban). Entry points: post flag, comment flag, long-press DM, live chat name sheet, profile.
- Hidden "coming soon": YouTube tab only when configured; GIF search hidden when GIPHY not set.
- Report Updates: GET /api/me/reports (peek=true doesn't mark seen; unseen count); Settings › Safety › My reports (app/my-reports.tsx) shows status/outcome and NEW badges.
- Report Alerts: admin action on a report DMs every reporter (messages.kind=report_update). Safety center page (app/safety.tsx) linked from Settings › Safety. Repeat offenders: admin Reports flags owners reported by ≥3 different people in 90 days (sorted first, red border).
- Auto-hide: posts reported by ≥5 different people get posts.auto_hidden=True (filtered from feeds/explore/others' profiles; owner still sees); admin Dismiss restores. Admin report-stats chart (GET /api/admin/report-stats, this week vs last). Safety check-in modal on first visit to Interactions › People & chats (AsyncStorage per user).
- Iteration 62: Hidden Post Notice (owner sees banner + "Ask for a second look" → POST /api/posts/{pid}/review-request; DM kind=post_hidden from VlBΞ Admin contact; admin list sorts second-look requests first). Comment/live-chat auto-hide at 3 distinct reporters (dismiss restores). Safety check-in synced on account (users.safety_checkin_seen, POST /api/me/safety-checkin).
- Iteration 63: admin Reports grouped one card per target (reasons with counts, reporters, notes). Appeal timer: review_eta_hours (median of review_times, default 24h) shown on hidden post; second-look requests ≥24h flagged overdue, sorted first, banner in admin Reports.
- Iteration 64: RevenueCat connected via Emergent (project proj6759dd69, see memory/revenuecat.md). Real SDK keys in frontend .env as EXPO_PUBLIC_REVENUECAT_{TEST,IOS,ANDROID}_API_KEY; src/iap.ts configures once at module scope (test key in dev), logIn on auth, logOut on sign-out, blocks anonymous purchases. Coin packs are consumables — user must create coins_* one-time products in Play/App Store and add them in RevenueCat.
- Iteration 65: "Missing coins?" (wallet, phones with store purchases): iapRecentPurchases → POST /api/wallet/restore credits only webhook-verified purchases (orders or iap_unmatched); others become coin_claims for admin approve/reject (GET/POST /api/admin/coin-claims). Hidden comments excluded from comment_count (dismiss re-adds). Admin review leaderboard (GET /api/admin/review-leaderboard, last 7 days, reviews/removed/avg time).
- Iteration 66: Sign in with Apple (iOS only): expo-apple-authentication button on login (src/components/AppleSignIn.tsx), POST /api/auth/apple verifies Apple JWKS (APPLE_AUDIENCES in backend .env), keys users by apple_sub, links verified email to existing accounts, issues VlBΞ JWT. app.json ios.usesAppleSignIn + plugin.
- Iteration 67: Linked logins in Settings › Account (me.logins {email, google, apple}; google_linked set on Google sign-in). Missing-coin claim approve/reject DMs the user from the VlBΞ Admin contact.
- Iteration 68: Unlink logins (POST /api/me/logins/{email|google|apple}/{unlink|link}; one must remain; google/apple_unlinked blocks that sign-in). Weekly safety digest emailed to admins Mondays from digest_loop (+ manual POST /api/admin/safety-digest). Admin Support inbox tab (GET/POST /api/admin/support[/{uid}], kind=support). Wallet "Store purchases" list (GET /api/wallet/store-purchases).
- Iteration 69: Phones (iOS + Android) buy coins only through the store; web keeps Stripe/PayPal/Razorpay. Sign in with Apple: authorization code exchanged for refresh token (needs APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY secrets) and revoked on DELETE /api/me. app.json ios.privacyManifests (UserDefaults CA92.1, FileTimestamp C617.1/0A2A.1, SystemBootTime 35F9.1, DiskSpace E174.1/85F4.1) + usesNonExemptEncryption false.
- Iteration 70: Admin support badge (me.support_waiting for admins; red count on Settings › Admin control). Google/Apple "Turn off" for not-linked methods (sets *_unlinked, blocks that sign-in even with same email). Apple Key ID / .p8 still invalid (Team ID ok).
- Android build fix: expo-build-properties extraProguardRules keep/dontwarn livekit.org.webrtc/jni_zero (R8 missing class). content_translations TTL index removed (no auto-deletes).
- Admin support badge auto-refreshes every 60s on Settings (react-query refetchInterval on /auth/me). Apple private key accepted on one line (re-wrapped to PEM); saved value still 10 chars.
- Iter70: saved replies (/api/admin/saved-replies, shared, soft delete, no duplicates) as chips in Support thread; Profile tab badge (useSupportWaiting, 60s refresh, clears on send); automatic Safety/report messages don't count as replies.
- Iter71: /admin/support/stats (mine/team avg reply this week) card in Support tab; '/word' filters saved replies; send disabled for '/...'; needs_reply ignores auto notices.
- Iter72: Reply Goal Alerts (waiting_since; rows >1h red with 'Waiting Xh'), Reply Ratings (POST /api/messages/rate/{id} up/down/null on admin replies; 'rateable' flag in /messages/{admin}; thumbs in stats & thread).
- Apple key validated: APPLE_PRIVATE_KEY (body 200 chars, no BEGIN lines; code re-wraps) + KEY_ID + TEAM_ID build client secret; Apple /auth/revoke returned 200 (client auth accepted).
- CORS now allows https://(www.)vibelive.vip so a separate VlBΞ website project can use this backend (accounts/data). Website itself must be a new Emergent web app job; custom domain is connected there.
- Overdue First: /admin/support puts rows waiting >1h at top (longest wait first). Removed leftover test user user_97bc6c43e6c2 (user-requested).
- Iter73: Overdue reminder (send_support_overdue_alerts in reminder_loop, every 5 min; live_alerts kind support_overdue once per wait via support_overdue_pings; banner 'Reply' -> /admin?tab=Support). Support tags billing/safety/bug (POST /api/admin/support/{uid}/tags, rows.tags, filter chips). Satisfaction trend GET /api/admin/support/trend (8 weeks up/down) bar chart.
- iOS build: CFBundleDisplayName VlBΞ + ITSAppUsesNonExemptEncryption false in app.json. Build failed 'Could not find target VlBMultistream' because iOS app name has Ξ (sanitized differently: VlB3Multistream vs VlBMultistream) -> user must set an ASCII iOS app name in Publish settings.
- Contacts permission text now says VlBΞ. LiveKit keys still invalid (url not wss, key not API...).
- Admin › Setup tab: GET /api/admin/livekit-status (format + real LiveKit list_rooms call), GET/POST /api/admin/reviewer-account (appreview@vibelive.vip, random password shown once to admin, 3 sample posts + upcoming live).
- Iter74 fixes: reviewer reset clears lockout, marks safety/language/tutorial done, re-creates sample live if past, tops up posts. Setup tab moved 2nd.

## Dec 2026 — App Store 2.5.19 compliance pass
- Removed: /brand-preview dev screen, Meta (Instagram/Facebook) OAuth linking (never configured), /gamer/unmatch dead route.
- Hidden-when-unavailable: unconfigured payment methods, email/SMS notify rows, iOS screen share, sound-effects tab (Freesound key invalid), ended-live chat bar.
- Fixed LiveKit game-stream ingress (transcoding + per-user reuse + cleanup on deletion).
- Review notes: /app/memory/APP_REVIEW_NOTES.md; report: /app/memory/COMPLIANCE_2_5_19.md.
- Roadmap chosen by user (in order): compliance ✅ → steadier lives (SmartStream) → new post types & comments → rewards/levels; then pro camera effects via a paid provider; gifts: improve current animations + real 3D models later.

## Dec 2026 — SmartStream, interactive posts, Vibe XP
- SmartStream: modes auto/ultra/hd/balanced/saver/audio (src/videoQuality.ts), auto audio-only fallback with hysteresis (src/smartStream.ts), host health pill (StreamHealth.tsx), pre-live ConnectionTest (/api/net/ping|probe), 60s host recovery window + viewer "Reconnecting…" (host_reconnecting).
- Interactive posts: poll, this_or_that, hot_take, quiz, countdown (POST /posts interactive, POST /posts/{pid}/vote); Vibe Check meter (POST /posts/{pid}/vibe); comment replies (parent_id) + emoji reactions (POST /comments/{cid}/react).
- Vibe XP: levels 1–100, ranks, badges, 3 weekly challenges, daily caps, no streaks (GET /me/xp, /xp/leaderboard, /rewards screen, profile VibeLevelCard). xp_events collection unique (user, action, ref).
- Remaining roadmap: Vibe Versus/Remix/Cypher, comment games, studio/AI editing, Living Posts/Canvas/Universe/Quest, premium cosmetics & monetization, pro camera effects (paid SDK, e.g. Banuba — needs licence + native build), 3D gift models (needs GLB assets), creator analytics.

## Dec 2026 — Vibe Versus, comment games, gift FX, gold brand
- BrandName: holographic gold (MaskedView+LinearGradient shimmer on native; CSS gradient text on web; static with Reduce Motion).
- Vibe Versus post kind (opponent consent accept/decline, 24h vote, winner; creators can't vote; alerts kind "versus").
- Comment games: caption_this, wrong_answers, guess_song (secret revealed to solvers; 👑 one vote per user via /posts/{pid}/game-pick).
- Gifts: GPU particle Sparks, haptics, Reduce Motion, priority queue (tier first, combos merged, max 6).
- Not done: live (stream) battles for Versus; real 3D gift models.

## Dec 2026 — Live Versus Battles + Game Leaderboard (iter 80-82)
- Live battles: host ⚔️ button -> pick another live streamer + 3/5/10 min; target accepts in-live (60s invite). Side-by-side panes (opponent LiveKit room as secondary), shared vote bar: viewer taps (batched, 300 cap, 0.4s rate) + gifted coins = points. Guests in each live are teammates (shown on panes, can't vote). Winner team gets users.battle_wins. API: /streams/{sid}/battle/opponents, POST /streams/{sid}/battle, /battles/{bid}/tap, /battles/{bid}/{accept|decline|cancel|end}; `battle` in /streams/{sid}/live.
- Weekly comment-game leaderboard /games (GET /api/games/leaderboard): 5/win, 1/👑, 2/song guessed; resets Monday UTC. Last week's #1 gets 🏆 Game Champ pill on profile (game_champs collection).
- Native: side-by-side opponent video needs real-device check (two LiveKit rooms at once).

## Dec 2026 — Liquid-gold logo, launch intro, battle rematch + supporters
- Logo traced from original icon (assets/brand/original-icon.png) by scripts/brand/build_logo.py → SVG marks (vibe-mark*.svg), logo-dark/light/mask/static PNGs, icon/adaptive/splash/favicon.
- GoldLogo (login hero): flowing gold, gyro (expo-sensors)/touch/cursor parallax, sweep, pulse, tap ripple; brandMotion pauses when unfocused/backgrounded/live/call/reduce-motion/low-power (expo-battery). BrandName = static logo image for headers. LogoLoader on app boot. LaunchIntro: first open per day, 1.5s + fade, tap to skip, stereo chime (respects silent switch).
- Battles: /battles/{bid}/rematch (either host, within ~60s of end) + supporters (top 3 gifters per side, MVP crown) in battle payload.

## Dec 2026 — Live screen + streaming engine upgrade (iter 84)
- Compact gold-glass host toolbar (flip, mic, battle, clean view, more ▾, End) + collapsible tools row; one-tap clean view; haptics; inline StreamHealth chip (host: sender stats; viewer: arriving stats, estimated delay, buffer, A/V offset, Catch up to Live + auto catch-up with 60s backoff).
- Real camera flip (react-native-webrtc _switchCamera / restartTrack). H.264 HW encoding, simulcast, dynacast, adaptive stream, Opus 48k RED/DTX, AEC/NS/AGC.
- 4 modes: Auto, Ultra HD (1080p60), Performance (540p30), Data Saver (360p); legacy hd/balanced mapped.
- MixerSheet: streamer voice / guests / gifts & effects volumes (liveMixer). fxLite lightens gift particles when encoder CPU-limited, frames dropping, or Low Power Mode.
- Not possible without custom native camera module: HDR/face-priority exposure/white balance/stabilization controls (iOS defaults apply). Delay shown is an estimate, not clock-synced measurement.

## Dec 2026 — Audio/SmartSync/Polls/US English/Gift Engine foundation (iter 85+)
- Guests: same LiveKit room; server decides publish sources (lk_guest_sources) + live update_participant (lk_sync_guest) on accept/leave/kick/mute; viewer kick removes participant + blocks token. Audio-only speakers ("Ask to speak"). MAX_GUESTS 8. Guest boxes draw real WebRTC tracks via liveTiles rect store (JPEG snapshots only when LiveKit unavailable). Host's own camera stays main.
- Audio: active-speaker ducking of gift sounds, music mode (mic republish), audio diagnostics in StreamHealth, AudioCheck (mic meter + speaker test) on Go Live, web "Tap for sound".
- Live polls: /streams/{sid}/poll, /poll/vote, /poll/end; LivePoll + PollSheet.
- US English: color/favorite spelling, en-US dates/numbers.
- Cinematic Gift Engine foundation: 7 rarities (rarity_of by coins), rarity stinger sounds r_*.wav, gift quality levels (Cinematic Ultra/High/Balanced/Performance/Lite) + visibility/haptics in mixer, idempotent gifts (event_id, unique index), Gift Studio admin (/gift-studio; /api/admin/gift-studio CRUD, upload overlay video+sound, preview, publish, versioning), CinematicOverlay (expo-video transparent overlay).
- NOT produced: AAA 3D models/pre-rendered cinematics/creature audio — require external production (UE5/Blender), then upload in Gift Studio. Face/body-tracked AR gifts deferred to native build.
- Iter 86/87 fixes: gift event_id race fixed via gift_claims reservation (TTL 24h); studio validates real uploaded files and type (video/*, audio/*), publish needs video or sound, rarity_auto kept, catalog sorted by coins, DELETE drafts, admin-only screen, labels/contrast/layout fixes, web haptics skipped, web tracks detached.

## Dec 2026 — Live screen redesign (iter 88) + Liquid Glass stage 1
- Live: src/liveUI.ts (modes creator/minimal/guest/battle/cinematic/clean + Auto, gift focus), components/live/{Glass,LiveHeader,HostRail,LiveChat}.tsx; right-side rail with 8 groups -> sheets; end confirm sheet; swipe/More-sheet mode switching; no button vibration in lives; Legendary+ gifts dim chat/rail. Backend: chat items av/is_host, GET /api/s/{sid} share page.
- Liquid Glass design system: src/glass/ (materials.ts modes gold/crystal/holo/obsidian default obsidian, haptics off by default, FPS sampling -> low tier, Reduce Transparency/Motion; Surface.tsx: iOS26 expo-glass-effect GlassView, blur on iOS<26/web, non-blur fallback Android/low/live; controls, containers, social, TabBar, AppearancePicker in Settings > Liquid Glass). Floating glass tab bar (Home, Discover, Go Live, Messages, Profile), hides on Home scroll; iOS 26 keeps NativeTabs with gold tint.
- Next stages: apply glass to gift store, live, feed/profile/messages/etc.

## Dec 2026 — AI Gift Media (every gift)
- backend/gift_media.py: fal via Universal Key — clip kling-video v2.5 turbo pro t2v (9:16 5s on black), synced sound fal-ai/mmaudio-v2 (audio generated from clip frames, muxed), sfx fal-ai/elevenlabs/sound-effects/v2 (main sound or timed cue). BRIEFS per built-in gift.
- server.py: db.gift_assets (draft + published live fields, version), db.gift_gen_tasks (one at a time, 20-min stale release); /api/admin/gift-assets GET, /{gid}/generate POST, /api/admin/gift-tasks/{tid}, PUT /{gid} (validates files, publish needs clip or sound). all_gifts overlays published media (price/id unchanged).
- Frontend: app/gift-media.tsx (from Gift Studio film icon), CinematicOverlay: video clock timeUpdate 50ms drives cues, pitch jitter, ducking via giftVolume(); web screen-blend for black clips, native framed card. BigGift skips generic sounds when clip has its own audio/cues.
- Rose has a generated draft (clip + synced sound + main sfx), NOT published — admin reviews.
- Not possible: real-time 3D/GLB rendering, face tracking/segmentation interaction (native build later), true stereo pan in expo-audio.
- Dec 2026: Rose published (AI clip + synced sound). Heart: clip+synced draft; Fire: clip draft (synced failed). Remaining 11 gifts failed: Universal Key balance too low — user must top up, then Generate in Gift Media.
- Gift showroom (glass stage + LiquidGlassGiftCard), live Glass.tsx uses GlassSurface dark noBlur, Sender Spotlight in CinematicOverlay driven by video clock; cinematic gifts hide 2D layers and end on playToEnd. /api/files supports Range (206) + in-memory media cache; generated MP4s faststart (imageio-ffmpeg).
- Dec 2026: ALL 14 built-in gifts published with AI clip + motion-synced sound (heart duplicate cue removed). Supercar clip shows a driver (prompt asked no people) — admin may regenerate. Gift store "Watch" preview (gift-preview-button/stage). Glass cards on feed posts, Messages rows, Wallet (dark glass hero).
- Stripe hardening (Dec 2026): _stripe_key() requires sk_/rk_ (pk_ -> 503, logged without key); POST /api/webhooks/stripe verifies STRIPE_WEBHOOK_SECRET signature, dedupes by event id (stripe_events unique), credits on checkout.session.completed/async_payment_succeeded (amount check), expires sessions, reverses coins on charge.refunded/dispute (reverse_order; shortfall -> coins_owed, settled on next purchase). POST /api/admin/orders/{id}/refund (idempotency key). GET /api/admin/payments/health (no key revealed). Stripe client logs at WARNING. Phones: only App Store/Google Play (RevenueCat) for coins; Stripe/PayPal/Razorpay web only.
- Stripe Managed Payments (Dec 2026): checkout uses managed_payments.enabled, stripe_version 2025-03-31.basil (STRIPE_API_VERSION), mode=payment, inline price_data with tax_code txcd_10000000. Stripe is merchant of record and adds tax on top, so crediting matches amount_subtotal (not amount_total). Verified: real checkout sessions created (live rk_ key), signed webhook credits once, duplicate ignored. NOTE: the preview test slot holds a LIVE key -> real charges in preview.

## Dec 2026 – Wallet icon, receipts, Glass Everywhere
- Wallet/cash-out moved out of Profile: home header top-right `header-wallet-button` (hidden for minors) opens /wallet (coins + CashOutCard). Profile no longer has wallet button or CashOutCard.
- Receipts: Stripe receipt email shows Price, Tax, Total paid (amount_total_cents/tax_cents saved on order); refund email sent on charge.refunded. Verified with signed simulated webhooks (credit once, dedupe, refund reversal).
- Managed Payments: none of the unsupported Checkout params (automatic_tax, payment_method_types, shipping_*, etc.) are used.
- Glass Everywhere: theme.makeStyles -> glassify() (thick ink borders -> hairline glass rims, bordered surfaces -> glass fill, radius>=14, hard offset boxShadows -> soft). Pop.tsx is a glass button. ui Button pill, glass toast. Removed offset shadow blocks in ProfileView/MySpace. Tested iteration_95.
- PENDING: STRIPE_API_KEY test slot holds a LIVE rk_ key (preview charges real cards); requested a test key. Real end-to-end purchase/refund must be done by the user (real card).

## Dec 2026 – Home Menu, Gifter board, Live full screen (iteration 96 passed)
- Home top-right: single "Menu" button (HomeMenu.tsx, unread badge) -> glass sheet with categories Create / Messages & friends / Wallet & rewards / News & alerts / My profile & page / Safety & help (+Admin), each item labeled.
- Gifter board (GifterBoard.tsx): tabs This live|This week|All time; GET /api/users/{uid}/top-supporters?period=live|week|all&stream_id= (422 on bad period). In live: header trophy + More sheet items -> closable sheet. Profile: "Gifters" tab next to Lives ("Last live" tab).
- Live: host rail buttons have text captions; Full screen toggle (host rail + viewer bar/More) hides everything except chat + chat input + Exit (and End for host); chat tool buttons hidden in full screen.

## Dec 2026 – Weekly gifter rewards, menu search, full-screen memory, theme song library
- award_weekly_gifters(): runs in digest_loop every Monday (UTC); for each host, top 3 gifters of last week get user.gifter_badge {rank, host_id, host_name, until=+7d} (best medal kept) shown as 🥇🥈🥉 after names via name_style.medal -> StyledName; alerts to fans; one auto shout-out post on host profile (kind shoutout, weekly_gifters). Once per host/week (gifter_awards unique host_id+week). Admin trigger POST /api/admin/gifter-awards/run?host_id=.
- HomeMenu search box (menu-search-input) filters all features across categories.
- Live full-screen choice saved in AsyncStorage "vibe.live.full".
- Theme song: GET /api/music/search?q= (Deezer; empty q = trending chart), SongLibrary.tsx sheet (search, 30s preview play, Use). PATCH /me song {deezer_id} stored as {source:deezer, ext_id,...}; profile returns fresh preview url. Upload still supported.

## Dec 2026 – Glimpses Phase 1 (core stories) — iteration 98 (23/23 backend after fixes)
- Backend (server.py "# ---- Glimpses"): POST /api/glimpses (text/photo/video/ReVibe post, audience all|close, 24h expires_at, rate limit 60/h), GET /glimpses/feed, /glimpses/user/{uid}, POST view/like/react/reply(DM via send_message), GET viewers (owner analytics), DELETE, POST /glimpses/mute/{uid}, GET/PUT /me/close-friends, report kind "glimpse". Media files tagged files.glimpse_id -> /api/files checks glimpse_can_view (audience, blocks, age group, expiry) unless the same file is used by a post.
- Frontend: GlimpsesRow (Home top; rings gold unseen / green close / red live / grey seen), app/glimpse/new.tsx (camera, gallery, text bg, audience, Close Friends sheet), app/glimpse/[uid].tsx (player w/ progress, tap/hold, video sound toggle, reactions burst, like, reply, viewers sheet + stats + delete, mute/report/block, ReVibe chip, LIVE watch link). PostCard ReVibe button (post-revibe-*).
- ai_limit(uid, n, msg) now takes a custom message.
- NEXT phases chosen by user: Gifts & Live Glimpses -> Interactive stickers -> Exclusive (Chains, Vibe Check, Battles, Time Capsules) -> Highlights & archive.
- Pending: re-run frontend test of viewer index lock/unknown owner fixes; DM-request-pending replies show server message.

## Dec 2026 – Glimpse stickers + health check (report only, fixes await approval)
- Stickers (max 6; one each of poll/question/music/countdown): poll (POST /glimpses/{id}/vote, one vote, results after voting), question (POST /answer, private; GET /answers owner-only), mention (validated username, alert kind glimpse_mention), countdown (ends_at <1y), gif (GIPHY media URL regex; client-side GIPHY via EXPO_PUBLIC_GIPHY_API_KEY, rating g for minors / pg-13, "Powered By GIPHY"), music (Deezer 30s, fresh url on read, plays in viewer). UI: StickerTray/StickerView/GifPicker in src/components/GlimpseStickers.tsx.
- Health check findings (pending user approval): SEC-001 /api/files no per-object auth for non-Glimpse private media; SEC-002 upload trusts client content-type (add allowlist + nosniff); upload no per-user rate limit; media token in URL 2h; sweep_streams runs on every viewer poll (throttle); unbounded in-memory dicts (_ai_rate, _deezer_cache, _bot_check_at, _pad_last); minor: blocking open() in transcribe, duplicate dict key, redundant branches. API latency local: 3–8ms medians.

## Dec 2026 – Away message, online status, presence privacy
- Backend: users.status (online|away|dnd|busy|chat|invisible), away_message (<=150) + away_until (1/8/24h or none), presence_privacy (everyone|followers|friends(mutual)|nobody). public_user is viewer-aware via contextvar _viewer set in current_user (following/followers sets): hidden -> status "offline", away "", last_seen None; invisible -> offline to others. status_choice/presence_privacy only in self view. POST /api/me/heartbeat (every 45s while app active, AppState) returns own presence for cross-device sync. Offline = no request in 2 min.
- Frontend: src/presence.ts, src/components/Presence.tsx (AwayMessageSheet, StatusSheet, StatusPill, usePresenceHeartbeat via PresenceBeat in _layout). Home: away chip next to Your Glimpse (home-away-message). Profile: "Away Message: …" under bio (tap to edit if own), status pill (profile-status-pill) -> status sheet with privacy. Avatar gets status prop (colored glowing dot) in chat, buddies, posts, gamer match, top friends, profile.
- Also fixed: glimpse_mention alerts delivered (/me/join-alerts + banner opens glimpse), sticker validation 500s, answer hold reset, "1 answer".

## Dec 2026 – Profile picture editor
- ProfileAvatar.tsx on ProfileView: own profile tap/camera badge (bottom-left) -> sheet View / Choose from gallery / Take photo (native) / Remove; system crop+zoom+move (allowsEditing 1:1), preview with rotate L/R + re-crop, center-square crop, resize <=1024, JPEG 0.82 via expo-image-manipulator, upload via uploadImage, PATCH /me avatar. Others: tap to view large. Status dot stays bottom-right.
- Backend PATCH /me avatar: "" -> None (initial fallback); new value must be caller's own uploaded image file (400 otherwise); unchanged value allowed. New upload = new path, so caches refresh; qc.invalidateQueries() on change.
- Iter-100 fixes: away sheet preselects expiry from away_until; follows list status dots; comment author dots; renamed presence_heartbeat.
- Upload allowlist (iter 101 fix): /api/upload accepts only image/jpeg|png|webp|heic|heif|gif, video/*, audio/*, application/pdf (415 otherwise, blocks SVG/HTML); /api/files adds X-Content-Type-Options nosniff + CSP sandbox. Avatar must be one of the allowed image types. (Partially addresses health-check SEC-002.)
- Open: old avatars not deleted from storage; web has no zoom/reposition (centre crop + rotate only); GIPHY key not yet added (EXPO_PUBLIC_GIPHY_API_KEY).
- GIPHY key added (EXPO_PUBLIC_GIPHY_API_KEY, frontend, client-side per GIPHY rules); trending + search verified in preview (28 results; "cat" search works).

## NEXT (requested, not started): Live split-screen redesign
User asked to replace floating guest boxes (GuestBoxes in app/stream/[id].tsx + src/components/live/*) with an edge-to-edge adaptive video grid: 1 full, 2 = 50/50 (vertical or horizontal), 3 = host top half + 2 guests below, 4 = 2x2, 5-6 = 2 cols x 3 rows, 7-9 = 3x3; no empty slots; cover-crop without distortion; orientation aware; animate layout without remounting LiveKit tracks (keep VideoTrack components keyed by participant identity). Host can pick grid / horizontal / vertical / spotlight layout and reorder participants (sync via backend live state; viewers may override locally); double-tap to enlarge locally; animated gold border on active speaker; per-tile name, mic status, connection quality, gift count; gift animations over the recipient tile; cinematic full-screen gifts unchanged. Use LiveKit adaptiveStream/dynacast/simulcast. Controls/chat must avoid faces; safe areas. Preserve all existing live features. Suggested approach: new src/components/live/VideoGrid.tsx computing tile rects from participant count + layout; render host+guest tracks inside absolutely positioned Animated.Views (layout animation via Reanimated) keyed by identity; backend: add stream fields live_layout + participant_order with host-only PATCH endpoint, returned in /streams/{sid}/live.

## Dec 2026 – Health fixes, avatar cleanup, Glimpse gifts, Live Glimpse
- /api/files: non-Glimpse media inside a post follows can_see(viewer, post owner) (owner/admin always). Posts indexed on image/thumbnail.
- /api/upload per-user limit 200/h (ai_limit with message). sweep_streams throttled to once per 10s (force=True param). _ai_rate pruned when >20k keys; _deezer_cache cleared when >5000.
- Avatar change/remove soft-deletes the old avatar file (files.is_deleted) unless reused by a post/Glimpse; evicted from _MEDIA_CACHE.
- POST /api/glimpses/{gid}/gift {gift_id, event_id} (adult_user; not own; not to minors; claim-first unique (sender_id,eid) in glimpse_gifts -> duplicates return duplicate:true without charging; atomic coin debit; diamonds to owner; ledger both sides; alert to owner). Owner sees gift_count/gift_coins. Viewer: glimpse-gift button -> existing GiftSheet.
- go_live auto-posts a Live Glimpse (live_stream_id, text "🔴 LIVE now: title", cover); _active_glimpses hides it once the live ends.
- Live split screen: still NOT built (see NEXT section). Architecture notes: LiveRoom.native/web draw host into container style and guest tracks at rects registered via liveTiles.setTileRect (LiveTileSpot onLayout). Grid needs host rect support in LiveRoom (web: video element style; native: VideoTrack view) without remounting.
- Iter 102 fixes (12/12 backend pass): post media also 404 for blocked pairs; /feed hides blocked users; upload limit counted after type check; Glimpse gift note supported; gift alert kind "glimpse_gift" (opens your own Glimpses); viewer gift sheet uses /wallet balance and closes after sending so the 🎁 burst is visible.
- Note: there is no "private account" setting in the app yet (privacy = blocks, age groups, Close Friends, presence privacy).

## Iteration 103 (Dec 2026)
- Live split screen: edge-to-edge grid (src/components/live/LiveGrid.tsx) for streamer + up to 8 guests; layouts auto/split_v/split_h/spotlight/classic (POST /api/streams/{sid}/grid, host only, synced via /live `grid`); double-tap spotlight (host = everyone, viewer = local); gold speaking glow; per-tile mic, connection quality, gift total (`tile_gifts`) and "+N" gift pop; tap a guest to gift them (`to_user` on /streams/{sid}/gift – diamonds go to that guest). Reuses existing LiveKit tracks via liveTiles rects (no reconnects). Grid only when LiveKit media is connected; otherwise classic guest boxes.
- Private accounts: `is_private` via PATCH /api/me; follow requests (/api/me/follow-requests, approve/decline); locked profiles/posts/media/Glimpses/feed for non-approved users; going public auto-approves waiting requests. UI: PrivateAccountCard in Edit Profile, /follow-requests screen.
- Glimpse gift thank-yous: POST /api/glimpses/{gid}/thank sends DM + alert to each un-thanked gifter; gifters list in Glimpse viewers sheet.
- Storage purge: NOT possible — Emergent object storage has no delete API; switched-off avatars stay inaccessible but bytes remain.

## Iteration 104 (Dec 2026) – VlBΞ Vision camera engine (own engine, no Banuba)
- Shared settings (src/vision/types.ts, store.ts) drive 3 engines that process the REAL outgoing LiveKit camera track:
  - Web: src/vision/engine.web.ts – LiveKit TrackProcessor, WebGL shader (src/vision/shader.ts) + MediaPipe selfie segmenter & face landmarker loaded from CDN at runtime. Verified in /vision-lab (synthetic track): grade/warmth/exposure/ring light/vignette/animated bg change output pixels; "all off" returns the original track.
  - iOS: modules/vlbe-vision/ios (ObjC Core Image + Vision processor registered with livekit-react-native-webrtc ProcessorProvider as "vlbe_vision"; Swift Expo module bridge).
  - Android: modules/vlbe-vision/android (Kotlin GLES2 processor using the same shader asset – regenerate with `node scripts/vision-shader.js`; ML Kit selfie segmentation). No face landmarks on Android (eyes/teeth/makeup disabled there).
  - Native code NOT compiled/tested here – needs a new build; Expo Go = untouched camera.
- Features: beauty (skin smoothing w/ texture preservation, blemish), eyes/teeth/lips/blush (web+iOS), 10 cinematic grades (3D LUT), HDR, auto low-light, exposure/contrast/sat/WB, sharpen/denoise/vignette, depth blur, virtual lighting (ring/studio/RGB/cinematic, follows face), background blur/colour/photo/4 animated scenes + light matching, silhouette effects (aura/fire/lightning/smoke/stardust), gift-triggered flare, AI Director (scene-based auto look), Fusion (stacking), Studio custom filters, Signature (auto-restore on going live), Marketplace (free), Sync (host shares look with guests), favorites/recent/search, hold-to-compare, master off, adaptive quality (frame time + thermal), fail-safe to original.
- Backend: /api/me/vision (GET/PUT), /api/me/vision/custom (+/{id}/remove), /api/vision/market (GET/POST, /{id}/use, /{id}/remove soft), /api/streams/{sid}/vision-sync; live state `vision_sync`.
- UI: src/components/vision/VisionStudio.tsx; host rail "VlBΞ Vision", guest button testID guest-vision.
- NOT done: 3D masks/crowns/wings (need 3D face mesh rendering), hair colouring, facial sculpting, hand/gesture & music-reactive triggers, photo/video/post/story camera (only lives & guest boxes now), real-device FPS/thermal measurements.

## Iteration 105 (Dec 2026) – Vibe Performance Lab
- Admin-only /perf-lab (entry: Settings > Admin control, button above tabs): live FPS now/avg/min, frame time, dropped %, freezes, crashes, JS heap (web only), thermal (from camera engine), startup (JS→first screen), camera engine stats, LiveKit sender stats (web), network probe (latency/jitter/loss). Unmeasurable metrics listed as "not measured" (CPU, GPU, battery, true E2E delay, A/V sync).
- Floating admin overlay (src/components/PerfOverlay.tsx), 7 modes (cap VlBΞ Vision AI level via `maxLevel` on web/iOS/Android), stress tests (baseline, camera max, gift bursts, memory pressure, network, 5-min), reports with score/100, problems and fixes.
- Backend: /api/perf/crash (all users, 20/min), /api/admin/perf/crashes, /api/admin/perf/ping, /api/admin/perf/reports (verdict pass/warn/fail vs previous build, warn only – cannot block Publish).
- Own crash log: global JS error handler + freeze detector (>3 s) → perf_crashes.
- /vision-lab is now admin-only. iOS buildNumber 3, Android versionCode 3.
- Tests: backend/tests/test_iter105_perf_lab.py (9 passed).

## Iteration 106 (Dec 2026) – Phone Vitals + Smart Live Quality + readiness review
- Native `vitals()` in modules/vlbe-vision: iOS (mach thread CPU, phys_footprint RAM, UIDevice battery, thermal, Low Power), Android (process CPU time, PSS RAM, BatteryManager %/current, thermal, power save). GPU = no public API (shown as unavailable). Lab shows CPU, RAM peak/growth, battery %/drain per hour.
- Smart Live Quality: modes cap stream quality at connect (saver→360p, lowlat→540p, balanced→720p) and gift quality (saver/lowlat→lite, balanced/struggling→performance); mid-live encoder easing (60% bitrate, 24 fps) after 5 s of struggling (UI lag >120 ms, hot, Low Power, camera engine level 0), restored after 20 s calm. Lag watcher runs on stream screen for everyone.
- Overlay moved left, long-press closes it.
- App Store readiness (source review): no blockers found; account deletion + Apple token revoke, privacy manifest, purpose strings, IAP via App Store only on phones, Sign in with Apple, support chat all present.

## Live camera system (Dec 2026)
- `src/liveCamera.ts`: single store for lens (want/actual), local preview mirror setting (persisted), switching state, last switch ms, errors.
- Lens switches in place on the published LiveKit track (native: react-native-webrtc applyConstraints on same capturer; web: LocalVideoTrack.restartTrack). Serialised, coalesces rapid taps, recovers previous lens on failure, keeps size/fps (orientation/aspect).
- Mirroring only in local renderer (LiveKit VideoTrack mirror / web scaleX / expo-camera preview wrapper). Published video never mirrored. Rear lens never mirrored.
- Host, co-host, guest (guest-flip-camera), and calls share it. Mirror toggle: Tools › Camera › tool-mirror-preview.
- Physical-device verification pending (front/rear, viewer sees unmirrored text, <500ms switch).
- Pinch zoom (host): iOS real lens zoom (AVCaptureDevice videoZoomFactor, ≤10x); Android GPU crop in VlBΞ Vision capture processor (≤4x, viewers see it); browser: track zoom capability; preview fallback: expo-camera zoom prop. Zoom chip resets.
- Tap to focus: iOS hardware focus+exposure point; Android brightness metering on tapped spot (GPU exposure); browser pointsOfInterest when supported. Focus ring UI.
- Browser webcam picker: Tools › Camera › Choose camera (restartTrack deviceId, persisted, fallback on failure).
- Zoom presets .5×/1×/2× (iOS ultra-wide lens via deviceId; Android CONTROL_ZOOM_RATIO via CamCtl reflection on Camera2Session, GPU fallback), torch (iOS AVCaptureDevice; Android FLASH_MODE_TORCH via CamCtl; browser torch constraint), exposure slider after tap (iOS exposure bias, Android AE compensation or GPU), guests get pinch/tap-focus in their own grid box.
- Every-live filter preset: Vision Studio › Custom Filters › "Every live" (vision.live_preset {custom_id, filter}); applied at live start before Signature.
