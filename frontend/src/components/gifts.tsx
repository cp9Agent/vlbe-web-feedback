import { Ionicons } from "@react-native-vector-icons/ionicons";
import { useEffect, useRef, useState } from "react";
import { LinearGradient } from "expo-linear-gradient";
import * as Haptics from "expo-haptics";
import { AccessibilityInfo, Dimensions, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { Image } from "expo-image";
import Animated, { Easing, FadeOut, interpolate, SlideInLeft, useAnimatedStyle, useSharedValue, withRepeat, withTiming, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Gift, GiftEvent, Goal, TopGifter } from "@/src/api";
import { playGiftSound } from "@/src/giftSound";
import { Avatar } from "@/src/components/ui";
import { BRAND, font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { CinematicOverlay } from "@/src/components/CinematicOverlay";
import { effectiveGiftQuality, getMixer, QUALITY_PARTICLES } from "@/src/liveMixer";
import { FOCUS_RARITIES, LUX, setLiveUI } from "@/src/liveUI";
import { GlassSurface } from "@/src/glass/Surface";
import { LiquidGlassGiftCard } from "@/src/glass/social";

// rarity accent colors (brand palette; identical in light and dark)
const RARITY_COLOR: Record<string, string> = { common: BRAND.platinum, rare: BRAND.ice, epic: BRAND.violet, legendary: BRAND.gold, mythical: "#FF7AB6", celestial: BRAND.ice, primordial: BRAND.liquidGold };

// Gift/coin colors are item artwork: identical in light and dark themes.
export const COIN = "#F5B301";
const WHITE = "#FFFFFF";
export const RANK = ["#F5B301", "#C0C7D1", "#CD7F32"];

// (1) gold, (2) silver, (3) bronze trophy for the stream's top 3 gifters.
export function RankTrophy({ rank, testID }: { rank: number; testID?: string }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center", gap: 1, backgroundColor: RANK[rank - 1], borderRadius: 8, paddingHorizontal: 4, paddingVertical: 1 }}>
      <Ionicons name="trophy" size={10} color={colors.onGold} />
      <Text style={{ color: colors.onGold, fontFamily: font, fontWeight: "900", fontSize: 10 }}>{rank}</Text>
    </View>
  );
}

export function Coin({ size = 14 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: COIN, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name="star" size={size * 0.6} color="#7A5200" />
    </View>
  );
}

export function GiftSheet({ visible, onClose, gifts, balance, onSend, onGetCoins, title }: {
  visible: boolean; onClose: () => void; gifts: Gift[]; balance: number; title?: string;
  onSend: (g: Gift, note: string) => Promise<boolean>; onGetCoins: () => void;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [sel, setSel] = useState<Gift | null>(null);
  const [note, setNote] = useState("");
  const [combo, setCombo] = useState(0);
  const [preview, setPreview] = useState(false); // watch a gift's cinematic before sending (free, only on this phone)
  const comboTimer = useRef<any>(null);

  const send = async () => {
    if (!sel) return;
    const ok = await onSend(sel, note);
    if (!ok) return;
    setNote("");
    setCombo((c) => c + 1);
    clearTimeout(comboTimer.current);
    comboTimer.current = setTimeout(() => setCombo(0), 8000);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <KeyboardAvoidingView behavior="padding" style={s.wrap}>
        <View testID="gift-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.head}>
            <Text testID="gift-sheet-title" numberOfLines={1} style={[s.title, { flexShrink: 1 }]}>{title ?? "Send a gift"}</Text>
            <Pressable testID="gift-get-coins" style={s.balance} onPress={onGetCoins}>
              <Coin size={16} />
              <Text testID="gift-balance" style={s.balanceText}>{balance.toLocaleString("en-US")}</Text>
              <Ionicons name="add-circle" size={18} color={colors.onSurface} />
            </Pressable>
          </View>
          {/* Showroom stage: the picked gift on a glass pedestal, in motion */}
          <GlassSurface radius={24} noBlur style={{ height: 132 }}>
            <View testID="gift-showroom-stage" style={s.stage}>
              {sel ? (
                <>
                  <Animated.View key={sel.id} entering={ZoomIn.springify().damping(14)}><GiftArt gift={sel} size={92} live glow /></Animated.View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text numberOfLines={1} style={s.title}>{sel.name}</Text>
                    <Text style={[s.tier, { fontSize: 10, color: colors.onSurface }]}>{(sel.rarity ?? "common").toUpperCase()}{sel.video_path ? " · CINEMATIC" : ""}</Text>
                    <View style={s.cost}><Coin size={14} /><Text style={[s.costText, { fontSize: 15, color: colors.onSurface }]}>{sel.coins.toLocaleString("en-US")}</Text></View>
                  </View>
                  {!!sel.video_path && (
                    <Pressable testID="gift-preview-button" accessibilityRole="button" accessibilityLabel={`Watch ${sel.name}`} onPress={() => setPreview(true)} style={[s.watch, { backgroundColor: colors.brandPrimary }]}>
                      <Ionicons name="play" size={16} color={colors.onBrandPrimary} /><Text style={[s.watchText, { color: colors.onBrandPrimary }]}>Watch</Text>
                    </Pressable>
                  )}
                </>
              ) : <Text style={[s.final, { flex: 1 }]}>Pick a gift to see it up close</Text>}
            </View>
          </GlassSurface>
          <ScrollView style={{ maxHeight: 270 }} contentContainerStyle={s.grid}>
            {gifts.map((g) => (
              <LiquidGlassGiftCard key={g.id} testID={`gift-option-${g.id}`} name={g.name} price={g.coins.toLocaleString("en-US")} rarity={g.rarity}
                selected={sel?.id === g.id} onPress={() => { setSel(g); setCombo(0); }} priceIcon={<Coin size={11} />} art={<GiftArt gift={g} size={52} live />} />
            ))}
          </ScrollView>
          <TextInput testID="gift-note-input" style={s.note} value={note} onChangeText={setNote} maxLength={60}
            placeholder="Add a personal note (pinned on screen)" placeholderTextColor={colors.muted} />
          <Pressable testID="gift-send-button" accessibilityRole="button" disabled={!sel} onPress={send} style={[s.sendBtn, !sel && { opacity: 0.45 }]}>
            <Text style={s.sendText}>{!sel ? "Pick a gift" : combo > 0 ? `Send again · x${combo + 1} combo` : `Send ${sel.name}`}</Text>
          </Pressable>
          <Text style={s.final}>All gifts are final and can&apos;t be reversed.</Text>
        </View>
      </KeyboardAvoidingView>
      {preview && !!sel?.video_path && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setPreview(false)}>
          <Pressable testID="gift-preview-stage" accessibilityLabel="Close preview" style={s.previewStage} onPress={() => setPreview(false)}>
            <CinematicOverlay path={sel.video_path} hasAudio={!!sel.video_audio} cues={sel.cues} volume={(sel.volume ?? 0.85) * 0.8} onEnd={() => setPreview(false)} />
            <Text style={s.previewHint}>Preview · only you see this · tap to close</Text>
          </Pressable>
        </Modal>
      )}
    </Modal>
  );
}

