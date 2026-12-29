import { usePathname, useRouter } from "expo-router";
import { useEffect } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { flushPendingStreamEnds, getLive, setLive, useLive } from "@/src/liveSession";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

// Keeps a live running while the streamer or viewer browses the rest of the app,
// and shows a "back to live" pill on every other screen.
export function LiveDock() {
  const s = useStyles();
  const { colors } = useTheme();
  const { hosting, watching, onScreen } = useLive();
  const router = useRouter();
  const path = usePathname();
  const insets = useSafeAreaInsets();

  // Deliver any stream-end requests that failed while offline (app start + returning to the app).
  useEffect(() => {
    flushPendingStreamEnds();
    const sub = AppState.addEventListener("change", (st) => { if (st === "active") flushPendingStreamEnds(); });
    return () => sub.remove();
  }, []);

  // Host heartbeat lives here (not on the stream screen) so leaving the screen doesn't end the live.
  useEffect(() => {
    if (!hosting) return;
    const beat = () => api(`/streams/${hosting}/heartbeat${getLive().onScreen === hosting ? "" : "?away=true"}`, { method: "POST" })
      .catch((e: any) => { if (String(e?.message).includes("not found")) setLive({ hosting: null }); });
    beat();
    const t = setInterval(() => { if (AppState.currentState === "active") beat(); }, 5000);
    const sub = AppState.addEventListener("change", (st) => {
      if (st === "active") beat();
      else if (st === "background") api(`/streams/${hosting}/pause`, { method: "POST" }).catch(() => {});
    });
    let onUnload: (() => void) | undefined;
    if (Platform.OS === "web") { // closing the browser tab = fully closing the app
      onUnload = () => { fetch(`${BASE}/api/streams/${hosting}/end`, { method: "POST", headers: authHeader(), keepalive: true }); };
      window.addEventListener("pagehide", onUnload);
    }
    return () => { clearInterval(t); sub.remove(); if (onUnload) window.removeEventListener("pagehide", onUnload); };
  }, [hosting, onScreen]);

  // Viewer: watch for the live ending while they're on another screen.
  useEffect(() => {
    if (!watching) return;
    let onUnload: (() => void) | undefined;
    if (Platform.OS === "web") {
      onUnload = () => { fetch(`${BASE}/api/streams/${watching.id}/leave`, { method: "POST", headers: authHeader(), keepalive: true }); };
      window.addEventListener("pagehide", onUnload);
    }
    const t = setInterval(async () => {
      if (getLive().onScreen === watching.id) return;
      const st = await api<{ is_live: boolean }>(`/streams/${watching.id}`).catch(() => null);
      if (!st || !st.is_live) setLive({ watching: null });
    }, 15000);
    return () => { clearInterval(t); if (onUnload) window.removeEventListener("pagehide", onUnload); };
  }, [watching]);

  const target = hosting ?? watching?.id;
  if (!target || onScreen === target || path.startsWith("/stream/") || path.startsWith("/call/")) return null;
  const leave = () => {
    if (!watching) return;
    api(`/streams/${watching.id}/leave`, { method: "POST" }).catch(() => {});
    setLive({ watching: null });
  };
  return (
    <View pointerEvents="box-none" style={[s.wrap, { bottom: insets.bottom + 72 }]}>
      <View style={s.pill}>
        <Pressable testID="live-dock-return" style={s.main} onPress={() => router.push(`/stream/${target}` as any)}>
          <View style={s.dot} />
          <Text numberOfLines={1} style={s.text}>{hosting ? "You're live · tap to go back" : `Watching ${watching!.host} · tap to go back`}</Text>
        </Pressable>
        {!hosting && (
          <Pressable testID="live-dock-leave" hitSlop={8} style={s.x} onPress={leave}><Icon name="close" size={18} color={colors.onLive} /></Pressable>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { position: "absolute", left: spacing.lg, right: spacing.lg, alignItems: "center" },
  pill: { flexDirection: "row", alignItems: "center", backgroundColor: c.live, borderRadius: 24, minHeight: 48, paddingLeft: spacing.lg, paddingRight: spacing.xs, maxWidth: 420, width: "100%",
    shadowColor: c.scrim, shadowOpacity: 0.25, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 6 },
  main: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.onLive },
  text: { flex: 1, color: c.onLive, fontFamily: font, fontWeight: "800", fontSize: 14 },
  x: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
}));
