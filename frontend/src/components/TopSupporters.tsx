import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { FamilyBadge, type FamilyBadgeData } from "@/src/components/FamilyEmblem";
import { StyledName } from "@/src/components/NameText";
import { Avatar } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

const MEDALS = ["🥇", "🥈", "🥉"];

// This week's biggest gifters to a streamer.
export function TopSupporters({ uid, name }: { uid: string; name: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const q = useQuery({ queryKey: ["top-supporters", uid], queryFn: () => api<{ user: User; coins: number; fb?: FamilyBadgeData | null }[]>(`/users/${uid}/top-supporters`) });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  return (
    <View testID="top-supporters-board" style={s.box}>
      <View style={[s.head, { backgroundColor: colors.accent2 }]}>
        <Text style={s.title}>{name.split(" ")[0].toUpperCase()}'S FAMILY LEADERBOARD · THIS WEEK</Text>
      </View>
      {rows.map((r, i) => (
        <Pressable key={r.user.user_id} testID={`top-supporter-${i + 1}`} style={s.row} onPress={() => router.push(`/user/${r.user.user_id}` as any)}>
          <Text style={s.rank}>{MEDALS[i] ?? `#${i + 1}`}</Text>
          <Avatar uri={r.user.avatar} name={r.user.name} size={32} />
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 4 }}>
            <StyledName st={r.user.style} numberOfLines={1} style={[s.name, { flexShrink: 1 }]}>{r.user.name}</StyledName>
            <FamilyBadge testID={`top-supporter-family-${i + 1}`} fb={r.fb} size={16} />
          </View>
          <Text style={s.coins}>🪙 {r.coins.toLocaleString("en-US")}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface, marginTop: spacing.md },
  head: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  title: { fontFamily: mono, fontWeight: "900", fontSize: 12, color: c.onAccent, letterSpacing: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.md },
  rank: { width: 28, fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface },
  name: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  coins: { fontFamily: mono, fontWeight: "900", fontSize: 12, color: c.onSurface },
}));