// 3D-rendered gift artwork (item art: identical in light and dark themes).
const GIFT_IMG: Record<string, any> = {
  rose: require("@/assets/gifts/rose.png"), heart: require("@/assets/gifts/heart.png"), fire: require("@/assets/gifts/fire.png"),
  balloons: require("@/assets/gifts/balloons.png"), star: require("@/assets/gifts/star.png"), diamond: require("@/assets/gifts/diamond.png"),
  music: require("@/assets/gifts/music.png"), rocket: require("@/assets/gifts/rocket.png"), trophy: require("@/assets/gifts/trophy.png"),
  supercar: require("@/assets/gifts/supercar.png"), yacht: require("@/assets/gifts/yacht.png"), galaxy: require("@/assets/gifts/galaxy.png"),
  universe: require("@/assets/gifts/universe.png"), world: require("@/assets/gifts/world.png"),
};

// `live` gives the icon the same 3D motion it has in its full-screen animation: spin gifts turn, the rest sway and bob.
export function GiftArt({ gift, size = 48, live = false, glow = false }: { gift: Gift; size?: number; live?: boolean; glow?: boolean }) {
  const t = useSharedValue(0);
  useEffect(() => {
    if (live) t.value = withRepeat(withTiming(1, { duration: gift.anim === "spin" || gift.anim === "orbit" ? 3200 : 2400, easing: Easing.inOut(Easing.sin) }), -1, gift.anim !== "spin" && gift.anim !== "orbit");
  }, [live, gift.anim, t]);
  const st = useAnimatedStyle(() => {
    if (!live) return {};
    const spin = gift.anim === "spin" || gift.anim === "orbit";
    return { transform: [{ perspective: 500 }, { translateY: Math.sin(t.value * Math.PI * 2) * size * 0.05 },
      { rotateY: spin ? `${t.value * 360}deg` : `${interpolate(t.value, [0, 1], [-22, 22])}deg` },
      { rotateX: `${interpolate(t.value, [0, 1], [8, -6])}deg` }, { scale: interpolate(t.value, [0, 0.5, 1], [1, 1.06, 1]) }] };
  });
  const src = GIFT_IMG[gift.id];
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      {(glow || gift.tier >= 2) && (
        <LinearGradient colors={[`${gift.color2 ?? gift.color}00`, `${gift.color}${glow ? "88" : "40"}`, `${gift.color2 ?? gift.color}00`]}
          style={{ position: "absolute", width: size * 1.05, height: size * 1.05, borderRadius: size }} />
      )}
      <Animated.View style={st}>
        {src ? <Image source={src} style={{ width: size, height: size }} contentFit="contain" /> : (
          <Ionicons name={gift.icon as any} size={size * 0.6} color={gift.color} />
        )}
      </Animated.View>
      {gift.tier >= 3 && <Ionicons name="sparkles" size={size * 0.26} color="#FFF7C2" style={{ position: "absolute", top: -size * 0.04, right: -size * 0.04 }} />}
    </View>
  );
}

const { width: SW, height: SH } = Dimensions.get("window");
type FlyDef = { from: [number, number]; to: [number, number]; d?: number; icon?: string; size?: number; spin?: number; color?: string; wobble?: number };

