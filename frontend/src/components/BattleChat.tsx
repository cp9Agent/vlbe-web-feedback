import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, BattleChatSide, BattleChatSideSettings, BattleChatState, LiveState } from "@/src/api";
import type { Battle } from "@/src/components/LiveBattle";
import { GlassButton } from "@/src/components/live/Glass";
import { ChatRow } from "@/src/components/live/LiveChat";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { playBattleCue } from "@/src/giftSound";
import { LUX } from "@/src/liveUI";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";

type Msg = LiveState["chat"][number];
export type ChatTheme = {
  id: string; label: string; grad: [string, string, string]; accent: string; user: string; bubble: string; border: string;
  particles: string[]; boost: string;
};
export type BattleChatDraft = {
  theme: string; bg: string; bubble: string; username: string; border: string; intensity: number; speed: number;
  transparency: number; density: number; glow: number; depth: number; holo: boolean;
};
type ViewerPrefs = {
  transparency: number | null; animations: boolean; reduceMotion: boolean; hideGifts: boolean; preferred: -1 | 0 | 1; hidden: boolean; muteSfx: boolean;
};
const DEFAULT_PREFS: ViewerPrefs = { transparency: null, animations: true, reduceMotion: false, hideGifts: false, preferred: -1, hidden: false, muteSfx: false };

// 17 cinematic battle-chat themes. Each host picks a theme for their own side only; viewers get theme ids + settings.
export const BATTLE_CHAT_THEMES: ChatTheme[] = [
  { id: "liquid_gold", label: "Liquid Gold", grad: ["#1B1405", "#6B4E12", "#D4AF37"], accent: "#F5B301", user: "#FFE7A3", bubble: "rgba(212,175,55,0.20)", border: "#D4AF37", particles: ["✦", "✧", "◆", "•"], boost: "#FFD970" },
  { id: "inferno", label: "Inferno", grad: ["#120302", "#5C1408", "#FF5A1F"], accent: "#FF6A00", user: "#FFD0A0", bubble: "rgba(255,90,31,0.22)", border: "#FF6A00", particles: ["🔥", "✦", "•", "✧"], boost: "#FFB347" },
  { id: "frozen_kingdom", label: "Frozen Kingdom", grad: ["#071424", "#144C73", "#9BE7FF"], accent: "#7DD3FC", user: "#D7F4FF", bubble: "rgba(125,211,252,0.18)", border: "#9BE7FF", particles: ["❄", "✦", "•", "❅"], boost: "#E0F7FF" },
  { id: "lightning_storm", label: "Lightning Storm", grad: ["#0A0B14", "#2B1B5A", "#8B7CFF"], accent: "#A78BFA", user: "#E4DDFF", bubble: "rgba(139,124,255,0.20)", border: "#A78BFA", particles: ["⚡", "✦", "•", "✧"], boost: "#FFF7A8" },
  { id: "cosmic_void", label: "Cosmic Void", grad: ["#05030F", "#1E104D", "#7C3AED"], accent: "#C084FC", user: "#E9D5FF", bubble: "rgba(124,58,237,0.22)", border: "#C084FC", particles: ["★", "✦", "•", "✧", "☄"], boost: "#F0ABFC" },
  { id: "black_hole", label: "Black Hole", grad: ["#000000", "#17102B", "#4C1D95"], accent: "#8B5CF6", user: "#DDD6FE", bubble: "rgba(76,29,149,0.32)", border: "#8B5CF6", particles: ["✦", "•", "◉", "✧"], boost: "#C4B5FD" },
  { id: "royal_palace", label: "Royal Palace", grad: ["#1C1202", "#5A3A06", "#F5C542"], accent: "#F5C542", user: "#FFE9A8", bubble: "rgba(245,197,66,0.20)", border: "#F5C542", particles: ["👑", "💎", "✦", "✧"], boost: "#FFE27A" },
  { id: "cyberpunk", label: "Cyberpunk", grad: ["#070212", "#3B0764", "#06B6D4"], accent: "#22D3EE", user: "#A5F3FC", bubble: "rgba(6,182,212,0.20)", border: "#22D3EE", particles: ["0", "1", "▮", "✦", "◆"], boost: "#F0ABFC" },
  { id: "ocean_depths", label: "Ocean Depths", grad: ["#02121C", "#064E6B", "#22D3EE"], accent: "#38BDF8", user: "#BAE6FD", bubble: "rgba(56,189,248,0.18)", border: "#38BDF8", particles: ["🫧", "•", "✦", "○"], boost: "#A5F3FC" },
  { id: "dragon_realm", label: "Dragon Realm", grad: ["#0D0503", "#4A1206", "#E25822"], accent: "#FB7185", user: "#FECDD3", bubble: "rgba(226,88,34,0.22)", border: "#FB7185", particles: ["🐉", "🔥", "✦", "•"], boost: "#FDBA74" },
  { id: "celestial_heaven", label: "Celestial Heaven", grad: ["#0B1226", "#3B5B8C", "#FDE68A"], accent: "#FDE68A", user: "#FEF3C7", bubble: "rgba(253,230,138,0.18)", border: "#FDE68A", particles: ["🪶", "✦", "•", "☁"], boost: "#FFF7D6" },
  { id: "shadow_realm", label: "Shadow Realm", grad: ["#060608", "#1F1B2E", "#4B3A6E"], accent: "#9CA3AF", user: "#E5E7EB", bubble: "rgba(31,27,46,0.55)", border: "#9CA3AF", particles: ["•", "✦", "◌", "✧"], boost: "#C4B5FD" },
  { id: "money_rain", label: "Money Rain", grad: ["#06140A", "#14532D", "#4ADE80"], accent: "#4ADE80", user: "#BBF7D0", bubble: "rgba(74,222,128,0.18)", border: "#4ADE80", particles: ["💵", "💰", "✦", "•"], boost: "#FDE68A" },
  { id: "diamond_world", label: "Diamond World", grad: ["#08131A", "#155E75", "#A5F3FC"], accent: "#67E8F9", user: "#CFFAFE", bubble: "rgba(165,243,252,0.18)", border: "#A5F3FC", particles: ["💎", "✦", "✧", "◆"], boost: "#ECFEFF" },
  { id: "cherry_blossom", label: "Cherry Blossom", grad: ["#1A0A12", "#831843", "#F9A8D4"], accent: "#F472B6", user: "#FCE7F3", bubble: "rgba(244,114,182,0.20)", border: "#F9A8D4", particles: ["🌸", "✿", "•", "✦"], boost: "#FBCFE8" },
  { id: "liquid_glass", label: "Liquid Glass", grad: ["#0B1016", "#31414F", "#D7E3EC"], accent: "#E2E8F0", user: "#F8FAFC", bubble: "rgba(255,255,255,0.16)", border: "#E2E8F0", particles: ["✦", "◇", "•", "✧"], boost: "#FFFFFF" },
  { id: "holographic_aura", label: "Holographic Aura", grad: ["#10061C", "#5B21B6", "#2DD4BF"], accent: "#5EEAD4", user: "#CCFBF1", bubble: "rgba(94,234,212,0.16)", border: "#5EEAD4", particles: ["✦", "✧", "◆", "•"], boost: "#F0ABFC" },
];
const THEME_BY_ID = Object.fromEntries(BATTLE_CHAT_THEMES.map((t) => [t.id, t]));

