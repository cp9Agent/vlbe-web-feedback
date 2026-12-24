import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect } from "react";
import { StyleSheet } from "react-native";

import { imgSrc } from "@/src/api";

/**
 * Pre-rendered cinematic gift sequence (made in Unreal / Blender / Houdini and uploaded in the Gift Studio),
 * played as a transparent overlay above the live: WebM VP9 with alpha on web/Android, HEVC with alpha (.mov) on iOS.
 * It's a separate hardware-decoded video layer, so it never touches the LiveKit audio/video pipeline, and it's muted:
 * the gift's sound is played by the gift sound mixer (ducked under voices).
 */
export function CinematicOverlay({ path, onEnd }: { path: string; onEnd?: () => void }) {
  const uri = imgSrc(path)?.uri ?? "";
  const player = useVideoPlayer(uri, (p) => { p.muted = true; p.loop = false; p.play(); });
  useEffect(() => {
    const sub = player.addListener("playToEnd", () => onEnd?.());
    return () => sub.remove();
  }, [player, onEnd]);
  return <VideoView testID="gift-cinematic-overlay" player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} pointerEvents="none" allowsPictureInPicture={false} />;
}
