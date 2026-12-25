import { useSyncExternalStore } from "react";

import { modeCap } from "@/src/perf/monitor";
import { pushSettings } from "@/src/vision/engine";
import { DEFAULT_VISION, type Vision } from "@/src/vision/types";

// The live camera look. Every change goes straight to the running engine: no camera restart, no reconnect.
let state: Vision = DEFAULT_VISION;
let compare = false; // hold "before / after": send the untouched feed while held
let burstUntil = 0;
const subs = new Set<() => void>();

const effective = (): Vision => {
  const v = compare ? { ...state, on: false } : state;
  // gift-triggered burst: the current 3D effect (or a gold aura) flares up for a moment
  if (Date.now() < burstUntil && v.on) return { ...v, fx: v.fx === "none" ? "aura" : v.fx, fxAmt: 100 };
  return v;
};
const emit = () => { pushSettings({ ...effective(), maxLevel: modeCap() } as Vision); subs.forEach((f) => f()); };

export const getVision = () => state;
export function setVision(patch: Partial<Vision>) { state = { ...state, ...patch }; emit(); }
export function replaceVision(v: Vision) { state = { ...DEFAULT_VISION, ...v }; emit(); }
export function setCompare(on: boolean) { if (compare !== on) { compare = on; emit(); } }
/** Gift-triggered animation: flare the effect for 3 seconds on the real outgoing video. */
export function visionBurst() {
  if (!state.on) return;
  burstUntil = Date.now() + 3000;
  emit();
  setTimeout(emit, 3050);
}
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const useVision = () => useSyncExternalStore(sub, getVision, getVision);
