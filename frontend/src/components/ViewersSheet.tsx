import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { GoldRibbon } from "@/src/components/GoldRibbon";
import { Avatar } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";

// Live overlay sheet: fixed dark colors so it reads the same over any video.
const WHITE = "#FFFFFF";
const SHEET = "#17151C";
const DIM = "rgba(0,0,0,0.5)";

type Viewer = User & { security: boolean; guest: boolean; diamonds?: number | null };

// Streamer taps the view count: who is watching right now. Tap someone to see their profile.
export function ViewersSheet({ sid, visible, onClose, onPick }: { sid: string; visible: boolean; onClose: () => void; onPick: (u: Viewer) => void }) {
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["viewers", sid], queryFn: () => api<{ viewers: Viewer[]; count: number }>(`/streams/${sid}/viewers`), enabled: visible, refetchInterval: visible ? 5000 : false });
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: DIM }} onPress={onClose} />
      <View testID="viewers-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>Watching now{q.data ? ` · ${q.data.count}` : ""}</Text>
        {q.isLoading ? <ActivityIndicator color={WHITE} /> : (
          <FlatList data={q.data?.viewers ?? []} keyExtractor={(v) => v.user_id} style={{ maxHeight: 420 }}
            ListEmptyComponent={<Text style={s.empty}>{q.error ? (q.error as Error).message : "No one is watching yet."}</Text>}
            renderItem={({ item }) => (
              <Pressable testID={`viewer-row-${item.user_id}`} style={s.row} onPress={() => onPick(item)}>
                <Avatar uri={item.avatar} name={item.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.name}>{item.name}</Text>
                  <Text numberOfLines={1} style={s.sub}>@{item.username}{item.guest ? " · in a guest box" : ""}{item.diamonds != null ? ` · 💎 ${item.diamonds.toLocaleString("en-US")}` : ""}</Text>
                </View>
                {item.security && <GoldRibbon testID={`viewer-security-${item.user_id}`} size={18} />}
              </Pressable>
            )} />
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  sheet: { backgroundColor: SHEET, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: WHITE },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56 },
  name: { fontFamily: font, fontWeight: "800", fontSize: 15, color: WHITE },
  sub: { fontFamily: font, fontSize: 12, color: "rgba(255,255,255,0.65)" },
  empty: { fontFamily: font, color: "rgba(255,255,255,0.7)", textAlign: "center", marginVertical: spacing.lg },
});
