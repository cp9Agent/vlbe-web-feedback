import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Haptics from "expo-haptics";
import { useSyncExternalStore } from "react";
import { AccessibilityInfo, AppState, Platform } from "react-native";

import { BRAND, ColorScheme } from "@/src/theme";

// ---------- Appearance modes ----------
export type GlassMode = "gold" | "crystal" | "holo" | "obsidian";
export const GLASS_MODES: { id: GlassMode; label: string; hint: string }[] = [
  { id: "gold", label: "Liquid Gold", hint: "Black-and-gold glass" },
  { id: "crystal", label: "Crystal", hint: "Clear silver and platinum glass" },
  { id: "holo", label: "Holographic", hint: "Iridescent violet and ice-blue glass" },
  { id: "obsidian", label: "Obsidian", hint: "Dark smoked glass, minimal reflections" },
];

export type Material = {
  fill: string; // translucent body tint over the blur
  fillSolid: string; // reduced-transparency / low-tier body
  edge: string; // hairline rim
  edgeHi: string; // brighter rim on the lit (top) side
  sheen: [string, string]; // specular highlight, top -> fade
  iris: string[] | null; // holographic rim gradient
  accent: string; // selected states, rankings, gifting
  accentText: string; // text on accent
  accentInk: string; // accent used as text/icon color on glass (darker in light mode for contrast)
  text: string;
  textMuted: string;
  blurTint: "dark" | "light" | "systemThinMaterialDark" | "systemThinMaterialLight" | "systemUltraThinMaterialDark" | "systemChromeMaterialDark";
  blur: number;
  glassTint: string; // tint for native iOS Liquid Glass
  shadow: string;
};

const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

export function material(mode: GlassMode, scheme: ColorScheme): Material {
  const m = rawMaterial(mode, scheme);
  return { ...m, accentInk: scheme === "dark" ? m.accent : mode === "holo" ? "#5B3FD0" : mode === "crystal" ? "#4A4D54" : "#7A5F10" };
}

function rawMaterial(mode: GlassMode, scheme: ColorScheme): Material {
  const dark = scheme === "dark";
  const text = dark ? BRAND.pearl : BRAND.obsidian;
  const textMuted = dark ? rgba(BRAND.platinum, 0.68) : rgba(BRAND.obsidian, 0.72);
  const base = {
    text, textMuted, accentInk: "", shadow: dark ? "rgba(0,0,0,0.45)" : "rgba(8,8,12,0.16)",
    blurTint: (dark ? "systemThinMaterialDark" : "systemThinMaterialLight") as Material["blurTint"],
  };
  switch (mode) {
    case "gold":
      return { ...base, fill: dark ? rgba(BRAND.obsidian, 0.5) : rgba(BRAND.pearl, 0.74), fillSolid: dark ? "#121016" : "#FBFAF5",
        edge: rgba(BRAND.gold, dark ? 0.42 : 0.55), edgeHi: rgba(BRAND.liquidGold, dark ? 0.55 : 0.7), sheen: [rgba("#FFFFFF", dark ? 0.14 : 0.5), rgba("#FFFFFF", 0)],
        iris: null, accent: BRAND.gold, accentText: BRAND.obsidian, blur: 40, glassTint: rgba(BRAND.gold, dark ? 0.12 : 0.1) };
    case "crystal":
      return { ...base, fill: dark ? rgba("#1A1B20", 0.42) : rgba("#FFFFFF", 0.7), fillSolid: dark ? "#17181C" : "#F4F4F6",
        edge: rgba(BRAND.platinum, dark ? 0.38 : 0.85), edgeHi: rgba("#FFFFFF", dark ? 0.6 : 1), sheen: [rgba("#FFFFFF", dark ? 0.2 : 0.65), rgba("#FFFFFF", 0)],
        iris: null, accent: dark ? BRAND.platinum : "#5C5F66", accentText: dark ? BRAND.obsidian : BRAND.pearl, blur: 50, glassTint: rgba(BRAND.platinum, 0.08) };
    case "holo":
      return { ...base, fill: dark ? rgba("#0E0B1A", 0.5) : rgba("#F6F3FF", 0.74), fillSolid: dark ? "#120F1E" : "#F4F1FF",
        edge: rgba(BRAND.violet, 0.5), edgeHi: rgba(BRAND.ice, 0.8), sheen: [rgba("#FFFFFF", dark ? 0.16 : 0.55), rgba("#FFFFFF", 0)],
        iris: [rgba(BRAND.violet, 0.85), rgba(BRAND.ice, 0.85), rgba(BRAND.liquidGold, 0.7), rgba(BRAND.violet, 0.85)],
        accent: dark ? BRAND.ice : "#6A4FE0", accentText: dark ? BRAND.obsidian : BRAND.pearl, blur: 44, glassTint: rgba(BRAND.violet, 0.12) };
    default: // obsidian: smoked, minimal reflections
      return { ...base, fill: dark ? rgba(BRAND.obsidian, 0.68) : rgba("#F2F2F5", 0.82), fillSolid: dark ? "#0E0E13" : "#ECECEF",
        edge: dark ? rgba(BRAND.platinum, 0.14) : rgba(BRAND.obsidian, 0.12), edgeHi: dark ? rgba(BRAND.platinum, 0.22) : rgba("#FFFFFF", 0.8),
        sheen: [rgba("#FFFFFF", dark ? 0.06 : 0.35), rgba("#FFFFFF", 0)], iris: null, accent: BRAND.gold, accentText: BRAND.obsidian,
        blur: 30, glassTint: rgba(BRAND.obsidian, 0.25) };
  }
}

