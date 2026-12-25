// Vibe Performance Lab: lightweight, admin-only measurements. Nothing runs until an admin turns the overlay or a
// test on, and metrics the platform can't measure are reported as unavailable instead of guessed.
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";

import { api } from "@/src/api";
import { visionStats } from "@/src/vision/engine";

const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
export const BOOT = now(); // JS start (module evaluated very early from the root layout)
let startupMs: number | null = null;
export function markFirstScreen() { if (startupMs === null) startupMs = Math.round(now() - BOOT); }

export const MODES = [
  { id: "auto", label: "Automatic Optimization", visionMax: 2, hint: "Adapts to frame time and heat" },
  { id: "saver", label: "Battery Saver", visionMax: 0, hint: "No AI camera passes, light effects only" },
  { id: "balanced", label: "Balanced", visionMax: 1, hint: "AI every other frame" },
  { id: "max", label: "Maximum Performance", visionMax: 2, hint: "Every effect at full rate" },
  { id: "cinematic", label: "Cinematic Quality", visionMax: 2, hint: "Full quality, accepts more heat" },
  { id: "lowlat", label: "Ultra-Low Latency", visionMax: 0, hint: "Skips camera AI to keep delay minimal" },
  { id: "stress", label: "Developer Stress Test", visionMax: 2, hint: "Everything on, for testing" },
] as const;
export type ModeId = (typeof MODES)[number]["id"];
let mode: ModeId = "auto";
export const getMode = () => mode;
export const modeCap = () => MODES.find((m) => m.id === mode)?.visionMax ?? 2;
export async function setMode(m: ModeId) { mode = m; await AsyncStorage.setItem("perf_mode", m).catch(() => {}); }
AsyncStorage.getItem("perf_mode").then((m) => { if (m && MODES.some((x) => x.id === m)) mode = m as ModeId; }).catch(() => {});

// ---- frame sampler (rAF) + freeze detector
let on = 0; let raf: any = 0; let last = 0; let tick: any = 0; let lastTick = 0;
const dts: number[] = []; let dropped = 0; let total = 0; let freezes = 0; let minFps = Infinity; let bg = 0;
const appSub = { s: null as any };
function frame(t: number) {
  if (last) { const dt = t - last; dts.push(dt); if (dts.length > 240) dts.shift(); total++; if (dt > 25) dropped++; }
  last = t; raf = requestAnimationFrame(frame);
}
export function startMonitor() {
  if (on++) return;
  last = 0; raf = requestAnimationFrame(frame);
  lastTick = Date.now();
  tick = setInterval(() => {
    const d = Date.now() - lastTick - 500; lastTick = Date.now();
    if (AppState.currentState === "active" && d > 700) { freezes++; if (d > 3000) reportCrash("freeze", `UI thread blocked for ${d} ms`); }
    const f = fpsNow(); if (f && AppState.currentState === "active") minFps = Math.min(minFps, f);
  }, 500);
  appSub.s = AppState.addEventListener("change", (s) => { if (s !== "active") bg++; last = 0; lastTick = Date.now(); });
}
export function stopMonitor() {
  if (--on > 0) return;
  on = 0; cancelAnimationFrame(raf); clearInterval(tick); appSub.s?.remove?.();
}
const fpsNow = () => { const r = dts.slice(-30); if (!r.length) return 0; return Math.round(1000 / (r.reduce((a, b) => a + b, 0) / r.length)); };
export function resetSamples() { dts.length = 0; dropped = 0; total = 0; freezes = 0; minFps = Infinity; bg = 0; crashes = 0; }

// ---- live media stats (fed by LiveRoom while you're in a live)
let live: Record<string, any> | null = null;
export function setLiveStats(s: Record<string, any>) { live = { ...s, at: Date.now() }; }

// ---- crash / error log (VlBΞ's own, every user; no personal content)
let crashes = 0;
export function reportCrash(kind: "crash" | "freeze" | "error", message: string, stack = "") {
  crashes++;
  api("/perf/crash", { method: "POST", body: { kind, message: String(message).slice(0, 600), stack: String(stack).slice(0, 4000), platform: Platform.OS, app_version: Constants.expoConfig?.version ?? "", build: buildId(), os: `${Platform.OS} ${Platform.Version}`, device: deviceName() } }).catch(() => {});
}
let installed = false;
export function installCrashHandlers() {
  if (installed) return; installed = true;
  const EU = (globalThis as any).ErrorUtils;
  if (EU?.getGlobalHandler) {
    const prev = EU.getGlobalHandler();
    EU.setGlobalHandler((e: any, fatal?: boolean) => { reportCrash(fatal ? "crash" : "error", e?.message ?? String(e), e?.stack ?? ""); prev?.(e, fatal); });
  }
  if (Platform.OS === "web" && typeof window !== "undefined") window.addEventListener("error", (e) => reportCrash("error", e.message, (e.error as any)?.stack ?? ""));
}

