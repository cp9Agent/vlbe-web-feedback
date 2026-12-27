import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { LUX } from "@/src/liveUI";
import { font, radius, spacing } from "@/src/theme";

// "Name Your Vibe": required stream title pop-up before going live, also used to edit the title mid-live.
export function VibeTitleModal({ visible, initialTitle, initialCategory, categories, mode = "start", busy, onCancel, onSubmit }: {
  visible: boolean; initialTitle: string; initialCategory?: string; categories?: string[]; mode?: "start" | "edit"; busy?: boolean;
  onCancel: () => void; onSubmit: (title: string, category?: string) => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [cat, setCat] = useState(initialCategory ?? categories?.[0] ?? "");
  useEffect(() => {
    if (visible) { setTitle(initialTitle.slice(0, 100)); setCat(initialCategory ?? categories?.[0] ?? ""); }
  }, [visible, initialTitle, initialCategory, categories]);
  const clean = title.trim().replace(/\s+/g, " ");
  const valid = clean.length >= 1 && clean.length <= 100;
  const start = () => { if (valid && !busy) onSubmit(clean, cat || undefined); };
  const startLabel = mode === "start" ? "Start Live" : "Save Title";
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} supportedOrientations={["portrait", "landscape"]}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={st.dim}>
        <View testID="vibe-title-modal" accessibilityViewIsModal style={st.card}>
          <View style={st.head}>
            <View style={st.iconWrap}><Icon name="sparkles" size={20} color={LUX.gold} /></View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={st.title}>Name Your Vibe</Text>
              <Text style={st.sub}>Give viewers a reason to join your live.</Text>
            </View>
            <Pressable testID="vibe-title-close" accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={10} onPress={onCancel} style={st.close}>
              <Icon name="close" size={20} color={LUX.pearl} />
            </Pressable>
          </View>
          <View style={st.inputWrap}>
            <TextInput testID="vibe-title-input" value={title} onChangeText={(t) => setTitle(t.slice(0, 100))} placeholder="e.g. Late night vibes & good music"
              placeholderTextColor={LUX.muted} style={st.input} maxLength={100} autoFocus returnKeyType="done" onSubmitEditing={start}
              accessibilityLabel="Stream title" />
            <Text testID="vibe-title-count" style={[st.count, title.length >= 100 && { color: LUX.live }]}>{title.length}/100</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.cats} keyboardShouldPersistTaps="handled">
            <Text style={st.catsLabel}>Category</Text>
            {(categories ?? [cat]).filter(Boolean).map((c) => {
              const on = cat === c;
              return (
                <Pressable key={c} testID={`vibe-title-cat-${c}`} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setCat(c)}
                  style={[st.chip, on && st.chipOn]}>
                  <Text style={[st.chipText, on && { color: LUX.gold }]}>{c}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <View style={st.actions}>
            <Pressable testID="vibe-title-cancel" accessibilityRole="button" disabled={!!busy} onPress={onCancel}
              style={({ pressed }) => [st.cancel, pressed && { opacity: 0.7 }]}>
              <Text style={st.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable testID="vibe-title-start" accessibilityRole="button" disabled={!valid || !!busy} onPress={start}
              style={({ pressed }) => [st.go, (!valid || busy) && { opacity: 0.45 }, pressed && { opacity: 0.8 }]}>
              <Text style={st.goText}>{busy ? "Starting…" : startLabel}</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.62)", justifyContent: "center", padding: spacing.lg },
  card: { alignSelf: "center", width: "100%", maxWidth: 420, borderRadius: 26, padding: spacing.lg, gap: spacing.md,
    backgroundColor: "rgba(12,11,9,0.94)", borderWidth: 1, borderColor: "rgba(212,175,55,0.55)",
    shadowColor: "#000000", shadowOpacity: 0.45, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  iconWrap: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(212,175,55,0.16)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.5)" },
  title: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 20, letterSpacing: 0.2 },
  sub: { color: LUX.muted, fontFamily: font, fontSize: 13, marginTop: 1 },
  close: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  inputWrap: { borderRadius: 18, borderWidth: 1, borderColor: "rgba(212,175,55,0.4)", backgroundColor: "rgba(245,245,245,0.07)", paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: 6 },
  input: { color: LUX.pearl, fontFamily: font, fontSize: 16, minHeight: 46, paddingVertical: 6 },
  count: { alignSelf: "flex-end", color: LUX.muted, fontFamily: font, fontSize: 11 },
  cats: { alignItems: "center", gap: 8, paddingRight: spacing.md },
  catsLabel: { color: LUX.muted, fontFamily: font, fontSize: 12, fontWeight: "700", marginRight: 2 },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 18, justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,245,245,0.2)", backgroundColor: "rgba(245,245,245,0.06)" },
  chipOn: { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.2)" },
  chipText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13 },
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: 2 },
  cancel: { flex: 1, minHeight: 48, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,245,245,0.22)" },
  cancelText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 15 },
  go: { flex: 1.4, minHeight: 48, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: LUX.gold, borderWidth: 1, borderColor: "rgba(255,240,190,0.65)" },
  goText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 15 },
});
