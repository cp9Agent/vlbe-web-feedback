// Liquid Gold Lava Border: one reusable molten-gold rim for every VlBΞ container.
//
// - Web: pure CSS compositor animation (transform/rotation only, no JS frame loop) inside a masked 1.75px ring.
// - Native: two rotating metallic gradients clipped by a masked ring on the UI thread (Reanimated).
// - Static metallic fallback when Reduce Motion is on, Low Power Mode / battery saver is on, the device is
//   in the low graphics tier, or the screen is not focused. Offscreen frames pause on web.
// - Profile routes (own profile and other users' profiles) never get the border.
import MaskedView from "@react-native-masked-view/masked-view";
import * as Battery from "expo-battery";
import { LinearGradient } from "expo-linear-gradient";
import { useIsFocused, usePathname } from "expo-router";
import { createContext, createElement, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Platform, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useGlass } from "@/src/glass/materials";
import { useTheme } from "@/src/theme";

const BORDER = 1.75;

/** Nesting depth: 0 = outermost box. Containers that already draw a gold frame raise this so inner boxes do not double up. */
export const GoldNestContext = createContext(0);

// ---------- environment flags (shared, no per-component timers) ----------
const env = { reduce: false, saver: false, active: AppState.currentState !== "background", webReduce: false };
const envSubs = new Set<() => void>();
const emitEnv = () => envSubs.forEach((f) => f());
let envBooted = false;
function bootEnv() {
  if (envBooted) return;
  envBooted = true;
  try {
    AppState.addEventListener("change", (s) => { env.active = s === "active"; emitEnv(); });
    AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { env.reduce = v; emitEnv(); }).catch(() => {});
    AccessibilityInfo.addEventListener?.("reduceMotionChanged", (v) => { env.reduce = v; emitEnv(); });
    if (Platform.OS === "web" && typeof window !== "undefined" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      env.webReduce = mq.matches;
      mq.addEventListener?.("change", () => { env.webReduce = mq.matches; emitEnv(); });
    } else if (Platform.OS !== "web") {
      try {
        Battery.isLowPowerModeEnabledAsync?.().then((v) => { env.saver = v; emitEnv(); }).catch(() => {});
        Battery.addLowPowerModeListener?.(({ lowPowerMode }) => { env.saver = lowPowerMode; emitEnv(); });
      } catch {}
    }
  } catch {}
}
const envSnapshot = () => `${env.reduce}|${env.saver}|${env.active}|${env.webReduce}`;
function useFocusedSafe() {
  try { return useIsFocused(); } catch { return true; }
}
function useGoldStill(): boolean {
  const g = useGlass();
  const s = useSyncExternalStore((f) => { envSubs.add(f); return () => { envSubs.delete(f); }; }, envSnapshot, envSnapshot);
  const focused = useFocusedSafe();
  const [r, saver, active, webReduce] = s.split("|");
  return g.tier === "low" || g.reduceMotion || r === "true" || saver === "true" || active === "false" || webReduce === "true" || !focused;
}

function isProfilePath(pathname?: string | null) {
  const p = (pathname || "").replace(/\/+$/, "") || "/";
  return p === "/profile" || p === "/user" || p.startsWith("/user/");
}