export const buildId = () => String(Platform.OS === "ios" ? Constants.expoConfig?.ios?.buildNumber ?? "" : Constants.expoConfig?.android?.versionCode ?? "web") || "dev";
export const deviceName = () => (Constants as any).deviceName ?? (Platform.OS === "web" && typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 110) : Platform.OS);

export function snapshot() {
  const avg = dts.length ? Math.round(1000 / (dts.reduce((a, b) => a + b, 0) / dts.length)) : 0;
  const mem = Platform.OS === "web" ? (globalThis.performance as any)?.memory : null;
  const v = visionStats() as any;
  return {
    fps: { current: fpsNow(), avg, min: minFps === Infinity ? null : minFps, frame_ms: dts.length ? Math.round((dts.reduce((a, b) => a + b, 0) / dts.length) * 10) / 10 : null, dropped, dropped_pct: total ? Math.round((dropped / total) * 1000) / 10 : 0 },
    memory: mem ? { used_mb: Math.round(mem.usedJSHeapSize / 1048576), limit_mb: Math.round(mem.jsHeapSizeLimit / 1048576) } : null,
    stability: { freezes, crashes, background_transitions: bg },
    startup_ms: startupMs,
    camera: v?.running ? { engine: v.engine, fps: v.fps, ms: v.ms, level: v.level, thermal: v.thermal ?? null } : null,
    thermal: v?.thermal ?? null,
    live: live && Date.now() - live.at < 15000 ? live : null,
    unavailable: ["CPU %", "GPU %", "battery drain", ...(mem ? [] : ["RAM (JS heap only on web)"]), ...(v?.thermal ? [] : ["thermal state (needs a live camera on a new build)"]), "true end-to-end delay (needs a second viewer device)", "A/V sync offset"],
  };
}

export async function probeNetwork(n = 12) {
  const rtts: number[] = []; let lost = 0;
  for (let i = 0; i < n; i++) {
    const t = now();
    try { await Promise.race([api("/admin/perf/ping", { method: "POST", body: {} }), new Promise((_, r) => setTimeout(() => r(new Error("timeout")), 3000))]); rtts.push(now() - t); } catch { lost++; }
  }
  const avg = rtts.length ? rtts.reduce((a, b) => a + b, 0) / rtts.length : 0;
  const jitter = rtts.length > 1 ? rtts.slice(1).reduce((a, x, i) => a + Math.abs(x - rtts[i]), 0) / (rtts.length - 1) : 0;
  return { latency_ms: Math.round(avg), jitter_ms: Math.round(jitter), loss_pct: Math.round((lost / n) * 100), samples: n };
}

/** Score out of 100 with detected problems and recommended fixes. */
export function score(s: ReturnType<typeof snapshot>, net?: { latency_ms: number; jitter_ms: number; loss_pct: number }) {
  let sc = 100; const problems: string[] = []; const fixes: string[] = [];
  if (s.fps.avg && s.fps.avg < 55) { sc -= Math.min(35, (55 - s.fps.avg) * 1.2); problems.push(`Average ${s.fps.avg} FPS`); fixes.push("Use Balanced or Battery Saver mode; reduce camera effects and gift animations"); }
  if (s.fps.dropped_pct > 5) { sc -= Math.min(15, s.fps.dropped_pct * 0.5); problems.push(`${s.fps.dropped_pct}% frames dropped`); fixes.push("Look for heavy screens running during the test (long lists, many animations)"); }
  if (s.stability.freezes) { sc -= Math.min(24, s.stability.freezes * 8); problems.push(`${s.stability.freezes} UI freeze(s) over 0.7 s`); fixes.push("Check the crash log for blocked-thread entries and move heavy work off the UI thread"); }
  if (s.stability.crashes) { sc -= Math.min(40, s.stability.crashes * 20); problems.push(`${s.stability.crashes} crash/error report(s)`); fixes.push("Open the crash log and fix the newest entries first"); }
  if (s.camera && s.camera.ms > 25) { sc -= 10; problems.push(`Camera effects take ${s.camera.ms} ms per frame`); fixes.push("Turn off background or 3D effects, or use Balanced mode"); }
  if (s.startup_ms && s.startup_ms > 4000) { sc -= 8; problems.push(`Startup ${s.startup_ms} ms`); fixes.push("Defer heavy work at launch"); }
  if (net) {
    if (net.latency_ms > 150) { sc -= Math.min(15, (net.latency_ms - 150) / 10); problems.push(`Latency ${net.latency_ms} ms`); fixes.push("Use Ultra-Low Latency mode; check Wi-Fi/cell signal"); }
    if (net.jitter_ms > 30) { sc -= 5; problems.push(`Jitter ${net.jitter_ms} ms`); fixes.push("Unstable connection: LiveKit adaptive streaming will lower quality to keep audio stable"); }
    if (net.loss_pct > 0) { sc -= Math.min(20, net.loss_pct * 2); problems.push(`${net.loss_pct}% requests lost`); fixes.push("Packet loss: move closer to the router or switch networks"); }
  }
  return { score: Math.max(0, Math.round(sc)), problems, fixes };
}
