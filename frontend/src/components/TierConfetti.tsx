import { useEffect, useMemo } from "react";
import { Dimensions, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";

import { TIER_COLORS } from "@/src/components/FamilyEmblem";
import { Avatar } from "@/src/components/ui";
import { font, radius, spacing, useTheme } from "@/src/theme";

// Fixed party colors: confetti looks the same in light and dark themes.
const BITS = ["#FF6A00", "#F5B301", "#22C55E", "#3B82F6", "#EC4899", "#A855F7", "#FFFFFF"];

function Piece({ i, h, w }: { i: number; h: number; w: number }) {
  const y = useSharedValue(-40);
  const cfg = useMemo(() => ({ x: Math.random() * w, drift: (Math.random() - 0.5) * 120, rot: 360 + Math.random() * 720, delay: Math.random() * 600,
    dur: 1800 + Math.random() * 900, size: 6 + Math.random() * 8, color: BITS[i % BITS.length], round: i % 3 === 0 }), [i, w]);
  useEffect(() => {
    y.value = withDelay(cfg.delay, withTiming(h + 40, { duration: cfg.dur, easing: Easing.in(Easing.quad) }));
  }, [cfg, h, y]);
  const st = useAnimatedStyle(() => {
    const p = (y.value + 40) / (h + 80);
    return { transform: [{ translateY: y.value }, { translateX: cfg.drift * p }, { rotate: `${cfg.rot * p}deg` }], opacity: p > 0.85 ? (1 - p) / 0.15 : 1 };
  });
  return <Animated.View style={[{ position: "absolute", left: cfg.x, top: 0, width: cfg.size, height: cfg.round ? cfg.size : cfg.size * 1.8, borderRadius: cfg.round ? cfg.size : 2, backgroundColor: cfg.color }, st]} />;
}

// A short confetti moment in the live when a subscriber reaches silver or gold.
export function TierConfetti({ name, avatar, tier }: { name: string; avatar?: string | null; tier: "silver" | "gold" }) {
  const { colors } = useTheme();
  const { height: h, width: w } = Dimensions.get("window");
  return (
    <View pointerEvents="none" testID="tier-confetti" style={StyleSheet.absoluteFill}>
      {Array.from({ length: 40 }, (_, i) => <Piece key={i} i={i} h={h} w={w} />)}
      <View style={s.wrap}>
        <View testID={`tier-celebration-${tier}`} style={[s.card, { borderColor: TIER_COLORS[tier], backgroundColor: colors.surfaceSecondary }]}>
          <View style={[s.ring, { borderColor: TIER_COLORS[tier] }]}><Avatar uri={avatar} name={name} size={56} /></View>
          <Text style={[s.title, { color: colors.onSurface }]}>🎉 @{name}</Text>
          <Text style={[s.sub, { color: colors.onSurface }]}>is now a {tier === "gold" ? "Gold" : "Silver"} family member!</Text>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center" },
  card: { alignItems: "center", gap: spacing.xs, paddingHorizontal: spacing.xl, paddingVertical: spacing.lg, borderRadius: radius.lg, borderWidth: 3 },
  ring: { borderWidth: 4, borderRadius: 40, padding: 2 },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18 },
  sub: { fontFamily: font, fontWeight: "900", fontSize: 15 },
});
