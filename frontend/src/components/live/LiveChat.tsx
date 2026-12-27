import { memo, useMemo, useRef } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import type { Gift, GiftEvent, LiveState } from "@/src/api";
import { FamilyBadge, FamilyFramedAvatar, type FamilyBadgeData } from "@/src/components/FamilyEmblem";
import { RankTrophy } from "@/src/components/gifts";
import { GlassButton } from "@/src/components/live/Glass";
import { GoldRibbon } from "@/src/components/GoldRibbon";
import { nameTextStyle } from "@/src/components/NameText";
import { Avatar, Icon } from "@/src/components/ui";
import { UT } from "@/src/i18n/patch";
import { LUX, setLiveUI } from "@/src/liveUI";
import { font, spacing } from "@/src/theme";

type Msg = LiveState["chat"][number];
type Row = { t: "msg"; m: Msg } | { t: "gift"; e: GiftEvent; g?: Gift };
// Name colors sit over video, so they stay identical in light and dark mode.
const NAME_COLORS = ["#E8D48A", "#F2B8C6", "#A8D8E8", "#C9E5B0", "#F5C9A0", "#D2C2EE", "#B5E3D0"];
const SIZES = [130, 210, 320];

export const ChatRow = memo(function ChatRow({ m, me, rank, tr, palette, bubble, frame, secLabel, rifFor, onUser, onLong }: {
  m: Msg; me?: string; rank?: number; tr?: string; palette: string[]; bubble?: string; frame?: string; secLabel?: string; rifFor?: string; onUser: (m: Msg) => void; onLong: (m: Msg) => void;
}) {
  const fb = (m as any).fb as (FamilyBadgeData & { chat_color?: string; sub?: boolean }) | null;
  const perk = !!fb?.sub;
  const color = (perk && fb?.chat_color) || palette[[...m.name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % palette.length];
  const special = m.kind === "thank_gift" || m.kind === "scheme_gift" || m.kind === "tier_up";
  return (
    <Pressable testID={`stream-chat-msg-${m.id}`} disabled={!m.user_id || m.user_id === me} onPress={() => onUser(m)} onLongPress={() => onLong(m)}
      style={[c.bubble, special && c.bubbleGold, bubble ? { backgroundColor: bubble } : null, frame ? { borderWidth: 1, borderColor: frame } : null]}>
      {perk && m.kind !== "join" ? <FamilyFramedAvatar testID={`chat-family-avatar-${m.id}`} uri={(m as any).fav} name={m.name} fb={fb!} />
        : m.kind !== "join" && <Avatar uri={m.av} name={m.name} size={22} />}
      <Text style={c.text}>
        {m.is_host && <Text testID={`chat-host-badge-${m.id}`} style={c.tagHost}> HOST </Text>}
        {m.sec && <Text testID={`chat-mod-badge-${m.id}`} style={c.tagMod}> {secLabel ?? "MOD"} </Text>}
        {m.sub && <Text testID="chat-sub-badge" style={{ color: LUX.gold }}>★ </Text>}
        <Text style={[c.name, { color }, nameTextStyle(m.ns)]}>{m.name}</Text>
        {!!m.fam && <Text testID={`chat-family-${m.id}`} style={c.fam}> 👪{m.fam}</Text>}
        {m.kind === "thank_gift" || m.kind === "scheme_gift"
          ? <Text testID={`chat-${m.kind === "thank_gift" ? "thank-gift" : "scheme-gift"}-${m.id}`} style={c.gold}> {m.text}</Text>
          : m.kind === "tier_up" ? <Text testID={`chat-tier-up-${m.id}`} style={c.gold}> {m.text}</Text>
          : m.kind === "join" ? <Text testID={`chat-join-${m.id}`} style={c.join}> {m.sec ? "(security) " : ""}{m.text}</Text>
          : <>  <UT>{tr ?? m.text}</UT>{!!tr && <Text testID={`chat-translated-${m.id}`}> 🌐</Text>}</>}
      </Text>
      {(m.sec || !!rifFor || !!rank || (!!fb && !(perk && m.kind !== "join"))) && (
        <View style={c.badges}>
          {m.sec && <GoldRibbon testID={`chat-security-ribbon-${m.id}`} size={14} />}
          {!!rifFor && <Text testID={`chat-rif-for-${m.id}`} style={c.rifFor}>RΞF for {rifFor}</Text>}
          {!!rank && <RankTrophy rank={rank} testID={`chat-trophy-${m.id}`} />}
          {!!fb && !(perk && m.kind !== "join") && <FamilyBadge testID={`chat-family-badge-${m.id}`} fb={fb} size={14} />}
        </View>
      )}
    </Pressable>
  );
});

export const GiftRow = memo(function GiftRow({ e, g }: { e: GiftEvent; g?: Gift }) {
  return (
    <View testID={`chat-gift-${e.id}`} style={[c.bubble, c.bubbleGold]}>
      <Avatar uri={e.sender_avatar} name={e.sender_name} size={22} />
      <Text style={c.text}>
        <Text style={[c.name, { color: LUX.gold }]}>{e.sender_name}</Text>
        <Text style={c.gold}> sent {g?.name ?? "a gift"}{e.combo > 1 ? ` x${e.combo}` : ""}</Text>
      </Text>
      <Icon name="gift" size={14} color={LUX.gold} />
    </View>
  );
});

// Transparent live chat: smooth scrolling, avatars, host/mod/supporter badges and gift notices.
// People can collapse it to the last few lines, resize it, or hide it for a while.
export function LiveChat({ chat, gifts, catalog, me, topRank, tr, palette, onUser, onLong, collapsed, size, hidden, dim, maxWidth, locked }: {
  chat: Msg[]; gifts: GiftEvent[]; catalog: Record<string, Gift>; me?: string; topRank: Record<string, number>; tr: Record<string, string>; palette?: string[];
  onUser: (m: Msg) => void; onLong: (m: Msg) => void; collapsed: boolean; size: 0 | 1 | 2; hidden: boolean; dim: boolean; maxWidth: number; locked?: boolean;
}) {
  const list = useRef<FlatList>(null);
  const rows = useMemo<Row[]>(() => [...chat.map((m) => ({ t: "msg" as const, m, at: m.created_at })), ...gifts.map((e) => ({ t: "gift" as const, e, g: catalog[e.gift_id], at: e.created_at }))]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-60), [chat, gifts, catalog]);
  const pal = palette ?? NAME_COLORS;
  if (hidden) {
    return (
      <Pressable testID="chat-show" accessibilityLabel="Show chat" onPress={() => setLiveUI({ chatHidden: false })} style={c.showPill}>
        <Icon name="chatbubble-ellipses-outline" size={14} color={LUX.pearl} /><Text style={c.showText}>Chat</Text>
      </Pressable>
    );
  }
  return (
    <Animated.View entering={FadeIn.duration(180)} style={[{ maxWidth, opacity: dim ? 0 : 1 }]} pointerEvents={dim ? "none" : "box-none"} testID="live-chat">
      {!locked && <View style={c.tools} pointerEvents="box-none">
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
        ListEmptyComponent={<Text style={c.empty}>Welcome to the chat! Say hello.</Text>}
        renderItem={({ item }) => item.t === "gift" ? <GiftRow e={item.e} g={item.g} />
          : <ChatRow m={item.m} me={me} rank={item.m.user_id ? topRank[item.m.user_id] : undefined} tr={tr[item.m.id]} palette={pal} onUser={onUser} onLong={onLong} />}
      />
    </Animated.View>
  );
}

const c = StyleSheet.create({
  bubble: { alignSelf: "flex-start", flexDirection: "row", alignItems: "flex-start", gap: 6, maxWidth: "100%", paddingHorizontal: 8, paddingVertical: 5, borderRadius: 14,
    backgroundColor: "rgba(10,10,10,0.38)" },
  bubbleGold: { backgroundColor: "rgba(212,175,55,0.16)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  text: { flexShrink: 1, color: LUX.pearl, fontFamily: font, fontSize: 13, lineHeight: 18, textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 3 },
  name: { fontWeight: "800" },
  gold: { color: LUX.gold, fontWeight: "700" },
  join: { fontStyle: "italic", color: LUX.muted },
  fam: { fontWeight: "800", fontSize: 11, color: LUX.pearl },
  tagHost: { fontSize: 9, fontWeight: "900", color: LUX.obsidian, backgroundColor: LUX.gold, letterSpacing: 0.5 },
  tagMod: { fontSize: 9, fontWeight: "900", color: LUX.pearl, backgroundColor: "rgba(80,120,220,0.85)", letterSpacing: 0.5 },
  badges: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 },
  rifFor: { color: LUX.gold, fontFamily: font, fontWeight: "800", fontSize: 9, marginLeft: 2 },
  tools: { flexDirection: "row", gap: 14, marginBottom: 6 },
  empty: { color: LUX.muted, fontFamily: font, fontSize: 13 },
  showPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 36, paddingHorizontal: 12, borderRadius: 18,
    backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  showText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12 },
});
