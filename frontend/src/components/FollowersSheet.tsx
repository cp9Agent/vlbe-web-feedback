import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { font, radius, spacing, useTheme } from "@/src/theme";

type F = User & { live: boolean; watching: boolean; alerted: boolean };
type Resp = { followers: F[]; alert_all_at: string | null };

// Streamer: call a follower or send them a join alert without leaving the live. People who are live themselves can't be reached.
export function FollowersSheet({ sid, visible, onClose }: { sid: string; visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["stream-followers", sid], queryFn: () => api<Resp>(`/streams/${sid}/followers`), enabled: visible, refetchInterval: visible ? 10000 : false });
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, path: string, body: object, done: (r: any) => string) => {
    setBusy(key);
    try {
      const r = await api<any>(path, { method: "POST", body });
      toast(done(r));
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(null);
  };
  const waitAll = q.data?.alert_all_at ? Math.max(1, Math.ceil((new Date(q.data.alert_all_at).getTime() - Date.now()) / 60000)) : 0;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[s.dim, { backgroundColor: colors.scrim }]} onPress={onClose} />
      <View testID="followers-sheet" style={[s.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={[s.title, { color: colors.onSurface }]}>Call or alert followers</Text>
        <Pressable testID="alert-all-followers" disabled={!!waitAll || busy === "all"} style={[s.allBtn, { backgroundColor: colors.live }, !!waitAll && { opacity: 0.5 }]}
          onPress={() => run("all", `/streams/${sid}/join-alert`, {}, (r) => `Join alert sent to ${r.sent} follower${r.sent === 1 ? "" : "s"}${r.skipped_live ? ` · ${r.skipped_live} live now, skipped` : ""}`)}>
          {busy === "all" ? <ActivityIndicator color={colors.onLive} /> : <Icon name="megaphone" size={18} color={colors.onLive} />}
          <Text style={[s.allText, { color: colors.onLive }]}>{waitAll ? `Alert all followers again in ${waitAll} min` : "Alert all followers"}</Text>
        </Pressable>
        {q.isLoading ? <ActivityIndicator color={colors.onSurface} /> : (
          <FlatList data={q.data?.followers ?? []} keyExtractor={(f) => f.user_id} style={{ maxHeight: 420 }}
            ListEmptyComponent={<Text style={[s.empty, { color: colors.onSurfaceSecondary }]}>{q.error ? (q.error as Error).message : "No followers yet."}</Text>}
            renderItem={({ item }) => (
              <View testID={`follower-row-${item.user_id}`} style={s.row}>
                <Avatar uri={item.avatar} name={item.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={[s.name, { color: colors.onSurface }]}>{item.name}</Text>
                  <Text numberOfLines={1} style={[s.sub, { color: colors.onSurfaceSecondary }]}>@{item.username}{item.live ? " · live now" : item.watching ? " · watching" : item.alerted ? " · alerted" : ""}</Text>
                </View>
                {!item.live && (
                  <>
                    <Pressable testID={`follower-alert-${item.user_id}`} disabled={item.alerted || busy === `a${item.user_id}`} hitSlop={6} style={[s.btn, { backgroundColor: colors.brandPrimary }, item.alerted && { opacity: 0.4 }]}
                      onPress={() => run(`a${item.user_id}`, `/streams/${sid}/join-alert`, { user_id: item.user_id }, () => `Join alert sent to ${item.name}`)}>
                      <Icon name="notifications" size={18} color={colors.onBrandPrimary} />
                    </Pressable>
                    <Pressable testID={`follower-call-${item.user_id}`} disabled={busy === `c${item.user_id}`} hitSlop={6} style={[s.btn, { backgroundColor: colors.success }]}
                      onPress={() => run(`c${item.user_id}`, `/streams/${sid}/call`, { user_id: item.user_id }, () => `Ringing ${item.name}… your live keeps going`)}>
                      <Icon name="call" size={18} color={colors.onSuccess} />
                    </Pressable>
                  </>
                )}
                {item.live && <View style={[s.btn, { backgroundColor: colors.live, width: 56 }]}><Text style={[s.liveTag, { color: colors.onLive }]}>LIVE</Text></View>}
              </View>
            )} />
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1 },
  sheet: { borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18 },
  allBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, minHeight: 48, borderRadius: radius.pill },
  allText: { fontFamily: font, fontWeight: "800", fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  name: { fontFamily: font, fontWeight: "800", fontSize: 15 },
  sub: { fontFamily: font, fontSize: 12 },
  btn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  liveTag: { fontFamily: font, fontWeight: "900", fontSize: 12 },
  empty: { fontFamily: font, textAlign: "center", padding: spacing.lg },
});
