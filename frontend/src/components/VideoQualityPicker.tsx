import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { loadVideoQuality, MODES, setVideoQuality, VideoQuality } from "@/src/videoQuality";

// Settings + pre-live: Vibe SmartStream mode (Auto is the default).
export function VideoQualityPicker({ value, onChange }: { value?: VideoQuality; onChange?: (q: VideoQuality) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [q, setQ] = useState<VideoQuality>(value ?? "auto");
  useEffect(() => { if (value) setQ(value); else loadVideoQuality().then(setQ); }, [value]);
  return (
    <View style={{ gap: spacing.sm }}>
      {MODES.map((o) => (
        <Pressable key={o.id} testID={`video-quality-${o.id}`} onPress={() => { setQ(o.id); setVideoQuality(o.id); onChange?.(o.id); }}
          style={[s.opt, q === o.id && { borderColor: colors.brandPrimary }]}>
          <View style={[s.radio, q === o.id && { backgroundColor: colors.brandPrimary }]} />
          <View style={{ flex: 1 }}>
            <Text style={s.label}>{o.label}</Text>
            <Text style={s.hint}>{o.hint}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  opt: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, padding: spacing.md, borderRadius: radius.md, borderWidth: 2, borderColor: c.border },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: c.border },
  label: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, color: c.muted },
}));
