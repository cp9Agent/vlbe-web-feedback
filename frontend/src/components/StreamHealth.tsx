import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { font, spacing } from "@/src/theme";
import type { StreamStats } from "@/src/videoQuality";

const WHITE = "#FFFFFF";
const LEVEL = {
  excellent: { color: "#22C55E", label: "Excellent" },
  good: { color: "#EAB308", label: "Moderate" },
  poor: { color: "#F97316", label: "Weak" },
  lost: { color: "#EF4444", label: "Unstable" },
  unknown: { color: "#9CA3AF", label: "Checking…" },
} as const;

// Streamer health dashboard: a colour dot you can tap open for resolution, fps, bitrate, latency and loss.
export function StreamHealth({ stats, startedAt, viewers, top }: { stats: StreamStats | null; startedAt?: string; viewers?: number; top: number }) {
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const q = stats?.reconnecting ? "lost" : stats?.quality ?? "unknown";
  const lv = LEVEL[q];
  const secs = startedAt ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)) : 0;
  const dur = `${Math.floor(secs / 3600) ? `${Math.floor(secs / 3600)}:` : ""}${String(Math.floor((secs % 3600) / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  const row = (k: string, v: string) => (
    <View key={k} style={{ flexDirection: "row", justifyContent: "space-between", gap: spacing.md }}>
      <Text style={st.k}>{k}</Text><Text style={st.v}>{v}</Text>
    </View>
  );
  return (
    <View style={{ position: "absolute", left: spacing.md, top, zIndex: 20 }} pointerEvents="box-none">
      <Pressable testID="stream-health-pill" accessibilityLabel={`Connection ${lv.label}`} onPress={() => setOpen((o) => !o)} hitSlop={10}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 14, paddingHorizontal: 10, minHeight: 28 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: lv.color }} />
        <Text style={st.v}>{stats?.reconnecting ? "Reconnecting…" : stats?.audioOnly ? "Audio only" : lv.label}</Text>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={12} color={WHITE} />
      </Pressable>
      {open && (
        <View testID="stream-health-panel" style={{ marginTop: 6, backgroundColor: "rgba(0,0,0,0.75)", borderRadius: 12, padding: spacing.md, gap: 4, minWidth: 190 }}>
          {row("Resolution", stats?.audioOnly ? "Audio only" : stats?.height ? `${stats.height}p` : "–")}
          {row("Frame rate", stats?.fps ? `${stats.fps} fps` : "–")}
          {row("Bitrate", stats?.kbps != null ? `${(stats.kbps / 1000).toFixed(2)} Mbps` : "–")}
          {row("Latency", stats?.rttMs != null ? `${stats.rttMs} ms` : "–")}
          {row("Packet loss", stats?.lossPct != null ? `${stats.lossPct}%` : "–")}
          {row("Duration", dur)}
          {row("Viewers", String(viewers ?? 0))}
        </View>
      )}
    </View>
  );
}

const st = {
  k: { fontFamily: font, fontSize: 12, color: "rgba(255,255,255,0.7)" },
  v: { fontFamily: font, fontSize: 12, fontWeight: "700" as const, color: WHITE },
};
