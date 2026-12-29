import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Restricted server performance dashboard. It only reads aggregate counters and never exposes user
// data, tokens or financial details. Polling stops as soon as the admin leaves this tab.
type Diagnostic = { severity: "info" | "warning" | "critical" | string; code: string; message: string; action: string };

const MODE_LABEL: Record<string, string> = {
  normal: "Normal",
  optimize: "Cache optimization",
  constrained: "Scaling / priority",
  protect: "Protect active sessions",
};
function fmtMs(v: any) {
  return typeof v === "number" ? `${Math.round(v * 10) / 10} ms` : "not available";
}
function fmtPct(v: any, digits = 1) {
  return typeof v === "number" ? `${v.toFixed(digits)}%` : "not available";
}
function fmtNum(v: any) {
  return typeof v === "number" ? v.toLocaleString("en-US") : "not available";
}
function fmtMb(v: any) {
  return typeof v === "number" ? `${v.toFixed(v < 100 ? 1 : 0)} MB` : "not available";
}
function fmtDuration(sec: any) {
  if (typeof sec !== "number") return "not available";
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${r}s`;
  return `${r}s`;
}

export function AdminPerfDashboard() {
  const s = useStyles();
  const { colors } = useTheme();
  const { user } = useAuth();
  const admin = user?.role === "admin";
  const insets = useSafeAreaInsets();
  const mounted = useRef(true);
  const [rtt, setRtt] = useState<number | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const q = useQuery({
    queryKey: ["admin-perf-overview"],
    queryFn: async () => {
      const t0 = Date.now();
      const data = await api<any>("/admin/perf/overview");
      if (mounted.current) setRtt(Date.now() - t0);
      return data;
    },
    enabled: admin,
    refetchInterval: admin ? 5000 : false,
    retry: false,
  });
  if (!admin) return <View style={s.root}><Text style={s.p}>Admins only.</Text></View>;
  const d = q.data;
  if (!d && q.isLoading) {
    return <View style={s.root}><Text testID="admin-perf-loading" style={s.p}>Loading server performance…</Text></View>;
  }
  if (!d && q.isError) {
    return (
      <View style={[s.root, { padding: spacing.lg }]}>
        <Text testID="admin-perf-error" style={[s.p, { color: colors.error }]}>Could not load server performance: {(q.error as any)?.message ?? "unknown error"}</Text>
        <Pressable testID="admin-perf-retry" style={s.retry} onPress={() => { q.refetch(); toast("Refreshing performance data"); }}>
          <Text style={s.retryText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  const data: any = d;
  const cpu = data.cpu ?? {};
  const mem = data.memory ?? {};
  const req = data.requests ?? {};
  const cache = data.cache?.media ?? {};
  const wall = data.cache?.wallpapers ?? {};
  const bg = data.background ?? {};
  const db = data.database ?? {};
  const ws = data.websockets ?? {};
  const crashes = data.crashes ?? {};
  const media = data.media_workloads ?? {};
  const comp = data.compression ?? {};
  const leak = data.leak_indicator ?? {};
  const mode = String(data.mode ?? "normal");
  const modeColor = mode === "normal" ? colors.success : mode === "optimize" ? colors.info : mode === "constrained" ? colors.warning : mode === "protect" ? colors.error : colors.onSurface;
  const history: any[] = Array.isArray(data.history) ? data.history.slice(-42) : [];
  const saved = Math.max(0, (comp.bytes_in ?? 0) - (comp.bytes_out ?? 0));
  const savedPct = comp.bytes_in ? Math.round((saved / comp.bytes_in) * 100) : null;
  const maxP95 = Math.max(500, ...history.map((h) => Number(h.p95_ms) || 0));
  const maxCpu = Math.max(10, ...history.map((h) => Math.max(Number(h.cpu_pct) || 0, Number(h.container_cpu_pct) || 0)));
  const diagnostics: Diagnostic[] = Array.isArray(data.diagnostics) ? data.diagnostics : [];
  const row = (k: string, v: any, id?: string) => (
    <View style={s.kv} key={k}>
      <Text style={s.k}>{k}</Text>
      <Text testID={id} style={s.v}>{v ?? "not available"}</Text>
    </View>
  );

  return (
    <ScrollView testID="admin-perf-dashboard" style={s.scroll} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
      <View style={s.card}>
        <View style={s.headRow}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={s.h}>Server performance</Text>
            <Text style={s.p}>Updates every 5 seconds while this tab is open.</Text>
          </View>
          <View style={[s.modePill, { borderColor: modeColor }]}>
            <Text testID="admin-perf-mode" style={[s.modeText, { color: modeColor }]}>{MODE_LABEL[mode] ?? mode}</Text>
          </View>
        </View>
        <Text testID="admin-perf-mode-reason" style={s.p}>{data.mode_reason ?? "No mode reason yet."}</Text>
        <Text style={s.p}>Mode since {data.mode_since ? new Date(data.mode_since).toLocaleString() : "not available"} · uptime {fmtDuration(data.uptime_sec)}</Text>
        <Text style={s.p}>Thresholds: normal below 60% · optimize 60–74% · constrained 75–84% · protect 85%+ · hysteresis 5% · cooldown 60s</Text>
      </View>

      <View style={s.card}>
        <Text style={s.h}>Alerts and diagnostics</Text>
        {diagnostics.map((item, i) => (
          <View key={`${item.code}-${i}`} testID={`admin-perf-diagnostic-${item.code}`} style={[s.diag, { borderLeftColor: item.severity === "critical" ? colors.error : item.severity === "warning" ? colors.warning : colors.borderStrong }]}>
            <Text style={[s.k, { color: item.severity === "critical" ? colors.error : item.severity === "warning" ? colors.warning : colors.onSurface }]}>{item.severity.toUpperCase()} · {item.message}</Text>
            <Text style={s.p}>{item.action}</Text>
          </View>
        ))}
        {(data.alerts ?? []).slice(0, 5).map((a: any, i: number) => (
          <Text key={`alert-${i}`} style={s.p}>{a.at ? new Date(a.at).toLocaleTimeString() : ""} · {a.message}</Text>
        ))}
      </View>

      <View style={s.card}>
        <Text style={s.h}>CPU and memory</Text>
        {row("CPU (backend process)", fmtPct(cpu.process_pct), "admin-perf-cpu")}
        {row("Peak CPU (backend process)", fmtPct(cpu.peak_process_pct), "admin-perf-cpu-peak")}
        {row("CPU (host)", fmtPct(cpu.host_pct))}
        {row("Peak CPU (host)", fmtPct(cpu.peak_host_pct))}
        {typeof cpu.container_pct === "number" && cpu.container_pct > 0 ? row("CPU (container)", fmtPct(cpu.container_pct)) : null}
        {row("Memory", fmtPct(mem.percent), "admin-perf-memory")}
        {row("Peak memory", fmtPct(mem.peak_percent), "admin-perf-memory-peak")}
        {row("Process RSS", fmtMb(mem.rss_mb), "admin-perf-rss")}
        {row("Peak process RSS", fmtMb(mem.peak_rss_mb))}
        {row("Memory limit", fmtMb(mem.limit_mb))}
        {row("Memory source", mem.source ?? "not available")}
        <Text style={s.p}>Targets: sustained memory below 65%, CPU below 60%. Live media, calls, uploads and financial work are never disabled by these modes.</Text>
      </View>

      <View style={s.card}>
        <Text style={s.h}>API response time</Text>
        {row("Average", fmtMs(req.avg_ms), "admin-perf-avg")}
        {row("P50", fmtMs(req.p50_ms), "admin-perf-p50")}
        {row("P95", fmtMs(req.p95_ms), "admin-perf-p95")}
        {row("P99", fmtMs(req.p99_ms), "admin-perf-p99")}
        {row("Peak request", fmtMs(req.peak_ms))}
        {row("Error rate", fmtPct(req.error_rate_pct, 3), "admin-perf-error-rate")}
        {row("Requests measured", fmtNum(req.count), "admin-perf-request-count")}
        {row("Active / peak concurrent", `${fmtNum(req.active_requests)} / ${fmtNum(req.peak_active_requests)}`)}
        {row("Requests over 500 ms", fmtNum(req.slow_over_500ms))}
        <Text style={s.p}>Routine targets: average below 150 ms, P95 below 500 ms, error rate below 0.1%. Media downloads and live frames are measured separately and excluded from API percentiles.</Text>
      </View>

      <View style={s.card}>
        <Text testID="admin-perf-history" style={s.h}>Historical graphs</Text>
        {history.length === 0 ? (
          <Text style={s.p}>Collecting samples. The first graph appears after a few seconds.</Text>
        ) : (
          <>
            <Text style={s.p}>Memory % (last {history.length} samples)</Text>
            <View style={s.chart} accessibilityLabel="Memory usage history graph">
              {history.map((h, i) => (
                <View key={`m${i}`} style={[s.barWrap, { height: 38 }]}>
                  <View style={[s.bar, { height: Math.max(2, Math.round(Math.min(100, Number(h.memory_pct) || 0) / 100 * 36)), backgroundColor: (Number(h.memory_pct) || 0) >= 85 ? colors.error : colors.accent1 }]} />
                </View>
              ))}
            </View>
            <Text style={s.p}>CPU % (process or container; peak scale {Math.round(maxCpu)}%)</Text>
            <View style={s.chart} accessibilityLabel="CPU usage history graph">
              {history.map((h, i) => (
                <View key={`c${i}`} style={[s.barWrap, { height: 38 }]}>
                  <View style={[s.bar, { height: Math.max(2, Math.round(Math.max(Number(h.cpu_pct) || 0, Number(h.container_cpu_pct) || 0) / maxCpu * 36)), backgroundColor: colors.accent5 }]} />
                </View>
              ))}
            </View>
            <Text style={s.p}>P95 API latency (scale 0–{Math.round(maxP95)} ms)</Text>
            <View style={s.chart} accessibilityLabel="P95 latency history graph">
              {history.map((h, i) => (
                <View key={`p${i}`} style={[s.barWrap, { height: 38 }]}>
                  <View style={[s.bar, { height: Math.max(2, Math.round((Number(h.p95_ms) || 0) / maxP95 * 36)), backgroundColor: colors.brandPrimary }]} />
                </View>
              ))}
            </View>
          </>
        )}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Live services and database</Text>
        {row("Active users (5 min)", fmtNum(data.active_users), "admin-perf-active-users")}
        {row("Active livestreams", fmtNum(data.active_livestreams), "admin-perf-livestreams")}
        {row("Database ping", fmtMs(data.db_ping_ms), "admin-perf-db-ping")}
        {row("Active DB connections", db.available ? fmtNum(db.current_connections) : "not available")}
        {row("Available DB connections", db.available ? fmtNum(db.available_connections) : "not available")}
        {row("Connection pool max / min", `${db.pool?.max_pool_size ?? "?"} / ${db.pool?.min_pool_size ?? "?"}`)}
        {!db.available && db.note ? <Text style={s.p}>{db.note}</Text> : null}
        {row("WebSocket connections", ws.connections != null ? fmtNum(ws.connections) : "not available")}
        {ws.note ? <Text style={s.p}>{ws.note}</Text> : null}
        {row("Admin device network latency", rtt != null ? `${rtt} ms` : "measuring…", "admin-perf-network")}
        <Text style={s.p}>{data.network_latency_note ?? ""}</Text>
        {row("Uptime", fmtDuration(data.uptime_sec))}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Resource usage by service</Text>
        {(() => {
          const rs = data.resources_by_service ?? {};
          const api = rs.backend_api ?? {};
          const mediaSvc = rs.media_cache ?? {};
          const wallSvc = rs.wallpaper_cache ?? {};
          const dbSvc = rs.database ?? {};
          const lk = rs.livekit ?? {};
          return (
            <>
              {row("Backend API process", `${fmtMb(api.process_rss_mb)} RSS · ${fmtPct(api.process_cpu_pct)} CPU`, "admin-perf-svc-api")}
              {row("Media cache", `${fmtMb((mediaSvc.bytes ?? 0) / 1048576)} of ${fmtMb((mediaSvc.max_bytes ?? 0) / 1048576)}`, "admin-perf-svc-media")}
              {row("Wallpaper cache", `${fmtMb((wallSvc.bytes ?? 0) / 1048576)} of ${fmtMb((wallSvc.max_bytes ?? 0) / 1048576)}`)}
              {row("Database", `${fmtNum(dbSvc.current_connections)} active connections · ping ${fmtMs(dbSvc.ping_ms)}`, "admin-perf-svc-db")}
              {row("LiveKit media", `${fmtNum(lk.active_livestreams)} active livestreams`, "admin-perf-svc-livekit")}
              {!!lk.note && <Text style={s.p}>{lk.note}</Text>}
            </>
          );
        })()}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Background work, media and cache</Text>
        {row("Active background jobs", fmtNum(bg.active), "admin-perf-bg-active")}
        {row("Completed background jobs", fmtNum(bg.finished))}
        {row("Failed background jobs", fmtNum(bg.failed), "admin-perf-bg-failed")}
        {row("Gift media generation running", fmtNum(media.gift_generation_running))}
        {row("Gift media failed (24h)", fmtNum(media.gift_generation_failed_24h))}
        {row("Green-screen jobs active", fmtNum(media.active_frame_green_screen_jobs))}
        {row("Media cache", `${fmtMb((cache.bytes ?? 0) / 1048576)} / ${fmtMb((cache.max_bytes ?? 0) / 1048576)}`, "admin-perf-cache")}
        {row("Media cache entries", fmtNum(cache.entries))}
        {row("Media cache hit rate", fmtPct(cache.hit_rate_pct), "admin-perf-cache-hit")}
        {row("Media cache evictions / rejected", `${fmtNum(cache.evictions)} / ${fmtNum(cache.rejected_oversize)}`)}
        {row("Wallpaper cache", `${fmtMb((wall.bytes ?? 0) / 1048576)} / ${fmtMb((wall.max_bytes ?? 0) / 1048576)}`)}
        {row("Response compression saved", `${fmtMb(saved / 1048576)}${savedPct != null ? ` (${savedPct}%)` : ""}`, "admin-perf-compression")}
        {row("Client crashes (24h)", fmtNum(crashes.last_24h), "admin-perf-crashes")}
        {row("Memory leak indicator", leak.status ?? "collecting", "admin-perf-leak")}
        {leak.message ? <Text style={s.p}>{leak.message}</Text> : null}
        {(bg.dead_letters ?? []).slice(0, 5).map((x: any, i: number) => (
          <Text key={`dl-${i}`} style={s.p}>Dead letter · {x.at ? new Date(x.at).toLocaleTimeString() : ""} · {x.kind}: {x.detail}</Text>
        ))}
      </View>

      <View style={s.card}>
        <Text style={s.h}>Slowest API routes</Text>
        {(req.top_routes ?? []).slice(0, 8).map((r: any) => (
          <View key={`${r.method}-${r.path}`} style={s.routeRow}>
            <Text style={s.k}>{r.method} {r.path}</Text>
            <Text style={s.p}>{fmtNum(r.count)} calls · P50 {fmtMs(r.p50_ms)} · P95 {fmtMs(r.p95_ms)} · P99 {fmtMs(r.p99_ms)}{r.errors ? ` · ${r.errors} errors` : ""}</Text>
          </View>
        ))}
        {!req.top_routes?.length && <Text style={s.p}>No API requests measured yet.</Text>}
      </View>

      {(req.recent_errors?.length > 0 || crashes.recent?.length > 0) && (
        <View style={s.card}>
          <Text style={s.h}>Recent errors and crash reports</Text>
          {(req.recent_errors ?? []).slice(0, 8).map((e: any, i: number) => (
            <Text key={`err-${i}`} style={s.p}>{e.at ? new Date(e.at).toLocaleTimeString() : ""} · {e.method} {e.path} · {e.status} · {fmtMs(e.duration_ms)}</Text>
          ))}
          {(crashes.recent ?? []).slice(0, 5).map((c: any, i: number) => (
            <Text key={`cr-${i}`} style={s.p}>Crash · {c.kind} · {c.platform} {c.build} · {c.created_at ? new Date(c.created_at).toLocaleString() : ""} · {(c.message ?? "").slice(0, 120)}</Text>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, padding: spacing.lg },
  scroll: { flex: 1 },
  card: { padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, gap: 6, borderWidth: 1, borderColor: c.border },
  headRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  h: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  p: { fontFamily: font, fontSize: 12, color: c.muted },
  kv: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm, minHeight: 28 },
  k: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface, flexShrink: 1 },
  v: { fontFamily: font, fontSize: 12, color: c.onSurface, flexShrink: 1, textAlign: "right" },
  modePill: { borderWidth: 1.5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  modeText: { fontFamily: font, fontWeight: "800", fontSize: 11 },
  diag: { borderLeftWidth: 3, paddingLeft: spacing.sm, gap: 2, paddingVertical: 4 },
  chart: { flexDirection: "row", alignItems: "flex-end", gap: 2, height: 40, marginVertical: 2 },
  barWrap: { flex: 1, justifyContent: "flex-end", alignItems: "stretch", maxWidth: 10 },
  bar: { width: "100%", borderRadius: 2, minHeight: 2 },
  routeRow: { gap: 2, paddingVertical: 3, borderBottomWidth: 1, borderBottomColor: c.border },
  retry: { marginTop: spacing.md, minHeight: 44, justifyContent: "center", alignItems: "center", borderRadius: 12, backgroundColor: c.brandPrimary },
  retryText: { fontFamily: font, fontWeight: "800", color: c.onBrandPrimary },
}));
