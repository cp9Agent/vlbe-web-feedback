import { Ionicons } from "@react-native-vector-icons/ionicons";
import { ReactNode, useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { cancelAnimation, interpolate, LinearTransition, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { usePressSpring } from "@/src/glass/controls";
import { glassHaptic } from "@/src/glass/materials";
import { GlassSurface, useMaterial } from "@/src/glass/Surface";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { Avatar } from "@/src/components/ui";
import { BRAND, font, useTheme } from "@/src/theme";

const RARITY: Record<string, string> = { common: BRAND.platinum, rare: BRAND.ice, epic: BRAND.violet, legendary: BRAND.gold, mythical: "#FF7AB6", celestial: BRAND.ice, primordial: BRAND.liquidGold };

export function LiquidGlassChatBubble({ name, text, avatar, mine, badge, nameColor, testID, noBlur }: {
  name?: string; text: string; avatar?: string | null; mine?: boolean; badge?: ReactNode; nameColor?: string; testID?: string; noBlur?: boolean;
}) {
  const m = useMaterial();
  return (
    <View testID={testID} style={[s.bubbleRow, mine && { flexDirection: "row-reverse" }]}>
      {!mine && !!name && <Avatar uri={avatar} name={name} size={24} />}
      <View style={{ maxWidth: "82%" }}>
        {mine ? (
          <View style={[s.bubble, { backgroundColor: m.accent, borderBottomRightRadius: 6 }]}>
            <LiquidGoldBorder radius={18} corners={{ borderBottomRightRadius: 6 }} />
            <Text style={[s.text, { color: m.accentText }]}>{text}</Text>
          </View>
        ) : (
          <GlassSurface radius={18} noBlur={noBlur} style={{ borderBottomLeftRadius: 6 }}>
            <View style={s.bubble}>
              {!!name && <View style={s.nameRow}><Text numberOfLines={1} style={[s.name, { color: nameColor ?? m.text }]}>{name}</Text>{badge}</View>}
              <Text style={[s.text, { color: m.text }]}>{text}</Text>
            </View>
          </GlassSurface>
        )}
      </View>
    </View>
  );
}

// Guest box frame: reflective rim, animated speaking ring (UI-thread only, never touches the WebRTC track),
// floating username and mic state. The video itself is drawn by LiveKit underneath/inside.
export function LiquidGlassGuestBox({ name, muted, speaking, width, height, children, onPress, testID }: {
  name: string; muted?: boolean; speaking?: boolean; width: number; height: number; children: ReactNode; onPress?: () => void; testID?: string;
}) {
  const m = useMaterial();
  const { colors } = useTheme();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (speaking && !m.reduceMotion) pulse.value = withRepeat(withTiming(1, { duration: 700 }), -1, true);
    else { cancelAnimation(pulse); pulse.value = withTiming(speaking ? 1 : 0, { duration: 150 }); }
  }, [speaking, m.reduceMotion]); // eslint-disable-line react-hooks/exhaustive-deps
  const ring = useAnimatedStyle(() => ({ opacity: interpolate(pulse.value, [0, 1], [speaking ? 0.55 : 0, 1]), transform: [{ scale: interpolate(pulse.value, [0, 1], [1, 1.025]) }] }));
  return (
    <Animated.View layout={m.reduceMotion ? undefined : LinearTransition.springify().damping(18)} style={{ width, height }}>
      <Pressable testID={testID} disabled={!onPress} onPress={onPress} style={[s.box, { borderColor: m.edge, backgroundColor: m.fillSolid }]} accessibilityLabel={`${name}${muted ? ", muted" : ""}${speaking ? ", speaking" : ""}`}>
        {children}
        <LiquidGoldBorder radius={16} />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.boxRim, { borderTopColor: m.edgeHi }]} />
        <View pointerEvents="none" style={s.tag}>
          <GlassSurface radius={10} noBlur gold={false}>
            <View style={s.tagRow}>
              <Ionicons name={muted ? "mic-off" : "mic"} size={10} color={muted ? colors.error : speaking ? BRAND.gold : m.text} />
              <Text numberOfLines={1} style={[s.tagText, { color: m.text }]}>{name}</Text>
            </View>
          </GlassSurface>
        </View>
      </Pressable>
      <Animated.View pointerEvents="none" style={[s.speak, ring]} />
    </Animated.View>
  );
}

// Showroom card for the gift store: glass pedestal, rarity rim and label, clear price.
export function LiquidGlassGiftCard({ name, price, rarity, selected, onPress, art, testID, priceIcon, dark = false }: {
  name: string; price: string; rarity?: string; selected?: boolean; onPress: () => void; art: ReactNode; testID?: string; priceIcon?: ReactNode; dark?: boolean;
}) {
  const m = useMaterial(dark ? "dark" : undefined);
  const ps = usePressSpring(0.95);
  const rc = RARITY[rarity ?? "common"] ?? BRAND.platinum;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${name}, ${price} coins${rarity ? `, ${rarity}` : ""}`} accessibilityState={{ selected: !!selected }}
      onPressIn={ps.onPressIn} onPressOut={ps.onPressOut} onPress={() => { glassHaptic(); onPress(); }} style={{ width: "23.5%" }}>
      <Animated.View style={ps.style}>
        <GlassSurface dark={dark} noBlur radius={18} style={[{ borderWidth: selected ? 1.5 : StyleSheet.hairlineWidth, borderColor: selected ? m.accent : rc + "66" }]}>
          <View style={s.giftBody}>
            <View style={[s.pedestal, { shadowColor: rc }]}>{art}</View>
            <Text numberOfLines={1} style={[s.giftName, { color: m.text }]}>{name}</Text>
            <View style={s.price}>{priceIcon}<Text style={[s.priceText, { color: m.textMuted }]}>{price}</Text></View>
            {!!rarity && rarity !== "common" && <Text style={[s.rarity, { color: rc }]}>{rarity.toUpperCase()}</Text>}
          </View>
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  bubbleRow: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  bubble: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 4, marginBottom: 1 },
  name: { fontFamily: font, fontWeight: "800", fontSize: 12 },
  text: { fontFamily: font, fontSize: 14, lineHeight: 19 },
  box: { flex: 1, borderRadius: 16, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth },
  boxRim: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent" },
  speak: { position: "absolute", left: -2, right: -2, top: -2, bottom: -2, borderRadius: 18, borderWidth: 2, borderColor: BRAND.gold },
  tag: { position: "absolute", left: 4, right: 4, bottom: 4, alignItems: "flex-start" },
  tagRow: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 2, maxWidth: "100%" },
  tagText: { fontFamily: font, fontWeight: "800", fontSize: 10, flexShrink: 1 },
  giftBody: { alignItems: "center", paddingVertical: 8, gap: 3 },
  pedestal: { shadowOpacity: 0.6, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  giftName: { fontFamily: font, fontWeight: "700", fontSize: 11 },
  price: { flexDirection: "row", alignItems: "center", gap: 3 },
  priceText: { fontFamily: font, fontWeight: "700", fontSize: 11 },
  rarity: { fontFamily: font, fontWeight: "900", fontSize: 9, letterSpacing: 0.5 },
});
