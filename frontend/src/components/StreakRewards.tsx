import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";

import { api } from "@/src/api";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type Rewards = { streak: number; milestones: { weeks: number; coins: number; earned: boolean }[] };

// Own profile: bonus coins for on-schedule streak milestones.
export function StreakRewards() {
  const s = useStyles();
  const q = useQuery({ queryKey: ["streak-rewards"], queryFn: () => api<Rewards>("/me/streak-rewards") });
  if (!q.data) return null;
  const next = q.data.milestones.find((m) => !m.earned);
  return (
    <View testID="streak-rewards" style={s.box}>
      <Text style={s.title}>🔥 Streak rewards · {q.data.streak} week{q.data.streak === 1 ? "" : "s"} in a row</Text>
      <Text style={s.sub}>{next ? `Go live on schedule ${next.weeks - q.data.streak > 0 ? `${next.weeks - q.data.streak} more week${next.weeks - q.data.streak === 1 ? "" : "s"}` : "this week"} to earn ${next.coins} bonus coins` : "You've earned every streak reward!"}</Text>
      <View style={s.row}>
        {q.data.milestones.map((m) => (
          <View key={m.weeks} testID={`streak-milestone-${m.weeks}`} style={[s.pill, m.earned && s.pillOn]}>
            <Text style={[s.pillTop, m.earned && s.on]}>{m.weeks} wks</Text>
            <Text style={[s.pillSub, m.earned && s.on]}>{m.earned ? "✓ " : ""}🪙 {m.coins}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  title: { fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pill: { paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, alignItems: "center" },
  pillOn: { backgroundColor: c.onSurface },
  pillTop: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
  pillSub: { fontFamily: font, fontSize: 11, color: c.onSurface },
  on: { color: c.surface },
}));
