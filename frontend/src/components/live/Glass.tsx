import { memo, ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "@/src/components/ui";
import { LUX } from "@/src/liveUI";
import { GlassSurface } from "@/src/glass/Surface";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

// Round liquid-glass control: 40pt visual, 44pt touch target, spring press feedback (no vibration).
export const GlassButton = memo(function GlassButton({ icon, onPress, testID, label, on, size = 40, tint, disabled, children, style, caption, adaptive }: {
  icon?: string; onPress: () => void; testID?: string; label: string; on?: boolean; size?: number; tint?: string; disabled?: boolean; children?: ReactNode; style?: ViewStyle; caption?: string; adaptive?: boolean;
}) {
  const { colors } = useTheme();
  const sc = useSharedValue(1);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: sc.value }] }));
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on, disabled }} disabled={disabled}
      hitSlop={(44 - size) / 2 > 0 ? (44 - size) / 2 : 0} onPress={onPress} style={caption ? { alignItems: "center", gap: 3 } : undefined}
      onPressIn={() => { sc.value = withSpring(0.9, { damping: 15, stiffness: 400 }); }} onPressOut={() => { sc.value = withSpring(1, { damping: 12, stiffness: 300 }); }}>
      <Animated.View style={[{ width: size, height: size, borderRadius: size / 2 }, disabled && { opacity: 0.45 }, st]}>
        {/* Liquid Glass without blur: blurring moving live video every frame would cost the live its smoothness */}
        <GlassSurface dark={!adaptive} noBlur radius={size / 2} style={[g.btnShape, { width: size, height: size, borderRadius: size / 2 }, adaptive && { backgroundColor: colors.surfaceTertiary, borderColor: colors.border }, on && !adaptive && g.btnOn, on && adaptive && { backgroundColor: colors.accent4, borderColor: colors.accent4 }, style]}>
          <View style={g.center}>{children ?? <Icon name={icon as any} size={Math.round(size * 0.48)} color={tint ?? (adaptive ? (on ? colors.onGold : colors.onSurface) : (on ? LUX.gold : LUX.pearl))} />}</View>
        </GlassSurface>
      </Animated.View>
      {!!caption && <Text numberOfLines={2} style={[g.caption, adaptive && { color: colors.onSurface, textShadowRadius: 0, textShadowColor: "transparent" }, on && { color: adaptive ? colors.onSurface : LUX.gold }]}>{caption}</Text>}
    </Pressable>
  );
});

export function GlassPill({ children, style, testID }: { children: ReactNode; style?: ViewStyle | ViewStyle[]; testID?: string }) {
  return <View testID={testID} style={[g.pill, style]}>{children}</View>;
}

export type ToolItem = { testID: string; label: string; icon: string; onPress: () => void; on?: boolean; hint?: string; hidden?: boolean };

// Animated bottom sheet for grouped advanced controls.
export function GlassSheet({ visible, title, onClose, items, children, testID }: { visible: boolean; title: string; onClose: () => void; items?: ToolItem[]; children?: ReactNode; testID?: string }) {
  const s = useSheetStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <Pressable testID={testID ? `${testID}-dim` : undefined} accessibilityLabel="Close" style={s.dim} onPress={onClose} />
      <GlassSurface noBlur strong radius={28} style={g.sheetShape}>
      <View testID={testID} style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={s.grab} />
        <View style={s.head}>
          <Text style={s.title}>{title}</Text>
          <GlassButton adaptive testID={testID ? `${testID}-close` : undefined} icon="close" label="Close" size={36} onPress={onClose} />
        </View>
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: spacing.sm }} keyboardShouldPersistTaps="handled">
          {!!items?.length && (
            <View style={s.grid}>
              {items.filter((i) => !i.hidden).map((i) => (
                <Pressable key={i.testID} testID={i.testID} accessibilityRole="button" accessibilityLabel={i.label} accessibilityState={{ selected: !!i.on }}
                  onPress={i.onPress} style={({ pressed }) => [s.cell, i.on && s.cellOn, pressed && { opacity: 0.7 }]}>
                  <Icon name={i.icon as any} size={22} color={i.on ? colors.onGold : colors.onSurface} />
                  <Text numberOfLines={2} style={[s.cellText, i.on && { color: colors.onGold }]}>{i.label}</Text>
                  {!!i.hint && <Text numberOfLines={1} style={s.cellHint}>{i.hint}</Text>}
                </Pressable>
              ))}
            </View>
          )}
          {children}
        </ScrollView>
      </View>
      </GlassSurface>
    </Modal>
  );
}

const useSheetStyles = makeStyles((c) => ({
  dim: { flex: 1, backgroundColor: c.scrim },
  sheet: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  grab: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: c.borderStrong },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 17, letterSpacing: 0.2 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  cell: { width: "31.5%", minHeight: 84, borderRadius: 16, padding: spacing.sm, alignItems: "center", justifyContent: "center", gap: 4,
    backgroundColor: c.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  cellOn: { borderColor: c.accent4, backgroundColor: c.accent4 },
  cellText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 12, textAlign: "center" },
  cellHint: { color: c.muted, fontFamily: font, fontSize: 10 },
}));

export const g = StyleSheet.create({
  btn: { alignItems: "center", justifyContent: "center", backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line,
    shadowColor: "#000000", shadowOpacity: 0.25, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
  btnOn: { backgroundColor: LUX.glassOn, borderColor: LUX.gold, borderWidth: 1 },
  btnShape: { justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  sheetShape: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  grab: { alignSelf: "center", width: 36, height: 4, borderRadius: 2, backgroundColor: LUX.lineSoft },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 17, letterSpacing: 0.2 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  cell: { width: "31.5%", minHeight: 84, borderRadius: 16, padding: spacing.sm, alignItems: "center", justifyContent: "center", gap: 4,
    backgroundColor: "rgba(245,245,245,0.06)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  cellOn: { borderColor: LUX.gold, backgroundColor: LUX.glassOn },
  cellText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12, textAlign: "center" },
  cellHint: { color: LUX.muted, fontFamily: font, fontSize: 10 },
  label: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13 },
  caption: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 10, textAlign: "center", maxWidth: 66,
    textShadowColor: "rgba(0,0,0,0.85)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 3 },
  muted: { color: LUX.muted, fontFamily: font, fontSize: 12 },
});
