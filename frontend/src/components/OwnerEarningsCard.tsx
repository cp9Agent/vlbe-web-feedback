import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";

import { api } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Earnings = { weeks: { week_start: string; diamonds: number; usd: number }[]; total_diamonds: number; this_week: { diamonds: number; usd: number } };

// Private to @user_34ee88: the 10% of every cash-out, week by week. Hidden for everyone else.
export function OwnerEarningsCard() {
  const s = useStyles();
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ["owner-earnings"], queryFn: () => api<Earnings>("/admin/owner-earnings"), retry: false });
  const d = q.data;
  if (!d) return null;
  const max = Math.max(1, ...d.weeks.map((w) => w.diamonds));
  return (
    <View testID="owner-earnings-card" style={s.card}>
      <View style={s.row}><Icon name="bar-chart" size={20} color={colors.onSurface} /><Text style={s.title}>Your 10% · weekly</Text></View>
      <Text testID="owner-earnings-week" style={s.num}>💎 {d.this_week.diamonds.toLocaleString("en-US")} this week (${d.this_week.usd.toFixed(2)})</Text>
      <Text style={s.sub}>Total kept for updates, operations and maintenance: 💎 {d.total_diamonds.toLocaleString("en-US")}</Text>
      <View style={s.chart}>
        {d.weeks.map((w) => (
          <View key={w.week_start} style={s.col} testID={`owner-week-${w.week_start}`}>
            <View style={s.track}><View style={[s.bar, { height: `${Math.max(2, (Math.max(w.diamonds, 0) / max) * 100)}%` }]} /></View>
            <Text style={s.lbl}>{w.week_start.slice(5).replace("-", "/")}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, padding: spacing.lg, gap: spacing.xs, marginBottom: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface },
  num: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  chart: { flexDirection: "row", alignItems: "flex-end", gap: 4, height: 120, marginTop: spacing.sm },
  col: { flex: 1, alignItems: "center", gap: 2, height: "100%" },
  track: { flex: 1, width: "100%", justifyContent: "flex-end" },
  bar: { width: "100%", backgroundColor: c.accent1, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  lbl: { fontFamily: font, fontSize: 8, color: c.muted },
}));
