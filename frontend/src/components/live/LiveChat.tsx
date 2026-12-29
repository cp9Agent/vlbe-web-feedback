import { memo, useMemo, useRef } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import type { Gift, GiftEvent, LiveState } from "@/src/api";
import { FamilyBadge, FamilyFramedAvatar, type FamilyBadgeData } from "@/src/components/FamilyEmblem";
import { RankTrophy } from "@/src/components/gifts";
import { GlassButton } from "@/src/components/live/Glass";
import { GoldRibbon } from "@/src/components/GoldRibbon";
import { nameTextStyle } from "@/src/components/NameText";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { Avatar, Icon } from "@/src/components/ui";
import { UT } from "@/src/i18n/patch";
import { setLiveUI } from "@/src/liveUI";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

type Msg = LiveState["chat"][number];
type Row = { t: "msg"; m: Msg } | { t: "gift"; e: GiftEvent; g?: Gift };
const SIZES = [130, 210, 320];

export const ChatRow = memo(function ChatRow({ m, me, rank, tr, palette, bubble, frame, secLabel, rifFor, onUser, onLong }: {
  m: Msg; me?: string; rank?: number; tr?: string; palette: string[]; bubble?: string; frame?: string; secLabel?: string; rifFor?: string; onUser: (m: Msg) => void; onLong: (m: Msg) => void;
}) {
  const st = useChatStyles();
  const { colors } = useTheme();
  const fb = (m as any).fb as (FamilyBadgeData & { chat_color?: string; sub?: boolean }) | null;
  const perk = !!fb?.sub;
  const special = m.kind === "thank_gift" || m.kind === "scheme_gift" || m.kind === "tier_up";
  return (
    <Pressable testID={`stream-chat-msg-${m.id}`} disabled={!m.user_id || m.user_id === me} onPress={() => onUser(m)} onLongPress={() => onLong(m)}
      style={[st.bubble, special && st.bubbleGold, bubble ? { backgroundColor: bubble } : null, frame ? { borderWidth: 1, borderColor: frame } : null]}>
      <LiquidGoldBorder radius={14} />
      {perk && m.kind !== "join" ? <FamilyFramedAvatar testID={`chat-family-avatar-${m.id}`} uri={(m as any).fav} name={m.name} fb={fb!} />
        : m.kind !== "join" && <Avatar uri={m.av} name={m.name} size={22} />}
      <Text style={st.text}>
        {m.is_host && <Text testID={`chat-host-badge-${m.id}`} style={st.tagHost}> HOST </Text>}
        {m.sec && <Text testID={`chat-mod-badge-${m.id}`} style={st.tagMod}> {secLabel ?? "MOD"} </Text>}
        {m.sub && <Text testID="chat-sub-badge" style={{ color: colors.onSurface }}>★ </Text>}
        <Text style={[st.name, { color: colors.onSurface }, nameTextStyle(m.ns)]}>{m.name}</Text>
        {!!m.fam && <Text testID={`chat-family-${m.id}`} style={st.fam}> 👪{m.fam}</Text>}
        {m.kind === "thank_gift" || m.kind === "scheme_gift"
          ? <Text testID={`chat-${m.kind === "thank_gift" ? "thank-gift" : "scheme-gift"}-${m.id}`} style={st.gold}> {m.text}</Text>
          : m.kind === "tier_up" ? <Text testID={`chat-tier-up-${m.id}`} style={st.gold}> {m.text}</Text>
          : m.kind === "join" ? <Text testID={`chat-join-${m.id}`} style={st.join}> {m.sec ? "(security) " : ""}{m.text}</Text>
          : <>  <UT>{tr ?? m.text}</UT>{!!tr && <Text testID={`chat-translated-${m.id}`}> 🌐</Text>}</>}
      </Text>
      {(m.sec || !!rifFor || !!rank || (!!fb && !(perk && m.kind !== "join"))) && (
        <View style={st.badges}>
          {m.sec && <GoldRibbon testID={`chat-security-ribbon-${m.id}`} size={14} />}
          {!!rifFor && <Text testID={`chat-rif-for-${m.id}`} style={st.rifFor}>RΞF for {rifFor}</Text>}
          {!!rank && <RankTrophy rank={rank} testID={`chat-trophy-${m.id}`} />}
          {!!fb && !(perk && m.kind !== "join") && <FamilyBadge testID={`chat-family-badge-${m.id}`} fb={fb} size={14} />}
        </View>
      )}
    </Pressable>
  );
});

export const GiftRow = memo(function GiftRow({ e, g }: { e: GiftEvent; g?: Gift }) {
  const st = useChatStyles();
  const { colors } = useTheme();
  return (
    <View testID={`chat-gift-${e.id}`} style={[st.bubble, st.bubbleGold]}>
      <LiquidGoldBorder radius={14} />
      <Avatar uri={e.sender_avatar} name={e.sender_name} size={22} />
      <Text style={st.text}>
        <Text style={[st.name, { color: colors.onSurface }]}>{e.sender_name}</Text>
        <Text style={st.gold}> sent {g?.name ?? "a gift"}{e.combo > 1 ? ` x${e.combo}` : ""}</Text>
      </Text>
      <Icon name="gift" size={14} color={colors.onSurface} />
    </View>
  );
});

