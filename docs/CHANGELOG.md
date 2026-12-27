# Changes in this development branch

## 2026-12-27 — VlBΞ LOOPZ + VlBΞ ScreenCast

LOOPZ backend (`backend/loopz_screencast.py`, imported by `backend/server.py`)
- New `kind: "loopz"` posts reuse existing posts, likes, comments, reposts, reports and gifts. Creation via `POST /api/loopz` with caption, clips, Studio metadata (sanitised through the shared Glimpse edit validator plus LOOPZ Studio fields), music (normalised with the existing `loopz` context/licence rules), original/uploaded or licensed sounds, category, hashtags, tagged users, cover, location, audience, permissions, disclosures and scheduling.
- Discovery feed `GET /api/loopz/feed` with For You, Following, Friends, Trending, New Creators, Music and category tabs. Ranking uses relevance, recency, saves/comments/shares/likes/reactions, completion satisfaction, originality and an emerging-creator boost — not raw watch time. Feedback controls: `not-interested`, `hide-creator`, preferences (interests, autoplay, Data Saver) and reset recommendations.
- Viewing and social: `/loopz/{pid}/view` (unique viewers, watch time, completion, replays, traffic source), `/save`, `/share`, `/react`, `/gift` (coins → diamonds, atomic idempotency claim, no self-gifts, minor/eligibility checks, ledger entries, duplicate payouts prevented), existing `/posts/{pid}/like` and comments. Reposts preserve LOOPZ attribution/metadata.
- Signatures: Remix (side-by-side/top-bottom/green screen/PiP, permission enforced), Continue (authorised ≤60s portion, permission enforced), Vibe Back (video reply to a video/comment), Loop Chain (owner starts, invites, manages participation/removal; contributors credited), Loop Together (invite, per-creator clips, owner publish), Live Connect (attach an owned active/scheduled live).
- Sound library `GET /api/loopz/sounds` (search title/artist/genre/mood, favourites, usage counts, region blocks), original sound upload/register, favourite toggle, Sound Match videos, copyright/licensing reports. Unlicensed audio from other platforms is not imported.
- Publishing management: edit caption/settings `PATCH /api/loopz/{pid}`, archive, pin (one pinned LOOPZ per profile), delete, drafts, server-side permission enforcement on feed/detail/comments/remix/continue/gifts.
- Analytics `GET /api/loopz/analytics`: total views, unique viewers, average watch duration, completion rate, replays, likes/reactions, comments, shares, saves, followers gained, profile visits, retention curve, traffic sources, per-video rows for comparison, gift earnings and transaction history with the 10% cash-out fee note.
- Moderation: reports accept `kind: "loopz"` with auto-hide at 5 reporters; `/loopz/{pid}/moderate` allows only admins or the owner's assigned RΞFs to hide/restore/remove and logs each event.

LOOPZ frontend
- Added the LOOPZ tab (`app/(tabs)/loopz.tsx`) to main navigation; Home shows a recommended LOOPZ strip (`LoopzRow`); Home menu and Create tab include Create LOOPZ, sound library, analytics and Academy; profile Reels tab is now LOOPZ (shows `loopz` posts and legacy video posts, pinned first) and opens the full-screen feed; tutorials mention LOOPZ. `PostCard` and reposts route LOOPZ to the feed. Shared types/helpers live in `src/loopz.ts`.
- Full-screen vertical `LoopzPlayer`: creator/follow, caption, sound row, like/double-tap like, reactions, comments, save, share (PULSΞ, Glimpses, message handoff, external link), gifts, remix/continue/Vibe Back, live-connect pill, credits, captions, progress and view tracking, tap pause/resume, long-press playback sheet (seek, speed, clean mode, loop, autoplay, captions). Music sync uses the existing `useSelectionPlayer` clock.
- LOOPZ Studio (`app/loopz/create.tsx`): 6s–10m presets incl. Quick Loop, camera record (countdown, hands-free, pause/resume, speed, multi-clip, facing, flash, zoom), gallery multi-select of photos/videos, multi-track visual timeline, trim/split/reorder, undo/redo, transitions, filters/beauty, colour grading, virtual lighting, AR/green-screen/background effects, animated text, stickers/GIFs, PiP/split, beat sync, stabilisation, captions + editing, voiceover, audio mixing, noise reduction, voice effects, fades, drafts, progress/resumable upload retry and full publish options. Nondestructive metadata only; original media is untouched.
- Sound library (`app/loopz/sounds.tsx`), analytics dashboard (`app/loopz/analytics.tsx`), interactive Academy (`app/loopz/academy.tsx`) and published-LOOPZ edit screen (`app/loopz/edit.tsx` for caption, hashtags, audience, permissions, disclosures, schedule, pin/archive/delete).
- Real waveforms: `useRealWaveform` + `RealWaveform` decode the actual audio with Web Audio and measure amplitude peaks. Used in LOOPZ Studio (music, original sound, voiceover), the Sound library and the shared MusicEditor (which states when only a preview is available).

