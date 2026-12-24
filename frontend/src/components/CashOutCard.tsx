import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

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
  const prov = useQuery({ queryKey: ["pay-providers"], queryFn: () => api<{ payout_paypal: boolean; payout_upi: boolean }>("/payments/providers") });
  const [method, setMethod] = useState<"manual" | "paypal" | "upi">("manual");
  const METHODS = [
    { id: "manual", label: "Cash App", hint: "Your Cash App $cashtag" },
    { id: "paypal", label: "PayPal", hint: "Your PayPal email" },
    { id: "upi", label: "UPI (India)", hint: "Your UPI ID, like name@bank" },
  ] as const;
  const [busy, setBusy] = useState(false);
  const d = w.data;
  if (!d) return null;
  const can = d.diamonds_balance >= d.min_payout_diamonds && dest.trim().length >= 3;

  const cash = async () => {
    setBusy(true);
    try {
      const r = await api<{ usd: number }>("/wallet/payout", { method: "POST", body: { diamonds: d.diamonds_balance, destination: dest, method } });
      toast(`Cash-out requested: $${r.usd.toFixed(2)} to you after the 10% VlBΞ fee`);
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
        <Text testID="earnings-diamonds" style={s.num}>{d.diamonds_balance.toLocaleString("en-US")} diamonds</Text>
        <Text style={s.usd}>≈ ${d.cash_value.toFixed(2)}</Text>
      </View>
      <Text style={s.sub}>Earned from live gifts · minimum cash-out {d.min_payout_diamonds.toLocaleString("en-US")} diamonds (${(d.min_payout_diamonds * 0.005).toFixed(0)})</Text>
      <View style={s.row}>
        {METHODS.map((m) => (
          <Pressable key={m.id} testID={`payout-method-${m.id}`} onPress={() => setMethod(m.id)} style={[s.chip, method === m.id && { backgroundColor: colors.brandPrimary }]}>
            <Text style={[s.chipText, method === m.id && { color: colors.onBrandPrimary }]}>{m.label}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput testID="payout-destination-input" style={s.input} value={dest} onChangeText={setDest} autoCapitalize="none"
        placeholder={METHODS.find((m) => m.id === method)!.hint} placeholderTextColor={colors.muted} />
      {method !== "manual" && (
        <Text style={s.sub}>{(method === "paypal" ? prov.data?.payout_paypal : prov.data?.payout_upi) ? "Sent automatically once VlBΞ approves it." : "Sent by VlBΞ after review."}</Text>
      )}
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
  chip: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: 18 },
  chipText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  input: { height: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 14, color: c.onSurface },
}));
