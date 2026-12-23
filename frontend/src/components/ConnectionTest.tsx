import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";

import { authHeader, BASE } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { MODES, setVideoQuality, VideoQuality } from "@/src/videoQuality";

type Result = { downMbps: number; upMbps: number; pingMs: number; mode: VideoQuality };

// Pick the highest mode the measured upload can sustain (with headroom); never block going live.
function recommend(up: number, ping: number): VideoQuality {
  if (up >= 6 && ping < 150) return "ultra";
  if (up >= 2.5) return "auto";
  if (up >= 1.4) return "balanced";
  if (up >= 0.8) return "saver";
  return "audio";
}

async function timed(fn: () => Promise<Response | void>) {
  const t = Date.now();
  const r = await fn();
  if (r && !r.ok) throw new Error(String(r.status));
  return Date.now() - t;
}

// Pre-live connection test: real round-trips to the VlBΞ server to measure ping, download and upload.
export function ConnectionTest({ onPicked }: { onPicked?: (m: VideoQuality) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState("");
  const [used, setUsed] = useState(false);
  const use = async () => { if (!res) return; await setVideoQuality(res.mode); setUsed(true); onPicked?.(res.mode); };
  const run = async () => {
    setBusy(true); setErr(""); setUsed(false); setRes(null);
    try {
      const h = authHeader();
      const pings: number[] = [];
      for (let i = 0; i < 3; i++) pings.push(await timed(() => fetch(`${BASE}/api/net/ping`, { headers: h, cache: "no-store" as any })));
      const pingMs = Math.min(...pings);
      let bytes = 0;
      const dms = await timed(async () => {
        const r = await fetch(`${BASE}/api/net/probe`, { headers: h, cache: "no-store" as any });
        if (!r.ok) throw new Error(String(r.status));
        bytes = (await r.arrayBuffer()).byteLength;
      });
      const body = new Uint8Array(1_000_000);
      const ums = await timed(() => fetch(`${BASE}/api/net/probe`, { method: "POST", headers: { ...h, "Content-Type": "application/octet-stream" }, body }));
      const downMbps = Math.min(200, (bytes * 8) / 1000 / Math.max(20, dms - pingMs / 2));
      const upMbps = Math.min(50, (body.byteLength * 8) / 1000 / Math.max(50, ums - pingMs / 2));
      const mode = recommend(upMbps, pingMs);
      setRes({ downMbps, upMbps, pingMs, mode });
    } catch {
      setErr("Couldn't test your connection. You can still go live — Auto will adapt.");
    }
    setBusy(false);
  };
  const label = res ? MODES.find((m) => m.id === res.mode)?.label : "";
  return (
    <View testID="connection-test" style={s.card}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <Icon name="speedometer-outline" size={18} color={colors.onSurface} />
        <Text style={s.title}>Connection test</Text>
      </View>
      {res ? (
        <View testID="connection-test-result" style={{ gap: 4 }}>
          <Text style={s.sub}>Upload {res.upMbps.toFixed(1)} Mbps · Download {res.downMbps.toFixed(1)} Mbps · Ping {res.pingMs} ms</Text>
          <Text style={s.rec}>Recommended: {label}{used ? " (selected)" : ""}</Text>
          {!used && (
            <Pressable testID="connection-test-use" onPress={use} style={s.btn}><Text style={s.btnText}>Use {label}</Text></Pressable>
          )}
          {res.mode === "audio" && <Text style={s.sub}>Your connection is weak — you can still go live with your voice, and switch modes in Settings.</Text>}
        </View>
      ) : (
        <Text style={s.sub}>{err || "Check your upload speed and get the best quality your connection can keep steady."}</Text>
      )}
      <Pressable testID="connection-test-button" onPress={run} disabled={busy} style={s.btn}>
        {busy ? <ActivityIndicator color={colors.onSurface} /> : <Text style={s.btnText}>{res ? "Test again" : "Test my connection"}</Text>}
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.md, gap: spacing.sm },
  title: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 13, color: c.onSurfaceSecondary },
  rec: { fontFamily: font, fontSize: 14, fontWeight: "700", color: c.onSurface },
  btn: { minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
}));