const BG_SWATCHES = ["#0A0A0A", "#111827", "#1F0A0A", "#0A1F1F", "#1A0B2E", "#14210B", "#2A1608", "#0F172A"];
const BUBBLE_SWATCHES = ["rgba(10,10,10,0.45)", "rgba(212,175,55,0.20)", "rgba(255,59,107,0.22)", "rgba(59,130,246,0.22)", "rgba(168,85,247,0.24)", "rgba(20,184,166,0.22)"];
const USER_SWATCHES = ["#E8D48A", "#F5B301", "#FF6B8A", "#7DD3FC", "#C4B5FD", "#86EFAC", "#FFFFFF"];
const BORDER_SWATCHES = ["#D4AF37", "#FF3B6B", "#3B82F6", "#A855F7", "#22D3EE", "#F5F5F5", "#34D399"];

export function resolveChatTheme(themeId?: string | null, settings?: Record<string, string | number | boolean> | null): BattleChatDraft {
  const t = THEME_BY_ID[themeId || "liquid_gold"] || BATTLE_CHAT_THEMES[0];
  const num = (k: string, fallback: number) => (typeof settings?.[k] === "number" ? (settings![k] as number) : fallback);
  const str = (k: string, fallback: string) => (typeof settings?.[k] === "string" ? (settings![k] as string) : fallback);
  return {
    theme: t.id, bg: str("bg", t.grad[0]), bubble: str("bubble", t.bubble), username: str("username", t.user), border: str("border", t.border),
    intensity: num("intensity", 1), speed: num("speed", 1), transparency: num("transparency", 1), density: num("density", 1),
    glow: num("glow", 1), depth: num("depth", 1), holo: settings?.holo === false ? false : true,
  };
}
const themeOf = (draft: BattleChatDraft) => THEME_BY_ID[draft.theme] || BATTLE_CHAT_THEMES[0];
const bgAlpha = (t: number) => [0.34, 0.58, 0.86][Math.max(0, Math.min(2, Math.round(t)))] ?? 0.58;
const handle = (u?: { username?: string; name?: string } | null) => `@${u?.username || u?.name || "streamer"}`;

function useCountdown(iso: string | null | undefined, on: boolean) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on || !iso) return;
    const tick = () => setN(Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [iso, on]);
  return n;
}

// Lightweight animated background: gradient, drifting theme particles, holographic sheen and event pulses.
// No video, textures or extra streams: only transforms/opacity on a few small glyphs, with a static fallback.
function Particle({ i, glyph, color, width, height, speed, amount, active }: {
  i: number; glyph: string; color: string; width: number; height: number; speed: number; amount: number; active: boolean;
}) {
  const p = useSharedValue(0);
  useEffect(() => {
    if (!active) { cancelAnimation(p); p.value = 0.35; return; }
    p.value = 0;
    p.value = withRepeat(withTiming(1, { duration: Math.max(1800, (4200 + (i % 5) * 850) / Math.max(0.3, speed)), easing: Easing.linear }), -1, false);
  }, [active, speed, i]);
  const st = useAnimatedStyle(() => ({
    transform: [{ translateY: -(p.value * (height + 70)) }, { translateX: Math.sin((p.value + i) * 6.28) * 12 }, { scale: 0.7 + amount * 0.45 }],
    opacity: active ? (0.2 + amount * 0.5) * Math.sin(Math.PI * Math.min(1, p.value + 0.08)) + 0.08 : 0.25,
  }));
  return (
    <Animated.Text pointerEvents="none" style={[{ position: "absolute", left: ((i * 41) % 92) / 100 * width, top: ((i * 57) % 96) / 100 * height, fontSize: 11 + (i % 4) * 3, color, textShadowColor: color, textShadowRadius: 6 }, st]}>
      {glyph}
    </Animated.Text>
  );
}

export function BattleChatBackdrop({ draft, width, height, active, fx, compact }: {
  draft: BattleChatDraft; width: number; height: number; active: boolean; fx?: { kind: string; key: number } | null; compact?: boolean;
}) {
  const t = themeOf(draft);
  const sheen = useSharedValue(0);
  const fxV = useSharedValue(0);
  const lastFx = useRef(0);
  const speed = Math.max(0.3, draft.speed);
  const amount = Math.max(0.2, draft.intensity);
  useEffect(() => {
    if (!active) { cancelAnimation(sheen); sheen.value = 0.5; return; }
    sheen.value = 0;
    sheen.value = withRepeat(withTiming(1, { duration: Math.max(1200, 5200 / speed), easing: Easing.linear }), -1, false);
  }, [active, speed]);
  useEffect(() => {
    if (!fx || fx.key === lastFx.current) return;
    lastFx.current = fx.key;
    if (!active) return;
    fxV.value = 0;
    fxV.value = withSequence(withTiming(1, { duration: fx.kind === "gift" ? 260 : 160 }), withTiming(0, { duration: fx.kind === "gift" ? 950 : 650 }));
  }, [fx?.key, active]);
  const sheenSt = useAnimatedStyle(() => ({ transform: [{ translateX: -width * 0.5 + sheen.value * width * 2 }, { rotate: "18deg" }] }));
  const fxSt = useAnimatedStyle(() => ({ opacity: fxV.value * 0.32 * amount }));
  const novaSt = useAnimatedStyle(() => ({ opacity: fxV.value * 0.55, transform: [{ scale: 0.35 + fxV.value * 2.1 }] }));
  const count = compact ? 4 : Math.max(2, Math.round(draft.density * 6));
  const particles = Array.from({ length: count }, (_, i) => i);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: bgAlpha(draft.transparency), overflow: "hidden", borderRadius: radius.md }]}>
      <LinearGradient colors={[draft.bg, t.grad[1], t.grad[2]]} locations={[0, 0.62, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "#000000", opacity: Math.max(0, 0.35 - draft.glow * 0.08) }]} />
      {particles.map((i) => (
        <Particle key={i} i={i} glyph={t.particles[i % t.particles.length]} color={i % 3 === 0 ? draft.username : t.accent} width={width} height={height} speed={speed} amount={amount} active={active} />
      ))}
      {draft.holo && (
        <Animated.View style={[{ position: "absolute", top: -height * 0.4, bottom: -height * 0.4, width: Math.max(36, width * 0.22), backgroundColor: "rgba(255,255,255,0.12)" }, sheenSt]} />
      )}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: t.boost }, fxSt]} />
      <Animated.View pointerEvents="none" style={[s.nova, { backgroundColor: t.boost, shadowColor: t.boost }, novaSt]} />
    </View>
  );
}

function VictorySpark({ i }: { i: number }) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = 0;
    v.value = withRepeat(withTiming(1, { duration: 1500 + (i % 4) * 450, easing: Easing.out(Easing.quad) }), -1, false);
  }, [i]);
  const st = useAnimatedStyle(() => ({
    opacity: 1 - v.value,
    transform: [{ translateY: -(v.value * 90) - 20 }, { translateX: Math.sin((v.value + i) * 5) * 26 }, { scale: 0.8 + i * 0.06 }],
  }));
  return <Animated.Text pointerEvents="none" style={[{ position: "absolute", bottom: 14, left: `${(i * 17) % 90}%`, fontSize: 14 }, st]}>{"👑🏆✨💎⭐"[i % 5]}</Animated.Text>;
}

