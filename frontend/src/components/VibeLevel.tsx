import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, Text, View } from "react-native";

import { api } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type XP = {
  xp: number; level: number; rank: string; level_start: number; next_level_at: number | null; progress: number; week_xp: number;
  badges: { level: number; name: string }[];
  challenges: { id: string; title: string; progress: number; goal: number; done: boolean; reward: number }[];
  today: { action: string; done: number; cap: number; xp: number }[];
};

export const useXP = () => useQuery({ queryKey: ["my-xp"], queryFn: () => api<XP>("/me/xp") });

// Profile card: your Vibe level, rank and progress; opens the Rewards screen.
export function VibeLevelCard() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const q = useXP();
  if (!q.data) return null;
  const x = q.data;
  return (
    <Pressable testID="vibe-level-card" onPress={() => router.push("/rewards" as any)} style={s.card}>
      <View style={[s.badge, { backgroundColor: colors.brandPrimary }]}><Text style={s.lvl}>{x.level}</Text></View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.title}>Vibe level {x.level} · {x.rank}</Text>
        <View style={s.track}><View style={[s.fill, { width: `${Math.round(x.progress * 100)}%`, backgroundColor: colors.brandPrimary }]} /></View>
        <Text style={s.sub}>{x.next_level_at ? `${x.xp.toLocaleString("en-US")} / ${x.next_level_at.toLocaleString("en-US")} XP` : `${x.xp.toLocaleString("en-US")} XP · max level`} · {x.challenges.filter((c) => c.done).length}/{x.challenges.length} weekly challenges</Text>
      </View>
      <Icon name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  card: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginHorizontal: spacing.lg, marginTop: spacing.md, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary, minHeight: 64 },
  badge: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  lvl: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onBrandPrimary },
  title: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  track: { height: 6, borderRadius: 3, backgroundColor: c.surfaceTertiary, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3 },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
}));