// ---------- web styles ----------
const CSS = `
.vlbe-gold{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}
.vlbe-gold-glow{position:absolute;inset:0;box-shadow:inset 0 0 10px rgba(244,208,110,.5),inset 0 0 2px rgba(255,243,196,.65),0 0 12px rgba(212,175,55,.28)}
.vlbe-gold-ring{position:absolute;inset:0;padding:${BORDER}px;overflow:hidden;
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  -webkit-mask-composite:xor;
  mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
  mask-composite:exclude}
.vlbe-gold-base{position:absolute;inset:-45%;background:conic-gradient(from 210deg,#8a5a24,#c9902f,#f3d27a,#fff3c4,#d4af37,#b47a2c,#e8c266,#8a5a24);animation:vlbe-spin 26s linear infinite;will-change:transform}
.vlbe-gold-blob{position:absolute;border-radius:50%;filter:blur(1.5px);opacity:.95;mix-blend-mode:screen;will-change:transform}
.vlbe-gold-b1{width:72%;height:170%;left:-14%;top:-35%;background:radial-gradient(closest-side,#fff6d8 0%,#f5d77a 30%,#d9a538 56%,rgba(180,122,44,0) 78%);animation:vlbe-blob-a 13s ease-in-out infinite}
.vlbe-gold-b2{width:58%;height:155%;right:-12%;top:-28%;background:radial-gradient(closest-side,#fff3c4 0%,#e8bf56 38%,#a86a22 66%,rgba(140,90,36,0) 82%);animation:vlbe-blob-b 19s ease-in-out infinite}
.vlbe-gold-b3{width:50%;height:125%;left:18%;bottom:-45%;background:radial-gradient(closest-side,#fbe9a8 0%,#c98a2e 44%,rgba(110,70,28,0) 80%);animation:vlbe-blob-c 23s ease-in-out infinite}
.vlbe-gold-light .vlbe-gold-glow{box-shadow:inset 0 0 6px rgba(201,154,46,.24),inset 0 0 1px rgba(255,243,196,.4);}
.vlbe-gold-light .vlbe-gold-ring{opacity:.92}
.vlbe-gold-dark .vlbe-gold-ring{opacity:1}
.vlbe-gold-static .vlbe-gold-blob{display:none}
.vlbe-gold-static .vlbe-gold-base{animation:none}
.vlbe-gold-paused .vlbe-gold-base,.vlbe-gold-paused .vlbe-gold-blob{animation-play-state:paused}
@keyframes vlbe-spin{to{transform:rotate(360deg)}}
@keyframes vlbe-blob-a{0%{transform:translate3d(-6%,-4%,0) rotate(0deg) scale(1)}33%{transform:translate3d(10%,9%,0) rotate(120deg) scale(1.18)}66%{transform:translate3d(-3%,15%,0) rotate(240deg) scale(.9)}100%{transform:translate3d(-6%,-4%,0) rotate(360deg) scale(1)}}
@keyframes vlbe-blob-b{0%{transform:translate3d(4%,2%,0) rotate(0deg) scale(1.05)}40%{transform:translate3d(-11%,10%,0) rotate(-130deg) scale(.88)}75%{transform:translate3d(5%,-6%,0) rotate(-260deg) scale(1.16)}100%{transform:translate3d(4%,2%,0) rotate(-360deg) scale(1.05)}}
@keyframes vlbe-blob-c{0%{transform:translate3d(0,0,0) rotate(0deg) scale(1)}45%{transform:translate3d(9%,-12%,0) rotate(150deg) scale(1.2)}80%{transform:translate3d(-8%,-4%,0) rotate(290deg) scale(.92)}100%{transform:translate3d(0,0,0) rotate(360deg) scale(1)}}
@media (prefers-reduced-motion: reduce){.vlbe-gold-base,.vlbe-gold-blob{animation:none !important}}
`;
function ensureCss() {
  if (Platform.OS !== "web" || typeof document === "undefined") return;
  if (document.getElementById("vlbe-liquid-gold-css")) return;
  const el = document.createElement("style");
  el.id = "vlbe-liquid-gold-css";
  el.textContent = CSS;
  document.head.appendChild(el);
}

function shapeStyle(radius: number, corners?: ViewStyle) {
  return corners ? { borderRadius: radius, ...corners } : { borderRadius: radius };
}

