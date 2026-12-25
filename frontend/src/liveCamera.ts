import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { storage } from "@/src/utils/storage";

// One source of truth for the live/call camera, shared by hosts, co-hosts, guests and calls.
// Three independent things:
//  - lens:   which camera is capturing (front/back). Switched on the published LiveKit track in place
//            (same capturer, same track, same publication, so no reconnect, mic and effects stay on).
//  - mirror: a LOCAL PREVIEW preference only. Applied in one place, the local renderer, and only for the
//            front lens. Nothing upstream (capturer, VlBΞ Vision, encoder) ever flips the picture, so
//            viewers always receive the true, non-mirrored image from either lens.
//  - orientation: never touched by a switch. The lens change keeps the current width/height/frame rate.
export type Facing = "front" | "back";
type State = { want: Facing; actual: Facing; mirrorPreview: boolean; switching: boolean; lastMs: number | null; error: string | null };
let state: State = { want: "front", actual: "front", mirrorPreview: true, switching: false, lastMs: null, error: null };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };

storage.getItem("live_mirror_preview", "1").then((v) => set({ mirrorPreview: String(v) !== "0" })).catch(() => {});

export const getLiveCamera = () => state;
export const useLiveCamera = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

/** Mirror the local preview? Only the front lens, only if the user wants it. Remote video is never mirrored. */
export const previewMirror = (s: State = state) => s.actual === "front" && s.mirrorPreview;

export function setMirrorPreview(on: boolean) {
  set({ mirrorPreview: on });
  storage.setItem("live_mirror_preview", on ? "1" : "0").catch(() => {});
}
/** Ask for a lens. Rapid taps just update the target; the switcher runs one switch at a time and settles on the latest. */
export function requestFacing(f: Facing) { set({ want: f, error: null }); }
export const toggleFacing = () => requestFacing(state.want === "front" ? "back" : "front");
/** Fresh session (a new live or call): start on the front lens, nothing pending. */
export function resetLiveCamera() { current = null; set({ want: "front", actual: "front", switching: false, error: null }); }

export const facingMode = (f: Facing) => (f === "front" ? "user" : "environment");
const fromMode = (m?: string): Facing | null => (m === "user" ? "front" : m === "environment" ? "back" : null);

/** Which lens a LiveKit camera track is really using (null when the device doesn't say, e.g. a desktop webcam). */
export function readFacing(track: any): Facing | null {
  try { return fromMode(track?.mediaStreamTrack?.getSettings?.()?.facingMode); } catch { return null; }
}
/** The camera that was just published: record its real lens. */
export function cameraPublished(track: any) {
  const f = readFacing(track);
  if (f) set({ actual: f });
  else set({ actual: state.want });
}

async function applyFacing(track: any, f: Facing) {
  const ms = track?.mediaStreamTrack;
  if (Platform.OS !== "web" && typeof ms?.applyConstraints === "function") {
    // react-native-webrtc: change the lens on the running capturer. Keeping the current size/frame rate
    // keeps the orientation and aspect ratio; the track, its video effects and the publication are unchanged.
    const c: any = { ...(ms.getSettings?.() ?? {}) };
    delete c.deviceId;
    delete c.groupId;
    c.facingMode = facingMode(f);
    await ms.applyConstraints(c);
    return;
  }
  // Browser: LiveKit swaps the capture under the same published track (processors are re-applied by the SDK).
  await track.restartTrack({ facingMode: facingMode(f) });
}

let running = false;
let current: any = null; // the latest published camera track (a re-publish mid-switch is picked up)
const timeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("Camera switch timed out")), ms))]);
/** Run one lens change; if it is slow, wait for it to finish (never start a second switch over a running one). */
async function change(track: any, f: Facing) {
  const p = applyFacing(track, f);
  try { await timeout(p, 2500); } catch { await timeout(p, 4000); }
}

/** Bring the published camera track onto the requested lens. Serialised; recovers the previous lens on failure. */
export async function syncLens(track: any) {
  if (track) current = track;
  if (running || !current) return;
  running = true;
  try {
    while (state.want !== state.actual) {
      const t = current;
      if (t.isMuted) break; // camera off / paused: the switch happens when it comes back on
      const want = state.want;
      const prev = state.actual;
      set({ switching: true });
      const t0 = Date.now();
      try {
        await change(t, want);
        const got = readFacing(t) ?? want;
        set({ actual: got, lastMs: Date.now() - t0 });
        if (got !== want) { set({ want: got, error: "This device has only one camera" }); break; }
      } catch {
        if (readFacing(t) !== prev) { try { await change(t, prev); } catch {} } // recover the previous working camera
        const got = readFacing(t) ?? prev;
        set({ want: got, actual: got, error: "Couldn't switch camera, kept your previous camera" });
        break;
      }
    }
  } finally {
    running = false;
    set({ switching: false });
  }
}
