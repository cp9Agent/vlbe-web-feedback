import * as Battery from "expo-battery";
import { useIsFocused } from "expo-router";
import { useEffect, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Platform } from "react-native";

// Decides when the animated logo may move: app in front, screen focused, no live/call running,
// Reduce Motion off and (on phones) Low Power Mode off. Otherwise the logo stays as a still image.
let quiet = 0; // lives and calls bump this so logo animations never compete with video/audio
let reduce = false;
let lowPower = false;
let active = AppState.currentState !== "background";
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

AccessibilityInfo.isReduceMotionEnabled().then((r) => { reduce = r; emit(); }).catch(() => {});
AccessibilityInfo.addEventListener?.("reduceMotionChanged", (r) => { reduce = r; emit(); });
AppState.addEventListener("change", (s) => { active = s === "active"; emit(); });
if (Platform.OS !== "web") {
  Battery.isLowPowerModeEnabledAsync().then((v) => { lowPower = v; emit(); }).catch(() => {});
  Battery.addLowPowerModeListener(({ lowPowerMode }) => { lowPower = lowPowerMode; emit(); });
}

const snapshot = () => `${quiet > 0}|${reduce}|${lowPower}|${active}`;

/** Mount inside live / call screens: pauses every logo animation while it's open. */
export function useLogoQuiet() {
  useEffect(() => {
    quiet += 1; emit();
    return () => { quiet -= 1; emit(); };
  }, []);
}

export const motionReduced = () => reduce;

function useScreenFocused() {
  // Outside a navigator (e.g. the launch intro or a root overlay) there's no screen focus: treat it as visible.
  try {
    return useIsFocused();
  } catch {
    return true;
  }
}

/** "full" = everything moves, "still" = static fallback. */
export function useLogoMotion(): "full" | "still" {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  const focused = useScreenFocused();
  const [q, r, lp, act] = s.split("|");
  return focused && q === "false" && r === "false" && lp === "false" && act === "true" ? "full" : "still";
}
