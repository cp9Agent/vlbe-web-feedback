import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, uploadImage } from "@/src/api";
import { EmblemArt, TIER_COLORS, type Emblem } from "@/src/components/FamilyEmblem";
import { Coin } from "@/src/components/gifts";
import { Button, Icon, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type SubInfo = { sub_enabled: boolean; sub_price: number; sub_perks: string; subscribers: number; is_subscribed: boolean; sub_expires?: string | null;
  sub_tier?: { tier: "bronze" | "silver" | "gold"; sub_days: number; next_tier_days: number | null } | null };

// Own profile: streamers set their monthly subscription price (in coins).
export function SubscriptionSetup({ info, uid }: { info: SubInfo; uid: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const [on, setOn] = useState(info.sub_enabled);
  const [price, setPrice] = useState(String(info.sub_price));
  const [perks, setPerks] = useState(info.sub_perks);
  const [family, setFamily] = useState((info as any).family_name ?? "");
  const [emoji, setEmoji] = useState<string>((info as any).family_emoji ?? "");
  const [emblem, setEmblem] = useState<Emblem | null>((info as any).family_emblem ?? null);
  const [chatColor, setChatColor] = useState<string>((info as any).family_chat_color ?? "");
  const [goldGift, setGoldGift] = useState<string>((info as any).family_gold_gift ?? "");
  const [silverGift, setSilverGift] = useState<string>((info as any).family_silver_gift ?? "");
  const goldCoins = GOLD_GIFTS.find((g) => g.id === goldGift)?.coins ?? Infinity;
  const [busy, setBusy] = useState(false);
  const save = async (enabled = on) => {
    setBusy(true);
    try {
      await api("/me/subscription", { method: "PUT", body: { enabled, price_coins: parseInt(price, 10) || 0, perks } });
      if (enabled) await api("/me/family", { method: "PUT", body: { family_name: family, family_emoji: emoji, chat_color: chatColor, gold_gift: goldGift, silver_gift: silverGift, ...(emblem ? { emblem } : { clear_emblem: true }) } });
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
          <EmblemEditor emblem={emblem} setEmblem={setEmblem} emoji={emoji} setEmoji={setEmoji} family={family} />
          <Text style={s.label}>Family chat color</Text>
          <View style={s.wrap}>
            <Pressable testID="family-chat-color-none" onPress={() => setChatColor("")} style={[s.chip, !chatColor && s.chipOn]}><Text style={[s.chipText, !chatColor && s.chipTextOn]}>Off</Text></Pressable>
            {CHAT_COLORS.map((c) => <Pressable key={c} testID={`family-chat-color-${c.slice(1)}`} onPress={() => setChatColor(c)} style={[s.swatch, { backgroundColor: c }, chatColor === c && s.swatchOn]} />)}
          </View>
          <Text style={s.muted}>Perk: your subscribers' chat messages use this color on your lives, with an emblem-framed photo.</Text>
          <Text style={s.label}>Silver thank-you gift (3 months)</Text>
          <View style={s.wrap}>
            <Pressable testID="silver-gift-none" onPress={() => setSilverGift("")} style={[s.chip, !silverGift && s.chipOn]}><Text style={[s.chipText, !silverGift && s.chipTextOn]}>Off</Text></Pressable>
            {GOLD_GIFTS.filter((g) => g.coins < goldCoins).map((g) => (
              <Pressable key={g.id} testID={`silver-gift-${g.id}`} onPress={() => setSilverGift(g.id)} style={[s.chip, silverGift === g.id && s.chipOn]}>
                <Text style={[s.chipText, silverGift === g.id && s.chipTextOn]}>{g.name} · {g.coins}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.muted}>A smaller gift than gold, sent once when a subscriber reaches silver.</Text>
          <Text style={s.label}>Gold anniversary gift</Text>
          <View style={s.wrap}>
            <Pressable testID="gold-gift-none" onPress={() => setGoldGift("")} style={[s.chip, !goldGift && s.chipOn]}><Text style={[s.chipText, !goldGift && s.chipTextOn]}>Off</Text></Pressable>
            {GOLD_GIFTS.map((g) => (
              <Pressable key={g.id} testID={`gold-gift-${g.id}`} onPress={() => { setGoldGift(g.id); if ((GOLD_GIFTS.find((x) => x.id === silverGift)?.coins ?? 0) >= g.coins) setSilverGift(""); }} style={[s.chip, goldGift === g.id && s.chipOn]}>
                <Text style={[s.chipText, goldGift === g.id && s.chipTextOn]}>{g.name} · {g.coins}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.muted}>Sent automatically (once) when a subscriber reaches gold — 6 months in a row. It's paid from your coins and lands in their wallet; skipped if you don't have enough coins.</Text>
          <Text style={s.muted}>You earn 1 diamond per coin. VlBΞ keeps 10% when you cash out.</Text>
          <Button testID="sub-save-button" title="Save subscription" loading={busy} onPress={() => save(true)} />
        </>
      )}
    </View>
  );
}

// Emblem colors/emoji are the streamer's own art: identical in light and dark themes.
const EMBLEM_COLORS = ["#FF6A00", "#E11D48", "#7C3AED", "#2563EB", "#059669", "#F5B301", "#111111", "#FFFFFF"];
const SHAPES = ["shield", "circle", "diamond", "hex"] as const;
const GOLD_GIFTS = [{ id: "rose", name: "Rose", coins: 1 }, { id: "heart", name: "Big Love", coins: 5 }, { id: "fire", name: "On Fire", coins: 10 },
  { id: "balloons", name: "Balloons", coins: 25 }, { id: "star", name: "Superstar", coins: 50 }, { id: "diamond", name: "Diamond", coins: 100 },
  { id: "music", name: "Encore", coins: 250 }, { id: "rocket", name: "Rocket", coins: 500 }, { id: "trophy", name: "Champion", coins: 1000 }];
const CHAT_COLORS = ["#FFB37A", "#FFD166", "#7CE3B5", "#8EC5FF", "#C9A7FF", "#FF9EC7"];
// Keep only emoji from the keyboard or pasted text (letters, numbers and spaces are dropped).
// Up to 2 whole emoji (never cut one in half); Segmenter keeps family/skin-tone emoji together.
const onlyEmoji = (t: string) => {
  const clean = t.replace(/[A-Za-z0-9\s<>{}[\]\\/?!.,;:'"`~@$%^&()_+=|-]/g, "");
  const Seg = (Intl as any).Segmenter;
  const parts: string[] = Seg ? Array.from(new Seg(undefined, { granularity: "grapheme" }).segment(clean), (x: any) => x.segment) : Array.from(clean);
  let out = "";
  for (const p of parts.slice(0, Seg ? 2 : 8)) { if ((out + p).length > 24) break; out += p; }
  return out;
};
const FAMILY_EMOJIS = ["👪", "🦉", "🐺", "🦁", "🐉", "🔥", "👑", "💎", "⚡", "🎮", "🌙", "🦋"];

function EmblemEditor({ emblem, setEmblem, emoji, setEmoji, family }: { emblem: Emblem | null; setEmblem: (e: Emblem | null) => void; emoji: string; setEmoji: (e: string) => void; family: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [uploading, setUploading] = useState(false);
  const custom = emblem?.type === "custom" ? emblem : null;
  const initials = (family.match(/\b\w/g) ?? ["F"]).join("").slice(0, 2).toUpperCase();
  const upload = async () => {
    const r = await pickImage([1, 1]);
    if (r.blocked) return toast("Allow photo access in Settings to upload an emblem");
    if (!r.asset) return;
    setUploading(true);
    try {
      setEmblem({ type: "image", path: await uploadImage(r.asset) });
    } catch (e: any) {
      toast(e.message);
    }
    setUploading(false);
  };
  const edit = (patch: Partial<Extract<Emblem, { type: "custom" }>>) =>
    setEmblem({ type: "custom", text: initials, bg: EMBLEM_COLORS[0], fg: "#FFFFFF", shape: "shield", ...(custom ?? {}), ...patch } as Emblem);
  return (
    <View testID="family-emblem-editor" style={{ gap: spacing.sm }}>
      <View style={s.row}>
        <Text style={s.label}>Family emblem</Text>
        <View testID="family-emblem-preview" style={s.emblemPreview}>{emblem ? <EmblemArt emblem={emblem} size={40} /> : <Icon name="shield-outline" size={28} color={colors.muted} />}</View>
      </View>
      <View style={s.wrap}>
        <Pressable testID="emblem-upload" onPress={upload} style={[s.chip, emblem?.type === "image" && s.chipOn]}>
          <Text style={[s.chipText, emblem?.type === "image" && s.chipTextOn]}>{uploading ? "Uploading…" : "Upload picture"}</Text>
        </Pressable>
        <Pressable testID="emblem-create" onPress={() => edit({})} style={[s.chip, !!custom && s.chipOn]}>
          <Text style={[s.chipText, !!custom && s.chipTextOn]}>Create my own</Text>
        </Pressable>
        <Pressable testID="emblem-none" onPress={() => setEmblem(null)} style={[s.chip, !emblem && s.chipOn]}>
          <Text style={[s.chipText, !emblem && s.chipTextOn]}>None</Text>
        </Pressable>
      </View>
      {custom && (
        <View style={{ gap: spacing.sm }}>
          <TextInput testID="emblem-text-input" style={s.input} value={custom.text} onChangeText={(t) => edit({ text: t })} maxLength={3} placeholder="1–3 letters or an emoji" placeholderTextColor={colors.muted} />
          <View style={s.wrap}>
            {SHAPES.map((sh) => (
              <Pressable key={sh} testID={`emblem-shape-${sh}`} onPress={() => edit({ shape: sh })} style={[s.chip, custom.shape === sh && s.chipOn]}>
                <Text style={[s.chipText, custom.shape === sh && s.chipTextOn]}>{sh === "hex" ? "Badge" : sh[0].toUpperCase() + sh.slice(1)}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.muted}>Background</Text>
          <View style={s.wrap}>
            {EMBLEM_COLORS.map((c) => <Pressable key={c} testID={`emblem-bg-${c.slice(1)}`} onPress={() => edit({ bg: c })} style={[s.swatch, { backgroundColor: c }, custom.bg === c && s.swatchOn]} />)}
          </View>
          <Text style={s.muted}>Letters</Text>
          <View style={s.wrap}>
            {EMBLEM_COLORS.map((c) => <Pressable key={c} testID={`emblem-fg-${c.slice(1)}`} onPress={() => edit({ fg: c })} style={[s.swatch, { backgroundColor: c }, custom.fg === c && s.swatchOn]} />)}
          </View>
        </View>
      )}
      <Text style={s.label}>Family emoji</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <TextInput testID="family-emoji-input" style={[s.input, { flex: 1, fontSize: 22 }]} value={emoji} onChangeText={(t) => setEmoji(onlyEmoji(t))}
          placeholder="Type or paste any emoji" placeholderTextColor={colors.muted} autoCorrect={false} />
        {!!emoji && <Pressable testID="family-emoji-clear" hitSlop={8} onPress={() => setEmoji("")} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><Icon name="close-circle" size={22} color={colors.muted} /></Pressable>}
      </View>
      <Text style={s.muted}>Use your emoji keyboard, paste one, or tap a quick pick:</Text>
      <View style={s.wrap}>
        {FAMILY_EMOJIS.map((e) => (
          <Pressable key={e} testID={`family-emoji-${e}`} onPress={() => setEmoji(emoji === e ? "" : e)} style={[s.emojiCell, emoji === e && s.chipOn]}>
            <Text style={{ fontSize: 22 }}>{e}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={s.muted}>Your emblem and emoji show next to your name and your subscribers' names on your lives.</Text>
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
        title={info.is_subscribed ? `Subscribed · until ${new Date(info.sub_expires!).toLocaleDateString("en-US")}` : `Subscribe · ${info.sub_price.toLocaleString("en-US")} coins/mo`}
        onPress={() => setOpen(true)} style={{ marginTop: spacing.sm }} />
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <KeyboardAvoidingView behavior="padding" style={s.sheetWrap}>
          <View testID="subscribe-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <Text style={s.sheetTitle}>{info.is_subscribed ? "Add another month" : `Subscribe to ${name}`}</Text>
            {!!info.sub_perks && <Text style={s.label}>Perks: {info.sub_perks}</Text>}
            {info.sub_tier && (
              <View testID="subscribe-tier" style={s.row}>
                <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 3, borderColor: TIER_COLORS[info.sub_tier.tier] }} />
                <Text style={s.title}>{info.sub_tier.tier[0].toUpperCase() + info.sub_tier.tier.slice(1)} member · {info.sub_tier.sub_days} days</Text>
              </View>
            )}
            {info.sub_tier?.next_tier_days != null && <Text testID="subscribe-next-tier" style={s.muted}>Stay subscribed {info.sub_tier.next_tier_days} more days for a {info.sub_tier.tier === "bronze" ? "silver" : "gold"} frame. Letting it lapse starts over at bronze.</Text>}
            <View style={s.row}><Coin size={16} /><Text style={s.title}>{info.sub_price.toLocaleString("en-US")} coins for 30 days</Text></View>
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
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1.5, borderColor: c.border, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: c.accent1, borderColor: c.onSurface },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  chipTextOn: { color: c.onAccent },
  swatch: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: c.border },
  swatchOn: { borderWidth: 4, borderColor: c.onSurface },
  emojiCell: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: c.border },
  emblemPreview: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center" },
  sheetWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  sheetTitle: { fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
}));
