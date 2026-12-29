import { useQuery } from "@tanstack/react-query";
import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { setOverlay, useOverlayOn } from "@/src/components/PerfOverlay";
import { Header, IconButton, toast } from "@/src/components/ui";
import { buildId, deviceName, getMode, MODES, probeNetwork, resetSamples, score, setMode, snapshot, startMonitor, stopMonitor, type ModeId } from "@/src/perf/monitor";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { getVision, replaceVision, visionBurst } from "@/src/vision/store";
import { DEFAULT_VISION } from "@/src/vision/types";

type Report = { report_id: string; build: string; app_version: string; platform: string; mode: string; verdict: "pass" | "warn" | "fail"; reasons: string[]; created_at: string; report: any };
type Crash = { crash_id: string; kind: string; message: string; screen?: string; platform: string; build: string; device: string; created_at: string };

const TESTS = [
  { id: "baseline", name: "Baseline (20 s)", secs: 20 },
  { id: "camera", name: "Camera effects max (30 s)", secs: 30 },
  { id: "gifts", name: "Repeated gift effects (30 s)", secs: 30 },
  { id: "memory", name: "Memory pressure (20 s)", secs: 20 },
  { id: "network", name: "Network quality probe", secs: 0 },
  { id: "long", name: "Extended session (5 min)", secs: 300 },
] as const;

