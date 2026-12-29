import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, BASE } from "@/src/api";
import { CashOutCard } from "@/src/components/CashOutCard";
import { iapAvailable, iapBuy, iapPrices, iapRecentPurchases } from "@/src/iap";
import { AdminWalletCard } from "@/src/components/AdminWalletCard";
import { useAuth } from "@/src/auth";
import { Coin } from "@/src/components/gifts";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { Header, Icon, IconButton, Loading, timeAgo, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { GlassSurface, useGlassCard } from "@/src/glass/Surface";

type Pack = { id: string; coins: number; bonus: number; usd: number };
type Wallet = {
  coins: number; level: number; gifted_total: number; diamonds_earned: number; diamonds_balance: number; cash_value: number; admin_gift_coins: number; cashout_boost: boolean;
  min_payout_diamonds: number; transactions: { tx_id: string; type: string; amount: number; created_at: string }[];
  payouts: { payout_id: string; usd: number; status: string; created_at: string }[];
};
const TX_LABEL: Record<string, string> = { purchase: "Coins purchased", gift_sent: "Gift sent", gift_received: "Gift received (diamonds)", payout_request: "Cash-out requested", admin_gift_received: "VlBΞ gift (admin gift coins)", admin_gift_convert: "Admin gift coins converted", streak_reward: "Streak reward 🔥", streak_shield: "Streak shield 🛡️", platform_fee: "Platform share (10%)", platform_fee_reversed: "Platform share refunded" };

export default function WalletScreen() {
  const s = useStyles();
  const gc = useGlassCard();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ order_id?: string; canceled?: string }>();
  const { user } = useAuth();
  useEffect(() => { if (user?.is_minor) router.replace("/"); }, [user, router]);
  const w = useQuery({ queryKey: ["wallet"], queryFn: () => api<Wallet>("/wallet") });
  const storeBuys = useQuery({ queryKey: ["store-purchases"], queryFn: () => api<{ id: string; store: string; coins: number; usd?: number | null; status: string; ok: boolean; restored: boolean; created_at: string }[]>("/wallet/store-purchases") });
  const [restoring, setRestoring] = useState(false);
  const restoreCoins = async () => {
    setRestoring(true);
    try {
      const transactions = await iapRecentPurchases();
      const r = await api<{ credited: number; coins: number; already: number; pending: number }>("/wallet/restore", { method: "POST", body: { transactions } });
      qc.invalidateQueries({ queryKey: ["wallet"] });
      qc.invalidateQueries({ queryKey: ["store-purchases"] });
      toast(r.coins ? `Found it! ${r.coins.toLocaleString("en-US")} coins added 🪙` : r.pending ? "We've sent your purchase to our team to check — we'll add the coins once it's confirmed." : "All your store purchases are already in your wallet.");
    } catch (e: any) {
      toast(e.message);
    }
    setRestoring(false);
  };
  const cat = useQuery({ queryKey: ["catalog-full"], queryFn: () => api<{ packs: Pack[]; terms: string }>("/gifts/catalog") });
  const [agree, setAgree] = useState(false);
  const prov = useQuery({ queryKey: ["pay-providers"], queryFn: () => api<{ paypal: boolean; razorpay: boolean; inr_per_usd: number }>("/payments/providers") });
  const iap = iapAvailable();
  // Store rules: on phones (iPhone and Android), coins can only be bought through the App Store / Google Play
  const playOnly = Platform.OS !== "web";
  const [method, setMethod] = useState<"store" | "stripe" | "paypal" | "razorpay">(iap || playOnly ? "store" : "stripe");
  const [storePrices, setStorePrices] = useState<Record<string, string>>({});
  useEffect(() => { if (iap && cat.data) iapPrices(cat.data.packs.map((p) => p.id)).then(setStorePrices); }, [iap, cat.data]);
  const methods = [
    ...(iap ? [{ id: "store", label: Platform.OS === "ios" ? "App Store" : "Google Play", on: true }] as const : []),
    ...(playOnly ? [] : [
      { id: "stripe", label: "Card", on: true },
      { id: "paypal", label: "PayPal", on: !!prov.data?.paypal },
      { id: "razorpay", label: "UPI / Razorpay ₹", on: !!prov.data?.razorpay },
    ] as const),
  ];
  const canBuy = !playOnly || iap;
  const [buying, setBuying] = useState<string | null>(null);
  const [converting, setConverting] = useState(false);
  const convert = async (to: "coins" | "boost") => {
    if (converting) return;
    setConverting(true);
    try {
      const r = await api<{ amount: number }>("/wallet/convert-admin-gifts", { method: "POST", body: { to } });
      toast(to === "coins" ? `${r.amount.toLocaleString("en-US")} coins added` : "Faster cash-out unlocked");
      qc.invalidateQueries({ queryKey: ["wallet"] });
    } catch (e: any) { toast(e.message || "Couldn't convert"); } finally { setConverting(false); }
  };
  const [pending, setPending] = useState<string | null>(params.order_id && !params.canceled ? params.order_id : null);

  useEffect(() => {
    if (params.canceled) toast("Checkout canceled");
  }, [params.canceled]);

  useEffect(() => {
    if (!pending) return;
    let tries = 0;
    const t = setInterval(async () => {
      tries++;
      try {
        const r = await api<{ status: string; coins_added: number }>(`/payments/status/${pending}`);
        if (r.status === "paid") {
          clearInterval(t);
          setPending(null);
          toast(`${r.coins_added.toLocaleString("en-US")} coins added!`);
          qc.invalidateQueries({ queryKey: ["wallet"] });
        } else if (r.status === "expired" || tries > 40) {
          clearInterval(t);
          setPending(null);
          if (r.status === "expired") toast("Payment expired");
        }
      } catch {}
    }, 2500);
    return () => clearInterval(t);
  }, [pending, qc]);

  const buy = async (p: Pack) => {
    if (!agree) return toast("Please confirm that all sales are final");
    setBuying(p.id);
    if (method === "store") {
      try {
        if (await iapBuy(p.id)) {
          toast("Purchase complete! Your coins will appear in a moment.");
          const before = w.data?.coins ?? 0;
          let n = 0;
          const t = setInterval(async () => {
            n++;
            const r = await qc.fetchQuery({ queryKey: ["wallet"], queryFn: () => api<any>("/wallet") }).catch(() => null);
            if ((r && r.coins > before) || n > 20) clearInterval(t);
          }, 2000);
        }
      } catch (e: any) { toast(e.message); }
      setBuying(null);
      return;
    }
    try {
      const returnUrl = Platform.OS === "web" ? `${window.location.origin}/wallet` : `${BASE}/api/payments/return`;
      const r = await api<{ order_id: string; checkout_url: string }>("/payments/checkout", { method: "POST", body: { pack_id: p.id, return_url: returnUrl, accept_terms: true, provider: method } });
      if (Platform.OS === "web") {
        window.location.href = r.checkout_url;
        return;
      }
      setPending(r.order_id);
      await WebBrowser.openBrowserAsync(r.checkout_url);
    } catch (e: any) {
      toast(e.message);
    }
    setBuying(null);
  };

  if (w.isLoading) return <View style={s.root}><Loading /></View>;
  const d = w.data;

  return (
    <View style={s.root}>
      <Header title="Wallet" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <GlassSurface strong radius={24} style={s.heroGlass}>
        <View style={s.hero}>
          <Text style={s.heroLabel}>Coin balance</Text>
          <View style={s.heroRow}><Coin size={28} /><Text testID="wallet-coin-balance" style={s.heroNum}>{(d?.coins ?? 0).toLocaleString("en-US")}</Text></View>
          <Text style={s.heroSub}>Supporter level {d?.level} · {d?.gifted_total.toLocaleString("en-US")} coins gifted</Text>
          {pending && <Text testID="payment-pending" style={s.pending}>Confirming your payment…</Text>}
        </View>
        </GlassSurface>

        {canBuy && <Text style={s.section}>Get coins</Text>}
        {canBuy && <>
        <View style={s.methods} testID="pay-methods">
          {methods.filter((m) => m.on).map((m) => (
            <Pressable key={m.id} testID={`pay-method-${m.id}`} onPress={() => setMethod(m.id)}
              style={[s.method, method === m.id && { backgroundColor: colors.brandPrimary }]}>
              <Text style={[s.methodText, method === m.id && { color: colors.onBrandPrimary }]}>{m.label}</Text>
            </Pressable>
          ))}
        </View>
        <View style={s.packs}>
          {(cat.data?.packs ?? []).map((p) => (
            <Pressable key={p.id} testID={`coin-pack-${p.id}`} disabled={!!buying} onPress={() => buy(p)} style={({ pressed }) => [s.pack, pressed && { opacity: 0.8 }]}>
              <LiquidGoldBorder radius={20} />
              <Coin size={24} />
              <Text style={s.packCoins}>{(p.coins + p.bonus).toLocaleString("en-US")}</Text>
              {p.bonus > 0 ? <Text style={s.bonus}>+{p.bonus} bonus</Text> : <Text style={s.bonusNone}> </Text>}
              <View style={s.price}><Text style={s.priceText}>{buying === p.id ? "…" : method === "store" ? storePrices[p.id] ?? `$${p.usd.toFixed(2)}` : method === "razorpay" ? `₹${Math.round(p.usd * (prov.data?.inr_per_usd ?? 84)).toLocaleString("en-US")}` : `$${p.usd.toFixed(2)}`}</Text></View>
            </Pressable>
          ))}
        </View>
        <Pressable testID="terms-checkbox" onPress={() => setAgree(!agree)} style={s.terms}>
          <View style={[s.box, agree && s.boxOn]}>{agree && <Icon name="checkmark" size={16} color={colors.onBrandPrimary} />}</View>
          <Text style={s.termsText}><Text style={s.bold}>All sales are final. </Text>{cat.data?.terms.replace("All sales are final. ", "")}</Text>
        </Pressable>
        <Text style={s.payNote}>{method === "store" ? `Paid through your ${Platform.OS === "ios" ? "Apple" : "Google Play"} account.` : method === "paypal" ? "Secure checkout by PayPal." : method === "razorpay" ? "Secure checkout by Razorpay. Pay with UPI, cards or netbanking in ₹." : "Secure checkout by Stripe. Pay with card or Cash App Pay."}</Text>
        {iap && (
          <Pressable testID="missing-coins-button" disabled={restoring} onPress={restoreCoins} style={{ minHeight: 44, justifyContent: "center" }}>
            <Text style={[s.payNote, { fontWeight: "800", textDecorationLine: "underline" }]}>{restoring ? "Checking your store purchases…" : "Missing coins? Recheck my purchases"}</Text>
          </Pressable>
        )}
        </>}

        {user?.role === "admin" && <AdminWalletCard />}
        <Text style={s.section}>Streamer earnings</Text>
        <View style={[s.card, gc]}>
          <LiquidGoldBorder radius={20} />
          <View style={s.row}><Icon name="diamond" size={20} color={colors.info} /><Text testID="wallet-diamonds" style={s.cardNum}>{(d?.diamonds_balance ?? 0).toLocaleString("en-US")} diamonds</Text></View>
          <Text style={s.cardSub}>Worth about ${d?.cash_value.toFixed(2)} before the 10% VlBΞ platform fee · Lifetime {d?.diamonds_earned.toLocaleString("en-US")} earned</Text>
          {(d?.admin_gift_coins ?? 0) > 0 && (
            <View testID="admin-gift-card" style={[s.card, gc]}>
              <View style={s.row}><Icon name="gift" size={20} color={colors.live} /><Text testID="admin-gift-coins" style={s.cardNum}>{d!.admin_gift_coins.toLocaleString("en-US")} admin gift coins</Text></View>
              <Text style={{ fontFamily: font, color: colors.muted, marginVertical: spacing.sm }}>Gifts from VlBΞ. Turn them into coins to gift other streamers, or use them to speed up your next cash-out.</Text>
              <View style={s.row}>
                <Pressable testID="convert-to-coins" style={[s.convertBtn, { backgroundColor: colors.brandPrimary }]} disabled={converting} onPress={() => convert("coins")}><Text style={s.convertTxt}>Turn into coins</Text></Pressable>
                <Pressable testID="convert-to-boost" style={[s.convertBtn, { borderColor: colors.brandPrimary, borderWidth: 1 }]} disabled={converting} onPress={() => convert("boost")}><Text style={[s.convertTxt, { color: colors.onSurface }]}>Faster cash-out</Text></Pressable>
              </View>
            </View>
          )}
          {d?.cashout_boost && <Text testID="boost-active" style={{ fontFamily: font, color: colors.success, marginBottom: spacing.sm }}>⚡ Your next cash-out goes to the front of the review line</Text>}
          <CashOutCard />
          <Text style={s.cardSub}>Cash-outs are reviewed for fraud and paid out by the VlBΞ team within 7 business days.</Text>
          {d?.payouts.map((p) => (
            <Text key={p.payout_id} style={s.cardSub}>${p.usd.toFixed(2)} · {p.status} · {timeAgo(p.created_at)} ago</Text>
          ))}
        </View>

        <Text style={s.section}>Receipts</Text>
        <View testID="wallet-store-purchases" style={[s.card, gc]}>
          <LiquidGoldBorder radius={20} />
          {!storeBuys.data?.length && <Text style={s.cardSub}>No coin packs bought yet.</Text>}
          {storeBuys.data?.map((p) => (
            <View key={p.id} testID={`store-purchase-${p.id}`} style={s.tx}>
              <View style={{ flex: 1 }}>
                <Text style={s.txLabel}>{p.coins.toLocaleString("en-US")} coins{p.usd != null ? ` · $${p.usd.toFixed(2)}` : ""}</Text>
                <Text style={s.cardSub}>{p.store} · {new Date(p.created_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}{p.restored ? " · rechecked" : ""}</Text>
                <Text selectable testID={`receipt-id-${p.id}`} style={s.cardSub}>Receipt #{p.id.replace(/^(rc_|ord_|claim_)/, "").slice(-12).toUpperCase()}</Text>
              </View>
              <Text style={[s.cardSub, { fontWeight: "800", color: p.ok ? colors.success : colors.onSurface }]}>{p.ok ? "✓ " : p.status === "Refunded" ? "↩ " : "⏳ "}{p.status}</Text>
            </View>
          ))}
        </View>

        <Text style={s.section}>Activity</Text>
        <View testID="wallet-activity" style={[s.card, gc]}>
          <LiquidGoldBorder radius={20} />
          {!d?.transactions.length && <Text style={s.cardSub}>No activity yet.</Text>}
          {d?.transactions.map((t) => (
            <View key={t.tx_id} style={s.tx}>
              <Text style={s.txLabel}>{TX_LABEL[t.type] ?? t.type}</Text>
              <Text style={[s.txAmt, { color: t.amount >= 0 ? colors.success : colors.onSurface }]}>{t.type === "admin_gift_convert" && t.amount === 0 ? "Boost" : `${t.amount > 0 ? "+" : ""}${t.amount.toLocaleString("en-US")}`}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  methods: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  method: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: 20 },
  methodText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  root: { flex: 1, backgroundColor: c.surface },
  heroGlass: { borderWidth: 1, borderColor: "rgba(212,175,55,0.5)" },
  hero: { padding: spacing.xl, gap: spacing.xs },
  heroLabel: { color: c.onSurface, fontFamily: font, fontSize: 13 },
  heroRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  heroNum: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 36 },
  heroSub: { color: c.muted, fontFamily: font, fontSize: 12 },
  pending: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 13, marginTop: spacing.sm },
  section: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  packs: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  pack: { width: "47%", flexGrow: 1, backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, alignItems: "center", gap: 4 },
  packCoins: { fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
  bonus: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.success },
  bonusNone: { fontSize: 12 },
  price: { marginTop: spacing.xs, backgroundColor: c.brandPrimary, borderRadius: radius.pill, paddingHorizontal: spacing.lg, height: 34, justifyContent: "center" },
  priceText: { color: c.onBrandPrimary, fontFamily: font, fontWeight: "800", fontSize: 14 },
  terms: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center", marginTop: 2 },
  boxOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  termsText: { flex: 1, fontFamily: font, fontSize: 12, color: c.muted, lineHeight: 17 },
  bold: { fontWeight: "800", color: c.onSurface },
  payNote: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: -spacing.sm },
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  cardNum: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  convertBtn: { flex: 1, minHeight: 44, borderRadius: radius.md, alignItems: "center", justifyContent: "center", marginHorizontal: spacing.xs },
  convertTxt: { fontFamily: font, fontWeight: "700", color: c.onBrandPrimary },
  cardSub: { fontFamily: font, fontSize: 12, color: c.muted },
  tx: { flexDirection: "row", justifyContent: "space-between", paddingVertical: spacing.xs },
  txLabel: { fontFamily: font, fontSize: 14, color: c.onSurface },
  txAmt: { fontFamily: font, fontSize: 14, fontWeight: "700" },
}));
