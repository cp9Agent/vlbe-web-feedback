import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Button, Empty, Header, IconButton, Loading, timeAgo, toast } from "@/src/components/ui";
import { font, makeStyles, spacing } from "@/src/theme";

type Req = { user: User; at: string };

// Private account: people waiting to follow you. Approve lets them see your posts, Glimpses and photos.
export default function FollowRequests() {
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["follow-requests"], queryFn: () => api<Req[]>("/me/follow-requests") });
  const [busy, setBusy] = useState<string | null>(null);
  const answer = async (uid: string, approve: boolean) => {
    setBusy(uid);
    try {
      await api(`/me/follow-requests/${uid}`, { method: "POST", body: { approve } });
      toast(approve ? "Approved: they can see your posts now" : "Request removed");
      await q.refetch();
      qc.invalidateQueries({ queryKey: ["user"] });
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  return (
    <View style={s.root}>
      <Header title="Follow requests" left={<IconButton testID="close-button" name="chevron-back" onPress={() => router.back()} />} />
      {q.isLoading ? <Loading /> : (
        <FlatList testID="follow-requests-list" data={q.data ?? []} keyExtractor={(r) => r.user.user_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
          ListEmptyComponent={<Empty icon="lock-closed-outline" title="No follow requests" subtitle="When your account is private, people who ask to follow you show up here." />}
          renderItem={({ item }) => (
            <View testID={`follow-request-${item.user.user_id}`} style={s.row}>
              <Pressable testID={`follow-request-user-${item.user.user_id}`} style={s.who} onPress={() => router.push(`/user/${item.user.user_id}` as any)}>
                <Avatar uri={item.user.avatar} name={item.user.name} size={44} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.name}>{item.user.name}</Text>
                  <Text numberOfLines={1} style={s.sub}>@{item.user.username} · {timeAgo(item.at)}</Text>
                </View>
              </Pressable>
              <Button testID={`follow-request-decline-${item.user.user_id}`} title="✕" variant="secondary" style={{ paddingHorizontal: spacing.md }} disabled={busy === item.user.user_id} onPress={() => answer(item.user.user_id, false)} />
              <Button testID={`follow-request-approve-${item.user.user_id}`} title="Approve" style={{ paddingHorizontal: spacing.md }} loading={busy === item.user.user_id} onPress={() => answer(item.user.user_id, true)} />
            </View>
          )} />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  who: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48 },
  name: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
}));
