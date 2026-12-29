import { AudioPlayer, createAudioPlayer } from "expo-audio";
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { GiftCue, imgSrc } from "@/src/api";
import { giftVolume } from "@/src/giftSound";
import { Avatar } from "@/src/components/ui";
import { font, useTheme } from "@/src/theme";

type Sender = { name: string; avatar?: string | null; gift: string; combo?: number };

// Sender spotlight: the gifter's photo and name presented inside the cinematic (lower third), in after
// the opening beat and out before the end so it never covers the payoff.
function Spotlight({ s, on }: { s: Sender; on: boolean }) {
  const { colors } = useTheme();
  if (!on) return null;
  return (
    <Animated.View entering={FadeInDown.springify().damping(15)} exiting={FadeOut.duration(250)} pointerEvents="none" testID="gift-sender-spotlight"
      style={[st.spot, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <View style={[st.ring, { borderColor: colors.accent4 }]}><Avatar uri={s.avatar} name={s.name} size={44} /></View>
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={[st.spotName, { color: colors.onSurface }]}>{s.name}</Text>
        <Text numberOfLines={1} style={[st.spotSub, { color: colors.onSurface }]}>presents {s.gift}{s.combo && s.combo > 1 ? ` x${s.combo}` : ""}</Text>
      </View>
    </Animated.View>
  );
}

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
export function CinematicOverlay({ path, onEnd, hasAudio, cues, volume = 0.85, sound = true, sender }: {
  path: string; onEnd?: () => void; hasAudio?: boolean; cues?: GiftCue[]; volume?: number; sound?: boolean; sender?: Sender;
}) {
  const uri = imgSrc(path)?.uri ?? "";
  const fired = useRef(new Set<string>());
  // spotlight follows the clip's own clock: in at 0.6 s, out 0.7 s before the end
  const [spot, setSpot] = useState(false);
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
    // a clip that can't load ends at once instead of holding up the gift queue
    const fail = player.addListener("statusChange", ({ status }) => { if (status === "error") onEnd?.(); });
    const tick = player.addListener("timeUpdate", ({ currentTime }) => {
      const d = player.duration || 5;
      const want = currentTime >= 0.6 && currentTime < d - 0.7;
      setSpot((x) => (x === want ? x : want));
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
    return () => { end.remove(); fail.remove(); tick.remove(); };
  }, [player, onEnd, cues, hasAudio, sound, volume]);
  // AI clips (rendered on black): web drops the black with a screen blend; phones can't blend video layers,
  // so they show the clip in a centered framed card instead of blacking out the whole live.
  const onBlack = path.includes("/gift-assets/");
  if (onBlack && Platform.OS !== "web") {
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
        <View style={st.card}>
          <VideoView testID="gift-cinematic-overlay" player={player} nativeControls={false} allowsPictureInPicture={false} contentFit="cover" style={StyleSheet.absoluteFill} />
          {sender && <Spotlight s={sender} on={spot} />}
        </View>
      </View>
    );
  }
  return (
    <View testID="gift-cinematic-overlay" pointerEvents="none" style={StyleSheet.absoluteFill}>
    <VideoView testID="gift-cinematic-video" player={player} nativeControls={false} pointerEvents="none" allowsPictureInPicture={false} contentFit="contain"
      style={[StyleSheet.absoluteFill, { width: "100%", height: "100%" }, Platform.OS === "web" && onBlack && ({ mixBlendMode: "screen", filter: "contrast(1.3) brightness(0.95)" } as any)]} />
      {sender && <View style={st.lower}><Spotlight s={sender} on={spot} /></View>}
    </View>
  );
}

const st = StyleSheet.create({
  // brand gold rim; identical in light/dark since it sits over live video
  lower: { position: "absolute", left: 0, right: 0, bottom: "18%", alignItems: "center" },
  spot: { position: "absolute", bottom: 14, maxWidth: "92%", flexDirection: "row", alignItems: "center", gap: 10, padding: 8, paddingRight: 14, borderRadius: 30,
    borderWidth: 1, alignSelf: "center" },
  ring: { borderRadius: 24, borderWidth: 1.5, padding: 1 },
  spotName: { fontFamily: font, fontWeight: "900", fontSize: 15 },
  spotSub: { fontFamily: font, fontWeight: "700", fontSize: 12, letterSpacing: 0.3 },
  card: { width: "62%", aspectRatio: 9 / 16, borderRadius: 28, overflow: "hidden", borderWidth: 1, borderColor: "rgba(212,175,55,0.6)", backgroundColor: "#08080C" },
});
