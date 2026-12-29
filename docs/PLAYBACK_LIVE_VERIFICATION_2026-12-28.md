# Media playback, live audio isolation and browser verification — 2026-12-28

This report covers the cross-browser playback and live-audio isolation pass on top of local checkpoint `ecffd9b`.
It is not a complete audit of every backend, payment, social and security flow. Those areas are listed under "Not tested / blocked".

## 1. Defects found, root causes and repairs

| # | Symptom | Root cause | Repair | File |
|---|---|---|---|---|
| 1 | Video + music post: video played, but attached music stayed paused and video volume was not lowered for the mix (sum 1.27). | On web, the video `playingChange` event can fire before frames are ready (`readyState < 2`). The post sent `false`, and when the video started 350 ms later the verification timer never notified the post again, so music sync thought the video was not playing. | The verification timer now calls `playingCbRef.current?.(true)` when playback is confirmed. | `frontend/src/components/Media.tsx` |
| 2 | Safari/WebKit: music chip showed "Play", pause/resume logic was wrong, and the video kept volume 0.80 while music played at 0.47 (mix sum 1.27, clipping risk). | On WebKit, a streaming MP3 re-seeked for video sync can stay at `readyState 2`. `expo-audio` reports `playing = false` unless `readyState > 2`, even though the audio element is playing. | `useSelectionPlayer` derives an actual playing state from `st.playing` or (`!didJustFinish`, `currentTime > 0`, `player.paused === false`), and uses it for mix gain, sync, looping, toggle and UI. Profile theme song also uses the derived state. | `frontend/src/components/MusicPlayback.tsx`, `frontend/src/components/MySpace.tsx` |
| 3 | Autoplay-blocked "Tap to enable sound" gate could overlay live/call screens. | The gate only checked `autoplayBlocked`; it ignored the global `suspended` state. | Gate renders only when `autoplayBlocked && !suspended`. | `frontend/src/media/FeedPlayback.tsx` |
| 4 | Web live rooms did not soften/duck gift and soundboard effects under active speakers, unlike native. | `LiveRoom.web.tsx` never called `setLiveAudio(true/false)`. | Call `setLiveAudio(true)` on mount and `setLiveAudio(false)` on cleanup for non-secondary rooms. | `frontend/src/components/LiveRoom.web.tsx` |
| 5 | Leaving a live screen could leave gift/soundboard sounds playing. | Stream cleanup only cleared gift sound overrides; it did not stop active sounds. | Cleanup now calls `stopSounds()` before `setGiftSoundOverrides({})`. | `frontend/app/stream/[id].tsx` |

Earlier playback repairs are in commit `ecffd9b` (visibility-based media targeting, muted fallback, retry/backoff, single audio owner, Loopz/Glimpse sync).

## 2. Browser and device test matrix

Tools: Playwright 1.49.1 on a local test stack (Expo web at port 3001 behind the port 3000 proxy, FastAPI at 8001, local MongoDB `vlbe_playback_test`).
- Chromium configs used Chrome for Testing 159 (H.264/AAC/MP3 support) with `--autoplay-policy=document-user-activation-required`.
- Safari configs used Playwright WebKit 18.2 (GTK, software rendering under Xvfb). This is the WebKit engine, not a real macOS/iOS Safari build.
- "Device" runs are Playwright device profiles (viewport, pixel ratio, user agent, touch), not physical devices.

Feed/Loopz flow checks (24 checks): video autoplay/audible/inline/loop/advance, blocked fallback + gate unlock, photo+music autoplay and 4–10 s range loop, video+music mix and headroom, single media owner, manual pause/resume of video+music, Loopz autoplay/inline/loop/single owner/time advance.

| Config | Result | Notes |
|---|---|---|
| Chrome desktop (1100×900) | 24/24 PASS | 0 page/console errors |
| Edge desktop profile (Chromium, Edge UA) | 24/24 PASS | Not the real Edge binary |
| Firefox desktop | 24/24 PASS | H.264/AAC/MP3 played |
| Safari desktop (WebKit 18.2) | 24/24 PASS | 0 errors; TLS backend missing so external HTTPS images did not load |
| Safari desktop, simulated autoplay block | 25/26 | Gate fallback, unlock and all media checks passed; Loopz time check saw a WebKit software-pipeline stall (see below) |
| iPhone 14 Safari profile (WebKit, simulated block) | 26/26 PASS on rerun | First run 23/24 due to the same Loopz stall |
| iPad (gen 7) Safari profile (WebKit) | 24/24 PASS | Standard flow only; autoplay-block simulation was not active on this run |
| Pixel 7 Chrome profile | 24/24 PASS | |
| Galaxy Tab S4 Chrome profile | 24/24 PASS | |

Blocked-autoplay simulation used in some WebKit runs: unmuted `HTMLMediaElement.play()` rejects with `NotAllowedError` until the sound gate is tapped, then playback continues.

### Live audio isolation (browser)

Flow: log in as Maya, play a feed video, enter Leo's live `/stream/live_9240420fbf90`, return home while watching, use the live dock, leave the live, then repeat with audible feed. While off-stream, the feed card was re-centered under the dock to prove suspension is not just because the card is off-screen.

| Config | Result |
|---|---|
| Chrome, normal autoplay | 17/17 PASS |
| Chrome, simulated blocked autoplay | 18/18 PASS |
| WebKit, normal autoplay | 17/17 PASS |
| WebKit, simulated blocked autoplay | 18/18 PASS |