VlBΞ ScreenCast
- Backend state in `/streams/{sid}/live` (`screencast`: shares, requests, approved guests, layout, spotlight, settings). Endpoints: request, approve/decline/revoke, start (explicit `consent: true` required, host or approved guest), stop, settings/layout/spotlight, terminate. `lk_guest_sources` grants LiveKit screen + screen-audio publish rights only to approved/active guests, and `lk_sync_guest` pushes rights changes immediately. Terminations by host/RΞF/admin stop the share and are logged.
- UI: ScreenCast icon and sheet inside the live More menu and Camera group with consent warning (personal info/notifications, Do Not Disturb advice), Start/Stop, device audio, keep camera, microphone, six layouts (Full, PiP, Split, Guest Grid, Spotlight, Smart), guest request/approval/revoke, spotlight, moderation terminate. Persistent ScreenCast indicator during broadcast; viewers can expand locally to full screen without changing others' layout; quick stop for the sharer.
- LiveKit rendering: web `LiveRoom` requests 1080p capture and applies layout-aware positioning, local audio volume and speaking ducking for screen audio; native passes audio option and layout props; mixer has an independent Device audio (ScreenCast) control. Camera layout restores automatically when the share state ends.

Tests and checks
- `backend/tests/test_loopz_screencast.py` adds HTTP workflow tests for creation/feed/discovery feedback/permissions/remix/continue/Vibe Back/Chain/Together/sounds/gifts/analytics/moderation and ScreenCast consent/guest approval/spotlight/revocation/termination.
- Local mongomock ASGI smoke test passed for the core create/feed/view/react/save/share/remix/continue/Vibe Back/analytics/ScreenCast start/live state/settings/stop flow. `py_compile` passed. Frontend `tsc --noEmit` passes except 3 pre-existing `src/theme.ts` `NamedStyles` errors.
- Not verified here: real camera/microphone recording, device playback and LiveKit media delivery, browser/device visual review, and the iOS ReplayKit broadcast extension (native Xcode target) — iOS needs that extension added in the iOS build; Android MediaProjection and web screen/window/tab capture go through LiveKit's `setScreenShareEnabled`.

## 2026-12-27 — Universal music selection and audio editing

Backend (`backend/server.py`)
- Added one shared music policy: `GET /api/music/policy` returns permitted places (`profile`, `glimpse`, `loopz`, `post`, `live`), per-source and per-context clip limits, license text, frame rate, minimum length, lyric permission and regional availability.
- Added `MusicSelectionIn`, `normalize_music_selection()` and `music_selection_out()`: validates and refreshes any selection from Deezer's licensed 30s previews, Freesound previews, owned uploads, saved sounds or built-in sounds; enforces clip bounds (0.5s minimum, context limits: profile/Glimpse 30s, Loopz/posts 60s, live 30s), fade sum ≤ clip length, volumes 0–1, BPM 30–300, beat-grid snapping, region blocks, ownership, no unlicensed lyrics, and live-license denial for Deezer previews.
- Added universal draft + selection endpoints: `POST /api/music/selection`, `GET /api/music/drafts`, `GET /api/music/drafts/{id}`, `DELETE /api/music/drafts/{id}`. Drafts preserve timestamps and are scoped to their owner.
- `/api/music/search` now accepts title, artist, album, genre, mood and context filters and returns license/context/clip metadata. `/api/sounds/search` returns the same policy metadata and blocks non-live-licensed song previews in the live context.
- Integrated selections into profile music (`PATCH /api/me` + `song_out`), Glimpse music stickers (`clean_stickers` + fresh playable output), posts (`POST /api/posts` with `music`, hydrated output) and new `PATCH /api/posts/{pid}/music` to replace/reposition post music without touching caption, poll or other edits. Legacy payloads and exact legacy profile upload output are preserved.
- Live sound board/gift sounds: `POST /api/sounds/pick` accepts an optional live-validated selection; new `PATCH /api/sounds/{sid}/selection` saves a live-legal clip on a saved sound.