function Flyer({ p, f, gift }: { p: any; f: FlyDef; gift: Gift }) {
  const d = f.d ?? 0;
  const st = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (p.value - d) / (1 - d)));
    const x = f.from[0] + (f.to[0] - f.from[0]) * t + (f.wobble ? Math.sin(t * Math.PI * 4) * f.wobble : 0);
    const y = f.from[1] + (f.to[1] - f.from[1]) * t;
    const z = interpolate(t, [0, 0.5, 1], [0.55, 1.35, 0.85]);
    return { opacity: p.value < d ? 0 : interpolate(t, [0, 0.1, 0.8, 1], [0, 1, 1, 0]),
      transform: [{ perspective: 700 }, { translateX: x }, { translateY: y }, { scale: z }, { rotateX: `${t * 180}deg` }, { rotate: `${t * (f.spin ?? 0)}deg` }] };
  });
  const art = !f.icon && GIFT_IMG[gift.id];
  const sz = (f.size ?? 26) * (art ? 1.5 : 1);
  return (
    <Animated.View style={[{ position: "absolute" }, st]}>
      {art ? <Image source={art} style={{ width: sz, height: sz }} contentFit="contain" /> : <Ionicons name={(f.icon ?? gift.icon) as any} size={sz} color={f.color ?? gift.color} />}
    </Animated.View>
  );
}

const rnd = (i: number, k: number) => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1;
const H = SH / 2, W = SW / 2;

// Each gift has its own choreography: rain, rise, float, drive, sail, orbit, spin or burst.
function choreo(g: Gift): { flyers: FlyDef[]; core: "pop" | "spin" | "none" | "rise" | "drive" | "sail" } {
  const n = (k: number) => Array.from({ length: k }, (_, i) => i);
  // Signature moves for gifts that used to share a generic animation
  switch (g.id) {
    case "star": return { core: "spin", flyers: n(24).map((i) => { const a = (i / 24) * Math.PI * 2; const r = 120 + (i % 3) * 70; return { from: [0, 0], to: [Math.cos(a) * r, Math.sin(a) * r], d: (i % 3) * 0.08, icon: "star", size: 14 + (i % 3) * 10, spin: 540, color: i % 2 ? "#FDE68A" : "#FFFFFF" }; }) };
    case "diamond": return { core: "spin", flyers: n(22).map((i) => ({ from: [(rnd(i, 1) - 0.5) * 60, (rnd(i, 2) - 0.5) * 60], to: [(rnd(i, 3) - 0.5) * SW, (rnd(i, 4) - 0.5) * SH * 0.7], d: rnd(i, 5) * 0.35, icon: i % 3 ? "sparkles" : "diamond", size: 12 + rnd(i, 6) * 20, spin: 720, color: i % 2 ? "#A5F3FC" : "#E0F2FE" })) };
    case "trophy": return { core: "rise", flyers: n(28).map((i) => ({ from: [(rnd(i, 1) - 0.5) * SW, -H - 30], to: [(rnd(i, 2) - 0.5) * SW, H], d: 0.1 + rnd(i, 3) * 0.5, icon: i % 4 ? "square" : "star", size: 10 + (i % 3) * 4, spin: 900, wobble: 30, color: ["#FDE68A", "#F59E0B", "#FFFFFF", "#FCA5A5"][i % 4] })) };
    case "world": return { core: "spin", flyers: n(14).map((i) => { const a = (i / 14) * Math.PI * 2; return { from: [Math.cos(a) * 60, Math.sin(a) * 60], to: [Math.cos(a + 4) * 200, Math.sin(a + 4) * 200], d: 0.05, icon: i % 3 ? "airplane" : "earth", size: 18 + (i % 3) * 8, color: i % 2 ? "#FDE047" : "#6EE7B7", spin: 240 }; }) };
    case "universe": return { core: "spin", flyers: n(30).map((i) => { const a = (i / 30) * Math.PI * 6; const r = 30 + i * 7; return { from: [0, 0], to: [Math.cos(a) * r, Math.sin(a) * r], d: i * 0.012, icon: i % 4 ? "star" : "planet", size: 10 + (i % 4) * 6, spin: 360, color: ["#F0ABFC", "#C7D2FE", "#FFFFFF", "#FDE047"][i % 4] }; }) };
  }
  switch (g.anim) {
    case "rain": return { core: "pop", flyers: n(16).map((i) => ({ from: [(rnd(i, 1) - 0.5) * SW, -H - 40], to: [(rnd(i, 2) - 0.5) * SW, H + 40], d: rnd(i, 3) * 0.4, spin: 360, size: 18 + rnd(i, 4) * 18, wobble: 20 })) };
    case "hearts": return { core: "pop", flyers: n(14).map((i) => ({ from: [(rnd(i, 1) - 0.5) * SW * 0.8, H], to: [(rnd(i, 2) - 0.5) * SW * 0.8, -H * 0.6], d: rnd(i, 3) * 0.4, size: 16 + rnd(i, 4) * 26, wobble: 30, icon: "heart" })) };
    case "flames": return { core: "pop", flyers: n(18).map((i) => ({ from: [(i / 17 - 0.5) * SW, H], to: [(i / 17 - 0.5) * SW, H - 220 - rnd(i, 2) * 200], d: rnd(i, 3) * 0.3, size: 24 + rnd(i, 4) * 24, wobble: 10, color: i % 2 ? "#F97316" : "#FDE047" })) };
    case "float": return { core: "none", flyers: n(9).map((i) => ({ from: [(rnd(i, 1) - 0.5) * SW * 0.8, H + 40], to: [(rnd(i, 2) - 0.5) * SW * 0.8, -H - 60], d: i * 0.05, size: 44 + rnd(i, 4) * 24, wobble: 25, color: ["#F43F5E", "#3B82F6", "#22C55E", "#EAB308"][i % 4] })) };
    case "notes": return { core: "pop", flyers: n(14).map((i) => ({ from: [-W - 30, (rnd(i, 1) - 0.5) * 300], to: [W + 30, (rnd(i, 2) - 0.5) * 300], d: rnd(i, 3) * 0.4, size: 20 + rnd(i, 4) * 16, wobble: 0, spin: 40, icon: i % 2 ? "musical-note" : "musical-notes" })) };
    case "rise": return { core: "rise", flyers: n(16).map((i) => ({ from: [(rnd(i, 1) - 0.5) * 40, H], to: [(rnd(i, 2) - 0.5) * 160, H - 80], d: 0.05 + i * 0.03, icon: "flame", size: 18 + rnd(i, 4) * 16, color: i % 2 ? "#F97316" : "#FDE047" })) };
    case "drive": return { core: "drive", flyers: n(10).map((i) => ({ from: [-W, 40 + rnd(i, 1) * 30], to: [-W + 60, 60 + rnd(i, 2) * 30], d: i * 0.08, icon: "cloud", size: 20, color: "rgba(255,255,255,0.6)" })) };
    case "sail": return { core: "sail", flyers: n(12).map((i) => ({ from: [(i / 11 - 0.5) * SW, 90], to: [(i / 11 - 0.5) * SW - 60, 90], d: 0, icon: "water", size: 30, color: "#38BDF8", wobble: 12 })) };
    case "orbit": return { core: "spin", flyers: n(12).map((i) => { const a = (i / 12) * Math.PI * 2; return { from: [Math.cos(a) * 40, Math.sin(a) * 40], to: [Math.cos(a + 3) * 190, Math.sin(a + 3) * 190], d: 0.05, icon: i % 3 ? "star" : "planet", size: 14 + (i % 3) * 8, color: i % 2 ? "#C7D2FE" : "#FDE047", spin: 180 }; }) };
    case "spin": return { core: "spin", flyers: n(20).map((i) => ({ from: [(rnd(i, 1) - 0.5) * SW, -H - 30], to: [(rnd(i, 2) - 0.5) * SW, H], d: 0.15 + rnd(i, 3) * 0.4, icon: "square", size: 10, spin: 720, color: ["#F43F5E", "#EAB308", "#22C55E", "#3B82F6", "#A855F7"][i % 5] })) };
    default: return { core: "pop", flyers: n(12).map((i) => { const a = (i / 12) * Math.PI * 2; return { from: [0, 0], to: [Math.cos(a) * 180, Math.sin(a) * 180], d: 0.08, icon: i % 2 ? g.icon : "sparkles", spin: 360 }; }) };
  }
}

