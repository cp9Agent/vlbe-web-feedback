import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { FlatList, Pressable, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { Avatar } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type Leader = User & { streak: number; badge: boolean; is_live: boolean };

// Explore: streamers with the longest on-schedule streaks (weeks in a row going live at their planned time).
export function StreakLeaders() {
  const s = useStyles();
  const router = useRouter();
  const q = useQuery({ queryKey: ["streak-leaders"], queryFn: () => api<Leader[]>("/explore/streaks") });
  if (!q.data?.length) return null;
  return (
    <View testID="streak-leaders" style={{ gap: spacing.sm }}>
      <Text style={s.title}>🔥 Longest on-schedule streaks</Text>
      <FlatList horizontal data={q.data} keyExtractor={(u) => u.user_id} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}
        renderItem={({ item, index }) => (
          <Pressable testID={`streak-leader-${item.user_id}`} style={s.card} onPress={() => router.push(`/user/${item.user_id}` as any)}>
            <Text style={s.rank}>#{index + 1}</Text>
            <Avatar uri={item.avatar} name={item.name} size={48} />
            <Text numberOfLines={1} style={s.name}>{item.name}</Text>
            <Text style={s.streak}>{item.streak} wk{item.streak === 1 ? "" : "s"}{item.badge ? " 📅" : ""}</Text>
            {item.is_live && <Text style={s.live}>LIVE</Text>}
          </Pressable>
        )} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  title: { fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface },
  card: { width: 104, alignItems: "center", gap: 2, padding: spacing.sm, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  rank: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.muted, alignSelf: "flex-start" },
  name: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  streak: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
  live: { fontFamily: font, fontWeight: "900", fontSize: 10, color: c.error },
}));