Frontend
- New `src/components/MusicEditor.tsx`: shared liquid-glass editor with smooth deterministic waveform, scrollable song timeline, holographic gold draggable start/end markers, tap-to-seek, exact timestamp inputs, 30fps frame nudges, quick labels (verse/chorus/hook/instrumental/custom), real-time in-range preview with loop and fades, collapsible advanced controls (music volume, original video volume, fade in/out, seamless loop, beat sync with BPM grid, estimated vs track BPM), synchronized licensed lyrics with active-line highlight and tap-to-jump, draft saving and confirm, plus backend error display.
- New `src/components/MusicPlayback.tsx`: `useSelectionPlayer` and `MusicClipChip` play only the chosen range with volume, fades, loop and end behavior. Used by profile `ThemeSong`, Glimpse viewer, post cards and the editor chips.
- `SongLibrary.tsx` is now the universal search + edit flow across profile, Glimpses, posts and live sounds: search title/artist/album/genre/mood, context filter, edit clip before use; returns the full selection. Profile edit page also uploads owned audio, probes its duration and opens the editor; can re-edit a saved clip.
- Glimpse stickers store and display the full selection (`src/glimpses.ts`, `GlimpseStickers.tsx`, `app/glimpse/[uid].tsx`). Post creation has an optional music picker/editor (`app/post/new.tsx`); `PostCard.tsx` renders the clip chip and lets the owner add, replace or reposition music via `PATCH /api/posts/{pid}/music`. `api.ts` `Post` includes `music`.
- Live sounds: `giftSound.ts` `playSound` honors selection range, volume, fades, loop and end marker; `SoundPicker.tsx` opens the universal editor for live-licensed sounds and saved sounds; `sounds.tsx` benefits through the shared `SoundRef.selection` payload.
- Loopz: the policy and editor support the `loopz` context and 60s limit; the repository does not currently contain a Loopz screen or library, so no Loopz UI was changed.

Playback follow-up
- `MusicPlayback.tsx` now applies `original_volume` and beat sync during real playback. `beatAlignedStart`/`beatAlignedEnd` quantize the start and end to the saved BPM grid (estimated 120 BPM when absent) for posts, Glimpses and music chips, not only in the editor/backend. `mixMusicAndVideo` shares headroom so music volume + original video volume never exceeds 1.0 while music is playing; when music is idle the video follows raw `original_volume`.
- `PostVideo` and `GlimpseVideo` now set the video player's volume and muted state from the shared mix (`originalGain`), so original video audio follows `original_volume` and mixes with music without clipping. The post music chip reports the aligned beat BPM and video volume.

Tests
- New `backend/tests/test_music_selection_universal.py`: policy, clip bounds, fade/volume validation, region blocks, deezer non-live licensing, owned-upload checks, draft ownership/persistence, profile/Glimpse/post integration, post music replace without losing edits, and cross-user denial.

## 2026-12-27 — Import, analysis and foundation (no application logic changed)

Import
- Imported the complete VlBΞ: Multistream source from the Emergent IDE (`/app`) into this workspace and committed it as the baseline of the development branch (`freebuff/5e1e22a177fb5ff09866c158`, alias `develop`).
- Preserved the original git history: `vlbe-upstream/main`, tag `baseline/emergent-0373af1`, bundle `backups/vlbe-emergent-original.bundle`, plus local archives in `backups/` (git-ignored).
- Added `.env` (and env variants) to `.gitignore`. The imported env files stay on disk for local development but are **not** committed. No key values are recorded in docs or commits.
- No application source files were modified. No deploy, no push, no production database access.

