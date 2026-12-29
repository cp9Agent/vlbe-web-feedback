import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, LinearTransition } from "react-native-reanimated";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Icon, toast } from "@/src/components/ui";
import { glassHaptic, LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { AWAY_EXPIRY, PRESENCE, presenceOf, PRIVACY } from "@/src/presence";
import { font, spacing, useTheme } from "@/src/theme";

// Keeps you "online" while the app is open and syncs your status/away message from other devices.
export function usePresenceHeartbeat() {
  const { user, refresh } = useAuth();
  useEffect(() => {
    if (!user?.user_id) return;
    let alive = AppState.currentState === "active";
    const beat = async () => {
      if (!alive) return;
      try {
        const r = await api<{ status_choice?: string; away_message: string; presence_privacy?: string }>("/me/heartbeat", { method: "POST" });
        if (r.status_choice !== user.status_choice || r.away_message !== user.away_message || r.presence_privacy !== user.presence_privacy) refresh();
      } catch {}
    };
    const i = setInterval(beat, 45000);
    const sub = AppState.addEventListener("change", (s) => { alive = s === "active"; if (alive) beat(); });
    return () => { clearInterval(i); sub.remove(); };
  }, [user?.user_id, user?.status_choice, user?.away_message, user?.presence_privacy, refresh]);
}

function useSave() {
  const { refresh } = useAuth();
  const qc = useQueryClient();
  return async (body: Record<string, unknown>, msg: string) => {
    try {
      await api("/me", { method: "PATCH", body });
      await refresh();
      qc.invalidateQueries({ queryKey: ["user"] });
      qc.invalidateQueries({ queryKey: ["glimpse-feed"] });
      glassHaptic();
      toast(msg);
      return true;
    } catch (e: any) { toast(e.message); return false; }
  };
}

// Create / edit / delete your away message (150 characters, optional expiry).
export function AwayMessageSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const m = useMaterial();
  const { colors } = useTheme();
  const { user } = useAuth();
  const save = useSave();
  const [text, setText] = useState("");
  const [hours, setHours] = useState(0);
  useEffect(() => {
    if (!visible) return;
    setText(user?.away_message ?? "");
    const left = user?.away_until ? (new Date(user.away_until).getTime() - Date.now()) / 3600000 : 0;
    setHours(!user?.away_until ? 0 : left <= 1 ? 1 : left <= 8 ? 8 : 24);
  }, [visible, user?.away_message, user?.away_until]);
  return (
    <LiquidGlassBottomSheet testID="away-sheet" visible={visible} onClose={onClose} title="Away message">
      <TextInput testID="away-input" value={text} onChangeText={(v) => setText(v.slice(0, 150))} multiline maxLength={150} autoFocus placeholder="Currently chasing my dreams. ✨"
        placeholderTextColor={m.textMuted} style={[st.input, { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid }]} />
      <Text testID="away-count" style={[st.small, { color: m.textMuted, textAlign: "right" }]}>{text.length}/150</Text>
      <Text style={[st.label, { color: m.textMuted }]}>CLEAR AFTER</Text>
      <View style={st.wrap}>
        {AWAY_EXPIRY.map((e) => (
          <Pressable key={e.hours} testID={`away-expiry-${e.hours}`} accessibilityState={{ selected: hours === e.hours }} onPress={() => setHours(e.hours)}
            style={[st.chip, { borderColor: hours === e.hours ? m.accentInk : m.edge, backgroundColor: hours === e.hours ? m.fillSolid : "transparent" }]}>
            <Text style={[st.chipText, { color: hours === e.hours ? m.accentInk : m.text }]}>{e.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={st.row}>
        {!!user?.away_message && (
          <Pressable testID="away-delete" onPress={async () => { if (await save({ away_message: "" }, "Away message removed")) onClose(); }} style={[st.btn, { borderColor: colors.error, borderWidth: 1 }]}>
            <Text style={[st.btnText, { color: colors.error }]}>Delete</Text>
          </Pressable>
        )}
        <Pressable testID="away-save" onPress={async () => { if (!text.trim()) return toast("Write a message, or tap Delete"); if (await save({ away_message: text.trim(), away_hours: hours }, "Away message saved")) onClose(); }}
          style={[st.btn, { flex: 1, backgroundColor: m.accent }]}>
          <Text style={[st.btnText, { color: m.accentText }]}>Save</Text>
        </Pressable>
      </View>
    </LiquidGlassBottomSheet>
  );
}

// Pick your status and who can see it (and your away message).
export function StatusSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const m = useMaterial();
  const { user } = useAuth();
  const save = useSave();
  const cur = user?.status_choice ?? "online";
  const priv = user?.presence_privacy ?? "everyone";
  return (
    <LiquidGlassBottomSheet testID="status-sheet" visible={visible} onClose={onClose} title="Your status">
      {PRESENCE.map((p) => (
        <Animated.View key={p.id} layout={LinearTransition}>
          <Pressable testID={`status-${p.id}`} accessibilityRole="radio" accessibilityState={{ selected: cur === p.id }} onPress={() => save({ status: p.id }, `Status: ${p.label}`)}
            style={[st.status, { borderColor: cur === p.id ? p.color : m.edge, backgroundColor: cur === p.id ? m.fillSolid : "transparent" }]}>
            <View style={[st.dot, { backgroundColor: p.color, boxShadow: `0px 0px 8px ${p.color}` } as any]} />
            <View style={{ flex: 1 }}>
              <Text style={[st.chipText, { color: m.text }]}>{p.emoji} {p.label}</Text>
              <Text style={[st.small, { color: m.textMuted }]}>{p.hint}</Text>
            </View>
            {cur === p.id && <Animated.View entering={FadeIn}><Icon name="checkmark-circle" color={p.color} /></Animated.View>}
          </Pressable>
        </Animated.View>
      ))}
      <Text style={[st.small, { color: m.textMuted }]}>⚪ Offline shows automatically when you&apos;re disconnected.</Text>
      <Text style={[st.label, { color: m.textMuted }]}>WHO CAN SEE MY STATUS & AWAY MESSAGE</Text>
      <View style={st.wrap}>
        {PRIVACY.map((p) => (
          <Pressable key={p.id} testID={`presence-privacy-${p.id}`} accessibilityState={{ selected: priv === p.id }} onPress={() => save({ presence_privacy: p.id }, `Visible to: ${p.label}`)}
            style={[st.chip, { borderColor: priv === p.id ? m.accentInk : m.edge, backgroundColor: priv === p.id ? m.fillSolid : "transparent" }]}>
            <Text style={[st.chipText, { color: priv === p.id ? m.accentInk : m.text }]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>
    </LiquidGlassBottomSheet>
  );
}

// Small glass status pill (used on your profile; tap to change).
export function StatusPill({ status, onPress, testID }: { status?: string; onPress?: () => void; testID?: string }) {
  const m = useMaterial();
  const p = presenceOf(status);
  return (
    <Pressable testID={testID} disabled={!onPress} onPress={onPress} accessibilityLabel={`Status: ${p.label}${onPress ? ". Tap to change" : ""}`}
      style={[st.pill, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
      <View style={[st.dotSm, { backgroundColor: p.color, boxShadow: `0px 0px 6px ${p.color}` } as any]} />
      <Text style={[st.chipText, { color: m.text }]}>{p.label}</Text>
      {!!onPress && <Icon name="chevron-down" size={14} color={m.textMuted} />}
    </Pressable>
  );
}

const st = StyleSheet.create({
  input: { minHeight: 80, borderRadius: 18, padding: spacing.md, fontFamily: font, fontSize: 15, borderWidth: StyleSheet.hairlineWidth, textAlignVertical: "top" },
  small: { fontFamily: font, fontSize: 12 },
  label: { fontFamily: font, fontWeight: "800", fontSize: 11, letterSpacing: 1, marginTop: spacing.sm },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, justifyContent: "center" },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 14 },
  row: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  btn: { minHeight: 50, paddingHorizontal: spacing.lg, borderRadius: 25, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: font, fontWeight: "900", fontSize: 15 },
  status: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, borderRadius: 18, borderWidth: 1 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  dotSm: { width: 10, height: 10, borderRadius: 5 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth },
});
