import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";

// Live overlay sheet: fixed dark colours so it reads the same over any video.
const WHITE = "#FFFFFF";
const SHEET = "#17151C";
const DIM = "rgba(0,0,0,0.5)";
const GREEN = "#22C55E";
const RED = "#EF4444";
const GOLD = "#F5B301";

type F = User & { live: boolean; watching: boolean; alerted: boolean };
type Resp = { followers: F[]; alert_all_at: string | null };

// Streamer: call a follower or send them a join alert without leaving the live. People who are live themselves can't be reached.
export function FollowersSheet({ sid, visible, onClose }: { sid: string; visible: boolean; onClose: () => void }) {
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
      <Pressable style={s.dim} onPress={onClose} />
      <View testID="followers-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>Call or alert followers</Text>
        <Pressable testID="alert-all-followers" disabled={!!waitAll || busy === "all"} style={[s.allBtn, !!waitAll && { opacity: 0.5 }]}
          onPress={() => run("all", `/streams/${sid}/join-alert`, {}, (r) => `Join alert sent to ${r.sent} follower${r.sent === 1 ? "" : "s"}${r.skipped_live ? ` · ${r.skipped_live} live now, skipped` : ""}`)}>
          {busy === "all" ? <ActivityIndicator color={WHITE} /> : <Icon name="megaphone" size={18} color={WHITE} />}
          <Text style={s.allText}>{waitAll ? `Alert all followers again in ${waitAll} min` : "Alert all followers"}</Text>
        </Pressable>
        {q.isLoading ? <ActivityIndicator color={WHITE} /> : (
          <FlatList data={q.data?.followers ?? []} keyExtractor={(f) => f.user_id} style={{ maxHeight: 420 }}
            ListEmptyComponent={<Text style={s.empty}>{q.error ? (q.error as Error).message : "No followers yet."}</Text>}
            renderItem={({ item }) => (
              <View testID={`follower-row-${item.user_id}`} style={s.row}>
                <Avatar uri={item.avatar} name={item.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.name}>{item.name}</Text>
                  <Text numberOfLines={1} style={s.sub}>@{item.username}{item.live ? " · live now" : item.watching ? " · watching" : item.alerted ? " · alerted" : ""}</Text>
                </View>
                {!item.live && (
                  <>
                    <Pressable testID={`follower-alert-${item.user_id}`} disabled={item.alerted || busy === `a${item.user_id}`} hitSlop={6} style={[s.btn, { backgroundColor: GOLD }, item.alerted && { opacity: 0.4 }]}
                      onPress={() => run(`a${item.user_id}`, `/streams/${sid}/join-alert`, { user_id: item.user_id }, () => `Join alert sent to ${item.name}`)}>
                      <Icon name="notifications" size={18} color="#000000" />
                    </Pressable>
                    <Pressable testID={`follower-call-${item.user_id}`} disabled={busy === `c${item.user_id}`} hitSlop={6} style={[s.btn, { backgroundColor: GREEN }]}
                      onPress={() => run(`c${item.user_id}`, `/streams/${sid}/call`, { user_id: item.user_id }, () => `Ringing ${item.name}… your live keeps going`)}>
                      <Icon name="call" size={18} color={WHITE} />
                    </Pressable>
                  </>
                )}
                {item.live && <View style={[s.btn, { backgroundColor: RED, width: 56 }]}><Text style={s.liveTag}>LIVE</Text></View>}
              </View>
            )} />
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: DIM },
  sheet: { backgroundColor: SHEET, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  title: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 18 },
  allBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, minHeight: 48, borderRadius: radius.pill, backgroundColor: RED },
  allText: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  name: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 15 },
  sub: { color: "rgba(255,255,255,0.6)", fontFamily: font, fontSize: 12 },
  btn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  liveTag: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 12 },
  empty: { color: "rgba(255,255,255,0.6)", fontFamily: font, textAlign: "center", padding: spacing.lg },
});
