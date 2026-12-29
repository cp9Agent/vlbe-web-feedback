import { useQuery } from "@tanstack/react-query";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { GoldRibbon } from "@/src/components/GoldRibbon";
import { Avatar } from "@/src/components/ui";
import { font, radius, spacing, useTheme } from "@/src/theme";

type Viewer = User & { security: boolean; guest: boolean; diamonds?: number | null };

// Streamer taps the view count: who is watching right now. Tap someone to see their profile.
export function ViewersSheet({ sid, visible, onClose, onPick }: { sid: string; visible: boolean; onClose: () => void; onPick: (u: Viewer) => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["viewers", sid], queryFn: () => api<{ viewers: Viewer[]; count: number }>(`/streams/${sid}/viewers`), enabled: visible, refetchInterval: visible ? 5000 : false });
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: colors.scrim }} onPress={onClose} />
      <View testID="viewers-sheet" style={[s.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={[s.title, { color: colors.onSurface }]}>Watching now{q.data ? ` · ${q.data.count}` : ""}</Text>
        {q.isLoading ? <ActivityIndicator color={colors.onSurface} /> : (
          <FlatList data={q.data?.viewers ?? []} keyExtractor={(v) => v.user_id} style={{ maxHeight: 420 }}
            ListEmptyComponent={<Text style={[s.empty, { color: colors.onSurfaceSecondary }]}>{q.error ? (q.error as Error).message : "No one is watching yet."}</Text>}
            renderItem={({ item }) => (
              <Pressable testID={`viewer-row-${item.user_id}`} style={s.row} onPress={() => onPick(item)}>
                <Avatar uri={item.avatar} name={item.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={[s.name, { color: colors.onSurface }]}>{item.name}</Text>
                  <Text numberOfLines={1} style={[s.sub, { color: colors.onSurfaceSecondary }]}>@{item.username}{item.guest ? " · in a guest box" : ""}{item.diamonds != null ? ` · 💎 ${item.diamonds.toLocaleString("en-US")}` : ""}</Text>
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
  sheet: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56 },
  name: { fontFamily: font, fontWeight: "800", fontSize: 15 },
  sub: { fontFamily: font, fontSize: 12 },
  empty: { fontFamily: font, textAlign: "center", marginVertical: spacing.lg },
});