Documentation
- `docs/ARCHITECTURE.md` — backend/frontend structure, auth, media, realtime, integrations, config map.
- `docs/FEATURES.md` — inventory of all existing features and where they live.
- `docs/SECURITY_AND_RISK_AUDIT.md` — initial static security/correctness/performance findings.
- `docs/API_ROUTES.md` — generated index of all 310 backend routes with access level and source line.
- `docs/DEV_ENVIRONMENT.md` — setup, test commands, native build notes, constraints.
- `docs/BACKUP_ROLLBACK.md` — backups, branch model, rollback scenarios, database safety.
- `dev/verify.sh`, `dev/backup.sh` — offline verification and backup helpers.

Tests run for this change
- `bash dev/verify.sh` (Python compile, shell syntax, JSON validity, route count, secret guard). Result: see the final report of the session.
- No runtime backend/frontend test was possible here (no MongoDB, no installed dependencies). This is documented in `docs/DEV_ENVIRONMENT.md`.

## 2026-12-27 — Milestone 1: home menu, livestream controls, comments

Scope note: the full multi-area request is delivered in phases. This milestone implements the home menu / Sign Out, universal livestream exit + required title, and the comment edit/delete/moderation system. The other specs in the request (video calling, battles/layouts, green screen, liquid glass redesign, profile sync & video banners, version management, Multistream Studio 2.0, community guidelines/AI moderation, battle chat, RΞF, admin hierarchy, Ambassador program, home simplification, Glimpses, persistent audio engine, AI camera effects, Stripe/wallet, livestream enhancements, PULSΞ, LOOPZ) are **not yet implemented**.

Home menu (`frontend/src/components/HomeMenu.tsx`)
- One reusable `MenuRow` for category headers, submenu items and search results: 52dp min height, 16dp horizontal / 12dp vertical padding, 24dp icon box with 22dp icon, 12dp gap, flex-1 label (15sp), right-aligned 19dp chevron, badge centred in the trailing group. No absolute positioning or fixed text offsets; expanding a category does not shift alignment.
- Added **Sign Out** below all menu options with a confirmation panel (Cancel / Sign Out). Shows an extra warning and ends/leaves the active live session first when hosting or watching. Clears the React Query cache and local auth token, then the router switches to the login screen. Account data, preferences and uploads are untouched on the server.

Livestream controls (`frontend/app/stream/[id].tsx`, `app/stream/new.tsx`, `components/live/VibeTitleModal.tsx`, `src/liveSession.ts`, `src/components/LiveDock.tsx`)
- Paused host overlay now offers **Resume Live / Exit Live / Keep Paused** plus a visible close and red **End Live** control. Nudity-warning pauses keep Resume unavailable with a note; child-safety pauses resume via the existing endpoint. "Keep Paused" reveals the normal controls with a "Paused · Resume options" pill. Viewer paused overlay got a close button.
- End-live confirmation now reads "Are you sure you want to end your livestream?" with **End Live** / **Continue Live**.
- `end()` releases local state immediately and navigates home (which unmounts the camera, microphone and LiveKit room) without waiting for the network, then calls `endStreamOfflineSafe()`. Failed end requests are queued in local storage and retried on app start, on returning to the app and from `LiveDock`; the existing server heartbeat sweep expires abandoned lives.
- Required **Name Your Vibe** liquid-glass pop-up before going live: title input (max 100 chars, live counter), optional category chips, Start Live disabled until valid, Cancel. The title can be edited during a live from More → Edit title without restarting the stream.
- Backend: `PATCH /api/streams/{sid}/title` (host only, live only, 1–100 chars, moderation check, also refreshes the live Glimpse text); stream creation now allows 100-char titles.

