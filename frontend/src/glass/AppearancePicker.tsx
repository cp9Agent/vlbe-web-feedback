import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { LiquidGlassToggle } from "@/src/glass/controls";
import { GLASS_MODES, material, setGlassPrefs, useGlass } from "@/src/glass/materials";
import { GlassSurface, useMaterial } from "@/src/glass/Surface";
import { BRAND, font, spacing, useTheme } from "@/src/theme";

// Settings > Liquid Glass: the four materials (each previewed in its real colors) and button vibration.
export function GlassAppearancePicker() {
  const g = useGlass();
  const m = useMaterial();
  const { scheme } = useTheme();
  return (
    <View style={{ gap: spacing.md }}>
      <View style={st.grid}>
        {GLASS_MODES.map((mode) => {
          const mm = material(mode.id, scheme);
          const on = g.mode === mode.id;
          return (
            <Pressable key={mode.id} testID={`glass-mode-${mode.id}`} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={`${mode.label}. ${mode.hint}`}
              onPress={() => setGlassPrefs({ mode: mode.id })} style={st.cell}>
              <View style={[st.swatch, { borderColor: on ? mm.accent : mm.edge }]}>
                <LinearGradient colors={scheme === "dark" ? [BRAND.obsidian, "#1B1B24"] : [BRAND.pearl, "#E6E6EE"]} style={StyleSheet.absoluteFill} />
                <View style={[st.chip, { backgroundColor: mm.fillSolid, borderColor: mm.edge, borderTopColor: mm.edgeHi }]}>
                  {mm.iris && <LinearGradient colors={mm.iris as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[StyleSheet.absoluteFill, { opacity: 0.35, borderRadius: 14 }]} />}
                  <View style={[st.dot, { backgroundColor: mm.accent }]} />
                </View>
              </View>
              <Text style={[st.label, { color: on ? m.accentInk : m.text }]}>{mode.label}</Text>
              <Text numberOfLines={2} style={[st.hint, { color: m.textMuted }]}>{mode.hint}</Text>
            </Pressable>
          );
        })}
      </View>
      <GlassSurface radius={18} noBlur>
        <View style={st.row}>
          <View style={{ flex: 1 }}>
            <Text style={[st.label, { color: m.text }]}>Vibrate on taps</Text>
            <Text style={[st.hint, { color: m.textMuted }]}>A light tap when you press buttons and tabs. Lives stay vibration-free.</Text>
          </View>
          <LiquidGlassToggle testID="glass-haptics-toggle" label="Vibrate on taps" value={g.haptics} onChange={(v) => setGlassPrefs({ haptics: v })} />
        </View>
      </GlassSurface>
      <Text testID="glass-graphics-status" style={[st.hint, { color: m.textMuted }]}>
        {g.reduceTransparency ? "Reduce Transparency is on, so glass is shown as solid panels." : g.tier === "low"
          ? `Lighter glass is on to keep this device smooth${g.fps ? ` (${g.fps} fps measured)` : ""}.` : `Full glass effects${g.fps ? ` · ${g.fps} fps measured` : ""}.`}
      </Text>
    </View>
  );
}

const st = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  cell: { width: "48%", gap: 4, minHeight: 44 },
  swatch: { height: 74, borderRadius: 18, borderWidth: 1.5, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  chip: { width: "70%", height: 34, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: "flex-end", justifyContent: "center", paddingRight: 8 },
  dot: { width: 14, height: 14, borderRadius: 7 },
  label: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  hint: { fontFamily: font, fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md },
});