// Vibe Performance Lab: admin-only dashboard for real-device monitoring, stress tests, reports and build comparisons.
export default function PerfLab() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const overlay = useOverlayOn();
  const [live, setLive] = useState<ReturnType<typeof snapshot> | null>(null);
  const [mode, setM] = useState<ModeId>(getMode());
  const [running, setRunning] = useState<string | null>(null);
  const reports = useQuery({ queryKey: ["perf-reports"], queryFn: () => api<Report[]>("/admin/perf/reports"), enabled: admin });
  const crashes = useQuery({ queryKey: ["perf-crashes"], queryFn: () => api<Crash[]>("/admin/perf/crashes"), enabled: admin });
  useEffect(() => {
    if (!admin) return;
    startMonitor();
    const t = setInterval(() => setLive(snapshot()), 1000);
    return () => { clearInterval(t); stopMonitor(); };
  }, [admin]);
  if (!admin) return <View style={s.root}><Header title="Performance Lab" left={<IconButton name="chevron-back" onPress={() => router.back()} />} /><Text style={s.p}>Admins only.</Text></View>;

  const run = async (id: (typeof TESTS)[number]["id"], secs: number) => {
    setRunning(id); resetSamples();
    const startedAt = new Date().toISOString();
    const saved = getVision(); let mem: any[] = [];
    let timer: any = null;
    try {
      if (id === "camera") replaceVision({ ...DEFAULT_VISION, grade: "obsidian", hdr: 40, light: "cinematic", bg: "blur", fx: "aura", smooth: 30 });
      if (id === "gifts") timer = setInterval(visionBurst, 3200);
      if (id === "memory") timer = setInterval(() => { mem.push(new Array(250_000).fill(Math.random())); if (mem.length > 12) mem = []; }, 400);
      if (secs) await new Promise((r) => setTimeout(r, secs * 1000));
      clearInterval(timer); mem = [];
      const net = await probeNetwork(id === "network" ? 20 : 8);
      const snap = snapshot();
      const sc = score(snap, net);
      const report = { test: id, mode, platform: Platform.OS, os: `${Platform.OS} ${Platform.Version}`, device: deviceName(), app_version: Constants.expoConfig?.version ?? "", build: buildId(),
        started: startedAt, finished: new Date().toISOString(), ...snap, network: net, ...sc };
      const r = await api<Report>("/admin/perf/reports", { method: "POST", body: { report } });
      toast(`Score ${sc.score}/100 · ${r.verdict.toUpperCase()}`);
      reports.refetch(); crashes.refetch();
    } catch (e: any) { toast(e.message); } finally { clearInterval(timer); if (id === "camera") replaceVision(saved); setRunning(null); }
  };
  const L = live;
  const row = (k: string, v: any) => <View style={s.kv} key={k}><Text style={s.k}>{k}</Text><Text testID={`perf-${k.replace(/\W+/g, "-").toLowerCase()}`} style={s.v}>{v ?? "not available"}</Text></View>;
  return (
    <View style={s.root}>
      <Header title="Vibe Performance Lab" left={<IconButton testID="close-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/" as any))} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
        <View style={s.card}>
          <View style={[s.kv, { minHeight: 44 }]}><Text style={s.h}>Floating overlay</Text><Switch testID="perf-overlay-switch" value={overlay} onValueChange={setOverlay} /></View>
          <Text style={s.p}>Shows live FPS, CPU, memory, battery, heat and camera stats on top of every screen (only for admins). Long-press it to close.</Text>
        </View>
        <View style={s.card}>
          <Text style={s.h}>Right now · {deviceName().slice(0, 40)} · v{Constants.expoConfig?.version} ({buildId()})</Text>
          {row("FPS now / avg / min", L ? `${L.fps.current} / ${L.fps.avg} / ${L.fps.min ?? "–"}` : null)}
          {row("Frame time", L?.fps.frame_ms != null ? `${L.fps.frame_ms} ms · ${L.fps.dropped_pct}% dropped` : null)}
          {row("Freezes · crashes", L ? `${L.stability.freezes} · ${L.stability.crashes}` : null)}
          {row("CPU (app, all cores)", L?.cpu_pct != null ? `${L.cpu_pct}%` : null)}
          {row("GPU", null)}
          {row(L?.memory?.source === "native" ? "RAM (app)" : "JS memory", L?.memory ? `${L.memory.used_mb} MB${L.memory.limit_mb ? ` of ${L.memory.limit_mb} MB` : ""}${L.memory.peak_mb ? ` · peak ${L.memory.peak_mb}` : ""}${L.memory.growth_mb != null ? ` · growth ${L.memory.growth_mb >= 0 ? "+" : ""}${L.memory.growth_mb}` : ""}` : null)}
          {row("Battery", L?.battery ? `${L.battery.pct}%${L.battery.charging ? " charging" : ""}${L.battery.low_power ? " · Low Power" : ""}${L.battery.drain_pct_per_hr != null ? ` · ${L.battery.drain_pct_per_hr}%/h` : " · drain after ~3 min"}${L.battery.current_ma != null ? ` · ${L.battery.current_ma} mA` : ""}` : null)}
          {row("Smart Live Quality", L ? (L.struggling ? `easing off (lag ${L.lag_ms} ms)` : "normal") : null)}
          {row("Thermal state", L?.thermal)}
          {row("Startup (JS → first screen)", L?.startup_ms != null ? `${L.startup_ms} ms` : null)}
          {row("Camera engine", L?.camera ? `${L.camera.engine} · ${L.camera.fps} fps · ${L.camera.ms} ms · level ${L.camera.level}` : null)}
          {row("LiveKit", L?.live ? `${L.live.quality ?? "?"}${L.live.bitrateKbps ? ` · ${L.live.bitrateKbps} kbps` : ""}${L.live.rttMs ? ` · RTT ${L.live.rttMs} ms` : ""}${L.live.packetLossPct != null ? ` · loss ${L.live.packetLossPct}%` : ""}` : "join or start a live to see it")}
          <Text style={s.p}>Not measured on this build: {L ? L.unavailable.join(", ") : "…"}.</Text>
        </View>
        <View style={s.card}>
          <Text style={s.h}>Testing mode</Text>
          {MODES.map((m) => (
            <Pressable key={m.id} testID={`perf-mode-${m.id}`} onPress={() => { setMode(m.id); setM(m.id); replaceVision({ ...getVision() }); toast(m.label); }} style={[s.opt, mode === m.id && { borderColor: colors.brand }]}>
              <Text style={s.k}>{mode === m.id ? "● " : ""}{m.label}</Text><Text style={s.p}>{m.hint}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.card}>
          <Text style={s.h}>Device Testing Lab</Text>
          <Text style={s.p}>For poor-network, low-battery and background tests: turn on Low Power Mode or a weak connection, or send the app to the background during a test, then run Baseline.</Text>
          {TESTS.map((t) => (
            <Pressable key={t.id} testID={`perf-test-${t.id}`} disabled={!!running} onPress={() => run(t.id, t.secs)} style={[s.opt, running === t.id && { borderColor: colors.brand }, !!running && running !== t.id && { opacity: 0.5 }]}>
              <Text style={s.k}>{running === t.id ? "Running… " : "▶ "}{t.name}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.card}>
          <Text style={s.h}>Reports · build comparison</Text>
          {(reports.data ?? []).map((r) => (
            <View key={r.report_id} testID={`perf-report-${r.report_id}`} style={s.opt}>
              <Text style={[s.k, { color: r.verdict === "pass" ? colors.success : r.verdict === "warn" ? colors.warning : colors.error }]}>{r.verdict.toUpperCase()} · {r.report?.score}/100 · {r.report?.test} · {r.platform} build {r.build}</Text>
              <Text style={s.p}>{new Date(r.created_at).toLocaleString()} · {r.report?.device?.slice(0, 40)} · {r.mode} · avg {r.report?.fps?.avg} fps · {r.report?.network?.latency_ms} ms</Text>
              {[...(r.reasons ?? []), ...(r.report?.problems ?? [])].map((x: string, i: number) => <Text key={i} style={s.p}>⚠ {x}</Text>)}
              {(r.report?.fixes ?? []).map((x: string, i: number) => <Text key={`f${i}`} style={s.p}>→ {x}</Text>)}
            </View>
          ))}
          {!reports.data?.length && <Text style={s.p}>No reports yet. Run a test above on each phone and build.</Text>}
        </View>
        <View style={s.card}>
          <Text style={s.h}>Crash & freeze log</Text>
          {(crashes.data ?? []).slice(0, 30).map((c) => <Text key={c.crash_id} style={s.p}>{c.kind.toUpperCase()} · {c.platform} {c.build} · {new Date(c.created_at).toLocaleString()} · {c.message.slice(0, 140)}</Text>)}
          {!crashes.data?.length && <Text style={s.p}>No crashes reported.</Text>}
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  card: { padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, gap: 6 },
  h: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  p: { fontFamily: font, fontSize: 12, color: c.muted },
  kv: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm, minHeight: 28 },
  k: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface, flexShrink: 1 },
  v: { fontFamily: font, fontSize: 12, color: c.onSurface, flexShrink: 1, textAlign: "right" },
  opt: { padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, gap: 2, minHeight: 44, justifyContent: "center" },
}));