// ---------- Preferences + adaptive graphics ----------
export type GraphicsTier = "high" | "low";
type Prefs = { mode: GlassMode; haptics: boolean; reduceTransparency: boolean; reduceMotion: boolean; tier: GraphicsTier; fps: number | null };
let prefs: Prefs = { mode: "obsidian", haptics: false, reduceTransparency: false, reduceMotion: false, tier: Platform.OS === "android" && Number(Platform.Version) < 29 ? "low" : "high", fps: null };
const subs = new Set<() => void>();
const KEY = "vibe.glass.v1";
const emit = () => subs.forEach((f) => f());
const set = (p: Partial<Prefs>) => { prefs = { ...prefs, ...p }; emit(); };
export const getGlass = () => prefs;
export function setGlassPrefs(p: Partial<Pick<Prefs, "mode" | "haptics">>) {
  set(p);
  AsyncStorage.setItem(KEY, JSON.stringify({ mode: prefs.mode, haptics: prefs.haptics })).catch(() => {});
}
export function useGlass() { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => prefs, () => prefs); }

// Light tap feedback, only when the user turned it on in Settings (off by default).
export const glassHaptic = () => { if (prefs.haptics && Platform.OS !== "web") Haptics.selectionAsync().catch(() => {}); };

// Measures real frame pacing for ~1.5 s (on launch and on return to foreground). Under ~45 fps the
// app drops blur, reflections and iridescent rims and shortens animations until the next check.
function sampleFps() {
  if (typeof requestAnimationFrame !== "function") return;
  let frames = 0; const t0 = Date.now();
  const step = () => {
    frames += 1;
    const dt = Date.now() - t0;
    if (dt < 1500) { requestAnimationFrame(step); return; }
    const fps = Math.round((frames * 1000) / dt);
    const base: GraphicsTier = Platform.OS === "android" && Number(Platform.Version) < 29 ? "low" : "high";
    set({ fps, tier: fps < 45 ? "low" : base });
  };
  requestAnimationFrame(step);
}

let booted = false;
export function initGlass() {
  if (booted) return;
  booted = true;
  AsyncStorage.getItem(KEY).then((v) => { if (v) { const j = JSON.parse(v); set({ mode: j.mode ?? "obsidian", haptics: !!j.haptics }); } }).catch(() => {});
  AccessibilityInfo.isReduceMotionEnabled().then((v) => set({ reduceMotion: v })).catch(() => {});
  AccessibilityInfo.addEventListener("reduceMotionChanged", (v) => set({ reduceMotion: v }));
  if (Platform.OS === "ios") {
    AccessibilityInfo.isReduceTransparencyEnabled().then((v) => set({ reduceTransparency: v })).catch(() => {});
    AccessibilityInfo.addEventListener("reduceTransparencyChanged", (v) => set({ reduceTransparency: v }));
  } else if (Platform.OS === "web" && typeof window !== "undefined" && window.matchMedia) {
    const q = window.matchMedia("(prefers-reduced-transparency: reduce)");
    set({ reduceTransparency: q.matches });
  }
  setTimeout(sampleFps, 2500);
  AppState.addEventListener("change", (s) => { if (s === "active") setTimeout(sampleFps, 800); });
}

// Spring presets shared by every glass component.
export const SPRING = { damping: 18, stiffness: 260, mass: 0.8 };
export const SPRING_SOFT = { damping: 22, stiffness: 180 };
