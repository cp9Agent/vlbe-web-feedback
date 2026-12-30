import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, Icon, timeAgo, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type AdminW = {
  balance_usd: number; lifetime_usd: number; fee_percent: number; pending_payouts: number;
  entries: { entry_id: string; streamer?: string; gross_usd: number; fee_usd: number; created_at: string }[];
  mail_to: { name: string; line1: string; city: string; state: string; zip: string };
  mail_requests: { id: string; usd: number; status: string; created_at: string }[];
};

// Only authorized platform wallet administrators see the platform share.
export function AdminWalletCard() {
  const s = useStyles();
  const { colors } = useTheme();
  const { user } = useAuth();
  const allowed = user?.can_access_admin_wallet === true;
  const q = useQuery({ queryKey: ["admin-wallet", user?.user_id], queryFn: () => api<AdminW>("/admin/wallet"), enabled: allowed, retry: (count, error) => (error as { status?: number }).status !== 403 && count < 2 });
  const [busy, setBusy] = useState(false);
  const d = q.data;
  if (!allowed || !d) return null;
  return (
    <View testID="admin-wallet-card" style={s.card}>
      <View style={s.row}><Icon name="shield-half" size={20} color={colors.onSurfaceInverse} /><Text style={s.title}>Admin wallet</Text></View>
      <Text testID="admin-wallet-balance" style={s.num}>${d.balance_usd.toFixed(2)}</Text>
      <Text style={s.sub}>{d.fee_percent}% of every streamer cash-out · lifetime ${d.lifetime_usd.toFixed(2)} · {d.pending_payouts} cash-outs in review</Text>
      {d.entries.filter((e) => typeof e.gross_usd === "number" && typeof e.fee_usd === "number").slice(0, 8).map((e) => (
        <View key={e.entry_id} style={s.entry}>
          <Text style={s.entryText}>@{e.streamer ?? "deleted"} cashed out ${e.gross_usd.toFixed(2)} · {timeAgo(e.created_at)}</Text>
          <Text style={s.fee}>+${e.fee_usd.toFixed(2)}</Text>
        </View>
      ))}
      {!d.entries.length && <Text style={s.sub}>No platform fees yet. Fees arrive when streamers cash out.</Text>}
      <View style={s.mailBox}>
        <Text style={s.title}>Profits are mailed by check to</Text>
        <Text testID="admin-mail-address" style={s.entryText}>{d.mail_to.name}{"\n"}{d.mail_to.line1}{"\n"}{d.mail_to.city}, {d.mail_to.state} {d.mail_to.zip}</Text>
        <Button testID="admin-mail-payout" title={`Mail my $${d.balance_usd.toFixed(2)} profits`} disabled={d.balance_usd <= 0} loading={busy}
          onPress={async () => { setBusy(true); try { await api("/admin/wallet/mail-payout", { method: "POST" }); toast("Check requested. It'll be mailed to your address."); q.refetch(); } catch (e: any) { toast(e.message); } setBusy(false); }} />
        {d.mail_requests.slice(0, 5).map((m) => (
          <Text key={m.id} style={s.sub}>${m.usd.toFixed(2)} check · {m.status} · {timeAgo(m.created_at)}</Text>
        ))}
      </View>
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
  mailBox: { marginTop: spacing.sm, gap: spacing.sm, borderTopWidth: 1, borderTopColor: c.onSurfaceInverse, paddingTop: spacing.md },
  fee: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.success },
}));
