import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect } from "react";
import { StyleProp, Text, View, ViewStyle } from "react-native";

import { imgSrc } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export function PostVideo({ path, style, testID, volume = 1, muted = false }: { path: string; style: StyleProp<ViewStyle>; testID?: string; volume?: number; muted?: boolean }) {
  const player = useVideoPlayer(imgSrc(path)?.uri ?? null, (p) => { p.loop = true; });
  // Original video volume follows the selection's original_volume and the safe mix level from the music player.
  useEffect(() => {
    try {
      const v = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
      player.volume = v;
      player.muted = Boolean(muted) || v <= 0;
    } catch {}
  }, [player, volume, muted]);
  return <VideoView testID={testID} player={player} style={style} contentFit="cover" nativeControls />;
}

export function SourceBadge({ source, testID }: { source?: string | null; testID?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  if (!source) return null;
  return (
    <View testID={testID} style={s.badge}>
      <Icon name={source === "instagram" ? "logo-instagram" : "logo-facebook"} size={12} color={colors.onSurface} />
      <Text style={s.text}>via {source === "instagram" ? "Instagram" : "Facebook"}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  badge: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", backgroundColor: c.surfaceTertiary, borderRadius: radius.pill, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  text: { fontFamily: font, fontSize: 11, fontWeight: "700", color: c.onSurface },
}));