// Video-game style reveal: screen shake, spinning light rays, shockwave rings, the 3D gift and a tier title.
function Rays({ p, color }: { p: any; color: string }) {
  const st = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.15, 0.8, 1], [0, 0.9, 0.7, 0]),
    transform: [{ rotate: `${p.value * 140}deg` }, { scale: interpolate(p.value, [0, 0.2, 1], [0.3, 1.1, 1.3]) }] }));
  return (
    <Animated.View pointerEvents="none" style={[{ position: "absolute", width: SW * 1.6, height: SW * 1.6, alignItems: "center", justifyContent: "center" }, st]}>
      {Array.from({ length: 12 }, (_, i) => (
        <LinearGradient key={i} colors={[`${color}00`, `${color}AA`, `${color}00`]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
          style={{ position: "absolute", width: SW * 1.6, height: 26, transform: [{ rotate: `${i * 15}deg` }] }} />
      ))}
    </Animated.View>
  );
}

function Ring({ p, d, color }: { p: any; d: number; color: string }) {
  const st = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (p.value - d) / 0.45));
    return { opacity: t <= 0 ? 0 : 1 - t, transform: [{ perspective: 600 }, { rotateX: "62deg" }, { scale: 0.2 + t * 3.2 }] };
  });
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", width: 160, height: 160, borderRadius: 80, borderWidth: 6, borderColor: color }, st]} />;
}

const TIER_TITLE = ["", "NICE!", "EPIC!", "LEGENDARY!"];
// Seven rarities: higher ones get more particles, rings, a longer sequence and a signature sound stinger.
const RARITY_LEVEL: Record<string, number> = { common: 1, rare: 2, epic: 3, legendary: 4, mythical: 5, celestial: 6, primordial: 7 };
const RARITY_TITLE: Record<string, string> = { common: "NICE!", rare: "RARE!", epic: "EPIC!", legendary: "LEGENDARY!", mythical: "MYTHICAL!", celestial: "CELESTIAL!", primordial: "PRIMORDIAL!" };

// Respect "Reduce Motion": fewer particles and no screen shake.
let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled().then((r) => { reduceMotion = r; }).catch(() => {});
AccessibilityInfo.addEventListener?.("reduceMotionChanged", (r) => { reduceMotion = r; });

