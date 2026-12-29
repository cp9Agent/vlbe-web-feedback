import { Ionicons } from "@react-native-vector-icons/ionicons";
import { ReactNode, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleProp, StyleSheet, Text, useWindowDimensions, View, ViewStyle } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { FadeInUp, FadeOutUp, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LiquidGlassButton } from "@/src/glass/controls";
import { glassHaptic, SPRING_SOFT } from "@/src/glass/materials";
import { GlassSurface, useMaterial } from "@/src/glass/Surface";
import { font, spacing, useTheme } from "@/src/theme";

export function LiquidGlassCard({ children, style, onPress, testID, strong, padding = spacing.lg }: {
  children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; testID?: string; strong?: boolean; padding?: number;
}) {
  const body = <GlassSurface radius={22} strong={strong} style={style}><View style={{ padding }}>{children}</View></GlassSurface>;
  if (!onPress) return <View testID={testID}>{body}</View>;
  return <Pressable testID={testID} accessibilityRole="button" onPress={() => { glassHaptic(); onPress(); }} style={({ pressed }) => pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] }}>{body}</Pressable>;
}

// Floating header pill: back/left action, centered title, right actions. Respects the Dynamic Island / notch.
export function LiquidGlassHeader({ title, left, right, onBack, testID }: { title: string; left?: ReactNode; right?: ReactNode; onBack?: () => void; testID?: string }) {
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  return (
    <View testID={testID} style={{ paddingTop: insets.top + 6, paddingHorizontal: spacing.md, paddingBottom: 6 }}>
      <GlassSurface radius={26} style={{ minHeight: 52 }}>
        <View style={c.headRow}>
          <View style={c.side}>{onBack ? <LiquidGlassButton testID="back-button" icon="chevron-back" label="Back" variant="ghost" size="sm" onPress={onBack} /> : left}</View>
          <Text numberOfLines={1} accessibilityRole="header" style={[c.headTitle, { color: m.text }]}>{title}</Text>
          <View style={[c.side, { alignItems: "flex-end" }]}>{right}</View>
        </View>
      </GlassSurface>
    </View>
  );
}

export function LiquidGlassModal({ visible, onClose, title, children, testID }: { visible: boolean; onClose: () => void; title?: string; children: ReactNode; testID?: string }) {
  const m = useMaterial();
  const { width } = useWindowDimensions();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <Pressable accessibilityLabel="Close" style={c.dim} onPress={onClose} />
      <View pointerEvents="box-none" style={c.center}>
        <Animated.View entering={m.reduceMotion ? undefined : ZoomIn.springify().damping(16)} style={{ width: Math.min(width - 32, 420) }}>
          <GlassSurface testID={testID} radius={28} strong>
            <View style={{ padding: spacing.lg, gap: spacing.md }}>
              {!!title && <Text accessibilityRole="header" style={[c.title, { color: m.text }]}>{title}</Text>}
              {children}
            </View>
          </GlassSurface>
        </Animated.View>
      </View>
    </Modal>
  );
}

// Spring-driven bottom sheet; drag the grabber (or the sheet) down to dismiss.
export function LiquidGlassBottomSheet({ visible, onClose, title, children, testID, maxHeight = 0.85 }: {
  visible: boolean; onClose: () => void; title?: string; children: ReactNode; testID?: string; maxHeight?: number;
}) {
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const y = useSharedValue(height);
  useEffect(() => {
    if (visible) { setMounted(true); y.value = m.reduceMotion ? withTiming(0, { duration: 120 }) : withSpring(0, SPRING_SOFT); }
    else y.value = withTiming(height, { duration: 200 }, (done) => { if (done) runOnJS(setMounted)(false); });
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const pan = Gesture.Pan().activeOffsetY(12).onUpdate((e) => { y.value = Math.max(0, e.translationY); })
    .onEnd((e) => { if (e.translationY > 110 || e.velocityY > 900) runOnJS(onClose)(); else y.value = withSpring(0, SPRING_SOFT); });
  const st = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Pressable testID={testID ? `${testID}-dim` : undefined} accessibilityLabel="Close" style={c.dim} onPress={onClose} />
        <Animated.View style={[c.sheetWrap, st]}>
          <GestureDetector gesture={pan}>
            <View>
              <GlassSurface testID={testID} radius={30} strong goldCorners={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }} style={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}>
                <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: insets.bottom + spacing.lg, gap: spacing.md, maxHeight: height * maxHeight }}>
                  <View style={[c.grab, { backgroundColor: m.edge }]} />
                  {!!title && (
                    <View style={c.sheetHead}>
                      <Text accessibilityRole="header" style={[c.title, { color: m.text }]}>{title}</Text>
                      <LiquidGlassButton testID={testID ? `${testID}-close` : undefined} icon="close" label="Close" size="sm" onPress={onClose} />
                    </View>
                  )}
                  <ScrollView contentContainerStyle={{ gap: spacing.sm }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{children}</ScrollView>
                </View>
              </GlassSurface>
            </View>
          </GestureDetector>
        </Animated.View>
      </GestureHandlerRootView>
    </Modal>
  );
}

