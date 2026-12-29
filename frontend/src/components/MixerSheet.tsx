import Slider from "@react-native-community/slider";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GIFT_QUALITY, GiftQuality, setMixer, useMixer } from "@/src/liveMixer";

const QUALITY_LABEL: Record<GiftQuality, string> = { ultra: "Cinematic Ultra", high: "Cinematic High", balanced: "Balanced", performance: "Performance", lite: "Lite" };
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Independent volumes for the live you're in. Streamers set how loud gift & effect sounds play on their phone;
// viewers also set the streamer's voice and guests' voices separately.
export function MixerSheet({ visible, onClose, role }: { visible: boolean; onClose: () => void; role: "host" | "viewer" }) {
  const st = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const m = useMixer();
  const rows: { key: "streamer" | "guests" | "effects" | "screen"; label: string; hint: string }[] = [
    ...(role === "viewer" ? [{ key: "streamer" as const, label: "Streamer voice", hint: "The host's mic" }] : []),
    { key: "screen", label: "Device audio (ScreenCast)", hint: "Shared screen sound — ducks automatically while someone speaks" },
    { key: "guests", label: "Guests", hint: role === "host" ? "Guest boxes in your live" : "People in guest boxes" },
    { key: "effects", label: "Gifts & sound effects", hint: "Capped so they never drown out voices" },
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.dim} onPress={onClose} />
      <ScrollView testID="live-mixer-sheet" style={{ maxHeight: "80%" }} contentContainerStyle={[st.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={st.title}>Sound mixer</Text>
        {rows.map((r) => (
          <View key={r.key} style={{ gap: 2 }}>
            <View style={st.row}><Text style={st.label}>{r.label}</Text><Text style={st.val}>{Math.round(m[r.key] * 100)}%</Text></View>
            <Text style={st.hint}>{r.hint}</Text>
            <Slider testID={`mixer-${r.key}`} minimumValue={0} maximumValue={1} step={0.05} value={m[r.key]} onSlidingComplete={(v) => setMixer({ [r.key]: v })}
              minimumTrackTintColor={colors.accent4} maximumTrackTintColor={colors.borderStrong} thumbTintColor={colors.accent4} style={{ height: 44 }} />
          </View>
        ))}
        {role === "host" && (
          <Pressable testID="mixer-music-mode" onPress={() => setMixer({ music: !m.music })} style={[st.row, { minHeight: 44, alignItems: "center" }]}>
            <View style={{ flex: 1 }}>
              <Text style={st.label}>🎵 Music mode {m.music ? "on" : "off"}</Text>
              <Text style={st.hint}>For singing or instruments: keeps the full sound (less noise filtering) at higher quality. Use headphones to avoid echo.</Text>
            </View>
            <View style={[st.switch, m.music && { backgroundColor: colors.accent4 }]}><View style={[st.knob, m.music && { alignSelf: "flex-end" }]} /></View>
          </Pressable>
        )}
        {m.fxLite && <Text testID="mixer-fx-lite" style={st.hint}>⚡ Effects are lighter right now to keep the video smooth on this device.</Text>}
        <Text style={st.label}>Gift quality</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {GIFT_QUALITY.map((q) => (
            <Pressable key={q} testID={`gift-quality-${q}`} onPress={() => setMixer({ giftQuality: q })} style={[st.chip, m.giftQuality === q && { backgroundColor: colors.accent4, borderColor: colors.accent4 }]}>
              <Text style={[st.chipText, m.giftQuality === q && { color: colors.onGold }]}>{QUALITY_LABEL[q]}</Text>
            </Pressable>
          ))}
        </View>
        {([["giftsVisible", "Show full-screen gift effects"], ["haptics", "Vibrate with big gifts"]] as const).map(([k, label]) => (
          <Pressable key={k} testID={`mixer-${k}`} onPress={() => setMixer({ [k]: !m[k] })} style={[st.row, { minHeight: 44, alignItems: "center" }]}>
            <Text style={[st.label, { flex: 1 }]}>{label}</Text>
            <View style={[st.switch, m[k] && { backgroundColor: colors.accent4 }]}><View style={[st.knob, m[k] && { alignSelf: "flex-end" }]} /></View>
          </Pressable>
        ))}
      </ScrollView>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  dim: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  title: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 18 },
  row: { flexDirection: "row", justifyContent: "space-between" },
  label: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 15 },
  val: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 14 },
  hint: { color: c.muted, fontFamily: font, fontSize: 12 },
  chip: { minHeight: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: c.borderStrong, justifyContent: "center" },
  chipText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 12 },
  switch: { width: 46, height: 28, borderRadius: 14, backgroundColor: c.borderStrong, padding: 3, justifyContent: "center" },
  knob: { width: 22, height: 22, borderRadius: 11, backgroundColor: c.onSurface },
}));