// Transparent live chat: smooth scrolling, avatars, host/mod/supporter badges and gift notices.
// People can collapse it to the last few lines, resize it, or hide it for a while.
export function LiveChat({ chat, gifts, catalog, me, topRank, tr, palette, onUser, onLong, collapsed, size, hidden, dim, maxWidth, locked }: {
  chat: Msg[]; gifts: GiftEvent[]; catalog: Record<string, Gift>; me?: string; topRank: Record<string, number>; tr: Record<string, string>; palette?: string[];
  onUser: (m: Msg) => void; onLong: (m: Msg) => void; collapsed: boolean; size: 0 | 1 | 2; hidden: boolean; dim: boolean; maxWidth: number; locked?: boolean;
}) {
  const st = useChatStyles();
  const { colors } = useTheme();
  const list = useRef<FlatList>(null);
  const rows = useMemo<Row[]>(() => [...chat.map((m) => ({ t: "msg" as const, m, at: m.created_at })), ...gifts.map((e) => ({ t: "gift" as const, e, g: catalog[e.gift_id], at: e.created_at }))]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-60), [chat, gifts, catalog]);
  const pal = palette ?? [colors.onSurface];
  if (hidden) {
    return (
      <Pressable testID="chat-show" accessibilityLabel="Show chat" onPress={() => setLiveUI({ chatHidden: false })} style={st.showPill}>
        <Icon name="chatbubble-ellipses-outline" size={14} color={colors.onSurface} /><Text style={st.showText}>Chat</Text>
      </Pressable>
    );
  }
  return (
    <Animated.View entering={FadeIn.duration(180)} style={[{ maxWidth, opacity: dim ? 0 : 1 }]} pointerEvents={dim ? "none" : "box-none"} testID="live-chat">
      {!locked && <View style={st.tools} pointerEvents="box-none">
        <GlassButton testID="chat-collapse-toggle" icon={collapsed ? "chevron-up" : "chevron-down"} label={collapsed ? "Expand chat" : "Collapse chat"} size={32}
          onPress={() => setLiveUI({ chatCollapsed: !collapsed })} />
        {!collapsed && <GlassButton testID="chat-resize" icon="resize-outline" label="Resize chat" size={32} onPress={() => setLiveUI({ chatSize: ((size + 1) % 3) as 0 | 1 | 2 })} />}
        <GlassButton testID="chat-hide" icon="eye-off-outline" label="Hide chat" size={32} onPress={() => setLiveUI({ chatHidden: true })} />
      </View>}
      <FlatList
        ref={list}
        testID="stream-chat-list"
        style={{ maxHeight: collapsed ? 92 : SIZES[size], flexGrow: 0 }}
        data={rows}
        keyExtractor={(r) => (r.t === "msg" ? r.m.id : `g-${r.e.id}`)}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ gap: 4, paddingRight: spacing.sm }}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        ListEmptyComponent={<Text style={st.empty}>Welcome to the chat! Say hello.</Text>}
        renderItem={({ item }) => item.t === "gift" ? <GiftRow e={item.e} g={item.g} />
          : <ChatRow m={item.m} me={me} rank={item.m.user_id ? topRank[item.m.user_id] : undefined} tr={tr[item.m.id]} palette={pal} onUser={onUser} onLong={onLong} />}
      />
    </Animated.View>
  );
}

const useChatStyles = makeStyles((t) => ({
  bubble: { alignSelf: "flex-start", flexDirection: "row", alignItems: "flex-start", gap: 6, maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 5, borderRadius: 14,
    backgroundColor: t.surface + "E0" },
  bubbleGold: { backgroundColor: t.accent4 + "33", borderWidth: StyleSheet.hairlineWidth, borderColor: t.accent4 },
  text: { flexShrink: 1, color: t.onSurface, fontFamily: font, fontSize: 13, lineHeight: 18 },
  name: { fontWeight: "800" },
  gold: { color: t.onSurface, fontWeight: "700" },
  join: { fontStyle: "italic", color: t.muted },
  fam: { fontWeight: "800", fontSize: 11, color: t.onSurface },
  tagHost: { fontSize: 9, fontWeight: "900", color: t.onGold, backgroundColor: t.accent4, letterSpacing: 0.5 },
  tagMod: { fontSize: 9, fontWeight: "900", color: t.onInfo, backgroundColor: t.info, letterSpacing: 0.5 },
  badges: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 },
  rifFor: { color: t.onSurface, fontFamily: font, fontWeight: "800", fontSize: 9, marginLeft: 2 },
  tools: { flexDirection: "row", gap: 14, marginBottom: 6 },
  empty: { color: t.muted, fontFamily: font, fontSize: 13 },
  showPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 36, paddingHorizontal: 12, borderRadius: 18,
    backgroundColor: t.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: t.accent4 },
  showText: { color: t.onSurface, fontFamily: font, fontWeight: "700", fontSize: 12 },
}));
