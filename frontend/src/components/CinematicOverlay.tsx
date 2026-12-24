import { AudioPlayer, createAudioPlayer } from "expo-audio";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { GiftCue, imgSrc } from "@/src/api";
import { giftVolume } from "@/src/giftSound";

/**
 * Cinematic gift clip played as a local overlay above the live (a separate hardware-decoded video layer,
 * never part of the LiveKit audio/video pipeline).
 * - Clips may carry their own motion-synced sound track (generated from the clip's frames) or be silent.
 * - Timed cues fire one-shot sounds at exact moments. The shared clock is the video's own playback position
 *   (timeUpdate every 50 ms), so sound and picture cannot drift apart even if the video stalls or the phone lags.
 * - Every cue gets a tiny random pitch variation so repeated gifts don't sound copy-pasted; volume is re-read on
 *   each cue so it ducks while people talk.
 * - AI clips are rendered on pure black: on web the black drops out with a "screen" blend; transparent uploads
 *   (WebM alpha / HEVC alpha) are shown as-is.
 */
export function CinematicOverlay({ path, onEnd, hasAudio, cues, volume = 0.85, sound = true }: {
  path: string; onEnd?: () => void; hasAudio?: boolean; cues?: GiftCue[]; volume?: number; sound?: boolean;
}) {
  const uri = imgSrc(path)?.uri ?? "";
  const fired = useRef(new Set<string>());
  const cuePlayers = useRef<Record<string, AudioPlayer>>({});
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    p.muted = !(hasAudio && sound);
    p.volume = Math.min(1, volume * giftVolume());
    p.timeUpdateEventInterval = 0.05;
  });
  // start after the view mounts (web ignores play() before the <video> element exists)
  useEffect(() => { player.play(); }, [player]);
  // Preload cue sounds before playback reaches them (cached per overlay, released on unmount)
  useEffect(() => {
    if (!sound) return;
    for (const c of cues ?? []) {
      const src = imgSrc(c.sound_path);
      if (src && !cuePlayers.current[c.id]) { try { cuePlayers.current[c.id] = createAudioPlayer(src); } catch {} }
    }
    const ps = cuePlayers.current;
    return () => { Object.values(ps).forEach((p) => { try { p.remove(); } catch {} }); cuePlayers.current = {}; };
  }, [cues, sound]);
  useEffect(() => {
    const end = player.addListener("playToEnd", () => onEnd?.());
    const tick = player.addListener("timeUpdate", ({ currentTime }) => {
      if (hasAudio && sound) player.volume = Math.min(1, volume * giftVolume()); // follow ducking
      if (!sound) return;
      for (const c of cues ?? []) {
        if (fired.current.has(c.id) || currentTime < c.t) continue;
        fired.current.add(c.id);
        if (currentTime - c.t > 0.4) continue; // seeked/stalled far past it: skip rather than play late
        const p = cuePlayers.current[c.id];
        if (!p) continue;
        try {
          p.volume = Math.min(1, (c.volume ?? 0.9) * volume * giftVolume());
          p.shouldCorrectPitch = false;
          p.setPlaybackRate((c.pitch ?? 1) * (0.97 + Math.random() * 0.06));
          p.seekTo(0);
          p.play();
        } catch {}
      }
    });
    return () => { end.remove(); tick.remove(); };
  }, [player, onEnd, cues, hasAudio, sound, volume]);
  // AI clips (rendered on black): web drops the black with a screen blend; phones can't blend video layers,
  // so they show the clip in a centered framed card instead of blacking out the whole live.
  const onBlack = path.includes("/gift-assets/");
  if (onBlack && Platform.OS !== "web") {
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
        <View style={st.card}>
          <VideoView testID="gift-cinematic-overlay" player={player} nativeControls={false} allowsPictureInPicture={false} contentFit="cover" style={StyleSheet.absoluteFill} />
        </View>
      </View>
    );
  }
  return (
    <VideoView testID="gift-cinematic-overlay" player={player} nativeControls={false} pointerEvents="none" allowsPictureInPicture={false} contentFit="contain"
      style={[StyleSheet.absoluteFill, { width: "100%", height: "100%" }, Platform.OS === "web" && onBlack && ({ mixBlendMode: "screen", filter: "contrast(1.3) brightness(0.95)" } as any)]} />
  );
}

const st = StyleSheet.create({
  // brand gold rim; identical in light/dark since it sits over live video
  card: { width: "62%", aspectRatio: 9 / 16, borderRadius: 28, overflow: "hidden", borderWidth: 1, borderColor: "rgba(212,175,55,0.6)", backgroundColor: "#08080C" },
});