Comments (`backend/server.py`, `frontend/app/post/[id].tsx`, `src/api.ts`)
- New backend endpoints with ownership checks: `PATCH /api/comments/{cid}` (author only, marks edited, keeps reactions/replies, re-runs review), `DELETE /api/comments/{cid}` (author, post owner or admin; soft-deletes to a "Comment deleted" placeholder when replies exist, otherwise removes; decrements comment count once), `POST /api/comments/{cid}/pin` (post owner, one pin per post), `POST /api/comments/{cid}/hide` (post owner/admin, hidden only visible to post owner/admin, count adjusted), `POST /api/posts/{pid}/comments-enabled` (post owner enables/disables commenting on that post). Comment creation and post detail respect the per-post switch. `comment_out()` now returns `edited`, `pinned`, `hidden`, `deleted`.
- Frontend: three-dot menu on each comment with only permitted actions (Edit, Pin/Unpin, Hide/Show, Delete, Report, Close), inline edit box with counter, "Edited" label, delete confirmation dialog explaining the placeholder behaviour, pinned badge and pinned-first ordering, hidden badge for owners, `Comment deleted` placeholder rows, and a post-owner "Turn off/on comments" control. Actions update the cached list and comment count immediately and refetch in the background.
- `node scripts/extract-strings.js` run (2555 strings).

Checks for this milestone
- `python3 -m py_compile backend/server.py` — OK.
- `bash dev/verify.sh` — OK (317 route decorators; secrets not tracked).
- `npx tsc --noEmit` — same 3 pre-existing errors in `src/theme.ts` as before this change; no new errors.
- Not tested at runtime: backend needs MongoDB/dependencies, and native/device testing is not available in this environment.

## 2026-12-27 — Battle and guest layout fixes

- **Host camera in the red battle box.** `BattleOverlay` (`frontend/src/components/LiveBattle.tsx`) now places the current stream host's tile spot inside the left (red) pane. The existing LiveKit camera track is drawn there; no new track or room is created.
- **No full-screen camera behind battles or split screens.** Added `noMain` to the `LiveRoom` props and both native and web renderers (`LiveRoom.tsx`, `LiveRoom.native.tsx`, `LiveRoom.web.tsx`). In tile mode no full-screen main camera or host picture-in-picture is drawn; only the tiles are painted, and the room connection is not restarted when the flag changes.
- **Fallback video follows the host box.** In `app/stream/[id].tsx`, the non-LiveKit camera preview and the snapshot-frame viewer are positioned into the stream host's tile rect in tile mode, so they no longer show full-screen behind a battle. Tile mode is active for a live split-screen grid and for a battle while its status is `live`.
- **Battle end restores full screen.** When the battle status is `ended`, the overlay drops both panes and shows only the result, rematch button and final score bar; the host tile rect is removed and the full-screen camera returns. Pending invites and waiting cards do not enter tile mode.
- **Black and holographic gold backdrop.** Tile mode renders a black/gold diagonal gradient with a subtle gold glass sheen behind the tiles instead of a background camera feed.
- **Equal panes and equal grid tiles.** Battle panes use `flexBasis: 0`, `minWidth: 0` and matching height; red and blue borders have a matching glow. Split-screen grid rows and tiles can no longer overflow (`overflow: hidden`, `minHeight: 0`, `flexBasis: 0`, `minWidth: 0`), so every tile in a row has the same size.
- Checks: `npx tsc --noEmit` shows only the same 3 pre-existing `src/theme.ts` errors; `bash dev/verify.sh` passes. No device or runtime test was possible here.
- Emergent `/app` sync: still blocked because the preview server is asleep (`503`) and the wake link redirects to an Emergent login page.

## 2026-12-27 — Simplified Home and five-tab navigation

