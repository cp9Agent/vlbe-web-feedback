import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { Avatar, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type Suggestion = User & { mutual_count: number; via: string[] };

// Friends of friends: people followed by the people you follow (including friends found from contacts).
export function Suggestions() {
  const s = useStyles();
  const router = useRouter();
  const q = useQuery({ queryKey: ["suggestions"], queryFn: () => api<Suggestion[]>("/me/suggestions") });
  const [done, setDone] = useState<Set<string>>(new Set());
  const rows = (q.data ?? []).filter((u) => !done.has(u.user_id));
  if (!rows.length) return null;
  const follow = async (u: Suggestion) => {
    try {
      await api(`/users/${u.user_id}/follow`, { method: "POST" });
      setDone((d) => new Set(d).add(u.user_id));
      toast(`Following ${u.name}`);
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <View testID="suggestions" style={{ gap: spacing.sm }}>
      <Text style={s.title}>Friends of friends</Text>
      <FlatList horizontal data={rows} keyExtractor={(u) => u.user_id} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}
        renderItem={({ item }) => (
          <Pressable testID={`suggestion-${item.user_id}`} style={s.card} onPress={() => router.push(`/user/${item.user_id}` as any)}>
            <Avatar uri={item.avatar} name={item.name} size={52} />
            <Text numberOfLines={1} style={s.name}>{item.name}</Text>
            <Text numberOfLines={2} style={s.sub}>Followed by @{item.via[0]}{item.mutual_count > 1 ? ` + ${item.mutual_count - 1} more` : ""}</Text>
            <Pressable testID={`suggestion-follow-${item.user_id}`} style={s.btn} onPress={() => follow(item)}>
              <Text style={s.btnText}>Follow</Text>
            </Pressable>
          </Pressable>
        )} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  title: { fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface },
  card: { width: 136, alignItems: "center", gap: 4, padding: spacing.sm, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  name: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 11, color: c.muted, textAlign: "center", minHeight: 28 },
  btn: { alignSelf: "stretch", minHeight: 44, borderRadius: radius.pill, backgroundColor: c.accent1, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: font, fontWeight: "800", color: c.onAccent },
}));
