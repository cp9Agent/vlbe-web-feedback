import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withSpring, withTiming } from "react-native-reanimated";

import { useMaterial } from "@/src/glass/Surface";
import { useTheme } from "@/src/theme";

// Liquid Glass button/card: lit hairline rim, specular sheen, soft depth; presses in with a gentle squish.
export function Pop({ children, onPress, onLongPress, onHoverIn, onHoverOut, style, radius = 18, depth = 5, shadow, testID, disabled }: {
  children: React.ReactNode; onPress?: () => void; onLongPress?: () => void; onHoverIn?: () => void; onHoverOut?: () => void; style?: StyleProp<ViewStyle>; radius?: number; depth?: number; shadow?: string; testID?: string; disabled?: boolean;
}) {
  const m = useMaterial();
  const p = useSharedValue(0);
  const face = useAnimatedStyle(() => ({
    transform: [{ perspective: 600 }, { translateY: p.value * 2 }, { rotateX: `${p.value * 4}deg` }, { scale: 1 - p.value * 0.04 }],
  }));
  return (
    <Pressable testID={testID} disabled={disabled} onPress={onPress} onLongPress={onLongPress} delayLongPress={350} onHoverIn={onHoverIn} onHoverOut={onHoverOut}
      onPressIn={() => { p.value = withSpring(1, { damping: 18, stiffness: 400 }); }}
      onPressOut={() => { p.value = withSpring(0, { damping: 12, stiffness: 260 }); }}
      style={{ paddingBottom: Math.min(depth, 4) }}>
      <Animated.View style={[{ borderRadius: radius, borderWidth: StyleSheet.hairlineWidth, borderColor: m.edge, borderTopColor: m.edgeHi, overflow: "hidden" },
        !m.lite && { shadowColor: shadow ?? m.shadow, shadowOpacity: 1, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 4 }, style, face]}>
        {children}
        {!m.lite && <LinearGradient pointerEvents="none" colors={m.sheen} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.6 }} style={StyleSheet.absoluteFill} />}
      </Animated.View>
    </Pressable>
  );
}

function Blob({ color, size, x, y, dur, delay }: { color: string; size: number; x: number; y: number; dur: number; delay: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    const id = setTimeout(() => { t.value = withRepeat(withTiming(1, { duration: dur, easing: Easing.inOut(Easing.sin) }), -1, true); }, delay);
    return () => clearTimeout(id);
  }, [t, dur, delay]);
  const st = useAnimatedStyle(() => ({
    transform: [{ translateX: t.value * 40 - 20 }, { translateY: t.value * -60 + 30 }, { scale: 0.9 + t.value * 0.25 }, { rotate: `${t.value * 40}deg` }],
  }));
  return (
    <Animated.View style={[{ position: "absolute", left: x, top: y, width: size, height: size }, st]}>
      <LinearGradient colors={[`${color}55`, `${color}00`]} start={{ x: 0.2, y: 0.2 }} end={{ x: 0.9, y: 0.9 }} style={{ flex: 1, borderRadius: size / 2 }} />
    </Animated.View>
  );
}

// Relaxing abstract backdrop: slow-drifting soft color orbs and a faint ring.
export function AbstractBackground() {
  const { colors } = useTheme();
  const spin = useSharedValue(0);
  useEffect(() => { spin.value = withRepeat(withTiming(1, { duration: 60000, easing: Easing.linear }), -1, false); }, [spin]);
  const ring = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface, overflow: "hidden" }]} testID="home-abstract-bg">
      <Blob color={colors.accent3} size={320} x={-120} y={-60} dur={9000} delay={0} />
      <Blob color={colors.accent5} size={280} x={180} y={160} dur={11000} delay={400} />
      <Blob color={colors.accent1} size={260} x={-80} y={420} dur={13000} delay={800} />
      <Blob color={colors.accent4} size={240} x={200} y={620} dur={10000} delay={1200} />
      <Animated.View style={[{ position: "absolute", right: -140, top: 260, width: 380, height: 380, borderRadius: 190, borderWidth: 2, borderColor: `${colors.onSurface}14`, borderStyle: "dashed" }, ring]} />
    </View>
  );
}
