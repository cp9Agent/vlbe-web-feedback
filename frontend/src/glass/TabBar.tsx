import { Ionicons } from "@react-native-vector-icons/ionicons";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { NativeScrollEvent, NativeSyntheticEvent, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { glassHaptic, SPRING } from "@/src/glass/materials";
import { GlassSurface, useMaterial } from "@/src/glass/Surface";
import { FLOAT_TAB_H } from "@/src/navigation";
import { font, useTheme } from "@/src/theme";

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
export type FloatingTabItem = { id: string; label: string; icon: string; badge?: string };

// Shared floating Liquid Glass bar. It lays out the visible tabs evenly, keeps one icon size and one touch target height,
// and sits above the bottom safe area. Used by the main tabs and by the LOOPZ subsections (Create stays highlighted).
export function FloatingGlassTabBar({ items, activeId, onPress, testIDPrefix = "tab", zIndex = 60, animatedStyle }: {
  items: FloatingTabItem[]; activeId: string | null; onPress: (id: string) => void; testIDPrefix?: string; zIndex?: number; animatedStyle?: any;
}) {
  const m = useMaterial();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [w, setW] = useState(0);
  const n = Math.max(1, items.length);
  const slot = w > 0 ? Math.max(0, w - 8) / n : 0;
  const activeIndex = Math.max(0, items.findIndex((it) => it.id === activeId));
  const x = useSharedValue(0);
  const stretch = useSharedValue(1);
  const first = useRef(true);
  useEffect(() => {
    if (!slot) return;
    if (first.current || m.reduceMotion) {
      first.current = false;
      x.value = activeIndex * slot;
      stretch.value = 1;
      return;
    }
    stretch.value = 1.25;
    x.value = withSpring(activeIndex * slot, SPRING);
    stretch.value = withSpring(1, { damping: 12, stiffness: 220 });
  }, [activeIndex, slot]); // eslint-disable-line react-hooks/exhaustive-deps
  const ind = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { scaleX: stretch.value }] }));
  return (
    <Animated.View pointerEvents="box-none" style={[t.wrap, { bottom: Math.max(insets.bottom, 10), zIndex }, animatedStyle]}>
      <GlassSurface radius={FLOAT_TAB_H / 2} interactive style={{ height: FLOAT_TAB_H }}>
        <View testID="glass-tab-bar" accessibilityRole="tablist" style={t.row} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
          {!!slot && (
            <Animated.View pointerEvents="none" style={[t.ind, { width: Math.max(0, slot - 6), left: 7, backgroundColor: m.accent + "2E", borderColor: m.accent + "AA" }, ind]} />
          )}
          {items.map((it) => {
            const focused = it.id === activeId;
            const color = focused ? m.accentInk : m.textMuted;
            return (
              <Pressable key={it.id} testID={`${testIDPrefix}-${it.id}`} accessibilityRole="tab" accessibilityState={{ selected: focused }} aria-selected={focused} accessibilityLabel={it.label}
                style={t.item} onPress={() => { glassHaptic(); onPress(it.id); }}>
                <View style={t.iconWrap}>
                  <Ionicons name={(focused ? it.icon : `${it.icon}-outline`) as any} size={22} color={color} />
                  {!!it.badge && <View style={[t.badge, { backgroundColor: colors.live }]}><Text style={[t.badgeText, { color: colors.onLive }]}>{it.badge}</Text></View>}
                </View>
                <Text numberOfLines={1} allowFontScaling={false} style={[t.label, { color, fontWeight: focused ? "800" : "600" }]}>{it.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </GlassSurface>
    </Animated.View>
  );
}

// Props the router passes to a custom tab bar (kept minimal so no extra navigation package is needed).
type TabBarProps = { state: { index: number; routes: { key: string; name: string }[] }; emitter: any; navigateToTab: (routeKey: string) => void };

export function LiquidGlassTabBar({ state, emitter, navigateToTab, meta, order }: TabBarProps & { meta: Record<string, TabMeta>; order?: string[] }) {
  const insets = useSafeAreaInsets();
  const m = useMaterial();
  const hide = useHidden();
  const ty = useSharedValue(0);
  const names = order ?? state.routes.map((r) => r.name);
  const routes = names.map((name) => state.routes.find((r) => r.name === name)).filter((r): r is { key: string; name: string } => !!r && !!meta[r.name]);
  const items: FloatingTabItem[] = routes.map((r) => ({ id: r.name, label: meta[r.name].label, icon: meta[r.name].icon, badge: meta[r.name].badge }));
  const currentName = state.routes[state.index]?.name ?? null;
  useEffect(() => {
    ty.value = m.reduceMotion ? (hide ? 140 : 0) : withTiming(hide ? FLOAT_TAB_H + insets.bottom + 24 : 0, { duration: 220 });
  }, [hide]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHidden(false); }, [state.index]);
  const bar = useAnimatedStyle(() => ({ transform: [{ translateY: ty.value }] }));
  return (
    <FloatingGlassTabBar
      items={items}
      activeId={currentName}
      animatedStyle={bar}
      onPress={(id) => {
        const target = state.routes.find((r) => r.name === id);
        if (!target) return;
        const ev = emitter.emit({ type: "tabPress", target: target.key, canPreventDefault: true });
        if (target.key !== state.routes[state.index]?.key && !ev?.defaultPrevented) navigateToTab(target.key);
      }}
    />
  );
}

const t = StyleSheet.create({
  wrap: { position: "absolute", left: 14, right: 14, elevation: 24 },
  row: { flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 4 },
  ind: { position: "absolute", top: 7, bottom: 7, borderRadius: 25, borderWidth: StyleSheet.hairlineWidth },
  item: { flex: 1, minWidth: 44, height: FLOAT_TAB_H, alignItems: "center", justifyContent: "center", gap: 2 },
  iconWrap: { width: 26, height: 24, alignItems: "center", justifyContent: "center" },
  label: { fontFamily: font, fontSize: 10, letterSpacing: 0.2, textAlign: "center" },
  badge: { position: "absolute", top: -4, right: -10, minWidth: 16, height: 16, borderRadius: 8, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  badgeText: { fontFamily: font, fontWeight: "900", fontSize: 9 },
});
