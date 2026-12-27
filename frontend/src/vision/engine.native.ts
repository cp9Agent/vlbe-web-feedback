// iOS / Android engine: the VlbeVision native module processes camera frames on the GPU inside WebRTC's capture
// pipeline (before encoding), so the LiveKit track that leaves the phone already carries the effects.
// Needs a new app build: in Expo Go the module is missing and the camera is sent untouched.
import { requireOptionalNativeModule } from "expo-modules-core";
import { Platform } from "react-native";

import { isActive, type Vision } from "@/src/vision/types";

export type VisionStats = { engine: string; fps: number; ms: number; level: number; luma: number; warmth: number; running: boolean; error?: string; thermal?: string };
export type VisionSupport = { available: boolean; face: boolean; person: boolean; reason?: string };

const Native: any = requireOptionalNativeModule("VlbeVision");
const EFFECT = "vlbe_vision";
let track: any = null;
let attached = false;
let last: Vision | null = null;
let assist = false; // Android: zoom / tap-brightness run in the same capture processor

export function visionSupport(): VisionSupport {
  if (!Native) return { available: false, face: false, person: false, reason: "Needs the latest VlBΞ app build (not available in Expo Go)" };
  try {
    const c = JSON.parse(Native.capabilities());
    return { available: true, face: !!c.face, person: !!c.person };
  } catch { return { available: true, face: Platform.OS === "ios", person: true }; }
}

function apply() {
  if (!Native || !track) return;
  const want = (!!last && isActive(last)) || assist;
  const ms = track.mediaStreamTrack ?? track;
  try {
    if (want && !attached) { ms._setVideoEffects?.([EFFECT]); attached = true; }
    else if (!want && attached) { ms._setVideoEffects?.([]); attached = false; } // all off: original camera, zero processing
  } catch { attached = false; }
}

export function pushSettings(v: Vision) {
  last = v;
  try { Native?.setSettings(JSON.stringify(v)); } catch {}
  apply();
}
/** Attach to the local LiveKit camera track (call again when the camera track changes). */
export function attachVision(t: any) {
  if (t === track) return;
  track = t; attached = false;
  apply();
}
export function detachVision() { track = null; attached = false; }
/** Phone vitals from the native module (null in Expo Go / older builds). */
export function nativeVitals(): Record<string, any> | null {
  try { return Native?.vitals ? JSON.parse(Native.vitals()) : null; } catch { return null; }
}
export function visionStats(): VisionStats {
  try { return { ...JSON.parse(Native?.getStats() ?? "{}"), running: attached }; } catch { return { engine: "native", fps: 0, ms: 0, level: 2, luma: 0.5, warmth: 0, running: attached }; }
}

// ---- live camera controls (iOS: AVCaptureDevice; Android: the running Camera2 session, else GPU fallbacks) ----
// id: iOS the capture deviceId, Android the camera track id.
export type CamInfo = { hw: boolean; minZoom: number; maxZoom: number; torch: boolean; torchLevels?: boolean; evMin: number; evMax: number; ultraWide?: string | null; isUltraWide?: boolean };
let gpu = { zoom: false, meter: false, ev: false };
const syncAssist = () => { assist = gpu.zoom || gpu.meter || gpu.ev; apply(); };
const call = <T,>(f: () => T, fb: T): T => { try { return f(); } catch { return fb; } };
const android = Platform.OS === "android";

export function camInfo(id: string, front: boolean): CamInfo | null {
  if (!Native?.cameraInfo) return null;
  const r = call(() => JSON.parse(Native.cameraInfo(id, front)), null);
  if (!r) return null;
  // Android phones without hardware zoom control get the GPU zoom (up to 4x)
  if (android && (!r.hw || !(r.maxZoom > 1))) { r.minZoom = 1; r.maxZoom = 4; r.gpuZoom = true; }
  if (android && !r.hw) { r.evMin = -2; r.evMax = 2; } // GPU brightness
  return r;
}
export function camZoom(z: number, id: string, front: boolean, gpuOnly = false) {
  if (!Native?.cameraZoom) return;
  if (android && gpuOnly) { call(() => Native.gpuZoom(z), undefined); gpu = { ...gpu, zoom: z > 1.01 }; syncAssist(); return; }
  call(() => Native.cameraZoom(z, id, front), false);
}
/** Tap to focus / brightness. x,y: true upright picture 0..1 (x < 0 back to automatic). */
export function camFocus(x: number, y: number, id: string, front: boolean): "hardware" | "brightness" | null {
  if (!Native?.cameraFocus) return null;
  const r = call(() => Native.cameraFocus(x, y, id, front), "none");
  if (!android) return r === "hardware" ? "hardware" : null;
  const hw = r === "hardware";
  call(() => Native.gpuMeter(hw ? -1 : x, y), undefined); // no hardware regions: meter brightness on that spot on the GPU
  gpu = { ...gpu, meter: !hw && x >= 0 }; syncAssist();
  return x < 0 ? null : hw ? "hardware" : "brightness";
}
export function camExposure(ev: number, id: string, front: boolean): boolean {
  if (!Native?.cameraExposure) return false;
  if (call(() => Native.cameraExposure(ev, id, front), false)) return true;
  if (!android) return false;
  call(() => Native.gpuEv(ev), undefined); gpu = { ...gpu, ev: Math.abs(ev) > 0.01 }; syncAssist();
  return true;
}
export function camTorch(on: boolean, level: number, id: string, front: boolean): boolean {
  return !!Native?.cameraTorch && call(() => Native.cameraTorch(on, level, id, front), false);
}
/** Smart Low Light: 0 (bright) .. 1 (very dark) from the sensor's ISO / exposure, or the Vision engine's measured brightness. */
export function camDarkness(id: string, front: boolean): number | null {
  const r = Native?.cameraLight ? call(() => JSON.parse(Native.cameraLight(id, front)), null) : null;
  if (r?.maxIso > 0 && r.iso > 0) return Math.min(1, (r.iso / r.maxIso) * 1.4 + (r.exp >= 1 / 26 ? 0.2 : 0));
  return attached ? Math.max(0, Math.min(1, 1 - visionStats().luma * 2)) : null;
}
