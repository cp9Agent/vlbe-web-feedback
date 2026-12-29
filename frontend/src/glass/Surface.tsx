import { BlurView } from "expo-blur";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import { LinearGradient } from "expo-linear-gradient";
import { ReactNode, useContext, useMemo } from "react";
import { Platform, StyleProp, StyleSheet, View, ViewStyle } from "react-native";

import { GoldNestContext, LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { material, Material, useGlass } from "@/src/glass/materials";
import { useTheme } from "@/src/theme";

const NATIVE_GLASS = Platform.OS === "ios" && (() => { try { return isLiquidGlassAvailable(); } catch { return false; } })();

export function useMaterial(force?: "dark"): Material & { lite: boolean; native: boolean; reduceMotion: boolean } {
  const { scheme: appScheme } = useTheme();
  const scheme = force ?? appScheme;
  const g = useGlass();
  return useMemo(() => ({ ...material(g.mode, scheme), lite: g.tier === "low" || g.reduceTransparency, native: NATIVE_GLASS && !g.reduceTransparency, reduceMotion: g.reduceMotion }),
    [g.mode, g.tier, g.reduceTransparency, g.reduceMotion, scheme]);
}

// Style-only glass for list cards and rows on regular screens: tinted body, lit top rim, soft depth.
// (No blur: on an opaque screen background there is nothing behind a card to blur, so it would only cost frames.)
export function useGlassCard(radius = 22): ViewStyle {
  const m = useMaterial();
  return useMemo(() => ({
    backgroundColor: m.fillSolid, borderRadius: radius, borderWidth: StyleSheet.hairlineWidth, borderColor: m.edge, borderTopColor: m.edgeHi,
    ...(m.lite ? {} : { shadowColor: m.shadow, shadowOpacity: 1, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 3 }),
  }), [m, radius]);
}

/**
 * The single glass material every Liquid Glass component is built from.
 * - iOS 26+: Apple's native Liquid Glass (UIGlassEffect) with a brand tint.
 * - iOS < 26 and web: real background blur + tint + specular sheen + lit rim.
 * - Android, low-performance devices, Reduce Transparency, or `noBlur` (over live video):
 *   a non-blurred smoked tint with the same rim and sheen, so it looks consistent and costs almost nothing.
 */
export function GlassSurface({ children, style, radius = 20, strong, noBlur, interactive, rim = true, testID, pointerEvents, dark, gold = true, goldCorners }: {
  children?: ReactNode; style?: StyleProp<ViewStyle>; radius?: number; strong?: boolean; noBlur?: boolean; interactive?: boolean; rim?: boolean; testID?: string;
  pointerEvents?: "auto" | "none" | "box-none" | "box-only"; dark?: boolean; // dark: always dark glass (over live video)
  gold?: boolean; goldCorners?: ViewStyle; // Liquid Gold Lava Border (on by default; never on profile pages or nested boxes)
}) {
  const m = useMaterial(dark ? "dark" : undefined);
  const nest = useContext(GoldNestContext);
  const solid = m.lite;
  const useNative = m.native && !noBlur && !solid;
  const useBlur = !useNative && !noBlur && !solid && Platform.OS !== "android";
  const shape = { borderRadius: radius, overflow: "hidden" as const };
  const body = (
    <>
      {useBlur && <BlurView tint={m.blurTint} intensity={strong ? m.blur + 20 : m.blur} style={StyleSheet.absoluteFill} />}
      {!useNative && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: solid ? m.fillSolid : strong ? m.fillSolid + "FA" : m.fill }]} />}
      {!solid && (
        <LinearGradient pointerEvents="none" colors={m.sheen} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.55 }} style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />
      )}
      {rim && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, borderWidth: StyleSheet.hairlineWidth, borderColor: m.edge, borderTopColor: m.edgeHi }]} />
      )}
      {gold !== false && <LiquidGoldBorder radius={radius} corners={goldCorners} />}
      <GoldNestContext.Provider value={nest + 1}>{children}</GoldNestContext.Provider>
    </>
  );
  const shadow = solid ? null : { shadowColor: m.shadow, shadowOpacity: 1, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 6 };
  // Holographic rim: a thin iridescent ring around the glass (static gradient, no per-frame cost).
  if (m.iris && rim && !solid) {
    return (
      <View testID={testID} pointerEvents={pointerEvents} style={[{ borderRadius: radius + 1 }, shadow, style]}>
        <LinearGradient pointerEvents="none" colors={m.iris as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: radius + 1 }]} />
        <View style={[{ margin: 1, flexGrow: 1 }, shape]}>
          {useNative ? <GlassView glassEffectStyle="regular" isInteractive={interactive} tintColor={m.glassTint} style={StyleSheet.absoluteFill} /> : null}
          {body}
        </View>
      </View>
    );
  }
  if (useNative) {
    return (
      <View testID={testID} pointerEvents={pointerEvents} style={[shadow, { borderRadius: radius }, style]}>
        <GlassView glassEffectStyle="regular" isInteractive={interactive} tintColor={m.glassTint} style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />
        <View style={[shape, { flexGrow: 1 }]}>{body}</View>
      </View>
    );
  }
  return <View testID={testID} pointerEvents={pointerEvents} style={[shadow, shape, style]}>{body}</View>;
}
