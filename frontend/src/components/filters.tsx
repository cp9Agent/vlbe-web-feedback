import { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming } from "react-native-reanimated";

import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Filter colors are artistic effects on top of video: identical in light and dark themes.
type FilterDef = { id: string; name: string; group: "Beauty" | "Playful" | "Creative" | "Rare"; level: number; icon: IoniconsIconName; swatch: string[] };
export const FILTERS: FilterDef[] = [
  { id: "none", name: "Original", group: "Beauty", level: 1, icon: "ban-outline", swatch: ["#3F3F46", "#18181B"] },
  { id: "glow", name: "Natural Glow", group: "Beauty", level: 1, icon: "sunny-outline", swatch: ["#FBCFE8", "#FDE68A"] },
  { id: "porcelain", name: "Porcelain", group: "Beauty", level: 1, icon: "sparkles-outline", swatch: ["#FFF1F2", "#E0E7FF"] },
  { id: "golden", name: "Golden Hour", group: "Beauty", level: 1, icon: "partly-sunny-outline", swatch: ["#FDBA74", "#F472B6"] },
  { id: "softfocus", name: "Soft Focus", group: "Beauty", level: 2, icon: "aperture-outline", swatch: ["#FECDD3", "#C7D2FE"] },
  { id: "bubblegum", name: "Bubblegum", group: "Playful", level: 1, icon: "happy-outline", swatch: ["#F472B6", "#60A5FA"] },
  { id: "vhs", name: "Retro VHS", group: "Playful", level: 2, icon: "videocam-outline", swatch: ["#14B8A6", "#1E293B"] },
  { id: "neon", name: "Neon Night", group: "Creative", level: 3, icon: "flash-outline", swatch: ["#A855F7", "#22D3EE"] },
  { id: "vapor", name: "Vaporwave", group: "Creative", level: 4, icon: "color-palette-outline", swatch: ["#FF71CE", "#01CDFE"] },
  { id: "dream", name: "Dreamscape", group: "Creative", level: 5, icon: "cloud-outline", swatch: ["#C4B5FD", "#FBCFE8"] },
  { id: "aurora", name: "Aurora", group: "Rare", level: 6, icon: "color-filter-outline", swatch: ["#34D399", "#8B5CF6"] },
  { id: "sparkle", name: "Stardust", group: "Rare", level: 8, icon: "star-outline", swatch: ["#FDE047", "#312E81"] },
  { id: "prism", name: "Holo Prism", group: "Rare", level: 12, icon: "diamond-outline", swatch: ["#F0ABFC", "#67E8F9"] },
];

const G = ({ c, o = 1 }: { c: string[]; o?: number }) => (
  <LinearGradient colors={c as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { opacity: o }]} />
);
const Tint = ({ c }: { c: string }) => <View style={[StyleSheet.absoluteFill, { backgroundColor: c }]} />;

function Pulse({ children, duration = 3000, delay = 0 }: { children: React.ReactNode; duration?: number; delay?: number }) {
  const v = useSharedValue(0);
  useEffect(() => { v.value = withDelay(delay, withRepeat(withTiming(1, { duration }), -1, true)); }, [v, duration, delay]);
  const st = useAnimatedStyle(() => ({ opacity: v.value }));
  return <Animated.View style={[StyleSheet.absoluteFill, st]}>{children}</Animated.View>;
}

const STARS = Array.from({ length: 16 }, (_, i) => ({ left: `${(i * 37) % 95}%`, top: `${(i * 53) % 90}%`, size: 10 + ((i * 7) % 14), d: (i * 230) % 1800 }));

