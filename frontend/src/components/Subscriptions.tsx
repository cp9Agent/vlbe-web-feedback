import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Coin } from "@/src/components/gifts";
import { Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type SubInfo = { sub_enabled: boolean; sub_price: number; sub_perks: string; subscribers: number; is_subscribed: boolean; sub_expires?: string | null };

// Own profile: streamers set their monthly subscription price (in coins).
export function SubscriptionSetup({ info, uid }: { info: SubInfo; uid: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const [on, setOn] = useState(info.sub_enabled);
  const [price, setPrice] = useState(String(info.sub_price));
  const [perks, setPerks] = useState(info.sub_perks);
  const [family, setFamily] = useState((info as any).family_name ?? "");
  const [busy, setBusy] = useState(false);
  const save = async (enabled = on) => {
    setBusy(true);
    try {
      await api("/me/subscription", { method: "PUT", body: { enabled, price_coins: parseInt(price, 10) || 0, perks } });
      if (enabled) await api("/me", { method: "PATCH", body: { family_name: family } });
      qc.invalidateQueries({ queryKey: ["user", uid] });
      toast(enabled ? "Subscription saved" : "Subscriptions turned off");
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <View testID="subscription-setup" style={s.card}>
      <View style={s.row}>
        <Icon name="star" size={18} color={colors.onSurface} />
        <Text style={s.title}>Subscriptions</Text>
        <Text style={s.muted}>{info.subscribers} subscriber{info.subscribers === 1 ? "" : "s"}</Text>
        <Switch testID="sub-enabled-toggle" value={on} onValueChange={(v) => { setOn(v); if (!v) save(false); }} trackColor={{ true: colors.success, false: colors.borderStrong }} />
      </View>
      {on && (
        <>
          <View style={s.row}>
            <Text style={s.label}>Monthly price</Text>
            <View style={s.priceBox}><Coin size={14} />
              <TextInput testID="sub-price-input" style={s.priceInput} value={price} onChangeText={(t) => setPrice(t.replace(/\D/g, ""))} keyboardType="number-pad" maxLength={6} />
            </View>
          </View>
          <TextInput testID="sub-perks-input" style={s.input} value={perks} onChangeText={setPerks} maxLength={200} placeholder="Perks (e.g. sub badge in chat, shout-outs)" placeholderTextColor={colors.muted} />
          <TextInput testID="family-name-input" style={s.input} value={family} onChangeText={setFamily} maxLength={24} placeholder="Family name for your subscribers (e.g. Night Owls)" placeholderTextColor={colors.muted} />
          <Text style={s.muted}>Your subscribers show this family name under their name when someone views them from your live.</Text>
          <Text style={s.muted}>You earn 1 diamond per coin. TapIn keeps 10% when you cash out.</Text>
          <Button testID="sub-save-button" title="Save subscription" loading={busy} onPress={() => save(true)} />
        </>
      )}
    </View>
  );
}

// Someone else's profile: subscribe / renew.
export function SubscribeButton({ info, uid, name }: { info: SubInfo; uid: string; name: string }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!info.sub_enabled) return null;
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<SubInfo & { balance: number }>(`/users/${uid}/subscribe`, { method: "POST" });
      qc.setQueryData(["wallet"], (w: any) => ({ ...(w ?? {}), coins: r.balance }));
      qc.invalidateQueries({ queryKey: ["user", uid] });
      toast(`You're subscribed to ${name}!`);
      setOpen(false);
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <>
      <Button testID="subscribe-button" icon="star" variant={info.is_subscribed ? "secondary" : "primary"}
        title={info.is_subscribed ? `Subscribed · until ${new Date(info.sub_expires!).toLocaleDateString()}` : `Subscribe · ${info.sub_price.toLocaleString()} coins/mo`}
        onPress={() => setOpen(true)} style={{ marginTop: spacing.sm }} />
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <KeyboardAvoidingView behavior="padding" style={s.sheetWrap}>
          <View testID="subscribe-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <Text style={s.sheetTitle}>{info.is_subscribed ? "Add another month" : `Subscribe to ${name}`}</Text>
            {!!info.sub_perks && <Text style={s.label}>Perks: {info.sub_perks}</Text>}
            <View style={s.row}><Coin size={16} /><Text style={s.title}>{info.sub_price.toLocaleString()} coins for 30 days</Text></View>
            <Text style={s.muted}>Paid from your coins. All sales are final. You'll get a subscriber badge in their live chat.</Text>
            <Button testID="subscribe-confirm" title={info.is_subscribed ? "Renew" : "Subscribe"} loading={busy} onPress={go} />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md, marginTop: spacing.md },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { flex: 1, fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  label: { flex: 1, fontFamily: font, fontSize: 14, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 12, color: c.muted },
  priceBox: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.surfaceTertiary, borderRadius: radius.md, paddingHorizontal: spacing.md, height: 44, minWidth: 120 },
  priceInput: { flex: 1, minWidth: 0, fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  input: { height: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 14, color: c.onSurface },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheetWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  sheetTitle: { fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
}));
