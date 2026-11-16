import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";

import { api } from "@/src/api";
import { Icon, timeAgo } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type AdminW = {
  balance_usd: number; lifetime_usd: number; fee_percent: number; pending_payouts: number;
  entries: { entry_id: string; streamer?: string; gross_usd: number; fee_usd: number; created_at: string }[];
};

// Admin-only: the platform share (10%) collected when streamers cash out.
export function AdminWalletCard() {
  const s = useStyles();
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ["admin-wallet"], queryFn: () => api<AdminW>("/admin/wallet") });
  const d = q.data;
  if (!d) return null;
  return (
    <View testID="admin-wallet-card" style={s.card}>
      <View style={s.row}><Icon name="shield-half" size={20} color={colors.onSurfaceInverse} /><Text style={s.title}>Admin wallet</Text></View>
      <Text testID="admin-wallet-balance" style={s.num}>${d.balance_usd.toFixed(2)}</Text>
      <Text style={s.sub}>{d.fee_percent}% of every streamer cash-out · lifetime ${d.lifetime_usd.toFixed(2)} · {d.pending_payouts} cash-outs in review</Text>
      {d.entries.slice(0, 8).map((e) => (
        <View key={e.entry_id} style={s.entry}>
          <Text style={s.entryText}>@{e.streamer ?? "deleted"} cashed out ${e.gross_usd.toFixed(2)} · {timeAgo(e.created_at)}</Text>
          <Text style={s.fee}>+${e.fee_usd.toFixed(2)}</Text>
        </View>
      ))}
      {!d.entries.length && <Text style={s.sub}>No platform fees yet. Fees arrive when streamers cash out.</Text>}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surfaceInverse, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurfaceInverse },
  num: { fontFamily: font, fontWeight: "800", fontSize: 32, color: c.onSurfaceInverse },
  sub: { fontFamily: font, fontSize: 12, color: c.onSurfaceInverse, opacity: 0.7 },
  entry: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  entryText: { flex: 1, fontFamily: font, fontSize: 12, color: c.onSurfaceInverse },
  fee: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.success },
}));