export function FilterOverlay({ id }: { id?: string }) {
  let body: React.ReactNode = null;
  switch (id) {
    case "glow": body = <><Tint c="rgba(255,170,150,0.14)" /><G c={["rgba(255,255,255,0.14)", "transparent", "rgba(255,200,120,0.12)"]} /></>; break;
    case "porcelain": body = <><BlurView intensity={8} style={StyleSheet.absoluteFill} /><Tint c="rgba(255,240,235,0.14)" /></>; break;
    case "golden": body = <G c={["rgba(255,170,60,0.32)", "rgba(255,90,120,0.14)"]} />; break;
    case "softfocus": body = <><BlurView intensity={14} style={StyleSheet.absoluteFill} /><Tint c="rgba(255,205,215,0.1)" /></>; break;
    case "bubblegum": body = <G c={["rgba(255,105,180,0.3)", "rgba(100,200,255,0.26)"]} />; break;
    case "vhs": body = (
      <>
        <Tint c="rgba(20,184,166,0.16)" />
        <View style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>
          {Array.from({ length: 160 }, (_, i) => <View key={i} style={{ height: 1, marginBottom: 4, backgroundColor: "rgba(0,0,0,0.18)" }} />)}
        </View>
      </>
    ); break;
    case "neon": body = <G c={["rgba(170,0,255,0.32)", "rgba(0,255,230,0.24)"]} />; break;
    case "vapor": body = <G c={["rgba(255,113,206,0.3)", "rgba(1,205,254,0.2)", "rgba(185,103,255,0.28)"]} />; break;
    case "dream": body = <><BlurView intensity={10} style={StyleSheet.absoluteFill} /><G c={["rgba(200,180,255,0.28)", "rgba(255,220,240,0.22)"]} /></>; break;
    case "aurora": body = (
      <>
        <G c={["rgba(52,211,153,0.3)", "transparent", "rgba(139,92,246,0.25)"]} />
        <Pulse><G c={["rgba(139,92,246,0.3)", "transparent", "rgba(52,211,153,0.3)"]} /></Pulse>
      </>
    ); break;
    case "sparkle": body = (
      <>
        <G c={["rgba(49,46,129,0.3)", "transparent", "rgba(253,224,71,0.12)"]} />
        {STARS.map((st, i) => (
          <View key={i} style={{ position: "absolute", left: st.left as any, top: st.top as any }}>
            <Pulse duration={900} delay={st.d}><Icon name="sparkles" size={st.size} color="#FEF08A" /></Pulse>
            <View style={{ width: st.size, height: st.size }} />
          </View>
        ))}
      </>
    ); break;
    case "prism": body = (
      <>
        <G c={["rgba(240,171,252,0.3)", "rgba(103,232,249,0.22)"]} />
        <Pulse duration={2000}><G c={["rgba(103,232,249,0.3)", "rgba(253,230,138,0.24)"]} /></Pulse>
        <Pulse duration={2600} delay={900}><G c={["rgba(253,230,138,0.26)", "rgba(240,171,252,0.3)"]} /></Pulse>
      </>
    ); break;
  }
  if (!body) return null;
  return <View pointerEvents="none" testID={`filter-overlay-${id}`} style={StyleSheet.absoluteFill}>{body}</View>;
}

export function FilterPicker({ value, level, onChange }: { value: string; level: number; onChange: (id: string, locked: boolean, need: number) => void }) {
  const pk = useStyles();
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg }}>
      {FILTERS.map((f) => {
        const locked = level < f.level;
        const on = value === f.id;
        return (
          <Pressable key={f.id} testID={`filter-${f.id}`} onPress={() => onChange(f.id, locked, f.level)} style={{ width: 68, alignItems: "center", gap: 4, flexShrink: 0 }}>
            <View style={[pk.tile, on && pk.tileOn]}>
              <LinearGradient colors={f.swatch as any} style={StyleSheet.absoluteFill} />
              <Icon name={locked ? "lock-closed" : f.icon} size={22} color="#FFFFFF" />
              {f.group === "Rare" && <View style={pk.rare}><Text style={pk.rareText}>RARE</Text></View>}
            </View>
            <Text numberOfLines={1} style={pk.name}>{f.name}</Text>
            {locked && <Text style={pk.lock}>Lv {f.level}</Text>}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  tile: { width: 56, height: 56, borderRadius: radius.md, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "transparent" },
  tileOn: { borderColor: c.accent4 },
  name: { color: c.onSurface, fontFamily: font, fontSize: 10, fontWeight: "600" },
  lock: { color: c.muted, fontFamily: font, fontSize: 9, marginTop: -2 },
  rare: { position: "absolute", top: 2, right: 2, backgroundColor: c.warning, borderRadius: 4, paddingHorizontal: 3 },
  rareText: { color: c.onWarning, fontSize: 7, fontWeight: "900" },
}));