- Bottom navigation is now five evenly spaced tabs: **Home**, **Discover**, **Create (+)**, **Worlds**, **Profile** (`app/(tabs)/_layout.tsx`). The Places-style unread badge moved to the right-most Profile icon and shows unread alerts plus waiting support replies. Existing liquid-glass tab bar and iOS 26 native tabs both use the new tab list.
- Old `(tabs)/live.tsx` and `(tabs)/buddies.tsx` moved to root `app/live.tsx` and `app/buddies.tsx`, registered in the protected root stack. The routes `/live` and `/buddies` stay the same, so existing links and HomeMenu entries keep working.
- **Home** (`app/(tabs)/index.tsx`) is minimal: header with HomeMenu, Glimpses row (Your Glimpse + Away Message + followed Glimpses), compact **For You / Following** toggle, and the feed. Removed QuickActions, TopLiveBanner, OnlineStrip, topic chips and AbstractBackground from Home. Pull-to-refresh refreshes feed and Glimpses.
- Backend `/api/feed` accepts `following=true` (also with `topic`): it returns only posts from followed accounts and yourself, with no discover fill.
- **Discover** (`app/(tabs)/explore.tsx`, title "Discover") now hosts TopLiveBanner, OnlineStrip (online creators), and Trending topics chips that open community rooms. Existing Trending, Schedule, YouTube, StreakLeaders, SchemeGallery and outside links are unchanged.
- **Create** (`app/(tabs)/create.tsx`) is a creation hub: Go LIVE (solo, multistream, guests, battle), New post, Create a Glimpse, Import posts, Update Away Message sheet, and My sounds. Minor accounts do not see Go LIVE or My sounds.
- **Worlds** (`app/(tabs)/worlds.tsx`) hosts live discovery and streaming: TopLiveBanner, Go LIVE, All live streams, social rooms (Messages, Find friends, Gamer Match, AI Buddy, Sound board) and community rooms (#topics). Live streams still contain guest boxes, battles and multistream controls.
- **Profile** (`app/(tabs)/profile.tsx`) keeps the profile and adds an Account hub button (grid icon) next to Settings. The hub is a searchable, expandable liquid-glass sheet with Messages, Alerts (with badge), Find friends, Follow requests, Followers, Following, Wallet, Rewards, Edit profile, Customize my page, My sounds, Import posts, Settings & privacy, App tutorial, Safety center, My reports, Privacy policy, Send feedback, and admin tools for admins. Every row opens an existing screen.
- HomeMenu `MenuRow` is exported and reused for aligned account rows.
- Checks: `npx tsc --noEmit` has only the same 3 pre-existing `src/theme.ts` errors; `node scripts/extract-strings.js` (2589 strings); `bash dev/verify.sh` passes (317 routes). Not tested at runtime (no device/MongoDB in this VM).

## 2026-12-27 — Battle chat and score UI

Backend (`backend/server.py`)
- `LiveState` now returns `battle_chat`: per-side host, team, mode, last 40 messages, and the host's saved theme. Split-chat privacy is enforced on the server: both chats are returned only when both hosts are merged. If either host splits, each live receives only its own side's chat.
- `POST /api/battles/{bid}/chat-mode` lets each host set their own side to `merged` or `split` while the battle is live. A host can change only their own side; the other host cannot override it.
- `POST /api/battles/{bid}/chat-theme` stores a host's theme id and sanitized settings on their side only (17 theme ids, 11 setting keys, bounded numbers). It does not send video or textures.
- `POST /api/streams/{sid}/chat` blocks posting to a split chat from the opposing team or opposing live's viewers, while merged battles still let viewers post to either side.
- `battle_for_stream` includes `chat_modes` and `my_chat_mode`.

Frontend
- New `BattleChat` (`src/components/BattleChat.tsx`): merged side-by-side chat with each host's avatar, username, team and mode above their pane; independent scrolling per pane; "Send to" chips to pick which community receives your message in merged mode; split banner/note.
- 17 animated chat themes (Liquid Gold, Inferno, Frozen Kingdom, Lightning Storm, Cosmic Void, Black Hole, Royal Palace, Cyberpunk, Ocean Depths, Dragon Realm, Celestial Heaven, Shadow Realm, Money Rain, Diamond World, Cherry Blossom, Liquid Glass, Holographic Aura) with gradient, theme particles, holographic sheen and static fallback when animations are off or reduced motion is on.
- Host theme sheet: live preview, theme picker, background/bubble/username/border color swatches, intensity, speed, transparency, particle density, glow, 3D depth, holographic toggle, save reusable presets (local storage), apply to own chat side.
- Viewer controls (local only): hide/restore chat, enlarge, pause automatic scrolling, return to latest, transparency (host default/clear/balanced/solid), disable animated backgrounds, reduced motion, hide gift notifications, highlight preferred host community, reset preferences. Preferences are stored per user and never change other viewers' or hosts' settings.
- Background effects react to verified battle events: score changes, gift points, lead changes and the final 10-second countdown.
- Victory UI inside each host's chat area: winning side shows VICTORY, crowns, final score, top supporter (MVP) and theme particles; losing/draw side shows a respectful "Battle complete" card.
- Score bar redesigned in `LiveBattle.tsx`: gradient red/blue liquid fill with spring-animated width, moving glass sheen, bubbles/gloss, score-pop scale on changes, floating glass countdown pill (pulses and turns red in the last 10 seconds), gold gift-particle bursts, animated gold victory frame, final-score label and top-supporter row after the battle.
- Existing testIDs (`battle-vote-bar`, `battle-score-left/right`, `battle-clock`, `battle-result`, rematch, tap, invite, panes) are preserved.
- Not built in this milestone: per-chat slow mode and followers-only chat controls, RΞF moderation in battle chats, synchronized battle-chat sound effects.
- Checks: `python3 -m py_compile backend/server.py` OK; `npx tsc --noEmit` has only the same 3 pre-existing `src/theme.ts` errors; `node scripts/extract-strings.js` (2692 strings); `bash dev/verify.sh` passes (319 routes). No runtime/device test was possible in this VM.

## 2026-12-27 — Battle chat moderation, per-host RΞF, and optional sound cues

Backend (`backend/server.py`)
- New `POST /api/battles/{bid}/chat-settings`: per-host `slow_sec` (0, 2, 5, 10, 30), `followers_only`, and optional `sounds`. Only that host or their own RΞF crew can change their side. Hosts, guests, RΞF crew and admins are exempt. A host cannot change the other host's side, and split chat privacy is checked before these rules.
- Chat posting enforces the target side's own slow mode (429 with a wait message) and followers-only setting (must follow that host), using that side's stream/chat only. The settings are never returned for a hidden split side.
- RΞF representation: `battle_chat` now returns each side's RΞF crew (`rifs`, from the host's existing security team), per-side moderation settings, `my_role` (`host` / `rif` / `viewer`) and `can_moderate`. Each battle chat message carries `rif_side` and `rif_host` so merged chats show which host an RΞF represents.
- RΞF moderation limits: in `/api/streams/{sid}/kick`, an RΞF (non-host security member) cannot kick the opposing host, opposing team, opposing RΞF crew, or a viewer who belongs only to the opposing live. Hosts keep authority over their own side only.
- Fixed route order: the generic `/api/battles/{bid}/{action}` route is now registered after `/chat-mode`, `/chat-theme` and `/chat-settings`, so those endpoints are no longer shadowed by the generic action handler.

