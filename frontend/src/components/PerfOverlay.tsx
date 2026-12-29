import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { font, useTheme } from "@/src/theme";
import { getMode, snapshot, startMonitor, stopMonitor } from "@/src/perf/monitor";

// Floating admin-only performance overlay (Vibe Performance Lab). Off by default; turned on from the Lab.
let visible = false;
const subs = new Set<() => void>();
export const useOverlayOn = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => visible, () => visible);
export function setOverlay(on: boolean) { visible = on; AsyncStorage.setItem("perf_overlay", on ? "1" : "0").catch(() => {}); subs.forEach((f) => f()); }
AsyncStorage.getItem("perf_overlay").then((v) => { if (v === "1") setOverlay(true); }).catch(() => {});

export function PerfOverlay() {
  const { colors } = useTheme();
  const { user } = useAuth();
  const on = useOverlayOn() && user?.role === "admin";
  const insets = useSafeAreaInsets();
  const [s, setS] = useState<ReturnType<typeof snapshot> | null>(null);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    if (!on) return;
    startMonitor();
    const t = setInterval(() => setS(snapshot()), 1000);
    return () => { clearInterval(t); stopMonitor(); };
  }, [on]);
  if (!on || !s) return null;
  const fpsColor = s.fps.current >= 50 ? colors.success : s.fps.current >= 30 ? colors.warning : colors.live;
  const textStyle = [st.t, { color: colors.onSurface }];
  return (
    <Pressable testID="perf-overlay" accessibilityLabel="Performance overlay, tap to shrink, long-press to close" onPress={() => setSmall(!small)} onLongPress={() => setOverlay(false)}
      style={[st.box, { top: insets.top + 60, backgroundColor: colors.surfaceSecondary, borderColor: colors.borderStrong }]}>
      <Text style={[st.big, { color: fpsColor }]}>{s.fps.current} fps</Text>
      {!small && (
        <>
          <Text style={textStyle}>avg {s.fps.avg} · min {s.fps.min ?? "–"} · {s.fps.frame_ms ?? "–"} ms</Text>
          <Text style={textStyle}>dropped {s.fps.dropped_pct}% · freezes {s.stability.freezes}</Text>
          <Text style={textStyle}>CPU {s.cpu_pct != null ? `${s.cpu_pct}%` : "n/a"} · RAM {s.memory ? `${s.memory.used_mb} MB` : "n/a"} · heat {s.thermal ?? "n/a"}</Text>
          {!!s.battery && <Text style={textStyle}>battery {s.battery.pct}%{s.battery.drain_pct_per_hr != null ? ` · ${s.battery.drain_pct_per_hr}%/h` : ""}</Text>}
          <Text style={[st.t, { color: colors.muted }]}>long-press to close</Text>
          {s.struggling && <Text style={[st.t, { color: colors.warning }]}>easing off quality</Text>}
          {!!s.camera && <Text style={textStyle}>camera {s.camera.fps}fps {s.camera.ms}ms L{s.camera.level}</Text>}
          {!!s.live && <Text style={textStyle}>live {s.live.quality ?? "?"}{s.live.bitrateKbps ? ` · ${s.live.bitrateKbps} kbps` : ""}{s.live.rttMs ? ` · ${s.live.rttMs} ms` : ""}</Text>}
          <Text style={textStyle}>mode {getMode()}</Text>
        </>
      )}
    </Pressable>
  );
}

const st = StyleSheet.create({
  box: { position: "absolute", left: 8, zIndex: 9999, padding: 8, borderRadius: 12, borderWidth: 1, minWidth: 48, minHeight: 44 },
  big: { fontFamily: font, fontWeight: "900", fontSize: 14 },
  t: { fontFamily: font, fontSize: 10 },
});
