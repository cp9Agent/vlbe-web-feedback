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

/** Live camera zoom. iOS: real lens zoom. Android: GPU crop in the capture processor. Returns the max zoom, or null without the module. */
export function cameraZoomNative(z: number, front: boolean): number | null {
  if (!Native?.cameraZoom) return null;
  try {
    const max = Native.cameraZoom(z, front);
    if (Platform.OS === "android") { zoomOn = z > 1.01; assist = zoomOn || meterOn; apply(); }
    return max;
  } catch { return null; }
}
let meterOn = false;
let zoomOn = false;
/** Tap to focus / brightness. x,y: true upright picture 0..1 (x < 0 clears). "hardware" (iOS focus + exposure), "brightness" (Android) or null. */
export function cameraFocusNative(x: number, y: number, front: boolean): "hardware" | "brightness" | null {
  if (!Native?.cameraFocus) return null;
  try {
    const r = Native.cameraFocus(x, y, front);
    if (Platform.OS === "android") { meterOn = x >= 0; assist = zoomOn || meterOn; apply(); }
    return r === "none" ? null : r;
  } catch { return null; }
}
