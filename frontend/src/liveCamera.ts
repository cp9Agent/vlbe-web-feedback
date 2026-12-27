import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { storage } from "@/src/utils/storage";
import { camDarkness, camExposure, camFocus, camInfo, camTorch, camZoom } from "@/src/vision/engine";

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
  // zoom is what the streamer sees on the buttons (0.5 = ultra-wide). live: a LiveKit camera track is running.
  zoom: number; minZoom: number; maxZoom: number; focus: FocusMark | null; cameraId: string | null; live: boolean;
  torch: boolean; torchOk: boolean; torchLevels: boolean; torchLevel: number; ev: number; evMin: number; evMax: number;
};
const FALLBACK = { zoom: 1, minZoom: 1, maxZoom: Platform.OS === "web" ? 1 : 5, focus: null, torch: false, torchOk: false, torchLevels: false, ev: 0, evMin: 0, evMax: 0 };
let state: State = { want: "front", actual: "front", mirrorPreview: true, switching: false, lastMs: null, error: null, cameraId: null, live: false, torchLevel: 1, ...FALLBACK };
storage.getItem("live_torch_level", "1").then((v) => { const n = parseFloat(String(v)); if (n > 0 && n <= 1) set({ torchLevel: n }); }).catch(() => {});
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
export function clearCameraError() { if (state.error) set({ error: null }); }
export function requestFacing(f: Facing) { set({ want: f, error: null }); }
export const toggleFacing = () => requestFacing(state.want === "front" ? "back" : "front");
/** Fresh session (a new live or call): start on the front lens, nothing pending. */
export function resetLiveCamera() { current = null; ultra = null; set({ want: "front", actual: "front", switching: false, error: null, live: false, ...FALLBACK }); }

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

// ---- zoom, focus, brightness, light ----
const web = Platform.OS === "web";
const ms = () => current?.mediaStreamTrack;
const webCaps = (): any => { try { return ms()?.getCapabilities?.() ?? {}; } catch { return {}; } };
/** Native control id: iOS the capture deviceId, Android the camera track id. */
const nid = () => { try { return (Platform.OS === "ios" ? ms()?.getSettings?.()?.deviceId : ms()?.id) ?? ""; } catch { return ""; } };
const front = () => state.actual === "front";
let ultra: { id: string; on: boolean } | null = null; // iPhone 0.5x: the separate ultra-wide lens
let gpuZoom = false;
let webAdv: any = {};
const webApply = (p: any): Promise<void> => { webAdv = { ...webAdv, ...p }; return (ms()?.applyConstraints?.({ advanced: [webAdv] }) ?? Promise.resolve()).catch((e: any) => { throw e; }); };

/** New lens / new track: zoom back to 1x, focus automatic, light off, and learn what this lens can do. */
function lensReady() {
  webAdv = {};
  if (!current) { set({ ...FALLBACK, live: false }); return; }
  if (web) {
    const c = webCaps();
    set({ ...FALLBACK, live: true, maxZoom: c.zoom?.max ? c.zoom.max / (c.zoom.min || 1) : 1, torchOk: !!c.torch,
      evMin: c.exposureCompensation ? Math.max(-2, c.exposureCompensation.min) : 0, evMax: c.exposureCompensation ? Math.min(2, c.exposureCompensation.max) : 0 });
    if (c.zoom) webApply({ zoom: c.zoom.min || 1 }).catch(() => {});
    return;
  }
  const i = camInfo(nid(), front());
  gpuZoom = !!(i as any)?.gpuZoom;
  if (Platform.OS === "ios" && i?.ultraWide && !i.isUltraWide) ultra = { id: i.ultraWide, on: false };
  const onUltra = !!ultra?.on && !!i?.isUltraWide;
  set({ ...FALLBACK, live: true, zoom: onUltra ? 0.5 : 1,
    minZoom: onUltra || ultra ? 0.5 : Math.min(1, i?.minZoom ?? 1), maxZoom: onUltra ? 1 : Math.max(1, i?.maxZoom ?? 1),
    torchOk: !!i?.torch, torchLevels: !!i?.torchLevels, evMin: i?.evMin ?? 0, evMax: i?.evMax ?? 0 });
  camFocus(-1, -1, nid(), front());
}

let lensBusy = false;
/** iPhone: move between the ultra-wide (0.5x) and the main lens. Same track, the capturer reopens on the other lens. */
async function switchUltra(on: boolean) {
  if (!ultra || ultra.on === on || lensBusy || !ms()?.applyConstraints) return;
  lensBusy = true;
  const c: any = { ...(ms().getSettings?.() ?? {}) };
  delete c.groupId;
  if (on) { c.deviceId = ultra.id; delete c.facingMode; } else { delete c.deviceId; c.facingMode = "environment"; }
  try { await timeout(ms().applyConstraints(c), 3000); ultra.on = on; } catch { set({ error: "Couldn't change lens" }); }
  lensBusy = false;
  lensReady();
}