function GoldWeb({ radius, corners, dark, still }: { radius: number; corners?: ViewStyle; dark: boolean; still: boolean }) {
  const ref = useRef<any>(null);
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !ref.current) return;
    const io = new IntersectionObserver((es) => { for (const e of es) setOnScreen(e.isIntersecting); }, { rootMargin: "48px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  const r = useMemo(() => shapeStyle(radius, corners), [radius, corners]);
  const cls = ["vlbe-gold", dark ? "vlbe-gold-dark" : "vlbe-gold-light", still ? "vlbe-gold-static" : "", !still && !onScreen ? "vlbe-gold-paused" : ""].join(" ").trim();
  return createElement("div", { ref, className: cls, "aria-hidden": true, style: r },
    createElement("div", { className: "vlbe-gold-glow", style: r }),
    createElement("div", { className: "vlbe-gold-ring", style: r },
      createElement("div", { className: "vlbe-gold-base" }),
      createElement("div", { className: "vlbe-gold-blob vlbe-gold-b1" }),
      createElement("div", { className: "vlbe-gold-blob vlbe-gold-b2" }),
      createElement("div", { className: "vlbe-gold-blob vlbe-gold-b3" }),
    ),
  );
}

const DARK_STOPS = ["#8a5a24", "#f3d27a", "#fff3c4", "#d4af37", "#b47a2c", "#e8c266", "#8a5a24"] as const;
const LIGHT_STOPS = ["#a9772c", "#d9b254", "#f3e0a0", "#c9902f", "#9a6a28", "#e6c776", "#a9772c"] as const;

function GoldNative({ radius, corners, dark, still }: { radius: number; corners?: ViewStyle; dark: boolean; still: boolean }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const spin = useSharedValue(0);
  useEffect(() => {
    if (still) { cancelAnimation(spin); spin.value = 0; return; }
    spin.value = 0;
    spin.value = withRepeat(withTiming(1, { duration: 16000, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(spin);
  }, [still]); // eslint-disable-line react-hooks/exhaustive-deps
  const rot = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));
  const rotB = useAnimatedStyle(() => ({ transform: [{ rotate: `${-spin.value * 250 - 40}deg` }] }));
  // The rotating squares must cover every corner while they spin: half-size must exceed half the box diagonal.
  const d = Math.max(320, Math.ceil(Math.hypot(box.w, box.h)) + 8);
  const left = Math.round(box.w / 2 - d / 2);
  const top = Math.round(box.h / 2 - d / 2);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 1 }]} onLayout={(e) => { const { width, height } = e.nativeEvent.layout; if (Math.abs(width - box.w) > 1 || Math.abs(height - box.h) > 1) setBox({ w: width, h: height }); }}>
      <MaskedRing radius={radius} corners={corners}>
        <Animated.View style={[{ width: d, height: d, position: "absolute", left, top }, rot]}>
          <LinearFill colors={(dark ? DARK_STOPS : LIGHT_STOPS) as any} />
        </Animated.View>
        {!still && (
          <Animated.View style={[{ width: d, height: d, position: "absolute", left, top, opacity: 0.65 }, rotB]}>
            <LinearFill colors={["rgba(255,246,216,0)", dark ? "#fff6d8" : "#fbe9a8", "rgba(232,191,86,0)", dark ? "#c98a2e" : "#b47a2c", "rgba(255,243,196,0)"] as any} />
          </Animated.View>
        )}
      </MaskedRing>
    </View>
  );
}

function LinearFill({ colors }: { colors: any }) {
  return <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />;
}
const Mask = MaskedView as unknown as React.ComponentType<any>;
function MaskedRing({ radius, corners, children }: { radius: number; corners?: ViewStyle; children: React.ReactNode }) {
  const r = shapeStyle(radius, corners);
  return (
    <Mask
      style={StyleSheet.absoluteFill}
      maskElement={<View style={[StyleSheet.absoluteFill, r as any, { borderWidth: BORDER, borderColor: "#000" }]} />}
    >
      <View style={StyleSheet.absoluteFill}>{children}</View>
    </Mask>
  );
}

/** Drop inside any rounded container (it is absolutely positioned and never changes layout). */
export function LiquidGoldBorder({ radius = 18, corners }: { radius?: number; corners?: ViewStyle }) {
  const depth = useContext(GoldNestContext);
  const pathname = usePathname();
  const { scheme } = useTheme();
  const still = useGoldStill();
  useEffect(() => { bootEnv(); ensureCss(); }, []);
  if (depth > 0 || isProfilePath(pathname)) return null;
  if (Platform.OS === "web") return <GoldWeb radius={radius} corners={corners} dark={scheme === "dark"} still={still} />;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 1 }]}>
      <GoldNative radius={radius} corners={corners} dark={scheme === "dark"} still={still} />
    </View>
  );
}
