import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { imgSrc } from "@/src/api";
import { useRealWaveform } from "@/src/components/loopz/useRealWaveform";
import { font } from "@/src/theme";

/**
 * Displays a waveform measured from the real audio (decoded amplitude peaks).
 * Props: `src` (remote/local URL) or `path` (VlBΞ storage path), bar count, height, colors.
 * If the runtime cannot decode the source (for example CORS or codec limits), it says so
 * instead of showing invented bar heights.
 */
export function RealWaveform({
  src, path, bars = 48, height = 48, color = "#E2B04A", dim = "rgba(255,255,255,0.22)", progress, testID = "real-waveform", compact = false, showLabel = false,
}: {
  src?: string | null; path?: string | null; bars?: number; height?: number; color?: string; dim?: string; progress?: number;
  testID?: string; compact?: boolean; showLabel?: boolean;
}) {
  const uri = src || (path ? (imgSrc(path)?.uri ?? null) : null);
  const { peaks, status } = useRealWaveform(uri, bars);
  if (status === "loading") {
    return (
      <View testID={`${testID}-loading`} style={[s.row, { height }]}>
        <ActivityIndicator size="small" color={color} />
        {!compact && <Text style={[s.note, { color: dim }]}>Measuring real waveform…</Text>}
      </View>
    );
  }
  if (!peaks) {
    return (
      <View testID={`${testID}-unavailable`} style={[s.row, { height }]}>
        {!compact && <Text numberOfLines={2} style={[s.note, { color: dim }]}>Real waveform is not available for this audio source on this device.</Text>}
      </View>
    );
  }
  const pct = Math.max(0, Math.min(1, progress == null ? 1 : progress));
  const cutoff = Math.round(pct * peaks.length);
  return (
    <View testID={testID} accessibilityLabel={`Real audio waveform, ${peaks.length} measured bars`} style={[s.wrap, { height }]}>
      <View style={[s.row, { height, gap: peaks.length > 60 ? 1 : 2 }]}>
        {peaks.map((p, i) => (
          <View key={i} style={[s.bar, { height: Math.max(3, Math.round(p * height * 0.92)), backgroundColor: i < cutoff ? color : dim, borderRadius: 2 }]} />
        ))}
      </View>
      {showLabel && <Text style={[s.tag, { color }]}>REAL WAVEFORM</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 2 },
  bar: { flex: 1, maxWidth: 7, minWidth: 2 },
  note: { fontFamily: font, fontSize: 11, fontWeight: "600", marginLeft: 8, flexShrink: 1 },
  tag: { position: "absolute", right: 2, top: -14, fontFamily: font, fontWeight: "900", fontSize: 8, letterSpacing: 0.8 },
});
