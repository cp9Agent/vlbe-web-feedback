import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { storage } from "@/src/utils/storage";
import { cameraFocusNative, cameraZoomNative } from "@/src/vision/engine";

// One source of truth for the live/call camera, shared by hosts, co-hosts, guests and calls.
// Three independent things:
//  - lens:   which camera is capturing (front/back). Switched on the published LiveKit track in place
//            (same capturer, same track, same publication, so no reconnect, mic and effects stay on).
//  - mirror: a LOCAL PREVIEW preference only. Applied in one place, the local renderer, and only for the
//            front lens. Nothing upstream (capturer, VlBΞ Vision, encoder) ever flips the picture, so
//            viewers always receive the true, non-mirrored image from either lens.
//  - orientation: never touched by a switch. The lens change keeps the current width/height/frame rate.
export type Facing = "front" | "back";
export type FocusMark = { x: number; y: number; at: number; mode: "hardware" | "brightness" | null };
export type CameraChoice = { id: string; label: string };
type State = {
  want: Facing; actual: Facing; mirrorPreview: boolean; switching: boolean; lastMs: number | null; error: string | null;
  zoom: number; maxZoom: number; focus: FocusMark | null; cameraId: string | null; live: boolean; // live: a LiveKit camera track is running (zoom/focus/picker act on it) // cameraId: a browser webcam picked by the streamer
};
let state: State = { want: "front", actual: "front", mirrorPreview: true, switching: false, lastMs: null, error: null, zoom: 1, maxZoom: Platform.OS === "web" ? 1 : 5, focus: null, cameraId: null, live: false };
const subs = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };

storage.getItem("live_mirror_preview", "1").then((v) => set({ mirrorPreview: String(v) !== "0" })).catch(() => {});
if (Platform.OS === "web") storage.getItem("live_camera_id", "").then((v) => set({ cameraId: v ? String(v) : null })).catch(() => {});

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
export function resetLiveCamera() { current = null; set({ want: "front", actual: "front", switching: false, error: null, zoom: 1, maxZoom: Platform.OS === "web" ? 1 : 5, focus: null, live: false }); }

export const facingMode = (f: Facing) => (f === "front" ? "user" : "environment");
const fromMode = (m?: string): Facing | null => (m === "user" ? "front" : m === "environment" ? "back" : null);

/** Which lens a LiveKit camera track is really using (null when the device doesn't say, e.g. a desktop webcam). */
export function readFacing(track: any): Facing | null {
  try { return fromMode(track?.mediaStreamTrack?.getSettings?.()?.facingMode); } catch { return null; }
}
/** The camera that was just published: record its real lens. */
export function cameraPublished(track: any) {
  current = track;
  const f = readFacing(track);
  set({ actual: f ?? state.want });
  lensReady();
}
/** Capture options for starting the camera: the picked browser webcam, else the wanted lens. */
export const captureOptions = () => (Platform.OS === "web" && state.cameraId ? { deviceId: state.cameraId } : { facingMode: facingMode(state.want) });

// ---- zoom ----
const webCaps = (): any => { try { return current?.mediaStreamTrack?.getCapabilities?.() ?? {}; } catch { return {}; } };
/** New lens / new track: zoom back to 1x and learn how far this lens can zoom. */
function lensReady() {
  const front = state.actual === "front";
  let max = Platform.OS === "web" ? 1 : 5; // camera preview fallback (no live track yet); browsers can't zoom that preview
  if (current) {
    if (Platform.OS === "web") { const z = webCaps().zoom; max = z?.max ? z.max / (z.min || 1) : 1; }
    else max = cameraZoomNative(1, front) ?? 1;
    if (Platform.OS !== "web") cameraFocusNative(-1, -1, front);
  }
  set({ zoom: 1, maxZoom: Math.max(1, max), focus: null, live: !!current });
  if (Platform.OS === "web" && current && webCaps().zoom) setZoom(1);
}
let zoomQ: any = null;
/** Pinch zoom on the live camera, 1x..maxZoom. iOS: lens zoom. Android: GPU crop. Browser: the camera's own zoom when it has one. */
export function setZoom(z: number) {
  const v = Math.max(1, Math.min(state.maxZoom, Math.round(z * 20) / 20));
  if (v === state.zoom) return;
  set({ zoom: v });
  if (!current) return; // camera preview fallback: the screen passes zoom to the camera view
  if (Platform.OS !== "web") { cameraZoomNative(v, state.actual === "front"); return; }
  const c = webCaps().zoom;
  if (!c) return;
  clearTimeout(zoomQ); // browsers apply constraints slowly: coalesce pinch updates
  zoomQ = setTimeout(() => { current?.mediaStreamTrack?.applyConstraints?.({ advanced: [{ zoom: Math.min(c.max, (c.min || 1) * state.zoom) }] }).catch(() => {}); }, 40);
}
/** expo-camera's zoom prop (0..1 of the lens's digital range) for the preview fallback. */
export const previewZoomProp = (z: number) => Math.min(1, (z - 1) / 20);

// ---- tap to focus / brightness ----
/** x,y: where the streamer tapped on their full-screen preview, 0..1 from the top-left. */
export function focusAt(x: number, y: number) {
  const tx = previewMirror() ? 1 - x : x; // the preview may be mirrored, the camera picture is not
  let mode: FocusMark["mode"] = null;
  if (current && Platform.OS !== "web") mode = cameraFocusNative(tx, y, state.actual === "front");
  else if (current) {
    const caps = webCaps();
    if (caps.focusMode || caps.exposureMode || caps.pointsOfInterest) {
      const adv: any = { pointsOfInterest: [{ x: tx, y }] };
      if (caps.focusMode?.includes?.("single-shot")) adv.focusMode = "single-shot";
      if (caps.exposureMode?.includes?.("continuous")) adv.exposureMode = "continuous";
      current.mediaStreamTrack.applyConstraints({ advanced: [adv] }).catch(() => {});
      mode = "hardware";
    }
  }
  set({ focus: { x, y, at: Date.now(), mode } });
}

// ---- browser webcam picker ----
export async function listCameras(): Promise<CameraChoice[]> {
  if (Platform.OS !== "web" || !(globalThis as any).navigator?.mediaDevices?.enumerateDevices) return [];
  const ds: any[] = await (globalThis as any).navigator.mediaDevices.enumerateDevices();
  return ds.filter((d) => d.kind === "videoinput" && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}
/** Use this webcam: swapped under the same published track (no reconnect). Falls back to the previous one if it fails. */
export async function pickCamera(id: string) {
  const prev = state.cameraId;
  set({ cameraId: id, error: null });
  storage.setItem("live_camera_id", id).catch(() => {});
  if (!current?.restartTrack) return;
  try {
    await timeout(current.restartTrack({ deviceId: id }), 6000);
    lensReady();
  } catch {
    set({ cameraId: prev, error: "That camera couldn't start, kept your previous camera" });
    storage.setItem("live_camera_id", prev ?? "").catch(() => {});
    try { await current.restartTrack(prev ? { deviceId: prev } : { facingMode: facingMode(state.want) }); } catch {}
  }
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
  set({ cameraId: null }); // a phone browser's front/back replaces a picked webcam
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
        lensReady(); // new lens: 1x zoom, its own zoom range, focus back to automatic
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
