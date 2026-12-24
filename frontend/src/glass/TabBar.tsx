import { Ionicons } from "@react-native-vector-icons/ionicons";
import { useEffect, useState, useSyncExternalStore } from "react";
import { NativeScrollEvent, NativeSyntheticEvent, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { glassHaptic, SPRING } from "@/src/glass/materials";
import { GlassSurface, useMaterial } from "@/src/glass/Surface";
import { FLOAT_TAB_H } from "@/src/navigation";
import { font } from "@/src/theme";

// Tab bar tucks away while scrolling down through content and returns on scroll up.
let hidden = false;
const subs = new Set<() => void>();
const setHidden = (h: boolean) => { if (h !== hidden) { hidden = h; subs.forEach((f) => f()); } };
const useHidden = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => hidden, () => hidden);
let lastY = 0;
export function onTabScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
  const y = e.nativeEvent.contentOffset.y;
  if (y < 40) setHidden(false);
  else if (y - lastY > 14) setHidden(true);
  else if (lastY - y > 14) setHidden(false);
  lastY = y;
}

export type TabMeta = { icon: string; label: string; badge?: string };
// Props the router passes to a custom tab bar (kept minimal so no extra navigation package is needed).
type TabBarProps = { state: { index: number; routes: { key: string; name: string }[] }; emitter: any; navigateToTab: (routeKey: string) => void };

export function LiquidGlassTabBar({ state, emitter, navigateToTab, meta }: TabBarProps & { meta: Record<string, TabMeta> }) {
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  const hide = useHidden();
  const [w, setW] = useState(0);
  const n = state.routes.length;
  const slot = w / n;
  const x = useSharedValue(0);
  const stretch = useSharedValue(1);
  const ty = useSharedValue(0);
  useEffect(() => {
    if (!slot) return;
    if (m.reduceMotion) { x.value = state.index * slot; return; }
    stretch.value = 1.25;
    x.value = withSpring(state.index * slot, SPRING);
    stretch.value = withSpring(1, { damping: 12, stiffness: 220 });
  }, [state.index, slot]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { ty.value = m.reduceMotion ? (hide ? 140 : 0) : withTiming(hide ? FLOAT_TAB_H + insets.bottom + 24 : 0, { duration: 220 }); }, [hide]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHidden(false); }, [state.index]);
  const ind = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { scaleX: stretch.value }] }));
  const bar = useAnimatedStyle(() => ({ transform: [{ translateY: ty.value }] }));
  return (
    <Animated.View pointerEvents="box-none" style={[t.wrap, { bottom: Math.max(insets.bottom, 10) }, bar]}>
      <GlassSurface radius={FLOAT_TAB_H / 2} interactive style={{ height: FLOAT_TAB_H }}>
        <View testID="glass-tab-bar" accessibilityRole="tablist" style={t.row} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {!!slot && (
            <Animated.View pointerEvents="none" style={[t.ind, { width: slot - 8, backgroundColor: m.accent + "2E", borderColor: m.accent + "AA" }, ind]} />
          )}
          {state.routes.map((r, i) => {
            const focused = state.index === i;
            const mt = meta[r.name];
            if (!mt) return null;
            const color = focused ? m.accentInk : m.textMuted;
            return (
              <Pressable key={r.key} testID={`tab-${r.name}`} accessibilityRole="tab" accessibilityState={{ selected: focused }} aria-selected={focused} accessibilityLabel={mt.label}
                style={t.item} onPress={() => {
                  const ev = emitter.emit({ type: "tabPress", target: r.key, canPreventDefault: true });
                  if (!focused && !ev?.defaultPrevented) { glassHaptic(); navigateToTab(r.key); }
                }}
                onLongPress={() => emitter.emit({ type: "tabLongPress", target: r.key })}>
                <View>
                  <Ionicons name={(focused ? mt.icon : `${mt.icon}-outline`) as any} size={22} color={color} />
                  {!!mt.badge && <View style={t.badge}><Text style={t.badgeText}>{mt.badge}</Text></View>}
                </View>
                <Text numberOfLines={1} allowFontScaling={false} style={[t.label, { color, fontWeight: focused ? "800" : "600" }]}>{mt.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
    </Animated.View>
  );
}

const t = StyleSheet.create({
  wrap: { position: "absolute", left: 14, right: 14 },
  row: { flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 4 },
  ind: { position: "absolute", left: 8, top: 7, bottom: 7, borderRadius: 25, borderWidth: StyleSheet.hairlineWidth },
  item: { flex: 1, height: FLOAT_TAB_H, alignItems: "center", justifyContent: "center", gap: 2 },
  label: { fontFamily: font, fontSize: 10, letterSpacing: 0.2 },
  badge: { position: "absolute", top: -4, right: -10, minWidth: 16, height: 16, borderRadius: 8, backgroundColor: "#E5484D", alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  badgeText: { color: "#F8F8FF", fontFamily: font, fontWeight: "900", fontSize: 9 },
});