function VictoryOverlay({ side, battle, draft, active }: { side: BattleChatSide; battle: Battle; draft: BattleChatDraft; active: boolean }) {
  const sc = useSharedValue(0.7);
  useEffect(() => { sc.value = withSpring(1, { damping: 9, stiffness: 140 }); }, []);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: sc.value }] }));
  const won = battle.winner === side.index;
  const tie = battle.winner === -1;
  const t = themeOf(draft);
  const top = (battle.supporters?.[side.index] ?? []).filter((x) => x.coins > 0).slice(0, 3);
  const mvp = top.find((x) => x.mvp) ?? top[0];
  const finalScore = battle.sides[side.index]?.score ?? 0;
  return (
    <View testID={won ? "battle-chat-victory" : "battle-chat-complete"} pointerEvents="none" style={[StyleSheet.absoluteFill, s.victoryWrap, { borderColor: won ? LUX.gold : draft.border }]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(4,4,6,0.72)" }]} />
      {won && active && [0, 1, 2, 3, 4, 5].map((i) => <VictorySpark key={i} i={i} />)}
      <Animated.View style={[{ alignItems: "center", gap: 3, paddingHorizontal: 6 }, st]}>
        <Text style={[s.victoryTitle, { color: won ? LUX.gold : LUX.pearl, textShadowColor: won ? t.boost : "transparent" }]}>{won ? "VICTORY" : tie ? "DRAW" : "BATTLE COMPLETE"}</Text>
        {won ? (
          <>
            <Text style={s.victoryCrowns}>👑 🏆 👑</Text>
            <Text testID="battle-chat-final-score" style={s.victoryScore}>{finalScore.toLocaleString("en-US")} pts</Text>
            {!!mvp && <Text testID="battle-chat-top-supporter" numberOfLines={1} style={s.victorySup}>👑 Top supporter: {mvp.user.name} · {mvp.coins.toLocaleString("en-US")} coins</Text>}
            <Text style={[s.victorySub, { color: t.user }]}>Holographic victory · {t.label}</Text>
          </>
        ) : (
          <>
            <Text style={s.victoryCrowns}>{tie ? "🤝" : "🎗"}</Text>
            <Text testID="battle-chat-final-score" style={s.victoryScore}>{finalScore.toLocaleString("en-US")} pts</Text>
            <Text style={s.victorySub}>Respect to both teams. Great fight!</Text>
          </>
        )}
      </Animated.View>
    </View>
  );
}

function ChatSide({ side, chat, battle, me, tr, topRank, prefs, animOn, fx, onUser, onLong, width, pausedAll, latestSignal, onResume }: {
  side: BattleChatSide; chat: BattleChatState; battle: Battle; me?: string; tr: Record<string, string>; topRank: Record<string, number>;
  prefs: ViewerPrefs; animOn: boolean; fx: { kind: string; key: number } | null; width: number;
  pausedAll: boolean; latestSignal: number; onResume: () => void;
  onUser: (m: Msg) => void; onLong: (m: Msg) => void;
}) {
  const list = useRef<FlatList<Msg>>(null);
  const [showLatest, setShowLatest] = useState(false);
  const paused = pausedAll;
  useEffect(() => {
    if (latestSignal > 0) { list.current?.scrollToEnd({ animated: true }); setShowLatest(false); }
  }, [latestSignal]);
  const draft = useMemo(() => {
    const base = resolveChatTheme(side.theme?.theme, side.theme?.settings);
    return prefs.transparency !== null ? { ...base, transparency: prefs.transparency } : base;
  }, [side.theme, prefs.transparency]);
  const t = themeOf(draft);
  const isPreferred = prefs.preferred === side.index;
  const dimmed = prefs.preferred !== -1 && !isPreferred;
  const messages = useMemo(
    () => side.chat.filter((m) => !(prefs.hideGifts && (m.kind === "thank_gift" || m.kind === "scheme_gift" || m.kind === "gift" || m.kind === "tier_up"))),
    [side.chat, prefs.hideGifts],
  );
  const scrollLatest = (animated = true) => { list.current?.scrollToEnd({ animated }); setShowLatest(false); };
  const onScroll = (e: any) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const away = contentOffset.y + layoutMeasurement.height < contentSize.height - 28;
    if (away !== showLatest) setShowLatest(away);
  };
  const palette = useMemo(() => [draft.username, t.accent, draft.border, LUX.pearl], [draft.username, t.accent, draft.border]);
  return (
    <View testID={`battle-chat-side-${side.index}`} style={[s.side, { borderColor: draft.border, shadowColor: t.accent, opacity: dimmed ? 0.58 : 1 }, isPreferred && { borderWidth: 2.2, borderColor: LUX.gold }]}>
      <BattleChatBackdrop draft={draft} width={width} height={260} active={animOn} fx={fx} />
      <View style={s.sideHead}>
        <Avatar uri={side.host?.avatar} name={side.host?.name} size={20} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[s.sideHost, { color: draft.username }]}>{handle(side.host)}</Text>
          <Text numberOfLines={1} style={s.sideMeta}>{side.index === 0 ? "RED" : "BLUE"} TEAM · {side.mode === "split" ? "🔒 SPLIT" : "MERGED"}{side.team.length ? ` · +${side.team.length}` : ""}</Text>
          {!!(side.rifs?.length) && (
            <Text numberOfLines={1} testID={`battle-chat-rifs-${side.index}`} style={s.rifLine}>RΞF: {(side.rifs ?? []).slice(0, 3).map((u) => `@${u.username || u.name}`).join(" ")}{(side.rifs?.length ?? 0) > 3 ? ` +${side.rifs!.length - 3}` : ""}</Text>
          )}
          {(!!side.settings?.followers_only || (side.settings?.slow_sec ?? 0) > 0) && (
            <Text numberOfLines={1} testID={`battle-chat-rules-${side.index}`} style={s.ruleLine}>
              {[side.settings?.followers_only ? "Followers only" : "", (side.settings?.slow_sec ?? 0) > 0 ? `Slow mode ${side.settings!.slow_sec}s` : ""].filter(Boolean).join(" · ")}
            </Text>
          )}
        </View>
      </View>
      <FlatList
        ref={list}
        testID={`battle-chat-list-${side.index}`}
        style={s.msgList}
        data={messages}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => { if (!paused && !prefs.hidden) scrollLatest(true); }}
        onScroll={onScroll}
        scrollEventThrottle={64}
        contentContainerStyle={{ gap: 4, padding: 6, paddingTop: 2 }}
        showsVerticalScrollIndicator={false}
        removeClippedSubviews
        onTouchStart={() => { if (!paused) setShowLatest(false); }}
        ListEmptyComponent={<Text style={s.emptyChat}>Welcome to @{side.host?.username || "streamer"}&apos;s chat! Say hello.</Text>}
        renderItem={({ item: raw }) => {
          const battleRif = raw.rif_side !== null && raw.rif_side !== undefined;
          const item = battleRif && !raw.sec ? { ...raw, sec: true } : raw;
          const rifFor = raw.rif_host ? raw.rif_host : (item.sec && side.host ? handle(side.host) : undefined);
          return (
            <ChatRow m={item} me={me} palette={palette} bubble={draft.bubble} frame={draft.border} rank={item.user_id ? topRank[item.user_id] : undefined}
              tr={tr[item.id]} secLabel="RΞF" rifFor={battleRif || item.sec ? rifFor : undefined} onUser={onUser} onLong={onLong} />
          );
        }}
      />
      {!prefs.hidden && (showLatest || paused) && (
        <Pressable testID={`battle-chat-side-latest-${side.index}`} accessibilityLabel="Return to latest messages" onPress={() => { onResume(); scrollLatest(true); }} style={s.latestChip}>
          <Icon name="arrow-down" size={11} color={LUX.obsidian} /><Text style={s.latestText}>Latest</Text>
        </Pressable>
      )}
      {battle.status === "ended" && <VictoryOverlay side={side} battle={battle} draft={draft} active={animOn} />}
      {/* Pause state is controlled from the toolbar; keep a hidden marker for accessibility/tests */}
      {paused && <View testID={`battle-chat-paused-${side.index}`} style={{ position: "absolute", top: 4, right: 4, width: 1, height: 1 }} />}
      {isPreferred && <View pointerEvents="none" style={[s.prefGlow, { borderColor: LUX.gold }]} />}
    </View>
  );
}

