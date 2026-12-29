import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Empty, Header, IconButton, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

type Row = User & { is_following: boolean; is_me: boolean };
const TABS = ["followers", "following"] as const;

export default function Follows() {
  const { id, tab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [kind, setKind] = useState<(typeof TABS)[number]>(tab === "following" ? "following" : "followers");
  const list = useQuery({ queryKey: ["follows", id, kind], queryFn: () => api<Row[]>(`/users/${id}/follows?kind=${kind}`) });

  const toggle = async (u: Row) => {
    try {
      const r = await api<{ is_following: boolean }>(`/users/${u.user_id}/follow`, { method: "POST" });
      qc.setQueryData<Row[]>(["follows", id, kind], (o) => o?.map((x) => (x.user_id === u.user_id ? { ...x, is_following: r.is_following } : x)));
      qc.invalidateQueries({ queryKey: ["user"] });
    } catch (e: any) {
      toast(e.message);
    }
  };

  return (
    <View style={s.root}>
      <Header title={kind === "followers" ? "Followers" : "Following"} left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <View style={s.tabs}>
        {TABS.map((t) => (
          <Pressable key={t} testID={`follows-tab-${t}`} onPress={() => setKind(t)} style={[s.tab, kind === t && s.tabOn]}>
            <Text style={[s.tabText, kind === t && { color: colors.onBrandPrimary }]}>{t.toUpperCase()}</Text>
          </Pressable>
        ))}
      </View>
      {list.isLoading ? <Loading /> : (
        <FlatList
          testID="follows-list"
          data={list.data ?? []}
          keyExtractor={(u) => u.user_id}
          contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xl }}
          ListEmptyComponent={<Empty icon="people-outline" title={kind === "followers" ? "No followers yet" : "Not following anyone yet"} />}
          renderItem={({ item }) => (
            <Pressable testID={`follows-row-${item.user_id}`} style={s.row} onPress={() => router.push(`/user/${item.user_id}` as any)}>
              <Avatar uri={item.avatar} name={item.name} size={44} online={item.online} status={item.status} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={s.name}>{item.name}</Text>
                <Text numberOfLines={1} style={s.handle}>@{item.username}{item.online ? "  ■ ONLINE" : ""}</Text>
              </View>
              {!item.is_me && (
                <Pressable testID={`follows-toggle-${item.user_id}`} onPress={() => toggle(item)} style={[s.btn, !item.is_following && s.btnOn]}>
                  <Text style={[s.btnText, !item.is_following && { color: colors.onBrandPrimary }]}>{item.is_following ? "FOLLOWING" : "FOLLOW"}</Text>
                </Pressable>
              )}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  tabs: { flexDirection: "row", marginHorizontal: spacing.lg, borderWidth: 1, borderColor: c.onSurface, marginBottom: spacing.sm },
  tab: { flex: 1, height: 44, alignItems: "center", justifyContent: "center" },
  tabOn: { backgroundColor: c.brandPrimary },
  tabText: { fontFamily: mono, fontWeight: "700", fontSize: 12, color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: 0.5, borderBottomColor: c.border },
  name: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  handle: { fontFamily: mono, fontSize: 11, color: c.muted, marginTop: 2 },
  btn: { height: 36, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: c.onSurface, justifyContent: "center" },
  btnOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  btnText: { fontFamily: mono, fontWeight: "700", fontSize: 11, color: c.onSurface },
}));
