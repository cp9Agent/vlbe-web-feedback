import { useEffect, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import ColorPicker, { BrightnessSlider, InputWidget, Panel3, Preview, Swatches } from "reanimated-color-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

// Preset swatches are user-pickable art colours, identical in light and dark mode.
const PRESETS = ["#FF2E93", "#FF6A00", "#FFE600", "#C6FF00", "#00E5FF", "#7A00FF", "#FFFFFF", "#000000"];

// Full colour wheel + brightness + hex box for picking exact colours.
export function ColorWheelSheet({ visible, title, value, onPick, onClose }: {
  visible: boolean; title: string; value?: string; onPick: (hex: string) => void; onClose: () => void;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [hex, setHex] = useState(value || "#FF2E93");
  useEffect(() => { if (visible) setHex(value || "#FF2E93"); }, [visible, value]);
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View testID="color-wheel-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={s.grabber} />
        <Text style={s.title}>{title}</Text>
        <ColorPicker value={hex} onCompleteJS={(c) => setHex(c.hex.slice(0, 7).toUpperCase())} style={{ gap: spacing.md }}>
          <View style={s.wheelRow}>
            <Panel3 style={s.wheel} centerChannel="saturation" />
          </View>
          <BrightnessSlider style={s.slider} />
          <Swatches colors={PRESETS} style={s.swatches} swatchStyle={s.swatch} />
          <View style={s.row}>
            <Preview hideInitialColor style={s.preview} hideText />
            <View style={{ flex: 1 }}>
              <InputWidget defaultFormat="HEX" formats={["HEX"]} disableAlphaChannel inputStyle={{ color: colors.onSurface, fontFamily: mono }} iconColor={colors.onSurface} />
            </View>
          </View>
        </ColorPicker>
        <Text testID="color-wheel-hex" style={s.hex}>{hex}</Text>
        <View style={s.row}>
          <Button testID="color-wheel-cancel" title="Cancel" variant="secondary" style={{ flex: 1 }} onPress={onClose} />
          <Button testID="color-wheel-done" title="Use colour" style={{ flex: 1 }} onPress={() => { onPick(hex); onClose(); }} />
        </View>
      </View>
    </Modal>
  );
}

// A labelled swatch that opens the wheel.
export function ColorField({ label, value, onChange, testID }: { label: string; value?: string; onChange: (hex?: string) => void; testID: string }) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable testID={testID} style={s.field} onPress={() => setOpen(true)}>
        <View style={[s.chip, value ? { backgroundColor: value } : s.chipEmpty]} />
        <View style={{ flex: 1 }}>
          <Text style={s.fieldLabel}>{label}</Text>
          <Text style={s.fieldVal}>{value ?? "Default"}</Text>
        </View>
        {!!value && <Pressable testID={`${testID}-reset`} hitSlop={10} onPress={() => onChange(undefined)}><Text style={s.reset}>RESET</Text></Pressable>}
      </Pressable>
      <ColorWheelSheet visible={open} title={label} value={value} onPick={(h) => onChange(h)} onClose={() => setOpen(false)} />
    </>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, borderTopWidth: 3, borderColor: c.onSurface, padding: spacing.lg, gap: spacing.md },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: c.borderStrong },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  wheelRow: { alignItems: "center" },
  wheel: { width: 220, height: 220 },
  slider: { height: 28, borderRadius: 14 },
  swatches: { justifyContent: "space-between" },
  swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: c.onSurface, marginHorizontal: 0 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  preview: { width: 48, height: 48, borderRadius: 24, borderWidth: 2, borderColor: c.onSurface },
  hex: { fontFamily: mono, fontSize: 12, color: c.muted, textAlign: "center" },
  field: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 2, borderColor: c.onSurface, padding: spacing.sm, minHeight: 56, backgroundColor: c.surface },
  chip: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: c.onSurface },
  chipEmpty: { backgroundColor: c.surfaceTertiary, borderStyle: "dashed" },
  fieldLabel: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  fieldVal: { fontFamily: mono, fontSize: 11, color: c.muted },
  reset: { fontFamily: mono, fontWeight: "900", fontSize: 11, color: c.onSurface },
}));