Frontend
- Battle chat headers show the side's RΞF crew, active slow mode, and followers-only rule. RΞF messages show a gold `RΞF` badge and `RΞF for @host` label (existing MOD badge remains for normal live chat).
- New Host moderation sheet/tab (host or their RΞF): slow mode Off/2s/5s/10s/30s, followers-only Off/On, and battle chat sound effects On/Off, applied to the host's own side via the new endpoint. Toolbar has a shield button for moderation and still limits theme/merge-split buttons to hosts.
- Tapping a battle chat user now passes that message's own stream id. The user sheet computes the viewer's role for that side only, so a host or RΞF sees moderation buttons only on their own side and only viewers see the opposing side's user panel.
- Optional sound cues in `src/giftSound.ts` (`playBattleCue`): short local cues for new messages, score changes, gifts, lead changes, final 10-second countdown, victory (fanfare) or tie/complete (soft cue). Respect each host's sounds setting for their side and each viewer's local "Chat sound effects" preference in Chat controls; existing mixer/voice ducking applies.
- Checks: `python3 -m py_compile backend/server.py` OK; `npx tsc --noEmit` only the same 3 pre-existing `src/theme.ts` errors; `node scripts/extract-strings.js` (2707 strings); `bash dev/verify.sh` passes (320 routes). Not tested at runtime (no MongoDB/device in this VM).

