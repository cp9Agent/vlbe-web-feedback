import { useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { toast } from "@/src/components/ui";
import { font, makeStyles, radius, SEASONAL, seasonActive, spacing } from "@/src/theme";

// In a live: gift the streamer a seasonal colour scheme (free). They keep it unlocked all year.
export function SchemeGiftSheet({ visible, onClose, streamId, hostName }: { visible: boolean; onClose: () => void; streamId: string; hostName: string }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState<string | null>(null);
  const open = SEASONAL.filter((p) => seasonActive(p));
  const gift = async (id: string) => {
    setBusy(id);
    try {
      const r = await api<{ label: string }>(`/streams/${streamId}/scheme-gift`, { method: "POST", body: { scheme_id: id } });
      toast(`You gifted ${hostName} the ${r.label} scheme 🎨`);
      onClose();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(null);
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View testID="scheme-gift-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>🎨 Gift a seasonal scheme</Text>
        <Text style={s.hint}>Free to send · {hostName} keeps it unlocked all year</Text>
        {open.length ? open.map((p) => (
          <Pressable key={p.id} testID={`scheme-gift-${p.id}`} disabled={!!busy} onPress={() => gift(p.id)} style={[s.row, busy === p.id && { opacity: 0.5 }]}>
            <View style={{ flexDirection: "row", gap: 4 }}>
              {[p.colors.accent1, p.colors.accent2, p.colors.accent3, p.colors.accent4, p.colors.accent5].map((c, i) => <View key={i} style={[s.dot, { backgroundColor: c }]} />)}
            </View>
            <Text style={[s.label, { flex: 1 }]}>{p.label}</Text>
            <Text style={s.send}>{busy === p.id ? "Sending…" : "Gift"}</Text>
          </Pressable>
        )) : <Text testID="scheme-gift-none" style={s.hint}>No seasonal schemes are open right now. Check back next season!</Text>}
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, padding: spacing.lg, gap: spacing.sm, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 13, color: c.muted },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: c.onSurface },
  label: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  send: { fontFamily: font, fontWeight: "900", fontSize: 14, color: c.onSurface },
}));
