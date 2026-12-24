import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";
import { AUTO_CATCHUP_MS, BEHIND_MS, StreamStats } from "@/src/videoQuality";

// Over live video, so these colors stay fixed in light and dark mode.
const WHITE = "#FFFFFF";
const GOLD = "#F5C24A";
const GLASS = "rgba(12,10,6,0.55)";
const LEVEL = {
  excellent: { color: "#22C55E", label: "Excellent" },
  good: { color: "#EAB308", label: "Good" },
  poor: { color: "#F97316", label: "Weak" },
  lost: { color: "#EF4444", label: "Unstable" },
  unknown: { color: "#9CA3AF", label: "Connecting" },
} as const;
export const tap = () => { if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {}); };

const ms = (n?: number) => (n != null ? `${n} ms` : "–");

/**
 * Compact connection chip that sits inline in the live header (never on top of other badges).
 * Streamer: what the phone is sending. Viewer: what is arriving, with the estimated delay.
 * All numbers come from WebRTC stats every 2 s; "estimated" delay is network + playout buffer, not a clock-synced measurement.
 */
export function StreamHealth({ stats, role, startedAt, viewers, onCatchUp }: {
  stats: StreamStats | null; role: "host" | "viewer"; startedAt?: string; viewers?: number; onCatchUp?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  const [behindSince, setBehindSince] = useState(0);
  const lastAuto = useRef(0);
  useEffect(() => { if (!open) return; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [open]);
  const q = stats?.reconnecting ? "lost" : stats?.quality ?? "unknown";
  const lv = LEVEL[q];
  const behind = role === "viewer" && (stats?.latencyMs ?? 0) > BEHIND_MS;
  // Far behind for 6 s+ → rejoin at the live edge automatically (a fresh connection starts with an empty buffer).
  useEffect(() => {
    if (role !== "viewer") return;
    const far = (stats?.latencyMs ?? 0) > AUTO_CATCHUP_MS;
    if (!far) { if (behindSince) setBehindSince(0); return; }
    if (!behindSince) { setBehindSince(Date.now()); return; }
    // back off: never auto-rejoin more than once every 60 s, so a slow connection doesn't loop reconnecting
    if (Date.now() - behindSince > 6000 && Date.now() - lastAuto.current > 60000) { lastAuto.current = Date.now(); setBehindSince(0); onCatchUp?.(); }
  }, [stats?.latencyMs, role]); // eslint-disable-line react-hooks/exhaustive-deps
  const secs = startedAt ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)) : 0;
  const dur = `${Math.floor(secs / 3600) ? `${Math.floor(secs / 3600)}:` : ""}${String(Math.floor((secs % 3600) / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
  const row = (k: string, v: string) => (
    <View key={k} style={st.row}><Text style={st.k}>{k}</Text><Text style={st.v}>{v}</Text></View>
  );
  const label = stats?.reconnecting ? "Reconnecting…" : stats?.audioOnly ? "Voice only" : role === "viewer" && stats?.latencyMs != null ? `${lv.label} · ~${stats.latencyMs} ms` : lv.label;
  return (
    <View style={st.wrap}>
      <View style={st.line}>
        <Pressable testID="stream-health-pill" accessibilityLabel={`Connection ${lv.label}`} onPress={() => { tap(); setOpen((o) => !o); }} hitSlop={8} style={st.pill}>
          <View style={[st.dot, { backgroundColor: lv.color }]} />
          <Text numberOfLines={1} style={st.v}>{label}</Text>
          <Icon name={open ? "chevron-up" : "chevron-down"} size={12} color={WHITE} />
        </Pressable>
        {behind && (
          <Pressable testID="catch-up-live" onPress={() => { tap(); onCatchUp?.(); }} style={[st.pill, st.catch]}>
            <Icon name="play-skip-forward" size={12} color="#000000" />
            <Text style={[st.v, { color: "#000000" }]}>Catch up to Live</Text>
          </Pressable>
        )}
      </View>
      {open && (
        <View testID="stream-health-panel" style={st.panel}>
          <Text style={st.h}>{role === "host" ? "What you're sending" : "What's arriving"}</Text>
          {row("Resolution", stats?.audioOnly ? "Voice only" : stats?.height ? `${stats.height}p` : "–")}
          {row("Frame rate", stats?.fps ? `${stats.fps} fps` : "–")}
          {row("Bitrate", stats?.kbps != null ? `${(stats.kbps / 1000).toFixed(2)} Mbps` : "–")}
          {row("Round trip", ms(stats?.rttMs))}
          {row("Packet loss", stats?.lossPct != null ? `${stats.lossPct}%` : "–")}
          {row("Jitter", ms(stats?.jitterMs))}
          {role === "viewer" && row("Delay (estimated)", ms(stats?.latencyMs))}
          {role === "viewer" && row("Playout buffer", ms(stats?.bufferMs))}
          {role === "viewer" && row("Audio/video offset", stats?.avSyncMs != null ? `${stats.avSyncMs > 0 ? "+" : ""}${stats.avSyncMs} ms` : "–")}
          {role === "viewer" && row("Dropped frames (2 s)", String(stats?.droppedFrames ?? 0))}
          {role === "host" && row("Limited by", stats?.limitedBy && stats.limitedBy !== "none" ? (stats.limitedBy === "cpu" ? "Phone performance" : "Network") : "Nothing")}
          {row("Reconnects", String(stats?.reconnects ?? 0))}
          {role === "host" && row("Duration", dur)}
          {role === "host" && row("Viewers", String(viewers ?? 0))}
          <Text style={[st.h, { marginTop: 6 }]}>Audio</Text>
          {row("Your mic", stats?.micPublished ? `Live · level ${stats.micLevel ?? 0}` : role === "host" ? "Muted / off" : "Not speaking")}
          {row("Voices you hear", String(stats?.remoteAudio ?? 0))}
          {role === "viewer" && row("Incoming level", stats?.inLevel != null ? String(stats.inLevel) : "–")}
          {role === "viewer" && row("Audio bitrate", stats?.audioKbps != null ? `${stats.audioKbps} kbps` : "–")}
          {role === "viewer" && row("Audio loss / jitter", `${stats?.audioLossPct ?? "–"}% · ${ms(stats?.audioJitterMs)}`)}
          {role === "viewer" && row("Filled-in audio", stats?.concealedPct != null ? `${stats.concealedPct}%` : "–")}
          {!!stats?.log?.length && <Text testID="stream-health-log" style={st.note}>{stats.log.join("\n")}</Text>}
          <Text style={st.note}>Measured from the live connection every 2 s. Delay is estimated from network round trip + playout buffer.</Text>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { zIndex: 25 },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: GLASS, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,194,74,0.55)", paddingHorizontal: 10, minHeight: 30, maxWidth: 220 },
  catch: { backgroundColor: GOLD, borderColor: GOLD },
  dot: { width: 8, height: 8, borderRadius: 4 },
  panel: { position: "absolute", top: 36, left: 0, backgroundColor: "rgba(12,10,6,0.86)", borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,194,74,0.55)", padding: spacing.md, gap: 4, minWidth: 230 },
  h: { fontFamily: font, fontSize: 11, fontWeight: "800", color: GOLD, letterSpacing: 0.6, textTransform: "uppercase", marginBottom: 2 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  k: { fontFamily: font, fontSize: 12, color: "rgba(255,255,255,0.7)" },
  v: { fontFamily: font, fontSize: 12, fontWeight: "700", color: WHITE, flexShrink: 1 },
  note: { fontFamily: font, fontSize: 10, color: "rgba(255,255,255,0.55)", marginTop: 4, maxWidth: 230 },
});
