import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";

import { Button, toast } from "@/src/components/ui";

import { api } from "@/src/api";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type Shield = { at_risk: boolean; saved_streak: number; shielded_last_week: boolean; can_shield: boolean; cost: number; cooldown: boolean };
type Rewards = { streak: number; shield: Shield; milestones: { weeks: number; coins: number; earned: boolean }[] };

// Own profile: bonus coins for on-schedule streak milestones.
export function StreakRewards() {
  const s = useStyles();
  const q = useQuery({ queryKey: ["streak-rewards"], queryFn: () => api<Rewards>("/me/streak-rewards") });
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!q.data) return null;
  const sh = q.data.shield;
  const protect = async () => {
    setBusy(true);
    try {
      const r = await api<{ streak: number }>("/me/streak-shield", { method: "POST" });
      toast(`Streak protected! ${r.streak} week${r.streak === 1 ? "" : "s"} and counting`);
      q.refetch();
      qc.invalidateQueries({ queryKey: ["wallet"] });
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  const next = q.data.milestones.find((m) => !m.earned);
  return (
    <View testID="streak-rewards" style={s.box}>
      <Text style={s.title}>🔥 Streak rewards · {q.data.streak} week{q.data.streak === 1 ? "" : "s"} in a row</Text>
      <Text style={s.sub}>{next ? `Go live on schedule ${next.weeks - q.data.streak > 0 ? `${next.weeks - q.data.streak} more week${next.weeks - q.data.streak === 1 ? "" : "s"}` : "this week"} to earn ${next.coins} bonus coins` : "You've earned every streak reward!"}</Text>
      {sh.at_risk && (
        <View testID="streak-at-risk" style={s.risk}>
          <Text style={s.riskText}>🛡️ You missed last week. Protect your {sh.saved_streak}-week streak before it resets?</Text>
          {sh.can_shield
            ? <Button testID="streak-shield-button" title={`Protect streak · 🪙 ${sh.cost}`} icon="shield-checkmark" loading={busy} onPress={protect} />
            : <Text style={s.sub}>You can only use one shield every 8 weeks.</Text>}
        </View>
      )}
      {sh.shielded_last_week && <Text testID="streak-shielded" style={s.sub}>🛡️ Shield used for last week</Text>}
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
  pillOn: { backgroundColor: c.brandPrimary },
  pillTop: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
  pillSub: { fontFamily: font, fontSize: 11, color: c.onSurface },
  on: { color: c.onBrandPrimary },
  risk: { gap: spacing.sm, padding: spacing.sm, borderRadius: radius.md, backgroundColor: c.surfaceTertiary },
  riskText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
}));
