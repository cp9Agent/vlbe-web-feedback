import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { loadVideoQuality, setVideoQuality, VideoQuality } from "@/src/videoQuality";

const OPTIONS: { id: VideoQuality; label: string; hint: string }[] = [
  { id: "best", label: "Best for my device", hint: "Up to 1080p from phones and 4K from PCs/capture cards, adapting to your connection" },
  { id: "4k", label: "Always try 4K first", hint: "Highest quality; uses much more data and may stutter on slower connections" },
];

// Settings: live & call video quality.
export function VideoQualityPicker() {
  const s = useStyles();
  const { colors } = useTheme();
  const [q, setQ] = useState<VideoQuality>("best");
  useEffect(() => { loadVideoQuality().then(setQ); }, []);
  return (
    <View style={{ gap: spacing.sm }}>
      {OPTIONS.map((o) => (
        <Pressable key={o.id} testID={`video-quality-${o.id}`} onPress={() => { setQ(o.id); setVideoQuality(o.id); }}
          style={[s.opt, q === o.id && { borderColor: colors.brandPrimary, borderWidth: 2 }]}>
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
  opt: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: c.border },
  label: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, color: c.muted },
}));