// GPU-driven particle burst: every spark rides one shared progress value (no per-frame JS work).
function Spark({ p, i, n, colors }: { p: any; i: number; n: number; colors: string[] }) {
  const ang = (i / n) * Math.PI * 2 + rnd(i, 1) * 0.6;
  const dist = 90 + rnd(i, 2) * Math.min(SW, SH) * 0.45;
  const size = 4 + rnd(i, 3) * 9;
  const d = 0.12 + rnd(i, 4) * 0.12;
  const color = colors[i % colors.length];
  const st = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, (p.value - d) / 0.55));
    const e = 1 - (1 - t) * (1 - t);
    return { opacity: p.value < d ? 0 : interpolate(t, [0, 0.1, 0.7, 1], [0, 1, 0.8, 0]),
      transform: [{ translateX: Math.cos(ang) * dist * e }, { translateY: Math.sin(ang) * dist * e + t * t * 60 }, { scale: interpolate(t, [0, 0.2, 1], [0.3, 1.2, 0.4]) }] };
  });
  return <Animated.View pointerEvents="none" style={[{ position: "absolute", width: size, height: size, borderRadius: size / 2, backgroundColor: color,
    shadowColor: color, shadowOpacity: 1, shadowRadius: 6, shadowOffset: { width: 0, height: 0 } }, st]} />;
}

function Sparks({ p, gift }: { p: any; gift: Gift }) {
  // lighter when the phone is struggling (see liveMixer fxLite) so particles never cost the live video frames
  // particles scale with rarity and the viewer's gift quality level (auto-lowered when the device struggles)
  const base = (RARITY_LEVEL[gift.rarity ?? ""] ?? gift.tier) * 7 + 8;
  const n = reduceMotion ? 8 : Math.max(4, Math.round(base * QUALITY_PARTICLES[effectiveGiftQuality()]));
  const colors = [gift.color, gift.color2 ?? COIN, COIN, WHITE];
  return <>{Array.from({ length: n }, (_, i) => <Spark key={i} p={p} i={i} n={n} colors={colors} />)}</>;
}

