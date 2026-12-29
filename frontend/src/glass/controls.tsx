import Slider from "@react-native-community/slider";
import { Ionicons } from "@react-native-vector-icons/ionicons";
import { forwardRef, ReactNode, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleProp, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle } from "react-native";
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";

import { glassHaptic, SPRING } from "@/src/glass/materials";
import { GlassSurface, useMaterial } from "@/src/glass/Surface";
import { font, useTheme } from "@/src/theme";

// Elastic press: a quick squash on touch, a springy release.
export function usePressSpring(scaleTo = 0.94) {
  const p = useSharedValue(0);
  const m = useMaterial();
  const style = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(p.value, [0, 1], [1, scaleTo]) }] }));
  return {
    style,
    onPressIn: () => { p.value = m.reduceMotion ? withTiming(1, { duration: 60 }) : withSpring(1, SPRING); },
    onPressOut: () => { p.value = m.reduceMotion ? withTiming(0, { duration: 90 }) : withSpring(0, { damping: 10, stiffness: 300 }); },
  };
}

type BtnVariant = "glass" | "gold" | "ghost";
export function LiquidGlassButton({ title, icon, onPress, variant = "glass", loading, disabled, testID, style, size = "md", label, noBlur }: {
  title?: string; icon?: string; onPress: () => void; variant?: BtnVariant; loading?: boolean; disabled?: boolean; testID?: string; style?: StyleProp<ViewStyle>;
  size?: "sm" | "md" | "lg"; label?: string; noBlur?: boolean;
}) {
  const m = useMaterial();
  const ps = usePressSpring(title ? 0.96 : 0.9);
  const h = size === "sm" ? 36 : size === "lg" ? 54 : 46;
  const round = !title;
  const fg = variant === "gold" ? m.accentText : m.text;
  const inner = (
    <View style={[b.row, { height: h, minWidth: round ? h : undefined, paddingHorizontal: round ? 0 : h * 0.42 }]}>
      {loading ? <ActivityIndicator color={fg} /> : <>
        {!!icon && <Ionicons name={icon as any} size={size === "sm" ? 16 : 20} color={fg} />}
        {!!title && <Text numberOfLines={1} style={[b.text, { color: fg, fontSize: size === "sm" ? 13 : 15 }]}>{title}</Text>}
      </>}
    </View>
  );
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label ?? title} accessibilityState={{ disabled: !!(disabled || loading) }}
      disabled={disabled || loading} hitSlop={h < 44 ? (44 - h) / 2 : 0} onPressIn={ps.onPressIn} onPressOut={ps.onPressOut}
      onPress={() => { glassHaptic(); onPress(); }} style={[{ alignSelf: round ? "flex-start" : undefined }, style]}>
      <Animated.View style={[ps.style, (disabled || loading) && { opacity: 0.5 }]}>
        {variant === "gold" ? (
          <View style={[b.gold, { borderRadius: h / 2, backgroundColor: m.accent }]}>
            <View pointerEvents="none" style={[b.goldSheen, { borderTopLeftRadius: h / 2, borderTopRightRadius: h / 2 }]} />
            {inner}
          </View>
        ) : variant === "ghost" ? inner : (
          <GlassSurface radius={h / 2} interactive noBlur={noBlur}>{inner}</GlassSurface>
        )}
      </Animated.View>
    </Pressable>
  );
}

export function LiquidGlassBadge({ text, icon, tone = "glass", testID }: { text: string; icon?: string; tone?: "glass" | "gold" | "live"; testID?: string }) {
  const m = useMaterial();
  const { colors } = useTheme();
  const bg = tone === "gold" ? m.accent : tone === "live" ? colors.live : undefined;
  const fg = tone === "gold" ? m.accentText : tone === "live" ? colors.onLive : m.text;
  const body = (
    <View style={b.badge}>
      {!!icon && <Ionicons name={icon as any} size={11} color={fg} />}
      <Text style={[b.badgeText, { color: fg }]}>{text}</Text>
    </View>
  );
  return bg ? <View testID={testID} style={{ backgroundColor: bg, borderRadius: 12 }}>{body}</View> : <GlassSurface testID={testID} radius={12} noBlur>{body}</GlassSurface>;
}

export function LiquidGlassToggle({ value, onChange, testID, label }: { value: boolean; onChange: (v: boolean) => void; testID?: string; label: string }) {
  const m = useMaterial();
  const x = useSharedValue(value ? 1 : 0);
  useEffect(() => { x.value = m.reduceMotion ? withTiming(value ? 1 : 0, { duration: 80 }) : withSpring(value ? 1 : 0, SPRING); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * 20 }, { scaleX: 1 + Math.sin(x.value * Math.PI) * 0.18 }] }));
  const fill = useAnimatedStyle(() => ({ opacity: x.value }));
  return (
    <Pressable testID={testID} accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} aria-checked={value} hitSlop={8}
      onPress={() => { glassHaptic(); onChange(!value); }}>
      <GlassSurface radius={16} noBlur style={{ width: 52, height: 32 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: m.accent, borderRadius: 16 }, fill]} />
        <Animated.View style={[b.knob, knob]} />
      </GlassSurface>
    </Pressable>
  );
}

export function LiquidGlassSlider({ value, onChange, min = 0, max = 1, step = 0.05, testID, label }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; testID?: string; label: string;
}) {
  const m = useMaterial();
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <GlassSurface radius={22} noBlur style={{ paddingHorizontal: 8 }}>
      <Slider testID={testID} accessibilityLabel={label} minimumValue={min} maximumValue={max} step={step} value={v} onValueChange={setV} onSlidingComplete={onChange}
        minimumTrackTintColor={m.accent} maximumTrackTintColor={m.edge} thumbTintColor={m.accent} style={{ height: 44 }} />
    </GlassSurface>
  );
}

export const LiquidGlassInput = forwardRef<any, TextInputProps & { icon?: string; right?: ReactNode; containerStyle?: StyleProp<ViewStyle> }>(
  function LiquidGlassInput({ icon, right, containerStyle, style, onFocus, onBlur, ...rest }, ref) {
    const m = useMaterial();
    const [focus, setFocus] = useState(false);
    return (
      <GlassSurface radius={22} style={[{ minHeight: 46 }, focus && { borderColor: m.accent }, containerStyle]}>
        <View style={[b.inputRow, focus && { borderColor: m.accent, borderWidth: 1, borderRadius: 22 }]}>
          {!!icon && <Ionicons name={icon as any} size={18} color={m.textMuted} />}
          <TextInput ref={ref} placeholderTextColor={m.textMuted} {...rest} style={[b.input, { color: m.text }, style]}
            onFocus={(e) => { setFocus(true); onFocus?.(e); }} onBlur={(e) => { setFocus(false); onBlur?.(e); }} />
          {right}
        </View>
      </GlassSurface>
    );
  });

const b = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  text: { fontFamily: font, fontWeight: "800", letterSpacing: 0.2 },
  gold: { overflow: "hidden", shadowColor: "#D4AF37", shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  goldSheen: { position: "absolute", left: 0, right: 0, top: 0, height: "50%", backgroundColor: "rgba(255,255,255,0.22)" },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 9, height: 24 },
  badgeText: { fontFamily: font, fontWeight: "800", fontSize: 11, letterSpacing: 0.3 },
  knob: { position: "absolute", left: 4, top: 4, width: 24, height: 24, borderRadius: 12, backgroundColor: "#F8F8FF",
    shadowColor: "#000000", shadowOpacity: 0.3, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 2 },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, minHeight: 46 },
  input: { flex: 1, minWidth: 0, minHeight: 44, fontFamily: font, fontSize: 15 },
});
