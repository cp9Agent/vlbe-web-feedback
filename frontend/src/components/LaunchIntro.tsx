import { withPlaybackAudio } from "@/src/media/AudioSession";
import { Asset } from "expo-asset";
import { createAudioPlayer } from "expo-audio";
import { useEffect, useMemo, useState } from "react";
import { Dimensions, Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";

import { motionReduced } from "@/src/brandMotion";
import { LOGO, LOGO_ASPECT } from "@/src/components/GoldLogo";
import { storage } from "@/src/utils/storage";

// The launch scene is always obsidian black with gold, whatever the app theme.
const OBSIDIAN = "#050505";
const SPARK = "#FFD36B";
const KEY = "launch_intro_day";
const N = 26;
const rnd = (i: number, k: number) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); }; // stable per particle
const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }; // local day

function Particle({ i, t, cx, cy, lw, lh }: { i: number; t: { value: number }; cx: number; cy: number; lw: number; lh: number }) {
  const p = useMemo(() => {
    const a = (i / N) * Math.PI * 2 + rnd(i, 1) * 0.6;
    const d = 180 + rnd(i, 2) * 260;
    return { sx: Math.cos(a) * d, sy: Math.sin(a) * d, ex: (rnd(i, 3) - 0.5) * lw * 0.85, ey: (rnd(i, 4) - 0.5) * lh * 0.6, r: 3 + rnd(i, 5) * 5, delay: rnd(i, 6) * 0.15 };
  }, [i, lw, lh]);
  const st = useAnimatedStyle(() => {
    const k = Math.min(1, Math.max(0, (t.value - p.delay) / (0.55 - p.delay)));
    const e = 1 - Math.pow(1 - k, 3);
    return {
      opacity: t.value < 0.62 ? Math.min(1, k * 3) : Math.max(0, 1 - (t.value - 0.62) * 6),
      transform: [{ translateX: cx + p.sx + (p.ex - p.sx) * e - p.r }, { translateY: cy + p.sy + (p.ey - p.sy) * e - p.r }, { scale: 1 - e * 0.5 }],
    };
  });
  return <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: p.r * 2, height: p.r * 2, borderRadius: p.r, backgroundColor: SPARK, shadowColor: SPARK, shadowOpacity: 1, shadowRadius: 8 }, st]} />;
}

/** Cinematic intro on the first open of each day (~1.8s, tap to skip). The app loads underneath, so it never delays access. */
export function LaunchIntro() {
  const [show, setShow] = useState<boolean | null>(null);
  useEffect(() => {
    storage.getItem(KEY, "").then((d) => {
      if (d === today()) return setShow(false);
      storage.setItem(KEY, today());
      // Preload the logo images first so the merge never shows an empty frame (gives up after 1.2s).
      Promise.race([Asset.loadAsync([LOGO.dark, LOGO.mask]), new Promise((r) => setTimeout(r, 1200))]).finally(() => setShow(true));
    }).catch(() => setShow(false));
  }, []);
  if (!show) return null;
  return <Intro onDone={() => setShow(false)} />;
}

function Intro({ onDone }: { onDone: () => void }) {
  const { width: W, height: H } = Dimensions.get("window");
  const lw = Math.min(W * 0.72, 420);
  const lh = lw / LOGO_ASPECT;
  const reduce = motionReduced();
  const t = useSharedValue(0); // 0..1 scene clock
  const out = useSharedValue(1);
  useEffect(() => {
    const finish = () => onDone();
    const total = reduce ? 700 : 1500;
    t.value = withTiming(1, { duration: total, easing: Easing.linear });
    out.value = withDelay(total, withTiming(0, { duration: 320 }, (ok) => { if (ok) runOnJS(finish)(); }));
    // Soft spatial chime follows the app-wide silent-mode playback policy.
    let pl: ReturnType<typeof createAudioPlayer> | null = null;
    let alive = true;
    if (!reduce) withPlaybackAudio(() => {
      if (!alive) return;
      try { pl = createAudioPlayer(require("../../assets/sounds/launch_shimmer.wav")); pl.volume = 0.55; pl.play(); } catch {}
    });
    const stop = setTimeout(() => { try { pl?.remove(); } catch {} }, 2600);
    return () => { alive = false; clearTimeout(stop); try { pl?.remove(); } catch {} };
  }, [t, out, onDone, reduce]);
  const skip = () => { out.value = withTiming(0, { duration: 200 }, (ok) => { if (ok) runOnJS(onDone)(); }); };

  const root = useAnimatedStyle(() => ({ opacity: out.value }));
  // molten (deep orange-gold, slightly swollen) → polished glass logo
  const molten = useAnimatedStyle(() => {
    const k = Math.min(1, Math.max(0, (t.value - 0.38) / 0.22));
    const g = Math.min(1, Math.max(0, (t.value - 0.6) / 0.2));
    return { opacity: reduce ? 0 : k * (1 - g), transform: [{ scale: 1.08 - k * 0.08 }] };
  });
  const glass = useAnimatedStyle(() => {
    const g = reduce ? t.value : Math.min(1, Math.max(0, (t.value - 0.55) / 0.25));
    return { opacity: g, transform: [{ scale: 0.96 + g * 0.04 }] };
  });
  const sweep = useAnimatedStyle(() => {
    const k = Math.min(1, Math.max(0, (t.value - 0.78) / 0.22));
    return { opacity: reduce || k <= 0 || k >= 1 ? 0 : 1, transform: [{ translateX: -lw * 0.4 + k * lw * 1.5 }, { rotate: "18deg" }] };
  });
  const cx = W / 2;
  const cy = H / 2;
  return (
    <Animated.View testID="launch-intro" style={[StyleSheet.absoluteFill, { backgroundColor: OBSIDIAN, zIndex: 999 }, root]}>
      <Pressable testID="launch-intro-skip" accessibilityLabel="Skip intro" style={StyleSheet.absoluteFill} onPress={skip}>
        {!reduce && Array.from({ length: N }, (_, i) => <Particle key={i} i={i} t={t} cx={cx} cy={cy} lw={lw} lh={lh} />)}
        <View pointerEvents="none" style={{ position: "absolute", left: cx - lw / 2, top: cy - lh / 2, width: lw, height: lh, overflow: "hidden" }}>
          <Animated.Image source={LOGO.mask} tintColor="#E8890C" style={[{ position: "absolute", left: 0, top: 0, width: lw, height: lh }, molten]} resizeMode="stretch" />
          <Animated.Image source={LOGO.dark} style={[{ position: "absolute", left: 0, top: 0, width: lw, height: lh }, glass]} resizeMode="stretch" />
          <Animated.View style={[{ position: "absolute", top: -lh * 0.3, bottom: -lh * 0.3, width: lw * 0.18, backgroundColor: "rgba(255,248,225,0.55)" }, sweep]} />
        </View>
      </Pressable>
    </Animated.View>
  );
}
