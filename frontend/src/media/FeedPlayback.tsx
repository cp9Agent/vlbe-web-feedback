import { usePathname } from "expo-router";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { useLive } from "@/src/liveSession";
import { mediaPlaybackManager, type SourceMeta } from "@/src/media/MediaPlaybackManager";
import { useTheme } from "@/src/theme";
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
  pressure: boolean;
  setPref: <K extends keyof FeedPlaybackPrefs>(key: K, value: FeedPlaybackPrefs[K]) => void;
  toggleMuted: () => void;
  registerSource: (id: string, priority: number, meta?: SourceMeta) => () => void;
  reportAutoplayBlocked: () => void;
  unlockAudio: () => void;
};

const FALLBACK: PlaybackContextValue = {
  ...DEFAULTS, hasProvider: false, activeId: null, suspended: false, autoplayBlocked: false, gestureNonce: 0, pressure: false,
  setPref: () => {}, toggleMuted: () => {}, registerSource: () => () => {}, reportAutoplayBlocked: () => {}, unlockAudio: () => {},
};

const FeedPlaybackContext = createContext<PlaybackContextValue>(FALLBACK);

function readHeapPct(): number {
  try {
    const mem = (globalThis as any).performance?.memory;
    if (mem && mem.jsHeapSizeLimit > 0) return (mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100;
  } catch {}
  return 0;
}

// Adaptive playback budget from the saved data-saver choice plus browser/device pressure hints.
export function getPlaybackBudget(dataSaver: boolean, pressure = false): PlaybackBudget {
  let connection: any = null;
  let deviceMemory = 0;
  let lowEndDevice = false;
  try {
    if (typeof navigator !== "undefined") {
      connection = (navigator as any).connection ?? null;
      deviceMemory = Number((navigator as any).deviceMemory) || 0;
      lowEndDevice = Number((navigator as any).hardwareConcurrency) > 0 && Number((navigator as any).hardwareConcurrency) <= 2;
    }
  } catch {}
  const effective = String(connection?.effectiveType ?? "");
  const slow = /(^|-)2g$/.test(effective) || effective === "slow-2g" || Boolean(connection?.saveData);
  const cores = typeof navigator !== "undefined" && Number(navigator.hardwareConcurrency) > 0 ? Number(navigator.hardwareConcurrency) : 4;
  const heapPct = readHeapPct();
  // Device pressure: memory pressure, low power / battery saver, data saver or a hot/slow device hint.
  if (pressure || dataSaver || connection?.saveData || heapPct >= 75 || (deviceMemory > 0 && deviceMemory <= 2)) {
    return { maxHeight: 360, preloadNeighbors: 0, forwardBufferSec: 4, lowPower: true };
  }
  if (heapPct >= 60 || lowEndDevice) return { maxHeight: 480, preloadNeighbors: 0, forwardBufferSec: 6, lowPower: true };
  if (slow || cores <= 2 || (deviceMemory > 0 && deviceMemory <= 3)) return { maxHeight: 480, preloadNeighbors: 1, forwardBufferSec: 6, lowPower: true };
  return { maxHeight: 1080, preloadNeighbors: 1, forwardBufferSec: 10, lowPower: false };
}

// Central playback coordinator for the whole app:
// - MediaPlaybackManager picks one audio owner by priority/centre proximity
// - remembers autoplay / sound / data-saver choices
// - pauses everything while calls, streams, live sessions or background state are active
// - asks for one gesture when the browser blocks autoplay sound
export function FeedPlaybackProvider({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const pathname = usePathname();
  const live = useLive();
  const protectedRoute = /^\/(call|stream|live)(\/|$)/.test(pathname || "/");
  const liveActive = !!(live.hosting || live.watching);
  const [prefs, setPrefs] = useState<FeedPlaybackPrefs>(DEFAULTS);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const changedPrefs = useRef(new Set<keyof FeedPlaybackPrefs>());
  const prefsRef = useRef(prefs);
  useEffect(() => { prefsRef.current = prefs; }, [prefs]);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  const [activeId, setActiveId] = useState<string | null>(() => mediaPlaybackManager.getActiveId());
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const autoplayBlockedRef = useRef(autoplayBlocked);
  useEffect(() => { autoplayBlockedRef.current = autoplayBlocked; }, [autoplayBlocked]);
  const [gestureNonce, setGestureNonce] = useState(0);
  const [pressure, setPressure] = useState(false);

  useEffect(() => mediaPlaybackManager.subscribe(() => setActiveId(mediaPlaybackManager.getActiveId())), []);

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
        const saved = { autoplay: autoplay !== false, muted: muted === true, dataSaver: dataSaver === true };
        setPrefs((prev) => ({
          autoplay: changedPrefs.current.has("autoplay") ? prev.autoplay : saved.autoplay,
          muted: changedPrefs.current.has("muted") ? prev.muted : saved.muted,
          dataSaver: changedPrefs.current.has("dataSaver") ? prev.dataSaver : saved.dataSaver,
        }));
      } catch {} finally { if (alive) setPrefsLoaded(true); }
    })();
    return () => { alive = false; };
  }, []);

  // Background/foreground: RN AppState covers native and most web cases; visibilitychange covers browsers.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setAppActive(s === "active"));
    let onVis: (() => void) | undefined;
    if (Platform.OS === "web" && typeof document !== "undefined") {
      onVis = () => setAppActive(document.visibilityState !== "hidden");
      document.addEventListener("visibilitychange", onVis);
    }
    return () => {
      sub.remove();
      if (onVis && typeof document !== "undefined") document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Monitor memory / low-power pressure and reduce preloading when the device is under stress.
  useEffect(() => {
    let alive = true;
    let batterySub: any = null;
    const evaluate = async () => {
      let lowPowerMode = false;
      try {
        const Battery = await import("expo-battery");
        const lpm: any = (Battery as any).isLowPowerModeEnabledAsync;
        if (lpm) lowPowerMode = Boolean(await lpm());
        if (alive && !batterySub) {
          const addLpm: any = (Battery as any).addLowPowerModeListener;
          if (addLpm) batterySub = addLpm(() => { void evaluate(); });
        }
      } catch {}
      if (!alive) return;
      const heap = readHeapPct();
      const stressed = lowPowerMode || heap >= 65;
      setPressure((prev) => (prev === stressed ? prev : stressed));
    };
    void evaluate();
    const iv = setInterval(() => { void evaluate(); }, 30000);
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") { void evaluate(); } });
    return () => {
      alive = false;
      clearInterval(iv);
      sub.remove();
      try { batterySub?.remove?.(); } catch {}
    };
  }, []);

  const setPref = useCallback(<K extends keyof FeedPlaybackPrefs>(key: K, value: FeedPlaybackPrefs[K]) => {
    changedPrefs.current.add(key);
    prefsRef.current = { ...prefsRef.current, [key]: value };
    setPrefs((prev) => (prev[key] === value ? prev : { ...prev, [key]: value }));
    Promise.resolve(storage.setItem(STORAGE_KEYS[key], value)).catch(() => {});
    if (key === "muted") {
      autoplayBlockedRef.current = false;
      setAutoplayBlocked(false);
    }
    if (key === "muted" && value === false) {
      // Any intentional unmute is also the user gesture that unlocks audible playback.
      setGestureNonce((n) => n + 1);
    }
  }, []);

  const toggleMuted = useCallback(() => {
    // When the browser blocked sound, the UI shows "Unmute" while prefs.muted is still false:
    // the user's tap must enable sound, not mute a second time.
    const next = autoplayBlockedRef.current ? false : !prefsRef.current.muted;
    setPref("muted", next);
  }, [setPref]);

  const registerSource = useCallback((id: string, priority: number, meta?: SourceMeta) => {
    return mediaPlaybackManager.registerSource(id, priority, meta);
  }, []);

  const reportAutoplayBlocked = useCallback(() => {
    if (!prefsRef.current.muted) setAutoplayBlocked(true);
  }, []);

  const unlockAudio = useCallback(() => {
    // A browser gesture unlocks autoplay, but must not undo a user's deliberate mute.
    if (prefsRef.current.muted) return;
    autoplayBlockedRef.current = false;
    setAutoplayBlocked(false);
    setGestureNonce((n) => n + 1);
  }, []);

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

  const suspended = protectedRoute || liveActive || !appActive || !prefsLoaded;
  const value = useMemo<PlaybackContextValue>(() => ({
    ...prefs, hasProvider: true, activeId, suspended, autoplayBlocked, gestureNonce, pressure,
    setPref, toggleMuted, registerSource, reportAutoplayBlocked, unlockAudio,
  }), [prefs, activeId, suspended, autoplayBlocked, gestureNonce, pressure, setPref, toggleMuted, registerSource, reportAutoplayBlocked, unlockAudio]);

  return (
    <FeedPlaybackContext.Provider value={value}>
      {children}
      {autoplayBlocked && !suspended && (
        <View pointerEvents="box-none" style={gate.wrap}>
          <Pressable testID="feed-audio-gate" accessibilityRole="button" accessibilityLabel="Enable feed sound"
            onPress={unlockAudio} style={[gate.pill, { backgroundColor: colors.surfaceSecondary, borderColor: colors.borderStrong }]}>
            <Text style={gate.icon}>🔊</Text>
            <Text style={[gate.text, { color: colors.onSurface }]}>Tap to enable sound</Text>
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
export function useMediaSource(id: string | null | undefined, active: boolean, priority = 0, meta?: SourceMeta) {
  const ctx = useFeedPlayback();
  const { hasProvider, registerSource } = ctx;
  const gap = meta?.centerGap;
  const fraction = meta?.visibleFraction;
  useEffect(() => {
    if (!hasProvider || !id || !active) return;
    return registerSource(id, priority, { centerGap: gap, visibleFraction: fraction });
  }, [hasProvider, id, active, priority, gap, fraction, registerSource]);
  const ownsAudio = !!id && active && !ctx.suspended && (!hasProvider || ctx.activeId === id);
  return { ...ctx, ownsAudio };
}

const gate = StyleSheet.create({
  wrap: { position: "absolute", top: 58, left: 0, right: 0, alignItems: "center", zIndex: 9999, elevation: 30 },
  pill: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 40, paddingHorizontal: 16, borderRadius: 22, borderWidth: 1 },
  icon: { fontSize: 14 },
  text: { fontWeight: "800", fontSize: 12 },
});
