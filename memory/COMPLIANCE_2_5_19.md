# VlBΞ — App Store Guideline 2.5.19 Compliance Report (Dec 2026)

## Audit scope
- 34 frontend screens (expo-router)
- 224 backend API routes. Each was checked against what the app calls, and only infrastructure routes (webhooks, uploads, file serving, translation) have no screen of their own.
- Native modules: LiveKit/WebRTC, RevenueCat, Apple Authentication, Expo camera/contacts/calendar/media.
- Server-switched features: no remote feature-flag system exists. Some features appear only when the server has their keys, and each of those is a real, finished feature.

## Issues found and fixed
| # | Issue | Fix |
|---|-------|-----|
| 1 | Admin-only developer screen "App icon & splash preview" (`/brand-preview`) | Removed the screen, its route and its Settings button |
| 2 | Instagram/Facebook account linking existed but was never set up (no Meta app keys): a greyed-out "Link accounts" button and a "being set up" message | Removed the feature completely: 6 backend routes, OAuth code, the screen section and the media grid. Importing from the phone's gallery is kept |
| 3 | Backend route `/gamer/unmatch` had no screen using it | Removed |
| 4 | Wallet showed greyed-out payment methods that said "isn't set up yet" | Only working methods are shown |
| 5 | Wallet showed "App Store purchases aren't available on this version" text | The Get coins section is hidden when the store isn't available |
| 6 | Notification settings showed "Email isn't set up yet" / "Text alerts aren't set up yet" rows, and an SMS switch that couldn't be used | These rows only appear when they work |
| 7 | iOS screen-share button was shown but always disabled, with notes about "the full app build" and LiveKit setup | Hidden on iOS, along with the smart-glasses note that depended on it |
| 8 | Call screen said "not available in this preview" | Replaced with accurate wording |
| 9 | Sound effects tab always failed because the sound-effects service rejected the key | The tab only shows while that service actually works (checked hourly) |
| 10 | Ended lives still showed a chat box that did nothing | Replaced with "This live has ended" |
| 11 | "Get my stream link" always failed (LiveKit transcoding setting), and stream links were never cleaned up (the LiveKit plan allows 2) | Fixed the setting; each streamer now reuses one link, links nobody owns are cleaned up automatically, and the link is deleted when the account is deleted. Checked: 3 lives in a row produced 1 link |
| 12 | Function named like a React hook (`useHit`) in the sound picker | Renamed to `pickHit` |
| 13 | Leftover unused Meta constants and import | Removed |
| 14 | App Review notes were incomplete | Rewritten with step-by-step tests for every feature, admin access rules and the demo account (`/app/memory/APP_REVIEW_NOTES.md`) |

## Admin and moderation features (legitimate, disclosed in the review notes)
- **Admin control:** Users, Reports, Support, Live, Payouts, Age, Appeals and Setup tabs.
- **Who can use it:** only accounts with the server-side `admin` role. Every action is checked on the server, and non-admins get 403.
- **Owner earnings:** a report visible only to the owner account (404 for anyone else).

## Verified
- Backend compliance test suite: 31/31 pass (iteration 76).
- Frontend: all removed screens and buttons are gone, and all 5 tabs and 8 admin tabs load without errors.
- Lint: changed files are clean.

## Remaining concerns / next steps
- **YouTube trending:** the YouTube key currently returns errors, and the app correctly hides the tab. Renew the key or leave it hidden.
- **Sound effects (Freesound):** the key is rejected, so the tab is hidden. Renew the key to bring it back.
- **Not yet checked on a real build:** iOS release build, on-device testing (Apple sign-in deletion, in-app purchases, live video) and App Store Connect screenshots or description. These need a new iOS build from Publish.
- **Minor tidy-ups with no effect on how the app works:** some `'` lint warnings in text, and unused old strings in `strings.json`.