function BigGift({ ev, gift, onDone, sound }: { ev: GiftEvent; gift: Gift; onDone: () => void; sound: boolean }) {
  const cinematic = !!gift.video_path && effectiveGiftQuality() !== "lite";
  // a clip with its own motion-synced sound or timed cues plays its audio itself (no extra, unrelated sounds)
  const ownAudio = cinematic && (!!gift.video_audio || !!gift.cues?.length);
  useEffect(() => {
    if (sound && !ownAudio) playGiftSound(gift);
    if (Platform.OS !== "web" && gift.tier >= 2 && getMixer().haptics) Haptics.impactAsync(gift.tier >= 3 ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const s = useStyles();
  const p = useSharedValue(0);
  const { flyers, core } = choreo(gift);
  const lvl = RARITY_LEVEL[gift.rarity ?? ""] ?? gift.tier;
  const dur = cinematic ? Math.round((gift.duration ?? 5) * 1000) : 2600 + lvl * 450;
  // keep latest onDone in a ref so parent re-renders (polling) don't reset the dismiss timer
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    p.value = withTiming(1, { duration: dur - 200 });
    // cinematic clips end on the video's own playToEnd; this is only a safety net if playback stalls
    const t = setTimeout(() => done.current(), cinematic ? dur + 8000 : dur);
    return () => clearTimeout(t);
  }, [p, dur, cinematic]);
  const shake = useAnimatedStyle(() => {
    const v = p.value;
    const amp = !reduceMotion && !cinematic && gift.tier >= 2 && v > 0.15 && v < 0.35 ? (0.35 - v) * 60 * (gift.tier >= 3 ? 1.6 : 1) : 0;
    return { transform: [{ translateX: Math.sin(v * 220) * amp }, { translateY: Math.cos(v * 180) * amp * 0.6 }] };
  });
  const flash = useAnimatedStyle(() => ({ opacity: gift.tier >= 2 ? interpolate(p.value, [0, 0.16, 0.22, 0.4], [0, 0, 0.55, 0]) : 0 }));
  const title = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0, 0.2, 0.3, 0.85, 1], [0, 0, 1, 1, 0]),
    transform: [{ perspective: 600 }, { scale: interpolate(p.value, [0.2, 0.3, 0.36], [2.4, 0.9, 1], "clamp") }, { rotateX: `${interpolate(p.value, [0.2, 0.32], [70, 0], "clamp")}deg` }] }));
  const center = useAnimatedStyle(() => {
    const v = p.value;
    const fade = interpolate(v, [0, 0.08, 0.85, 1], [0, 1, 1, 0]);
    if (core === "rise") return { opacity: fade, transform: [{ perspective: 800 }, { translateY: interpolate(v, [0, 1], [H + 80, -H - 120]) }, { scale: interpolate(v, [0, 0.5, 1], [0.6, 1.4, 0.5]) }, { rotate: "-45deg" }, { rotateY: `${v * 360}deg` }] };
    if (core === "drive") return { opacity: fade, transform: [{ perspective: 800 }, { translateX: interpolate(v, [0, 1], [-W - 160, W + 160]) }, { translateY: Math.sin(v * 40) * 3 }, { scale: interpolate(v, [0, 0.5, 1], [0.7, 1.3, 0.7]) }, { rotateY: `${interpolate(v, [0, 0.5, 1], [-35, 0, 35])}deg` }] };
    if (core === "sail") return { opacity: fade, transform: [{ translateX: interpolate(v, [0, 1], [-W - 140, W + 140]) }, { translateY: Math.sin(v * 18) * 10 }, { rotate: `${Math.sin(v * 18) * 8}deg` }] };
    if (core === "spin") return { opacity: fade, transform: [{ perspective: 800 }, { scale: interpolate(v, [0, 0.25, 0.85, 1], [0.1, 1.3, 1.1, 0.6]) }, { rotateY: `${v * 720}deg` }, { rotateX: `${Math.sin(v * Math.PI) * 25}deg` }] };
    return { opacity: fade, transform: [{ perspective: 800 }, { translateY: interpolate(v, [0, 0.2, 0.35], [-H, 20, 0], "clamp") }, { scale: interpolate(v, [0, 0.2, 0.35, 0.85, 1], [0.2, 1.25, 1, 1.05, 0.7]) },
      { rotateY: `${interpolate(v, [0, 0.35, 1], [-120, 0, 30])}deg` }, { rotateX: `${interpolate(v, [0, 0.35, 1], [60, 0, -15])}deg` }] };
  });
  // Pulsing glow behind the gift (beats like a heart for Big Love)
  const glow = useAnimatedStyle(() => {
    const v = p.value;
    const beat = gift.id === "heart" ? Math.abs(Math.sin(v * Math.PI * 8)) : Math.abs(Math.sin(v * Math.PI * 4));
    return { opacity: interpolate(v, [0, 0.15, 0.85, 1], [0, 0.45, 0.35, 0]) * (0.6 + beat * 0.4), transform: [{ scale: 0.9 + beat * 0.35 }] };
  });
  const big = gift.tier >= 3 ? 240 : gift.tier === 2 ? 180 : 150;
  return (
    <Animated.View pointerEvents="none" testID="gift-fullscreen" style={[StyleSheet.absoluteFill, s.big, shake]}>
      {cinematic ? (
        // the clip is the whole show: no 2D layers drawn over it
        <CinematicOverlay path={gift.video_path!} hasAudio={!!gift.video_audio} cues={gift.cues} volume={gift.volume} sound={sound} onEnd={() => done.current()}
          sender={{ name: ev.sender_name, avatar: ev.sender_avatar, gift: gift.name, combo: ev.combo }} />
      ) : <>
      <Rays p={p} color={gift.color2 ?? gift.color} />
      <Animated.View pointerEvents="none" style={[s.glow, { backgroundColor: gift.color2 ?? gift.color }, glow]} />
      <Ring p={p} d={0.18} color={gift.color} />
      <Ring p={p} d={0.26} color={gift.color2 ?? COIN} />
      {gift.tier >= 2 && <Ring p={p} d={0.5} color={gift.color} />}
      {gift.tier >= 3 && <Ring p={p} d={0.34} color={COIN} />}
      {lvl >= 6 && <Ring p={p} d={0.42} color={WHITE} />}
      {lvl >= 7 && <Ring p={p} d={0.6} color={gift.color2 ?? COIN} />}
      <Sparks p={p} gift={gift} />
      {flyers.map((f, i) => <Flyer key={i} p={p} f={f} gift={gift} />)}
      {core !== "none" && (
        <Animated.View style={[s.bigCore, center, { shadowColor: gift.color }]}>
          <GiftArt gift={gift} size={big} glow />
        </Animated.View>
      )}
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: WHITE }, flash]} />
      </>}
      <View style={s.titleWrap}>
        {!cinematic && gift.tier >= 1 && <Animated.Text testID="gift-tier-title" style={[s.tierTitle, { textShadowColor: gift.color }, title]}>{ev.combo > 1 ? `COMBO x${ev.combo}!` : RARITY_TITLE[gift.rarity ?? ""] ?? TIER_TITLE[gift.tier] ?? ""}</Animated.Text>}
        {!cinematic && <Animated.View entering={ZoomIn.delay(250)} testID="gift-fullscreen-sender" style={{ flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "center", alignSelf: "center", maxWidth: "88%", backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 24, paddingHorizontal: 12, paddingVertical: 6 }}>
          <Avatar uri={ev.sender_avatar} name={ev.sender_name} size={36} />
          <Text numberOfLines={2} style={[s.bigText, { flexShrink: 1 }]}>{ev.sender_name} sent {gift.name}{ev.combo > 1 ? ` x${ev.combo}` : ""}!</Text>
        </Animated.View>}
      </View>
    </Animated.View>
  );
}

type Banner = { key: string; ev: GiftEvent };

