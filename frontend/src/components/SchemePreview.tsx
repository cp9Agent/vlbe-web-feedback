import { useState } from "react";
import { Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ColorField } from "@/src/components/ColorWheel";
import { Button, Icon } from "@/src/components/ui";
import { accentsFrom, font, radius, spacing, themedWith, themes, useTheme, type ThemeColors } from "@/src/theme";
import { storage } from "@/src/utils/storage";

export const CUSTOM_KEY = "custom_palette";
export const CUSTOM_LABEL_KEY = "custom_palette_label";
type Accents = ReturnType<typeof accentsFrom>;

// A small sample screen painted with a scheme, so people can see it before applying.
export function SchemeSample({ accents }: { accents: Accents }) {
  const { scheme } = useTheme();
  const c: ThemeColors = themedWith(themes[scheme] ?? themes.light, accents, scheme);
  const chip = (bg: string, label: string) => (
    <View key={label} style={{ paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: bg, borderWidth: 2, borderColor: c.onSurface }}>
      <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onAccent }}>{label}</Text>
    </View>
  );
  return (
    <View testID="scheme-sample" style={{ borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface, overflow: "hidden" }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: spacing.md, borderBottomWidth: 0.5, borderBottomColor: c.border }}>
        <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 22, color: c.logo }}>VlBΞ</Text>
        <Icon name="notifications-outline" size={20} color={c.onSurface} />
      </View>
      <View style={{ padding: spacing.md, gap: spacing.md }}>
        <View style={{ height: 90, borderRadius: radius.md, backgroundColor: c.accent5, borderWidth: 2, borderColor: c.onSurface, justifyContent: "flex-end", padding: spacing.sm }}>
          <View style={{ alignSelf: "flex-start", backgroundColor: c.live, borderRadius: radius.sm, paddingHorizontal: 6 }}><Text style={{ color: "#FFFFFF", fontWeight: "900", fontSize: 11 }}>LIVE</Text></View>
          <Text style={{ fontFamily: font, fontWeight: "800", color: c.onAccent, marginTop: 4 }}>Ranked grind tonight 🎮</Text>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
          {chip(c.accent1, "Following")}{chip(c.accent2, "Gaming")}{chip(c.accent3, "Music")}{chip(c.accent4, "Chill")}
        </View>
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <View style={{ flex: 1, height: 44, borderRadius: radius.pill, backgroundColor: c.accent1, borderWidth: 2, borderColor: c.onSurface, alignItems: "center", justifyContent: "center", shadowColor: c.offsetShadow }}>
            <Text style={{ fontFamily: font, fontWeight: "900", color: c.onAccent }}>Go live</Text>
          </View>
          <View style={{ flex: 1, height: 44, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: 2, borderColor: c.onSurface, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontFamily: font, fontWeight: "800", color: c.onSurface }}>Message</Text>
          </View>
        </View>
        <View style={{ height: 10, borderRadius: 5, flexDirection: "row", overflow: "hidden" }}>
          <View style={{ flex: 1, backgroundColor: c.gradientA }} /><View style={{ flex: 1, backgroundColor: c.gradientB }} />
        </View>
      </View>
    </View>
  );
}

export function SchemePreviewModal({ accents, title, subtitle, onApply, onClose }: { accents: Accents | null; title: string; subtitle?: string; onApply: () => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <Modal visible={!!accents} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: colors.scrim }} onPress={onClose} />
      <View testID="scheme-preview" style={{ backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md, paddingBottom: insets.bottom + spacing.lg }}>
        <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 22, color: colors.onSurface }}>{title}</Text>
        {!!subtitle && <Text style={{ fontFamily: font, fontSize: 13, color: colors.muted }}>{subtitle}</Text>}
        {accents && <SchemeSample accents={accents} />}
        <Button testID="scheme-preview-apply" title="Apply this scheme" icon="checkmark" onPress={onApply} />
        <Button testID="scheme-preview-cancel" title="Not now" variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}

const DEFAULT_FIVE = ["#7FAF6A", "#D9804F", "#CC6685", "#D9AE45", "#4F9AB3"];
const NAMES = ["Main", "Second", "Third", "Fourth", "Fifth"];

// Build your own scheme: pick five colours on the colour wheel, see it live, then save and apply.
export function CustomSchemeEditor({ visible, initial, initialLabel, onSave, onClose }: { visible: boolean; initial?: string[] | null; initialLabel?: string; onSave: (five: string[], label: string) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const [five, setFive] = useState<string[]>(initial?.length === 5 ? initial : DEFAULT_FIVE);
  const [label, setLabel] = useState(initialLabel ?? "My custom");
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.surface, paddingTop: insets.top }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, paddingVertical: spacing.md }}>
          <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 22, color: colors.onSurface }}>Custom scheme</Text>
          <Pressable testID="custom-scheme-close" hitSlop={10} onPress={onClose}><Icon name="close" size={26} color={colors.onSurface} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
          <SchemeSample accents={accentsFrom(five)} />
          <TextInput testID="custom-scheme-name-input" value={label} onChangeText={setLabel} maxLength={30} placeholder="Scheme name" placeholderTextColor={colors.muted}
            style={{ minHeight: 44, borderRadius: radius.md, backgroundColor: colors.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 15, color: colors.onSurface }} />
          {five.map((c, i) => (
            <ColorField key={i} testID={`custom-scheme-color-${i}`} label={`${NAMES[i]} colour`} value={c}
              onChange={(hex) => setFive((f) => f.map((x, j) => (j === i ? hex ?? DEFAULT_FIVE[i] : x)))} />
          ))}
          <Text style={{ fontFamily: font, fontSize: 12, color: colors.muted }}>Tip: the main colour sits behind black text on buttons, so a lighter shade reads best.</Text>
          <Button testID="custom-scheme-save" title="Save & apply" icon="color-palette" onPress={() => onSave(five, label)} />
        </ScrollView>
      </View>
    </Modal>
  );
}

export async function loadCustomPalette(): Promise<string[] | null> {
  try {
    const v = JSON.parse(String(await storage.getItem(CUSTOM_KEY, "")) || "null");
    return Array.isArray(v) && v.length === 5 ? v : null;
  } catch {
    return null;
  }
}
