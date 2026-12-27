import * as Battery from "expo-battery";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { giftCap } from "@/src/perf/monitor";
import { storage } from "@/src/utils/storage";

// Live mixer + effects load, shared by the live screen, gift sounds/animations and the LiveKit rooms.
// volumes are 0..1. "fxLite" turns on when the phone is struggling (encoder CPU-limited, Low Power Mode,
// or frames dropping) so gift particles get lighter instead of stealing frames from the video.
// Gift quality levels, best first. "fxLite" (device struggling) caps playback at "performance".
export const GIFT_QUALITY = ["ultra", "high", "balanced", "performance", "lite"] as const;
export type GiftQuality = (typeof GIFT_QUALITY)[number];
export type Mixer = { streamer: number; guests: number; effects: number; screen: number; fxLite: boolean; music: boolean; giftQuality: GiftQuality; giftsVisible: boolean; haptics: boolean };
let state: Mixer = { streamer: 1, guests: 1, effects: 0.6, screen: 1, fxLite: false, music: false, giftQuality: "high", giftsVisible: true, haptics: true };
/** The quality gifts actually play at right now. */
export const effectiveGiftQuality = (): GiftQuality => {
  const q: GiftQuality = state.fxLite && GIFT_QUALITY.indexOf(state.giftQuality) < 3 ? "performance" : state.giftQuality;
  const cap = giftCap(); // Smart Live Quality: performance mode / struggling phone
  return cap && GIFT_QUALITY.indexOf(q) < GIFT_QUALITY.indexOf(cap) ? cap : q;
};
/** particle multiplier per level */
export const QUALITY_PARTICLES: Record<GiftQuality, number> = { ultra: 1.5, high: 1, balanced: 0.7, performance: 0.4, lite: 0.15 };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

storage.getItem("live_mixer", "").then((v) => {
  try { const m = JSON.parse(v || "{}"); state = { ...state, ...m, fxLite: false }; emit(); } catch {}
}).catch(() => {});
// Low Power Mode also lightens effects (phones only).
if (Platform.OS !== "web") {
  Battery.isLowPowerModeEnabledAsync().then((on) => { if (on) setMixer({ fxLite: true }); }).catch(() => {});
  Battery.addLowPowerModeListener(({ lowPowerMode }) => setMixer({ fxLite: lowPowerMode }));
}

export const getMixer = () => state;
export function setMixer(p: Partial<Mixer>) {
  state = { ...state, ...p };
  emit();
  const { fxLite, ...keep } = state; // eslint-disable-line @typescript-eslint/no-unused-vars
  if (!("fxLite" in p)) storage.setItem("live_mixer", JSON.stringify(keep)).catch(() => {});
}
export function useMixer() {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getMixer, getMixer);
}