// Shows incoming gifts: side banners with combo counters, full-screen bursts for big gifts, pinned notes.
export function GiftLayer({ events, gifts, ready, sound = true, animate = true, topRank = {}, onThank }: { events: GiftEvent[]; gifts: Gift[]; ready: boolean; sound?: boolean; animate?: boolean; topRank?: Record<string, number>; onThank?: (name: string, giftName: string) => void }) {
  const [thanked, setThanked] = useState<Set<string>>(new Set());
  const s = useStyles();
  const seen = useRef<Set<string> | null>(null);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [big, setBig] = useState<GiftEvent[]>([]);
  const [note, setNote] = useState<GiftEvent | null>(null);
  const map = Object.fromEntries(gifts.map((g) => [g.id, g]));

  useEffect(() => {
    if (!ready) return;
    if (!seen.current) { seen.current = new Set(events.map((e) => e.id)); return; }
    const fresh = events.filter((e) => !seen.current!.has(e.id));
    if (!fresh.length) return;
    fresh.forEach((e) => seen.current!.add(e.id));
    setBanners((b) => {
      let next = [...b];
      for (const e of fresh) {
        const key = `${e.sender_id}-${e.gift_id}`;
        next = [...next.filter((x) => x.key !== key), { key, ev: e }].slice(-3);
      }
      return next;
    });
    const bigs = fresh.filter((e) => (map[e.gift_id]?.tier ?? 1) >= 1);
    if (bigs.length && animate && getMixer().giftsVisible) setBig((q) => {
      const [playing, ...rest] = q;
      const tier = (e: GiftEvent) => map[e.gift_id]?.tier ?? 1;
      const merged: GiftEvent[] = rest.map((x) => ({ ...x }));
      for (const e of bigs) {
        const same = merged.find((x) => x.sender_id === e.sender_id && x.gift_id === e.gift_id);
        if (same) same.combo = Math.max(same.combo ?? 1, e.combo ?? 1, (same.combo ?? 1) + 1);
        else merged.push(e);
      }
      merged.sort((a, b) => tier(b) - tier(a)); // stable: premium gifts jump the line, same tier keeps arrival order
      return [...(playing ? [playing] : []), ...merged].slice(0, 6);
    });
    else if (bigs.length && sound) playGiftSound(map[bigs[bigs.length - 1].gift_id]);
    const withNote = [...fresh].reverse().find((e) => e.note);
    if (withNote) setNote(withNote);
  }, [events, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!banners.length) return;
    const t = setTimeout(() => setBanners((b) => b.slice(1)), 4500);
    return () => clearTimeout(t);
  }, [banners]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);

  const current = big[0];
  // Legendary+ cinematics dim the chat and toolbar while they play (mute, end and report stay).
  const focus = !!current && FOCUS_RARITIES.includes(map[current.gift_id]?.rarity ?? "");
  useEffect(() => { setLiveUI({ giftFocus: focus }); }, [focus]);
  useEffect(() => () => setLiveUI({ giftFocus: false }), []);
  return (
    <>
      {note && (
        <Animated.View entering={ZoomIn} exiting={FadeOut} pointerEvents="none" testID="gift-note-pin" style={s.notePin}>
          <Ionicons name="pin" size={14} color={COIN} />
          <Text numberOfLines={2} style={s.noteText}>“{note.note}” <Text style={s.noteBy}>— {note.sender_name}</Text></Text>
        </Animated.View>
      )}
      <View pointerEvents={onThank ? "box-none" : "none"} style={s.banners}>
        {banners.map(({ key, ev }) => {
          const g = map[ev.gift_id];
          if (!g) return null;
          return (
            <Animated.View key={key} entering={SlideInLeft.springify()} exiting={FadeOut} testID="gift-banner" style={s.banner}>
              <Pressable testID="gift-banner-thank" disabled={!onThank || thanked.has(ev.id)} accessibilityLabel={`Thank ${ev.sender_name}`}
                onPress={() => { setThanked((t) => new Set(t).add(ev.id)); onThank?.(ev.sender_name, g.name); }}
                style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, flexShrink: 1, minHeight: 36 }}>
              <Avatar uri={ev.sender_avatar} name={ev.sender_name} size={30} />
              <View style={{ flexShrink: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  {!!topRank[ev.sender_id] && <RankTrophy rank={topRank[ev.sender_id]} testID={`gift-banner-trophy-${topRank[ev.sender_id]}`} />}
                  <Text numberOfLines={1} testID="gift-banner-name" style={[s.bName, { flexShrink: 1 }]}>{ev.sender_name}</Text>
                </View>
                <Text numberOfLines={1} style={s.bSub}>{onThank ? (thanked.has(ev.id) ? "Thanked 💖" : `sent ${g.name} · tap to thank`) : `sent ${g.name}`}</Text>
              </View>
              </Pressable>
              <GiftArt gift={g} size={40} live />
              {ev.combo > 1 && <Animated.Text key={ev.combo} entering={ZoomIn.springify()} testID="gift-combo" style={s.combo}>x{ev.combo}</Animated.Text>}
            </Animated.View>
          );
        })}
      </View>
      {current && map[current.gift_id] && <BigGift key={current.id} sound={sound} ev={current} gift={map[current.gift_id]} onDone={() => setBig((q) => q.slice(1))} />}
    </>
  );
}

export function TopGifters({ list }: { list: TopGifter[] }) {
  const s = useStyles();
  if (!list.length) return null;
  return (
    <View testID="top-gifters" style={s.top}>
      {list.map((t, i) => (
        <View key={t.user_id} style={s.topItem}>
          <View>
            <View style={[s.topRing, { borderColor: RANK[i] }]}><Avatar uri={t.avatar} name={t.name} size={26} /></View>
            <View style={[s.crown, { backgroundColor: RANK[i] }]}><Ionicons name="trophy" size={8} color="#000000" /></View>
          </View>
          <View style={s.topName}><RankTrophy rank={i + 1} testID={`top-gifter-trophy-${i + 1}`} /><Text numberOfLines={1} style={s.topNameText}>{t.name}</Text></View>
          <View style={s.cost}><Coin size={10} /><Text style={s.topCoins}>{t.coins.toLocaleString("en-US")}</Text></View>
        </View>
      ))}
    </View>
  );
}