Verified:
- Entering a live pauses all feed media; the live dock is hidden on the stream screen.
- Returning home shows the "Watching Leo Park · tap to go back" dock; centered feed media stays paused and the sound gate stays hidden while the live is active.
- Dock return reopens the live with feed still silent.
- Leaving the live from the dock clears the dock and resumes the feed video (audible, muted=false).
- If autoplay was blocked, the gate returns after the live ends and tapping it unlocks sound.

## 3. Static checks and native bundle checks

- `npx tsc --noEmit`: exit 0.
- iOS export (`expo export --platform ios`): exit 0, Hermes bundle `entry-*.hbc` 12 MB.
- Android export (`expo export --platform android`): exit 0, Hermes bundle `entry-*.hbc` 12 MB.
- Web dev bundle rebuilt and warmed: 14,876,925 bytes.
- ESLint on changed files: `Media.tsx`, `MusicPlayback.tsx` and `FeedPlayback.tsx` are clean. The combined check reports 20 problems (14 errors, 6 warnings) only on pre-existing lines in `app/stream/[id].tsx`, `LiveRoom.web.tsx` (refs during render) and `MySpace.tsx` (unescaped quotes), plus 3 warnings in `LiveRoom.native.tsx`.

## 4. Measurements

| Measurement | Before | After |
|---|---|---|
| Chrome video+music: music playing | paused=true | paused=false |
| Chrome video+music mix | video 0.80 + music 0.70 = 1.50 | video 0.53 + music 0.47 = 1.00 |
| WebKit video+music music state | playing detected as false (chip "Play") | playing=true, chip "Pause" |
| WebKit video+music mix | video 0.80 + music 0.47 = 1.27 | video 0.53 + music 0.47 = 1.00 |
| WebKit feed/Loopz flow | 20/24 before fixes | 24/24 after fixes (Loopz flake noted below) |
| Live isolation | not tested before | Chrome 17/17 and 18/18 blocked; WebKit 17/17 and 18/18 blocked |

No speed claims are made. Earlier performance measurements remain in `docs/PERFORMANCE_REPORT.md`.

## 5. Not tested / blocked / remaining risks

- **Physical iOS and Android devices/emulators**: not available. Only JS/Hermes bundle compilation was checked; native runtime playback, native audio session, permissions, camera/mic and native LiveKit are unverified.
- **Real Safari (macOS/iOS) and real Edge**: not available. Results are from WebKit 18.2 and Chromium/Edge-UA emulation.
- **LiveKit audio**: no LiveKit server/key is configured, so host/guest voice tracks, muting, speaking-driven ducking of gift/soundboard audio, reconnection, latency, camera switching, screen sharing, guest boxes, counts, moderation, filters/green screen and real gift sound playback inside a live were not verified. The live screen showed "Live video is having trouble" as expected.
- **Gift/soundboard cleanup**: verified by code review only; no real sound was triggered in the live test.
- **Hosting live dock**: the watching flow was browser-tested; hosting heartbeat/dock was not browser-tested (avoiding ending the seeded live).
- **WebKit test environment flake**: in 3 of 5 WebKit flow runs, the Loopz check after a full page load reported `paused=false, readyState=4` but `currentTime` stayed 0; debug runs and reruns showed Loopz playing normally. This looks like a software-pipeline stall in the Xvfb WebKit environment, but real Safari should be checked on device.
- **Visual review**: iPhone 14 Loopz screenshot rendered video, controls and bottom navigation, but controls overlap near the top right. iPad (gen 7) Loopz screenshot showed the video only in the left portion with a large black area and overlapping controls. These are pre-existing responsive layout issues, not changed in this pass, and were not fixed.
- **Synthetic navigation**: live isolation used `history.pushState` + `popstate`; returning home reset the feed list scroll position, so the test re-centered the post. Verify real back-button behavior on devices.
- **Full application audit**: backend, database, payments/Stripe/RevenueCat, wallet, gifts, DMs, calls, moderation, security and admin flows were not audited or tested in this pass. The backend has pytest suites under `backend/tests/`; they were not run. `docs/SECURITY_AND_RISK_AUDIT.md` and `docs/PERFORMANCE_REPORT.md` contain earlier work.
- **Production domains**: `vibelive.vip` and `www.vibelive.vip` were not tested. Only the local test stack was used; no production data or services were touched.

## 6. Backup, commit and rollback

- Previous local checkpoint: `ecffd9b` (not pushed).
- Pre-fix copies of the six modified files: `backups/backup-20261228-pre-playback-audit-fixes.tar.gz`.
- Full pre-performance backup: `backups/backup-20261228-024449-pre-performance-4968fe0.{bundle,src.tar.gz}`.
- Roll back only this pass: `git revert HEAD` (or, on this private branch only, `git reset --hard ecffd9b`).
- Roll back both playback commits: `git revert 5f84980..HEAD` or restore the pre-fix archive above.
- Handoff files for VS Code are in `backups/`:
  - `vlbe-playback-audit-20261228-src.zip`: tracked source at this commit (`git archive`).
  - `vlbe-playback-audit-20261228.patch`: both commits (`ecffd9b` and this pass) as a `git am` patch on top of `5f84980`.
