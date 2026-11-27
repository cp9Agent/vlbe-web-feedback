import { ScrollView, Text, View } from "react-native";

import { font, makeStyles, radius, spacing } from "@/src/theme";

export type Trophy = { week: string; rank: number; active_members?: number; game_nights?: number };
const MEDALS = ["🥇", "🥈", "🥉"];
const weekLabel = (w: string) => `Week of ${new Date(`${w}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;

// A tribe's past weekly medals (top 3 of each week), newest first.
export function TrophyShelf({ trophies, counts, compact }: { trophies: Trophy[]; counts?: Record<string, number>; compact?: boolean }) {
  const s = useStyles();
  if (!trophies?.length) {
    return compact ? null : <Text testID="trophy-shelf-empty" style={s.muted}>🏆 No medals yet — finish a week in the top 3 to start your trophy shelf.</Text>;
  }
  return (
    <View testID="trophy-shelf" style={s.box}>
      <Text style={s.title}>🏆 Trophy shelf  {[1, 2, 3].map((r) => (counts?.[r] ? `${MEDALS[r - 1]}×${counts[r]} ` : "")).join("")}</Text>
      {!compact && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {trophies.map((t) => (
            <View key={t.week} testID={`trophy-${t.week}`} style={s.medal}>
              <Text style={{ fontSize: 28 }}>{MEDALS[t.rank - 1]}</Text>
              <Text style={s.week}>{weekLabel(t.week)}</Text>
              {t.active_members != null && <Text style={s.muted}>{t.active_members} active · {t.game_nights ?? 0} night{t.game_nights === 1 ? "" : "s"}</Text>}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { gap: spacing.sm },
  title: { fontFamily: font, fontWeight: "900", fontSize: 14, color: c.onSurface },
  medal: { width: 120, alignItems: "center", gap: 2, padding: spacing.sm, borderRadius: radius.md, backgroundColor: c.surfaceTertiary },
  week: { fontFamily: font, fontWeight: "800", fontSize: 11, color: c.onSurface, textAlign: "center" },
  muted: { fontFamily: font, fontSize: 11, color: c.muted, textAlign: "center" },
}));