function OptionChips<T extends string | number>({ label, options, value, onChange, testID }: {
  label: string; options: [string, T][]; value: T; onChange: (v: T) => void; testID: string;
}) {
  const sh = useSheetStyles();
  const { colors } = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={sh.optLabel}>{label}</Text>
      <View style={sh.chipRow}>
        {options.map(([l, v]) => {
          const on = v === value;
          return (
            <Pressable key={String(v)} testID={`${testID}-${String(v)}`} accessibilityRole="button" accessibilityLabel={`${label}: ${l}`} accessibilityState={{ selected: on }} onPress={() => onChange(v)}
              style={[sh.optChip, on && sh.optChipOn]}>
              <Text style={[sh.optChipText, on && { color: colors.onGold }]}>{l}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Swatches({ label, colors, value, onChange, testID }: { label: string; colors: string[]; value: string; onChange: (v: string) => void; testID: string }) {
  const sh = useSheetStyles();
  return (
    <View style={{ gap: 4 }}>
      <Text style={sh.optLabel}>{label}</Text>
      <View style={sh.chipRow}>
        {colors.map((c, i) => (
          <Pressable key={`${c}-${i}`} testID={`${testID}-${i}`} accessibilityRole="button" accessibilityLabel={`${label} ${i + 1}`} accessibilityState={{ selected: value === c }} onPress={() => onChange(c)}
            style={[sh.swatch, { backgroundColor: c }, value === c && sh.swatchOn]} />
        ))}
      </View>
    </View>
  );
}

// Battle chat: merged side-by-side by default, independent scrolling, one theme per host, viewer controls,
// event-reactive backgrounds and victory animations inside each host's chat area.
export function BattleChat({ battle, chat, me, tr, topRank, onUser, onLong, onChange, targetSid, onTarget, width }: {
  battle: Battle; chat: BattleChatState; me?: string; tr: Record<string, string>; topRank: Record<string, number>;
  onUser: (m: Msg, streamId: string) => void; onLong: (m: Msg) => void; onChange: () => void; targetSid: string | null; onTarget: (sid: string | null) => void; width: number;
}) {
  const sh = useSheetStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [prefs, setPrefs] = useState<ViewerPrefs>(DEFAULT_PREFS);
  const prefKey = me ? `battle.chat.prefs.${me}` : "";
  const [enlarged, setEnlarged] = useState(false);
  const [pausedAll, setPausedAll] = useState(false);
  const [latestSignal, setLatestSignal] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [tab, setTab] = useState<"controls" | "moderation" | "theme">("controls");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Settings changes are optimistic and sent one at a time, so quick taps never race or reset each other.
  const [optimisticSettings, setOptimisticSettings] = useState<Partial<BattleChatSideSettings> | null>(null);
  const optimisticSettingsRef = useRef<Partial<BattleChatSideSettings>>({});
  const settingsQueue = useRef<{ patch: Partial<BattleChatSideSettings>; side: number }[]>([]);
  const settingsPump = useRef(false);
  const ownSide = chat.sides.find((s) => s.index === chat.you_side) ?? chat.sides[0];
  const sideSettings: BattleChatSideSettings = { ...(ownSide?.settings ?? { slow_sec: 0, followers_only: false, sounds: true }), ...(optimisticSettings ?? {}) };
  useEffect(() => {
    if (!optimisticSettings || !ownSide) return;
    const saved = ownSide.settings ?? { slow_sec: 0, followers_only: false, sounds: true };
    const matches = (Object.keys(optimisticSettings) as (keyof BattleChatSideSettings)[]).every((k) => saved[k] === optimisticSettings[k]);
    if (matches && !settingsPump.current && !settingsQueue.current.length) {
      optimisticSettingsRef.current = {};
      setOptimisticSettings(null);
    }
  }, [ownSide, optimisticSettings]);
  const baseDraft = useMemo(() => resolveChatTheme(ownSide?.theme?.theme, ownSide?.theme?.settings), [ownSide?.theme]);
  const [draft, setDraft] = useState<BattleChatDraft>(baseDraft);
  const [presets, setPresets] = useState<{ id: string; name: string; draft: BattleChatDraft }[]>([]);
  const presetKey = me ? `battle.chat.presets.${me}` : "";
  const [fx, setFx] = useState<{ kind: string; key: number } | null>(null);
  const fxKey = useRef(0);
  const tracker = useRef<{ score: number; gifts: number; leader: number; sideScores: [number, number]; sideGifts: [number, number] } | null>(null);
  const lastCountdown = useRef(-1);
  const secs = useCountdown(battle.ends_at, battle.status === "live");
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const sideSoundOn = (idx: number) => { const sd = chatRef.current.sides.find((x) => x.index === idx); return !!sd && sd.settings?.sounds !== false; };

  // Load local viewer preferences and saved host presets; none of these change the experience for other people.
  useEffect(() => {
    if (!prefKey) return;
    storage.getItem(prefKey, "").then((raw) => {
      if (typeof raw === "string" && raw) { try { setPrefs((p) => ({ ...DEFAULT_PREFS, ...JSON.parse(raw) })); } catch {} }
    }).catch(() => {});
  }, [prefKey]);
  useEffect(() => {
    if (!presetKey) return;
    storage.getItem(presetKey, "").then((raw) => {
      if (typeof raw === "string" && raw) { try { const a = JSON.parse(raw); if (Array.isArray(a)) setPresets(a); } catch {} }
    }).catch(() => {});
  }, [presetKey]);
  const savePrefs = (patch: Partial<ViewerPrefs>) => {
    setPrefs((p) => {
      const n = { ...p, ...patch };
      if (prefKey) storage.setItem(prefKey, JSON.stringify(n)).catch(() => {});
      return n;
    });
  };
  const animOn = prefs.animations && !prefs.reduceMotion;

  // Verified battle events drive background effects: score increase, gift points, lead change and final countdown.
  const s0 = battle.sides[0], s1 = battle.sides[1];
  const total = s0.score + s1.score;
  const gifts = s0.gift_points + s1.gift_points;
  const leader = s0.score === s1.score ? -1 : s0.score > s1.score ? 0 : 1;
  useEffect(() => {
    const prev = tracker.current;
    const sideScores: [number, number] = [s0.score, s1.score];
    const sideGifts: [number, number] = [s0.gift_points, s1.gift_points];
    tracker.current = { score: total, gifts, leader, sideScores, sideGifts };
    if (!prev) return;
    let kind: "" | "gift" | "score" | "lead" = "";
    let side = 0;
    if (gifts > prev.gifts) {
      kind = "gift";
      side = sideGifts[0] > prev.sideGifts[0] ? 0 : 1;
    } else if (total > prev.score) {
      kind = prev.leader !== -1 && leader !== prev.leader ? "lead" : "score";
      side = sideScores[0] > prev.sideScores[0] ? 0 : 1;
    }
    if (kind) {
      fxKey.current += 1;
      setFx({ kind, key: fxKey.current });
      if (!prefsRef.current.muteSfx && sideSoundOn(side)) playBattleCue(kind);
    }
  }, [total, gifts, leader, s0.score, s1.score, s0.gift_points, s1.gift_points]);
  useEffect(() => {
    if (battle.status !== "live" || secs <= 0 || secs > 10 || secs === lastCountdown.current) return;
    lastCountdown.current = secs;
    fxKey.current += 1;
    setFx({ kind: "countdown", key: fxKey.current });
    if (!prefsRef.current.muteSfx && (sideSoundOn(0) || sideSoundOn(1))) playBattleCue("countdown");
  }, [secs, battle.status]);
  useEffect(() => { if (battle.status === "live") lastCountdown.current = -1; }, [battle.status]);
  useEffect(() => {
    if (battle.status === "ended") {
      fxKey.current += 1;
      setFx({ kind: "victory", key: fxKey.current });
      const w = battle.winner;
      const idx = w !== null && w !== undefined && w >= 0 ? w : -1;
      if (!prefsRef.current.muteSfx && (idx === -1 ? (sideSoundOn(0) || sideSoundOn(1)) : sideSoundOn(idx))) playBattleCue(idx === -1 ? "complete" : "victory");
    }
  }, [battle.status]);
  // New messages trigger a soft cue; initial history never plays sounds. Each host can turn cues off for their side.
  const seenMsgs = useRef<Set<string> | null>(null);
  const msgSig = chat.sides.map((sd) => `${sd.index}:${sd.chat.length}:${sd.chat[sd.chat.length - 1]?.id ?? ""}`).join("|");
  useEffect(() => {
    const cs = chatRef.current.sides;
    if (!seenMsgs.current) { seenMsgs.current = new Set(cs.flatMap((sd) => sd.chat.map((m) => m.id))); return; }
    let fresh = false;
    for (const sd of cs) {
      for (const m of sd.chat) {
        if (seenMsgs.current.has(m.id)) continue;
        seenMsgs.current.add(m.id);
        if (m.user_id && m.user_id !== me && m.kind !== "join" && sd.settings?.sounds !== false) fresh = true;
      }
    }
    if (fresh && !prefsRef.current.muteSfx) playBattleCue("message");
  }, [msgSig, me]);

  // The target side falls back to our own live whenever the opponent's chat is hidden by a split.
  const effectiveTarget = chat.sides.find((s) => s.stream_id === targetSid) ?? ownSide ?? chat.sides[0];
  const openSheet = (next: "controls" | "moderation" | "theme") => { setTab(next); if (next === "theme") setDraft(baseDraft); setSheetOpen(true); };

  if (prefs.hidden) {
    return (
      <Pressable testID="battle-chat-show" accessibilityLabel="Show battle chat" onPress={() => savePrefs({ hidden: false })} style={s.showPill}>
        <Icon name="chatbubble-ellipses-outline" size={14} color={LUX.pearl} /><Text style={s.showText}>Show battle chat</Text>
      </Pressable>
    );
  }

  const toggleMode = async () => {
    if (busyRef.current || !ownSide) return;
    busyRef.current = true;
    setBusy(true);
    const cur = chat.modes[chat.you_side];
    try {
      await api(`/battles/${battle.battle_id}/chat-mode`, { method: "POST", body: { mode: cur === "merged" ? "split" : "merged" } });
      toast(cur === "merged" ? "Your chat is split: only your live community can see it" : "Your chat is merged side by side again");
      onChange();
    } catch (e: any) { toast(e.message); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const pumpSideSettings = async () => {
    if (settingsPump.current) return;
    settingsPump.current = true;
    let changed = false;
    try {
      while (settingsQueue.current.length) {
        const next = settingsQueue.current.shift()!;
        // Send only the changed setting; `side` tells the backend which host side (needed for platform admins).
        await api(`/battles/${battle.battle_id}/chat-settings`, { method: "POST", body: { ...next.patch, side: next.side } });
        changed = true;
      }
    } catch (e: any) {
      settingsQueue.current = [];
      optimisticSettingsRef.current = {};
      setOptimisticSettings(null);
      toast(e.message);
      onChange();
    }
    settingsPump.current = false;
    if (changed) {
      toast("Chat moderation updated for your side");
      onChange();
    }
  };
  const saveSideSettings = (patch: Partial<BattleChatSideSettings>) => {
    if (!ownSide) return;
    optimisticSettingsRef.current = { ...optimisticSettingsRef.current, ...patch };
    setOptimisticSettings(optimisticSettingsRef.current);
    settingsQueue.current.push({ patch, side: chatRef.current.you_side });
    void pumpSideSettings();
  };
  const applyTheme = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const { theme, ...settings } = draft;
      await api(`/battles/${battle.battle_id}/chat-theme`, { method: "POST", body: { theme, settings } });
      toast("Theme applied to your battle chat");
      setSheetOpen(false);
      onChange();
    } catch (e: any) { toast(e.message); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const savePreset = () => {
    if (!presetKey) return;
    const next = [...presets.filter((p) => p.draft.theme !== draft.theme || JSON.stringify(p.draft) !== JSON.stringify(draft)), { id: `p${Date.now().toString(36)}`, name: themeOf(draft).label, draft }].slice(-10);
    setPresets(next);
    storage.setItem(presetKey, JSON.stringify(next)).catch(() => {});
    toast("Theme saved as a preset");
  };
  const pickTheme = (id: string) => {
    const base = resolveChatTheme(id);
    setDraft({ ...base, intensity: draft.intensity, speed: draft.speed, density: draft.density, glow: draft.glow, depth: draft.depth, holo: draft.holo, transparency: draft.transparency });
  };
  const paneH = enlarged ? 330 : 210;
  const sideW = chat.sides.length > 1 ? Math.max(120, (width - 8) / 2) : width;

  return (
    <View testID="battle-chat" style={{ width, gap: 5 }}>
      <View style={s.toolbar}>
        <GlassButton testID="battle-chat-hide" icon="eye-off-outline" label="Hide battle chat" size={30} onPress={() => savePrefs({ hidden: true })} />
        <GlassButton testID="battle-chat-enlarge" icon="resize-outline" label={enlarged ? "Shrink battle chat" : "Enlarge battle chat"} size={30} on={enlarged} onPress={() => setEnlarged((v) => !v)} />
        <GlassButton testID="battle-chat-pause" icon={pausedAll ? "play" : "pause"} label={pausedAll ? "Resume automatic scrolling" : "Pause automatic scrolling"} size={30} on={pausedAll}
          onPress={() => setPausedAll((v) => !v)} />
        <GlassButton testID="battle-chat-latest" icon="arrow-down" label="Jump to latest messages" size={30}
          onPress={() => { setPausedAll(false); setLatestSignal((n) => n + 1); }} />
        <GlassButton testID="battle-chat-settings" icon="options-outline" label="Battle chat controls" size={30} on={sheetOpen} onPress={() => openSheet("controls")} />
        {(chat.can_moderate || chat.can_manage) && (
          <GlassButton testID="battle-chat-moderation" icon="shield-checkmark-outline" label="Battle chat moderation" size={30} on={sheetOpen && tab === "moderation"} onPress={() => openSheet("moderation")} />
        )}
        {chat.can_manage && (
          <>
            <GlassButton testID="battle-chat-theme" icon="color-palette-outline" label="Customize your battle chat theme" size={30} onPress={() => openSheet("theme")} />
            <GlassButton testID="battle-chat-mode" icon="swap-horizontal-outline" label={chat.modes[chat.you_side] === "merged" ? "Split your chat to your community" : "Merge chats side by side"} size={30}
              on={chat.modes[chat.you_side] === "split"} disabled={busy} onPress={toggleMode} />
            <View style={s.modeTag}><Text style={s.modeTagText}>{chat.modes[chat.you_side] === "split" ? "SPLIT" : "MERGED"}</Text></View>
          </>
        )}
      </View>

      {chat.sides.length > 1 && (
        <View testID="battle-chat-target-row" style={s.targetRow}>
          <Text style={s.targetLabel}>Send to</Text>
          {chat.sides.map((sd) => {
            const on = effectiveTarget?.stream_id === sd.stream_id;
            return (
              <Pressable key={sd.stream_id} testID={`battle-chat-target-${sd.index}`} accessibilityRole="button" accessibilityLabel={`Send chat to ${handle(sd.host)}`} accessibilityState={{ selected: on }}
                onPress={() => onTarget(sd.stream_id)} style={[s.targetChip, { borderColor: on ? LUX.gold : "rgba(255,255,255,0.22)" }, on && { backgroundColor: "rgba(212,175,55,0.20)" }]}>
                <Avatar uri={sd.host?.avatar} name={sd.host?.name} size={16} />
                <Text numberOfLines={1} style={[s.targetText, on && { color: LUX.gold }]}>{handle(sd.host)}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {chat.sides.length === 1 && chat.modes[chat.you_side] === "split" && (
        <View testID="battle-chat-split-note" style={s.splitNote}><Icon name="lock-closed" size={11} color={LUX.gold} /><Text style={s.splitNoteText}>Split chat · only your live community sees this chat</Text></View>
      )}
      {chat.sides.length === 1 && chat.modes[chat.you_side] !== "split" && (
        <View testID="battle-chat-opponent-split" style={s.splitNote}><Icon name="lock-closed" size={11} color={LUX.pearl} /><Text style={s.splitNoteText}>The other host split their chat · private to their community</Text></View>
      )}

      <View style={[s.panes, { height: paneH }]}>
        {chat.sides.map((sd) => (
          <ChatSide key={sd.stream_id} side={sd} chat={chat} battle={battle} me={me} tr={tr} topRank={topRank} prefs={prefs} animOn={animOn} fx={fx}
            onUser={(m) => onUser(m, sd.stream_id)} onLong={onLong} width={sideW} pausedAll={pausedAll} latestSignal={latestSignal} onResume={() => setPausedAll(false)} />
        ))}
      </View>

      <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={() => setSheetOpen(false)} supportedOrientations={["portrait", "landscape"]}>
        <Pressable style={sh.dim} accessibilityLabel="Close" onPress={() => setSheetOpen(false)} />
        <View testID="battle-chat-sheet" style={[sh.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <View style={sh.sheetHead}>
            <Text style={sh.sheetTitle}>{tab === "theme" ? "Battle chat theme" : tab === "moderation" ? "Host moderation" : "Chat controls"}</Text>
            <GlassButton adaptive testID="battle-chat-sheet-close" icon="close" label="Close" size={34} onPress={() => setSheetOpen(false)} />
          </View>
          {(chat.can_manage || chat.can_moderate) && (
            <View style={sh.tabRow}>
              {((chat.can_manage ? ["controls", "moderation", "theme"] : ["controls", "moderation"]) as ("controls" | "moderation" | "theme")[]).map((k) => (
                <Pressable key={k} testID={`battle-chat-tab-${k}`} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} onPress={() => openSheet(k)} style={[sh.tabChip, tab === k && sh.tabChipOn]}>
                  <Text style={[sh.optChipText, tab === k && { color: colors.onGold }]}>{k === "controls" ? "Viewer controls" : k === "moderation" ? "Moderation" : "Host theme"}</Text>
                </Pressable>
              ))}
            </View>
          )}
          <ScrollView style={{ maxHeight: 430 }} contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.md }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {tab === "theme" && chat.can_manage ? (
              <>
                <View style={sh.preview}>
                  <BattleChatBackdrop draft={draft} width={300} height={150} active={animOn} compact />
                  <View style={sh.previewBody} pointerEvents="none">
                    <Text style={[sh.previewName, { color: draft.username }]}>{handle(ownSide?.host)} · your chat</Text>
                    <View style={[sh.previewBubble, { backgroundColor: draft.bubble, borderColor: draft.border }]}>
                      <Text style={sh.previewText}>Live from my side of the battle! ⚔️</Text>
                    </View>
                  </View>
                  <View style={sh.previewTag}><Text style={sh.previewTagText}>LIVE PREVIEW · {themeOf(draft).label}</Text></View>
                </View>
                <View style={{ gap: 5 }}>
                  <Text style={sh.optLabel}>Themes</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingRight: spacing.sm }}>
                    {BATTLE_CHAT_THEMES.map((t) => {
                      const on = draft.theme === t.id;
                      return (
                        <Pressable key={t.id} testID={`battle-theme-${t.id}`} accessibilityRole="button" accessibilityLabel={`${t.label} theme`} accessibilityState={{ selected: on }} onPress={() => pickTheme(t.id)} style={[sh.themeChip, on && { borderColor: t.accent }]}>
                          <LinearGradient colors={[t.grad[0], t.grad[1], t.grad[2]]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={sh.themeSwatch} />
                          <Text numberOfLines={1} style={[sh.themeChipText, on && { color: colors.onSurface }]}>{t.label}</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
                <Swatches label="Background color" colors={BG_SWATCHES} value={draft.bg} onChange={(bg) => setDraft((d) => ({ ...d, bg }))} testID="battle-bg" />
                <Swatches label="Message bubble color" colors={BUBBLE_SWATCHES} value={draft.bubble} onChange={(bubble) => setDraft((d) => ({ ...d, bubble }))} testID="battle-bubble" />
                <Swatches label="Username color" colors={USER_SWATCHES} value={draft.username} onChange={(username) => setDraft((d) => ({ ...d, username }))} testID="battle-username" />
                <Swatches label="Chat border color" colors={BORDER_SWATCHES} value={draft.border} onChange={(border) => setDraft((d) => ({ ...d, border }))} testID="battle-border" />
                <OptionChips label="Animation intensity" options={[["Low", 0.6], ["Medium", 1], ["High", 1.6]]} value={draft.intensity} onChange={(intensity) => setDraft((d) => ({ ...d, intensity }))} testID="battle-intensity" />
                <OptionChips label="Animation speed" options={[["Slow", 0.6], ["Normal", 1], ["Fast", 1.6]]} value={draft.speed} onChange={(speed) => setDraft((d) => ({ ...d, speed }))} testID="battle-speed" />
                <OptionChips label="Background transparency" options={[["Clear", 0], ["Balanced", 1], ["Solid", 2]]} value={Math.round(draft.transparency)} onChange={(transparency) => setDraft((d) => ({ ...d, transparency }))} testID="battle-host-transparency" />
                <OptionChips label="Particle density" options={[["Sparse", 0.4], ["Normal", 1], ["Rich", 1.8]]} value={draft.density} onChange={(density) => setDraft((d) => ({ ...d, density }))} testID="battle-density" />
                <OptionChips label="Glow intensity" options={[["Soft", 0.5], ["Normal", 1], ["Strong", 1.7]]} value={draft.glow} onChange={(glow) => setDraft((d) => ({ ...d, glow }))} testID="battle-glow" />
                <OptionChips label="3D depth" options={[["Flat", 0.5], ["3D", 1], ["Deep", 1.7]]} value={draft.depth} onChange={(depth) => setDraft((d) => ({ ...d, depth }))} testID="battle-depth" />
                <OptionChips label="Holographic reflections" options={[["On", 1], ["Off", 0]]} value={draft.holo ? 1 : 0} onChange={(v) => setDraft((d) => ({ ...d, holo: v === 1 }))} testID="battle-holo" />
                <View style={{ gap: 5 }}>
                  <Text style={sh.optLabel}>Saved presets</Text>
                  <View style={sh.chipRow}>
                    {presets.map((p) => (
                      <Pressable key={p.id} testID={`battle-preset-${p.id}`} accessibilityRole="button" accessibilityLabel={`Apply preset ${p.name}`} onPress={() => setDraft(p.draft)} style={sh.optChip}>
                        <Text style={sh.optChipText}>★ {p.name}</Text>
                      </Pressable>
                    ))}
                    <Pressable testID="battle-preset-save" accessibilityRole="button" accessibilityLabel="Save current theme as preset" onPress={savePreset} style={[sh.optChip, { borderColor: LUX.gold }]}>
                      <Text style={sh.optChipText}>＋ Save preset</Text>
                    </Pressable>
                  </View>
                </View>
                <Pressable testID="battle-theme-apply" accessibilityRole="button" accessibilityLabel="Apply theme to your chat" disabled={busy} onPress={applyTheme} style={[sh.applyBtn, busy && { opacity: 0.6 }]}>
                  <Text style={sh.applyText}>{busy ? "Applying…" : "Apply to my chat"}</Text>
                </Pressable>
              </>
            ) : tab === "moderation" && (chat.can_moderate || chat.can_manage) ? (
              <>
                <Text style={sh.sheetNote}>These controls apply only to your side of the battle chat. Your split chat stays private, and the other host cannot change your settings.</Text>
                <OptionChips label="Slow mode" options={[["Off", 0], ["2s", 2], ["5s", 5], ["10s", 10], ["30s", 30]]} value={sideSettings.slow_sec}
                  onChange={(v) => saveSideSettings({ slow_sec: v })} testID="battle-mod-slow" />
                <OptionChips label="Followers-only chat" options={[["Off", 0], ["Followers only", 1]]} value={sideSettings.followers_only ? 1 : 0}
                  onChange={(v) => saveSideSettings({ followers_only: v === 1 })} testID="battle-mod-followers" />
                <OptionChips label="Battle chat sound effects" options={[["On", 1], ["Off", 0]]} value={sideSettings.sounds === false ? 0 : 1}
                  onChange={(v) => saveSideSettings({ sounds: v === 1 })} testID="battle-mod-sounds" />
                <Text style={sh.sheetNote}>Your RΞF crew can use these controls for your chat only. You, your guests, your RΞF crew and admins are exempt. Viewers can mute sound effects locally.</Text>
              </>
            ) : (
              <>
                <OptionChips label="Chat transparency (only you)" options={[["Host", -1], ["Clear", 0], ["Balanced", 1], ["Solid", 2]]} value={prefs.transparency === null ? -1 : prefs.transparency}
                  onChange={(v) => savePrefs({ transparency: v === -1 ? null : v })} testID="battle-chat-transparency" />
                <OptionChips label="Animated backgrounds" options={[["On", 1], ["Off", 0]]} value={prefs.animations ? 1 : 0} onChange={(v) => savePrefs({ animations: v === 1 })} testID="battle-chat-animations" />
                <OptionChips label="Reduced motion" options={[["Off", 0], ["On", 1]]} value={prefs.reduceMotion ? 1 : 0} onChange={(v) => savePrefs({ reduceMotion: v === 1 })} testID="battle-chat-reduced-motion" />
                <OptionChips label="Gift notifications" options={[["Show", 0], ["Hide", 1]]} value={prefs.hideGifts ? 1 : 0} onChange={(v) => savePrefs({ hideGifts: v === 1 })} testID="battle-chat-gift-filter" />
                <OptionChips label="Highlight community" options={[["Off", -1], [handle(battle.sides[0]?.host), 0], [handle(battle.sides[1]?.host), 1]]} value={prefs.preferred}
                  onChange={(v) => savePrefs({ preferred: v as -1 | 0 | 1 })} testID="battle-chat-highlight" />
                <OptionChips label="Chat sound effects (only you)" options={[["On", 1], ["Off", 0]]} value={prefs.muteSfx ? 0 : 1}
                  onChange={(v) => savePrefs({ muteSfx: v === 0 })} testID="battle-chat-sound" />
                <Pressable testID="battle-chat-prefs-reset" accessibilityRole="button" accessibilityLabel="Reset battle chat preferences" onPress={() => { savePrefs(DEFAULT_PREFS); toast("Battle chat preferences reset"); }} style={sh.optChip}>
                  <Text style={sh.optChipText}>Reset my preferences</Text>
                </Pressable>
                {!chat.can_manage && <Text style={sh.sheetNote}>Only the streamer can change their chat theme or merge/split their chat.</Text>}
              </>
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const useSheetStyles = makeStyles((c) => ({
  dim: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: c.border, padding: spacing.md, gap: spacing.sm },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 17 },
  tabRow: { flexDirection: "row", gap: 6 },
  tabChip: { flex: 1, minHeight: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: c.border },
  tabChipOn: { borderColor: c.accent4, backgroundColor: c.accent4 },
  preview: { height: 150, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: c.accent4, justifyContent: "center" },
  previewBody: { paddingHorizontal: 12, gap: 5, zIndex: 2 },
  previewName: { fontFamily: font, fontWeight: "900", fontSize: 12 },
  previewBubble: { alignSelf: "flex-start", borderRadius: 14, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 5, maxWidth: "90%" },
  previewText: { color: c.onSurface, fontFamily: font, fontSize: 12 },
  previewTag: { position: "absolute", right: 8, bottom: 6, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: c.surface, zIndex: 3 },
  previewTagText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 8, letterSpacing: 0.4 },
  themeChip: { width: 92, alignItems: "center", gap: 3, padding: 4, borderRadius: 12, borderWidth: 1.5, borderColor: "transparent" },
  themeSwatch: { width: 84, height: 34, borderRadius: 9, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  themeChipText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 9, textAlign: "center" },
  optLabel: { color: c.muted, fontFamily: font, fontWeight: "800", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.5 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  optChip: { minHeight: 32, paddingHorizontal: 10, borderRadius: 16, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceTertiary },
  optChipOn: { borderColor: c.accent4, backgroundColor: c.accent4 },
  optChipText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 11 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: c.borderStrong },
  swatchOn: { borderColor: c.onSurface, borderWidth: 2.5 },
  applyBtn: { minHeight: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: c.accent4, borderWidth: 1, borderColor: c.accent4 },
  applyText: { color: c.onGold, fontFamily: font, fontWeight: "900", fontSize: 14 },
  sheetNote: { color: c.muted, fontFamily: font, fontSize: 11, lineHeight: 15 },
}));

const s = StyleSheet.create({
  root: { gap: 5 },
  toolbar: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 },
  modeTag: { minHeight: 26, paddingHorizontal: 8, borderRadius: 13, justifyContent: "center", backgroundColor: "rgba(10,10,10,0.55)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  modeTagText: { color: LUX.gold, fontFamily: font, fontWeight: "900", fontSize: 9, letterSpacing: 0.6 },
  targetRow: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
  targetLabel: { color: LUX.muted, fontFamily: font, fontWeight: "700", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.4 },
  targetChip: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 30, paddingHorizontal: 8, borderRadius: 15, borderWidth: 1, backgroundColor: "rgba(10,10,10,0.42)" },
  targetText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 11, maxWidth: 92 },
  targetNote: { color: LUX.muted, fontFamily: font, fontSize: 10 },
  splitNote: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", paddingHorizontal: 10, minHeight: 28, borderRadius: 14, backgroundColor: "rgba(10,10,10,0.55)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  splitNoteText: { color: LUX.muted, fontFamily: font, fontSize: 11 },
  panes: { flexDirection: "row", gap: 4, alignItems: "stretch" },
  side: { flex: 1, flexBasis: 0, minWidth: 0, borderRadius: 14, borderWidth: 1.2, overflow: "hidden", backgroundColor: "rgba(6,6,8,0.55)",
    shadowOpacity: 0.45, shadowRadius: 8, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  sideHead: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 7, paddingVertical: 5, backgroundColor: "rgba(4,4,6,0.52)", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(255,255,255,0.12)" },
  sideHost: { fontFamily: font, fontWeight: "900", fontSize: 12 },
  sideMeta: { color: "rgba(245,245,245,0.72)", fontFamily: font, fontWeight: "700", fontSize: 8, letterSpacing: 0.3 },
  rifLine: { fontFamily: font, fontWeight: "800", fontSize: 8, color: LUX.gold, marginTop: 1 },
  ruleLine: { fontFamily: font, fontWeight: "700", fontSize: 8, color: "#FFB4B4", marginTop: 1 },
  msgList: { flex: 1 },
  emptyChat: { color: LUX.muted, fontFamily: font, fontSize: 11, padding: 8 },
  latestChip: { position: "absolute", bottom: 6, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 3, minHeight: 24, paddingHorizontal: 8, borderRadius: 12, backgroundColor: LUX.gold },
  latestText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 10 },
  prefGlow: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, borderRadius: 14, borderWidth: 1.5 },
  showPill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", minHeight: 38, paddingHorizontal: 12, borderRadius: 19, backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  showText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12 },
  nova: { position: "absolute", left: "32%", top: "32%", width: 70, height: 70, borderRadius: 35, shadowOpacity: 0.9, shadowRadius: 24, shadowOffset: { width: 0, height: 0 } },
  victoryWrap: { alignItems: "center", justifyContent: "center", borderRadius: 13, borderWidth: 1.5, overflow: "hidden", zIndex: 8 },
  victoryTitle: { fontFamily: font, fontWeight: "900", fontSize: 19, letterSpacing: 1.5, textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } },
  victoryCrowns: { fontSize: 15 },
  victoryScore: { color: "#FFFFFF", fontFamily: font, fontWeight: "900", fontSize: 15 },
  victorySup: { color: LUX.gold, fontFamily: font, fontWeight: "800", fontSize: 9, textAlign: "center" },
  victorySub: { color: LUX.muted, fontFamily: font, fontWeight: "700", fontSize: 9, textAlign: "center" },
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: "#121116", borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: LUX.line, padding: spacing.md, gap: spacing.sm },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 17 },
  tabRow: { flexDirection: "row", gap: 6 },
  tabChip: { flex: 1, minHeight: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  tabChipOn: { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.16)" },
  preview: { height: 150, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: LUX.line, justifyContent: "center" },
  previewBody: { paddingHorizontal: 12, gap: 5, zIndex: 2 },
  previewName: { fontFamily: font, fontWeight: "900", fontSize: 12 },
  previewBubble: { alignSelf: "flex-start", borderRadius: 14, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 5, maxWidth: "90%" },
  previewText: { color: LUX.pearl, fontFamily: font, fontSize: 12 },
  previewTag: { position: "absolute", right: 8, bottom: 6, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.55)", zIndex: 3 },
  previewTagText: { color: LUX.gold, fontFamily: font, fontWeight: "800", fontSize: 8, letterSpacing: 0.4 },
  themeChip: { width: 92, alignItems: "center", gap: 3, padding: 4, borderRadius: 12, borderWidth: 1.5, borderColor: "transparent" },
  themeSwatch: { width: 84, height: 34, borderRadius: 9, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.24)" },
  themeChipText: { color: LUX.muted, fontFamily: font, fontWeight: "700", fontSize: 9, textAlign: "center" },
  optLabel: { color: LUX.muted, fontFamily: font, fontWeight: "800", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.5 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" },
  optChip: { minHeight: 32, paddingHorizontal: 10, borderRadius: 16, justifyContent: "center", alignItems: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)", backgroundColor: "rgba(255,255,255,0.05)" },
  optChipOn: { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.18)" },
  optChipText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 11 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, borderColor: "rgba(255,255,255,0.25)" },
  swatchOn: { borderColor: "#FFFFFF", borderWidth: 2.5 },
  applyBtn: { minHeight: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: LUX.gold, borderWidth: 1, borderColor: "#FFE7A3" },
  applyText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 14 },
  sheetNote: { color: LUX.muted, fontFamily: font, fontSize: 11, lineHeight: 15 },
});