export function GoalBar({ goal }: { goal: Goal | null }) {
  const s = useStyles();
  if (!goal) return null;
  const pct = Math.min(1, goal.progress / goal.target);
  return (
    <View testID="stream-goal" style={s.goal}>
      <View style={s.goalRow}>
        <Text numberOfLines={1} style={s.goalTitle}>{pct >= 1 ? "Goal reached! " : "Goal: "}{goal.title}</Text>
        <Text style={s.goalNum}>{goal.progress.toLocaleString("en-US")}/{goal.target.toLocaleString("en-US")}</Text>
      </View>
      <View style={s.track}><View style={[s.fill, { width: `${pct * 100}%` }]} /></View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  glow: { position: "absolute", width: 260, height: 260, borderRadius: 130 },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  wrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  watch: { flexDirection: "row", alignItems: "center", gap: 4, height: 44, paddingHorizontal: 14, borderRadius: 20 },
  watchText: { fontFamily: font, fontWeight: "800", fontSize: 13 },
  previewStage: { flex: 1, backgroundColor: c.surface },
  previewHint: { position: "absolute", top: 60, alignSelf: "center", color: c.onSurface, fontFamily: font, fontSize: 12 },
  stage: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.lg, paddingHorizontal: spacing.lg },
  sendBtn: { height: 48, borderRadius: 24, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
  sendText: { color: c.onBrandPrimary, fontFamily: font, fontWeight: "800", fontSize: 15 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  balance: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, borderRadius: radius.pill, paddingHorizontal: spacing.md, height: 36 },
  balanceText: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-start", columnGap: "2%", rowGap: spacing.sm },
  cell: { width: "23.5%", alignItems: "center", paddingVertical: spacing.sm, borderRadius: radius.md, borderWidth: 1.5, borderColor: "transparent", gap: 3 },
  cellOn: { borderColor: c.brandPrimary, backgroundColor: c.surfaceTertiary },
  giftIcon: { width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  giftName: { fontFamily: font, fontWeight: "700", fontSize: 11, color: c.onSurface },
  cost: { flexDirection: "row", alignItems: "center", gap: 3 },
  costText: { fontFamily: font, fontSize: 11, color: c.muted, fontWeight: "600" },
  tier: { fontFamily: font, fontSize: 7, fontWeight: "900", color: c.onSurface, letterSpacing: 0.5 },
  note: { height: 44, borderRadius: 22, backgroundColor: c.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 14, color: c.onSurface },
  final: { fontFamily: font, fontSize: 11, color: c.muted, textAlign: "center" },
  big: { alignItems: "center", justifyContent: "center", zIndex: 50 },
  bigCore: { alignItems: "center", gap: spacing.md },
  bigCircle: { width: 150, height: 150, borderRadius: 75, alignItems: "center", justifyContent: "center", shadowOpacity: 0.8, shadowRadius: 30, shadowOffset: { width: 0, height: 0 }, elevation: 20 },
  titleWrap: { position: "absolute", top: SH * 0.16, left: 0, right: 0, alignItems: "center", gap: spacing.sm },
  tierTitle: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 44, fontStyle: "italic", letterSpacing: 2, textShadowRadius: 18, textShadowOffset: { width: 0, height: 0 } },
  bigText: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 20, textShadowColor: "rgba(0,0,0,0.7)", textShadowRadius: 8, textAlign: "center", paddingHorizontal: spacing.xl },
  banners: { gap: spacing.sm, paddingHorizontal: spacing.md, marginBottom: spacing.sm },
  banner: { flexDirection: "row", alignItems: "center", gap: spacing.sm, alignSelf: "flex-start", backgroundColor: c.surface, borderRadius: radius.pill, paddingLeft: 4, paddingRight: spacing.md, paddingVertical: 4, maxWidth: "80%" },
  bName: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  bSub: { color: c.onSurfaceSecondary, fontFamily: font, fontSize: 11 },
  bIcon: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  combo: { color: COIN, fontFamily: font, fontWeight: "900", fontSize: 24, fontStyle: "italic", textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4 },
  notePin: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginHorizontal: spacing.lg, marginTop: spacing.sm, backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: c.brandPrimary },
  noteText: { flex: 1, color: c.onSurface, fontFamily: font, fontSize: 13, fontWeight: "600" },
  noteBy: { color: c.onSurface, fontWeight: "800" },
  top: { flexDirection: "row", gap: spacing.md, paddingHorizontal: spacing.lg, marginTop: spacing.sm },
  topItem: { alignItems: "center", gap: 2 },
  topRing: { borderWidth: 2, borderRadius: 16, padding: 1 },
  crown: { position: "absolute", top: -4, right: -4, width: 14, height: 14, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  topName: { flexDirection: "row", alignItems: "center", gap: 3, maxWidth: 96 },
  topNameText: { color: c.onSurface, fontFamily: font, fontSize: 10, fontWeight: "800", flexShrink: 1 },
  topCoins: { color: c.onSurface, fontFamily: font, fontSize: 10, fontWeight: "700" },
  goal: { marginHorizontal: spacing.lg, marginTop: spacing.sm, backgroundColor: c.surface, borderRadius: radius.md, padding: spacing.sm, gap: 6 },
  goalRow: { flexDirection: "row", justifyContent: "space-between", gap: spacing.sm },
  goalTitle: { flex: 1, color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 12 },
  goalNum: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  track: { height: 6, borderRadius: 3, backgroundColor: c.border, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: c.brandPrimary },
}));
