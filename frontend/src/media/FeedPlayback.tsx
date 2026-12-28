import { usePathname } from "expo-router";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { storage } from "@/src/utils/storage";

export type FeedPlaybackPrefs = { autoplay: boolean; muted: boolean; dataSaver: boolean };
export type PlaybackBudget = { maxHeight: number; preloadNeighbors: number; forwardBufferSec: number; lowPower: boolean };

const DEFAULTS: FeedPlaybackPrefs = { autoplay: true, muted: false, dataSaver: false };
const STORAGE_KEYS: Record<keyof FeedPlaybackPrefs, string> = {
  autoplay: "feed_autoplay",
  muted: "feed_sound_muted",
  dataSaver: "feed_data_saver",
};

type PlaybackContextValue = FeedPlaybackPrefs & {
  hasProvider: boolean;
  activeId: string | null;
  suspended: boolean;
  autoplayBlocked: boolean;
  gestureNonce: number;
  setPref: <K extends keyof FeedPlaybackPrefs>(key: K, value: FeedPlaybackPrefs[K]) => void;
  toggleMuted: () => void;
  registerSource: (id: string, priority: number) => () => void;
  reportAutoplayBlocked: () => void;
  unlockAudio: () => void;
};

const FALLBACK: PlaybackContextValue = {
  ...DEFAULTS, hasProvider: false, activeId: null, suspended: false, autoplayBlocked: false, gestureNonce: 0,
  setPref: () => {}, toggleMuted: () => {}, registerSource: () => () => {}, reportAutoplayBlocked: () => {}, unlockAudio: () => {},
};

const FeedPlaybackContext = createContext<PlaybackContextValue>(FALLBACK);

