import Slider from "@react-native-community/slider";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useMixer, setMixer } from "@/src/liveMixer";
import { font, radius, spacing } from "@/src/theme";

const WHITE = "#FFFFFF";
const GOLD = "#F5C24A";

// Independent volumes for the live you're in. Streamers set how loud gift & effect sounds play on their phone;
// viewers also set the streamer's voice and guests' voices separately.
export function MixerSheet({ visible, onClose, role }: { visible: boolean; onClose: () => void; role: "host" | "viewer" }) {
  const insets = useSafeAreaInsets();
  const m = useMixer();
  const rows: { key: "streamer" | "guests" | "effects"; label: string; hint: string }[] = [
    ...(role === "viewer" ? [{ key: "streamer" as const, label: "Streamer voice", hint: "The host's mic" }] : []),
    { key: "guests", label: "Guests", hint: role === "host" ? "Guest boxes in your live" : "People in guest boxes" },
    { key: "effects", label: "Gifts & sound effects", hint: "Capped so they never drown out voices" },
  ];
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={st.dim} onPress={onClose} />
      <View testID="live-mixer-sheet" style={[st.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={st.title}>Sound mixer</Text>
        {rows.map((r) => (
          <View key={r.key} style={{ gap: 2 }}>
            <View style={st.row}><Text style={st.label}>{r.label}</Text><Text style={st.val}>{Math.round(m[r.key] * 100)}%</Text></View>
            <Text style={st.hint}>{r.hint}</Text>
            <Slider testID={`mixer-${r.key}`} minimumValue={0} maximumValue={1} step={0.05} value={m[r.key]} onSlidingComplete={(v) => setMixer({ [r.key]: v })}
              minimumTrackTintColor={GOLD} maximumTrackTintColor="rgba(255,255,255,0.25)" thumbTintColor={GOLD} style={{ height: 44 }} />
          </View>
        ))}
        {m.fxLite && <Text testID="mixer-fx-lite" style={st.hint}>⚡ Effects are lighter right now to keep the video smooth on this device.</Text>}
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)" },
  sheet: { backgroundColor: "rgba(18,15,10,0.97)", borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: "rgba(245,194,74,0.5)", padding: spacing.lg, gap: spacing.md },
  title: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 18 },
  row: { flexDirection: "row", justifyContent: "space-between" },
  label: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 15 },
  val: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 14 },
  hint: { color: "rgba(255,255,255,0.6)", fontFamily: font, fontSize: 12 },
});
