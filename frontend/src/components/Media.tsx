/* eslint-disable react-hooks/immutability -- expo-video exposes playback and buffer settings as mutable player properties */
import { useVideoPlayer, VideoView } from "expo-video";
import { useEffect, useRef } from "react";
import { StyleProp, Text, View, ViewStyle } from "react-native";

import { imgSrc } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { getPlaybackBudget, useFeedPlayback } from "@/src/media/FeedPlayback";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type PostVideoProps = {
  path: string;
  style: StyleProp<ViewStyle>;
  testID?: string;
  volume?: number;
  muted?: boolean;
  active?: boolean;
  paused?: boolean;
  dataSaver?: boolean;
  onPlayingChange?: (playing: boolean) => void;
};

// Feed video player: loops continuously, plays only while its post owns the media slot,
// and adapts its quality/buffer to the network and the user's data-saver preference.
export function PostVideo({ path, style, testID, volume = 1, muted = false, active = true, paused = false, dataSaver = false, onPlayingChange }: PostVideoProps) {
  const uri = imgSrc(path)?.uri ?? null;
  const player = useVideoPlayer(uri, (p) => { p.loop = true; });
  const { autoplayBlocked, gestureNonce, reportAutoplayBlocked } = useFeedPlayback();
  const reportRef = useRef(reportAutoplayBlocked);
  const playingRef = useRef(onPlayingChange);
  useEffect(() => { reportRef.current = reportAutoplayBlocked; playingRef.current = onPlayingChange; }, [reportAutoplayBlocked, onPlayingChange]);

  // Adaptive quality and buffering: prefer a track within the network/device budget.
  useEffect(() => {
    const budget = getPlaybackBudget(dataSaver);
    try {
      if ("bufferOptions" in player) {
        (player as any).bufferOptions = { preferredForwardBufferDuration: budget.forwardBufferSec, waitsToMinimizeStalling: true };
      }
    } catch {}
    const applyTrack = () => {
      try {
        const tracks = (player as any).availableVideoTracks;
        if (!Array.isArray(tracks) || tracks.length < 2) return;
        const heightOf = (t: any) => Number(t?.maxHeight ?? t?.height ?? t?.size?.height ?? 0);
        const sorted = tracks.slice().sort((a: any, b: any) => heightOf(a) - heightOf(b));
        const pick = sorted.find((t: any) => heightOf(t) > 0 && heightOf(t) <= budget.maxHeight) ?? sorted[0];
        if (pick && (player as any).videoTrack !== pick) (player as any).videoTrack = pick;
      } catch {}
    };
    applyTrack();
    let sub: any = null;
    try { sub = player.addListener("sourceLoad", applyTrack); } catch {}
    return () => { try { sub?.remove?.(); } catch {} };
  }, [player, dataSaver]);

  // Original video volume follows the selection's original_volume and the safe mix level from the music player.
  useEffect(() => {
    try {
      const v = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 1));
      player.volume = v;
      player.muted = Boolean(muted) || autoplayBlocked || v <= 0;
    } catch {}
  }, [player, volume, muted, autoplayBlocked]);

  const shouldPlay = active && !paused;
  // Start/stop playback in one place. Retry once after mount, after a browser gate gesture,
  // and when a browser autoplay block falls back to muted playback.
  useEffect(() => {
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      try {
        if (!shouldPlay) {
          player.pause();
          playingRef.current?.(false);
          return;
        }
        player.loop = true;
        const notifyBlocked = () => {
          try { player.muted = true; player.play(); } catch {}
          reportRef.current?.();
        };
        const result: any = player.play();
        if (result && typeof result.catch === "function") {
          result.catch((err: any) => {
            if (/notallowed|not allowed|gesture/i.test(`${err?.name ?? ""} ${err?.message ?? ""}`)) notifyBlocked();
          });
        }
        // On web expo-video calls HTMLMediaElement.play() without exposing its promise; attach our own catch.
        try {
          const mounted = (player as any).mountedVideos ?? (player as any)._mountedVideos;
          if (mounted && typeof mounted.forEach === "function") {
            mounted.forEach((video: any) => {
              if (!video || video.__vlbePlayGuard) return;
              try {
                const verify = () => {
                  if (video.paused && !cancelled) {
                    const mutedBefore = video.muted;
                    if (!mutedBefore) {
                      video.muted = true;
                      const pr = video.play?.();
                      if (pr && typeof pr.catch === "function") pr.catch(() => reportRef.current?.());
                      reportRef.current?.();
                    }
                  }
                };
                const pr = video.play?.();
                if (pr && typeof pr.catch === "function") {
                  pr.catch((err: any) => {
                    if (/notallowed|not allowed|gesture/i.test(`${err?.name ?? ""} ${err?.message ?? ""}`)) notifyBlocked();
                  });
                }
                video.__vlbePlayGuard = true;
                setTimeout(verify, 80);
              } catch {}
            });
          }
        } catch {}
        playingRef.current?.(true);
      } catch (err: any) {
        if (/notallowed|not allowed|gesture/i.test(`${err?.name ?? ""} ${err?.message ?? ""}`)) {
          try { player.muted = true; player.play(); } catch {}
          reportRef.current?.();
        }
        playingRef.current?.(false);
      }
    };
    apply();
    const retry = setTimeout(apply, 80);
    return () => { cancelled = true; clearTimeout(retry); };
  }, [player, shouldPlay, gestureNonce, autoplayBlocked]);

  return <VideoView testID={testID} player={player} style={style} contentFit="cover" nativeControls={false} />;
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