// Adaptive playback budget from the saved data-saver choice plus the browser's network/device hints.
export function getPlaybackBudget(dataSaver: boolean): PlaybackBudget {
  let connection: any = null;
  try {
    if (typeof navigator !== "undefined") connection = (navigator as any).connection ?? null;
  } catch {}
  const effective = String(connection?.effectiveType ?? "");
  const slow = /(^|-)2g$/.test(effective) || effective === "slow-2g" || Boolean(connection?.saveData);
  const cores = typeof navigator !== "undefined" && Number(navigator.hardwareConcurrency) > 0 ? Number(navigator.hardwareConcurrency) : 4;
  // Web memory pressure (Chrome exposes JS heap stats): reduce preload and decode height, never stop active playback.
  let heapPct = 0;
  try {
    const mem = (globalThis as any).performance?.memory;
    if (mem && mem.jsHeapSizeLimit > 0) heapPct = (mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100;
  } catch {}
  if (dataSaver || connection?.saveData || heapPct >= 75) return { maxHeight: 360, preloadNeighbors: 0, forwardBufferSec: 4, lowPower: true };
  if (heapPct >= 60) return { maxHeight: 480, preloadNeighbors: 0, forwardBufferSec: 6, lowPower: true };
  if (slow || cores <= 2) return { maxHeight: 480, preloadNeighbors: 1, forwardBufferSec: 6, lowPower: true };
  return { maxHeight: 1080, preloadNeighbors: 1, forwardBufferSec: 10, lowPower: false };
}

// Central playback coordinator for the whole app:
// - picks one audio owner by priority (detail > live/full-screen > feed visibility fraction)
// - remembers autoplay / sound / data-saver choices
// - pauses everything while calls, streams, live screens or background state are active
// - asks for one gesture when the browser blocks autoplay sound
export function FeedPlaybackProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const protectedRoute = /^\/(call|stream|live)(\/|$)/.test(pathname || "/");
  const [prefs, setPrefs] = useState<FeedPlaybackPrefs>(DEFAULTS);
  const prefsRef = useRef(prefs);
  useEffect(() => { prefsRef.current = prefs; }, [prefs]);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [gestureNonce, setGestureNonce] = useState(0);
  const sourcesRef = useRef(new Map<string, { priority: number; at: number }>());
  const seqRef = useRef(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [autoplay, muted, dataSaver] = await Promise.all([
          storage.getItem(STORAGE_KEYS.autoplay, DEFAULTS.autoplay),
          storage.getItem(STORAGE_KEYS.muted, DEFAULTS.muted),
          storage.getItem(STORAGE_KEYS.dataSaver, DEFAULTS.dataSaver),
        ]);
        if (!alive) return;
        setPrefs({ autoplay: autoplay !== false, muted: muted === true, dataSaver: dataSaver === true });
      } catch {}
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setAppActive(s === "active"));
    return () => sub.remove();
  }, []);

  const setPref = useCallback(<K extends keyof FeedPlaybackPrefs>(key: K, value: FeedPlaybackPrefs[K]) => {
    prefsRef.current = { ...prefsRef.current, [key]: value };
    setPrefs((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
    Promise.resolve(storage.setItem(STORAGE_KEYS[key], value)).catch(() => {});
  }, []);

  const toggleMuted = useCallback(() => {
    setPref("muted", !prefsRef.current.muted);
    setAutoplayBlocked(false);
    setGestureNonce((n) => n + 1);
  }, [setPref]);

  const recompute = useCallback(() => {
    let best: string | null = null;
    let bestPriority = -Infinity;
    let bestAt = -Infinity;
    for (const [id, entry] of sourcesRef.current) {
      if (entry.priority > bestPriority || (entry.priority === bestPriority && entry.at > bestAt)) {
        best = id;
        bestPriority = entry.priority;
        bestAt = entry.at;
      }
    }
    setActiveId((prev) => (prev === best ? prev : best));
  }, []);

  const registerSource = useCallback((id: string, priority: number) => {
    const entry = { priority, at: ++seqRef.current };
    sourcesRef.current.set(id, entry);
    recompute();
    return () => {
      if (sourcesRef.current.get(id) === entry) {
        sourcesRef.current.delete(id);
        recompute();
      }
    };
  }, [recompute]);

  const reportAutoplayBlocked = useCallback(() => {
    if (!prefsRef.current.muted) setAutoplayBlocked(true);
  }, []);

  const unlockAudio = useCallback(() => {
    setAutoplayBlocked(false);
    setGestureNonce((n) => n + 1);
    if (prefsRef.current.muted) setPref("muted", false);
  }, [setPref]);

  // Any first tap/click/key on web unlocks sound once, then playback retries through gestureNonce.
  useEffect(() => {
    if (!autoplayBlocked || Platform.OS !== "web" || typeof window === "undefined") return;
    const onGesture = () => unlockAudio();
    window.addEventListener("pointerdown", onGesture, { capture: true, once: true } as any);
    window.addEventListener("keydown", onGesture, { capture: true, once: true } as any);
    return () => {
      window.removeEventListener("pointerdown", onGesture, { capture: true } as any);
      window.removeEventListener("keydown", onGesture, { capture: true } as any);
    };
  }, [autoplayBlocked, unlockAudio]);

  const suspended = protectedRoute || !appActive;
  const value = useMemo<PlaybackContextValue>(() => ({
    ...prefs, hasProvider: true, activeId, suspended, autoplayBlocked, gestureNonce,
    setPref, toggleMuted, registerSource, reportAutoplayBlocked, unlockAudio,
  }), [prefs, activeId, suspended, autoplayBlocked, gestureNonce, setPref, toggleMuted, registerSource, reportAutoplayBlocked, unlockAudio]);

  return (
    <FeedPlaybackContext.Provider value={value}>
      {children}
      {autoplayBlocked && (
        <View pointerEvents="box-none" style={gate.wrap}>
          <Pressable testID="feed-audio-gate" accessibilityRole="button" accessibilityLabel="Enable feed sound"
            onPress={unlockAudio} style={gate.pill}>
            <Text style={gate.icon}>🔊</Text>
            <Text style={gate.text}>Tap to enable sound</Text>
          </Pressable>
        </View>
      )}
    </FeedPlaybackContext.Provider>
  );
}

export function useFeedPlayback() {
  return useContext(FeedPlaybackContext);
}

// Register an active media viewer with the coordinator and learn whether it currently owns audio.
export function useMediaSource(id: string | null | undefined, active: boolean, priority = 0) {
  const ctx = useFeedPlayback();
  const { hasProvider, registerSource } = ctx;
  useEffect(() => {
    if (!hasProvider || !id || !active) return;
    return registerSource(id, priority);
  }, [hasProvider, id, active, priority, registerSource]);
  const ownsAudio = !!id && active && !ctx.suspended && (!hasProvider || ctx.activeId === id);
  return { ...ctx, ownsAudio };
}

const gate = StyleSheet.create({
  wrap: { position: "absolute", top: 58, left: 0, right: 0, alignItems: "center", zIndex: 9999, elevation: 30 },
  pill: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 40, paddingHorizontal: 16, borderRadius: 22, backgroundColor: "rgba(10,10,10,0.9)", borderWidth: 1, borderColor: "rgba(226,176,74,0.75)" },
  icon: { fontSize: 14 },
  text: { color: "#F5F5F5", fontWeight: "800", fontSize: 12 },
});