## 2026-12-27 — Battle chat moderation fixes and backend tests

- Battle chat moderation now sends only the changed setting from the UI, and `POST /api/battles/{bid}/chat-settings` writes only the changed field. Quick changes to slow mode, followers-only and sound cues no longer reset each other, and simultaneous updates cannot overwrite another field.
- Platform admins now match between the UI and the backend. The settings endpoint accepts an optional `side` (0 or 1) for admins and requires it when the admin is not a host. Admins are exempt from the RΞF kick limits, and battle chat user sheets show moderator controls for admins on every side.
- Added `backend/tests/test_battle_chat_moderation.py`: slow mode and partial updates, followers-only chat, split chat privacy, RΞF kick and settings limits, admin moderation consistency, and battle route order.
- Fixed a crash in `GET /api/streams/{sid}/live`: `stream_live` passed the public battle state to `battle_chat_for`, which expects the stored battle fields. `battle_chat_for` now loads the stored battle by `battle_id` when needed.
- Checks: `python3 -m py_compile` passed for `backend/server.py` and the new test file; `npx tsc --noEmit` shows only the same 3 pre-existing `src/theme.ts` errors; `bash dev/verify.sh` passed (320 routes). Ran the new test file against the preview backend and MongoDB in the `/app` terminal: 6 passed.

## 2026-12-27 — Moderation settings queue, admin rights alignment, broader tests

- Battle chat moderation controls now update optimistically and send patches one at a time in a queue. Rapid taps on slow mode, followers-only and sound cues cannot race or reset each other. Mode and theme actions use a ref lock as well. The backend still writes only the sent fields with atomic `$set` paths.
- Admin rights are aligned between UI and backend:
  - `battle_chat.my_role` is `admin` for platform admins who do not host the viewed side.
  - Admin chat user sheets use the admin role: they can kick ordinary viewers, guests and a host's security crew, but never the streamer or another admin. Admins cannot use host-only chat mode/theme controls.
  - Admin hosts can moderate the other side through `side`, and keep host powers on their own side.
  - RΞF user sheets now hide kicks the backend rejects: the streamer, fellow security crew, and opposing host/team/RΞF.
  - The backend allows admins to remove a host's security crew member; RΞF crew still cannot.
- Tests in `backend/tests/test_battle_chat_moderation.py` now cover concurrent partial settings updates, RΞF role labels and streamer/security kick blocks, admin role label, host-only mode/theme blocks, admin kick limits (streamer, admin, security crew, ordinary viewer), and opposing RΞF not exempt on another host's followers-only chat.
- Checks: `python3 -m py_compile` passed; `npx tsc --noEmit` shows only the same 3 pre-existing `src/theme.ts` errors; `bash dev/verify.sh` passed (320 routes). Ran the 7 backend tests against the preview backend and MongoDB in the `/app` terminal: 7 passed.

Glimpse photo & video editor
- New shared `GlimpseRender.tsx` renders photos, videos, filters, effects, adjustments, crop framing, transforms, timed overlays and transitions the same way in the editor, full-screen preview and published viewer. It handles local `file:`/`content:`/`blob:` URIs, video clip sequencing, playback speed, looping, mute, timeline, and pauses when the app is inactive.
- `app/glimpse/new.tsx` is now a full editor with floating glass tools, collapsible bottom sheets, undo/redo/reset, drawing, text/emoji/GIF/sticker overlays, video trim/split/cut/reorder, transitions, music waveform selection, auto-saved drafts, upload progress and retry without losing edits, and a full-screen preview sharing the published renderer.
- `app/glimpse/[uid].tsx` uses `GlimpseRender` for published Glimpses, loops video while visible, pauses when focus or the app is lost, and mixes original audio with music selections.
- Backend `clean_glimpse_edit` validates and stores `edit` metadata on Glimpses; song library catalogue items and selections now keep full song lengths and full-track URLs when provided, while clip limits stay enforced by policy.
- Added `backend/tests/test_glimpse_edit_playback.py` for edit round-trip, sanitization and overlay-only Glimpses.
