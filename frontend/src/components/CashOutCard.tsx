import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type W = { diamonds_balance: number; diamonds_earned: number; cash_value: number; min_payout_diamonds: number };

// Streamer earnings from live gifts, with cash-out to Cash App or PayPal.
export function CashOutCard() {
  const s = useStyles();
  const { colors } = useTheme();
  const w = useQuery({ queryKey: ["wallet"], queryFn: () => api<W>("/wallet") });
  const [dest, setDest] = useState("");
  const [busy, setBusy] = useState(false);
  const d = w.data;
  if (!d) return null;
  const can = d.diamonds_balance >= d.min_payout_diamonds && dest.trim().length >= 3;

  const cash = async () => {
    setBusy(true);
    try {
      const r = await api<{ usd: number }>("/wallet/payout", { method: "POST", body: { diamonds: d.diamonds_balance, destination: dest } });
      toast(`Cash-out requested: $${r.usd.toFixed(2)} to you after the 10% TapIn fee`);
      setDest("");
      w.refetch();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  return (
    <View testID="cash-out-card" style={s.card}>
      <View style={s.row}>
        <Icon name="diamond" size={20} color={colors.info} />
        <Text testID="earnings-diamonds" style={s.num}>{d.diamonds_balance.toLocaleString()} diamonds</Text>
        <Text style={s.usd}>≈ ${d.cash_value.toFixed(2)}</Text>
      </View>
      <Text style={s.sub}>Earned from live gifts · minimum cash-out {d.min_payout_diamonds.toLocaleString()} diamonds (${(d.min_payout_diamonds * 0.005).toFixed(0)})</Text>
      <TextInput testID="payout-destination-input" style={s.input} value={dest} onChangeText={setDest} autoCapitalize="none"
        placeholder="Cash App $cashtag or PayPal email" placeholderTextColor={colors.muted} />
      <Button testID="profile-cash-out-button" title={d.diamonds_balance >= d.min_payout_diamonds ? `Cash out $${d.cash_value.toFixed(2)}` : "Keep streaming to cash out"}
        disabled={!can} loading={busy} onPress={cash} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.sm, marginTop: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  num: { flex: 1, fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  usd: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.success },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  input: { height: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 14, color: c.onSurface },
}));