export type MenuItem = { label: string; icon?: string; onPress: () => void; danger?: boolean; testID?: string };
// Floating menu that expands from its trigger.
export function LiquidGlassMenu({ trigger, items, testID }: { trigger: (open: () => void) => ReactNode; items: MenuItem[]; testID?: string }) {
  const m = useMaterial();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const ref = useRef<any>(null);
  const { width } = useWindowDimensions();
  const show = () => { ref.current?.measureInWindow((x: number, y: number, w: number, h: number) => { setAt({ x: Math.min(x, width - 236), y: y + h + 6 }); setOpen(true); }); };
  return (
    <>
      <View ref={ref} collapsable={false}>{trigger(show)}</View>
      <Modal visible={open} transparent animationType="none" onRequestClose={() => setOpen(false)}>
        <Pressable accessibilityLabel="Close menu" style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} />
        <Animated.View entering={m.reduceMotion ? undefined : ZoomIn.springify().damping(18)} style={{ position: "absolute", left: Math.max(8, at.x), top: at.y, width: 228 }}>
          <GlassSurface testID={testID} radius={20} strong>
            {items.map((it, i) => (
              <Pressable key={it.label} testID={it.testID} accessibilityRole="menuitem" onPress={() => { setOpen(false); glassHaptic(); it.onPress(); }}
                style={({ pressed }) => [c.menuItem, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: m.edge }, pressed && { opacity: 0.6 }]}>
                {!!it.icon && <Ionicons name={it.icon as any} size={18} color={it.danger ? colors.error : m.text} />}
                <Text style={[c.menuText, { color: it.danger ? colors.error : m.text }]}>{it.label}</Text>
              </Pressable>
            ))}
          </GlassSurface>
        </Animated.View>
      </Modal>
    </>
  );
}

// In-app banner that drops from the top (e.g. a new message or gift) and can be tapped.
export function LiquidGlassNotification({ title, body, icon = "notifications", onPress, testID }: { title: string; body?: string; icon?: string; onPress?: () => void; testID?: string }) {
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View entering={m.reduceMotion ? undefined : FadeInUp.springify().damping(16)} exiting={FadeOutUp} style={[c.note, { top: insets.top + 6 }]} pointerEvents="box-none">
      <Pressable testID={testID} disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? "button" : "alert"}>
        <GlassSurface radius={22} strong>
          <View style={c.noteRow}>
            <View style={[c.noteIcon, { backgroundColor: m.accent }]}><Ionicons name={icon as any} size={16} color={m.accentText} /></View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={[c.noteTitle, { color: m.text }]}>{title}</Text>
              {!!body && <Text numberOfLines={2} style={[c.noteBody, { color: m.textMuted }]}>{body}</Text>}
            </View>
          </View>
        </GlassSurface>
      </Pressable>
    </Animated.View>
  );
}

const c = StyleSheet.create({
  headRow: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 6 },
  side: { width: 72, justifyContent: "center" },
  headTitle: { flex: 1, textAlign: "center", fontFamily: font, fontWeight: "800", fontSize: 16, letterSpacing: 0.2 },
  dim: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(8,8,12,0.45)" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font, fontWeight: "800", fontSize: 18, letterSpacing: 0.2 },
  sheetWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  grab: { alignSelf: "center", width: 40, height: 5, borderRadius: 3 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingHorizontal: 16 },
  menuText: { fontFamily: font, fontWeight: "700", fontSize: 15 },
  note: { position: "absolute", left: 12, right: 12, zIndex: 100 },
  noteRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12 },
  noteIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  noteTitle: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  noteBody: { fontFamily: font, fontSize: 13 },
});