let zoomQ: any = null;
/** Pinch / preset zoom on the live camera. iOS: lens zoom (0.5x = ultra-wide lens). Android: the camera's zoom
 *  (0.5x where the phone exposes it), else a GPU crop. Browser: the camera's own zoom when it has one. */
export function setZoom(z: number) {
  if (Platform.OS === "ios" && ultra && current) {
    if (z < 0.95 && !ultra.on && state.minZoom <= 0.5) { set({ zoom: 0.5 }); switchUltra(true); return; }
    if (z > 1.02 && ultra.on) { switchUltra(false).then(() => { if (z > 1.05 && !ultra?.on) setZoom(z); }); return; } // e.g. 2x from 0.5x: main lens, then zoom
  }
  const lo = Platform.OS === "ios" && ultra && !ultra.on ? 1 : state.minZoom; // below 1x on iPhone means the ultra-wide lens
  const v = Math.max(lo, Math.min(state.maxZoom, Math.round(z * 20) / 20));
  if (v === state.zoom) return;
  set({ zoom: v });
  if (!current) return; // camera preview fallback: the screen passes zoom to the camera view
  if (!web) { camZoom(Platform.OS === "ios" && ultra?.on ? v * 2 : v, nid(), front(), gpuZoom); return; }
  const c = webCaps().zoom;
  if (!c) return;
  clearTimeout(zoomQ); // browsers apply constraints slowly: coalesce pinch updates
  zoomQ = setTimeout(() => webApply({ zoom: Math.min(c.max, (c.min || 1) * state.zoom) }).catch(() => {}), 40);
}
/** One-tap framing: 0.5x (when the phone has it), 1x and 2x. */
export const zoomPresets = (s: State = state) => [0.5, 1, 2].filter((z) => z >= s.minZoom - 0.01 && (z <= s.maxZoom + 0.01 || (z === 2 && Platform.OS === "ios" && !!ultra)));
/** expo-camera's zoom prop (0..1 of the lens's digital range) for the preview fallback. */
export const previewZoomProp = (z: number) => Math.min(1, Math.max(0, (z - 1) / 20));

/** x,y: where the streamer tapped on their preview (full screen, or their guest box), 0..1 from the top-left. sx/sy: screen point for the ring. */
export function focusAt(x: number, y: number, sx?: number, sy?: number) {
  const tx = previewMirror() ? 1 - x : x; // the preview may be mirrored, the camera picture is not
  let mode: FocusMark["mode"] = null;
  if (current && !web) mode = camFocus(tx, y, nid(), front());
  else if (current) {
    const caps = webCaps();
    if (caps.focusMode || caps.exposureMode || caps.pointsOfInterest) {
      const adv: any = { pointsOfInterest: [{ x: tx, y }] };
      if (caps.focusMode?.includes?.("single-shot")) adv.focusMode = "single-shot";
      if (caps.exposureMode?.includes?.("continuous")) adv.exposureMode = "continuous";
      webApply(adv).catch(() => {});
      mode = "hardware";
    }
  }
  set({ focus: { x: sx ?? x, y: sy ?? y, at: Date.now(), mode }, ev: 0 });
  if (state.evMax > state.evMin) setExposure(0);
}
/** Brightness slider after a tap, in EV stops. */
export function setExposure(ev: number) {
  const v = Math.max(state.evMin, Math.min(state.evMax, Math.round(ev * 10) / 10));
  set({ ev: v });
  if (!current) return;
  if (web) { if (webCaps().exposureCompensation) webApply({ exposureCompensation: v }).catch(() => {}); return; }
  camExposure(v, nid(), front());
}
/** Dim the light, 5%..100% (remembered). Applied live while it's on. */
export function setTorchLevel(level: number) {
  const v = Math.max(0.05, Math.min(1, Math.round(level * 20) / 20));
  set({ torchLevel: v });
  storage.setItem("live_torch_level", String(v)).catch(() => {});
  if (state.torch && current && !web) camTorch(true, v, nid(), front());
}
/** Smart Low Light: 0 bright .. 1 very dark, null when this camera can't tell. */
export const roomDarkness = (): number | null => (current ? camDarkness(nid(), front()) : null);
/** The phone's light (back camera). */
export function setTorch(on: boolean) {
  const back = current ? state.actual === "back" : state.want === "back";
  if (!current || !state.torchOk) { set({ error: !back ? "Switch to the back camera to use the light" : "This camera has no light" }); return; }
  if (web) {
    webApply({ torch: on }).then(() => set({ torch: on, error: null })).catch(() => { webAdv = { ...webAdv, torch: false }; set({ torch: false, error: "The light couldn't turn on on this camera" }); });
    return;
  }
  if (camTorch(on, state.torchLevel, nid(), front())) set({ torch: on, error: null });
  else set({ torch: false, error: "The light couldn't turn on on this phone" });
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
    if (ultra) ultra.on = false;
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
