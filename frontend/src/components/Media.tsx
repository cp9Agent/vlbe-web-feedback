/* eslint-disable react-hooks/immutability -- expo-video exposes playback and buffer settings as mutable player properties */
import { useVideoPlayer, VideoView } from "expo-video";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from "react-native";

import { imgSrc } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { getPlaybackBudget, useFeedPlayback } from "@/src/media/FeedPlayback";
import { mediaPlaybackManager } from "@/src/media/MediaPlaybackManager";
import {
  applyPlayerLoop,
  currentPlayerTime,
  isPlayerActuallyPlaying,
  mountedVideos,
  pausePlayerSafely,
  playPlayerSafely,
  playerDuration,
  seekPlayerTo,
  setPlayerMuted,
} from "@/src/media/VideoPlayback";
import { contrastInk, font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const MAX_AUTO_RETRIES = 3;
const BASE_RETRY_MS = 700;

type PostVideoProps = {
  path: string;
  style: StyleProp<ViewStyle>;
  testID?: string;
  volume?: number;
  muted?: boolean;
  active?: boolean;
  paused?: boolean;
  dataSaver?: boolean;
  positionKey?: string;
  onPlayingChange?: (playing: boolean) => void;
  onTime?: (seconds: number) => void;
};

type InnerProps = PostVideoProps & {
  exhausted: boolean;
  onManualRetry: () => void;
  onMediaError: () => void;
  onPlaybackStarted: () => void;
};

// Feed video player: loops continuously, plays only while its post owns the media slot,
// and adapts its quality/buffer to the network and the user's data-saver preference.
// The outer wrapper gives failed playback a controlled retry/backoff and a manual retry.
export function PostVideo(props: PostVideoProps) {
  const [generation, setGeneration] = useState(0);
  const [retries, setRetries] = useState(0);
  const [exhausted, setExhausted] = useState(false);
  const retriesRef = useRef(retries);
  const exhaustedRef = useRef(exhausted);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shouldPlay = props.active !== false && !props.paused;
  const shouldPlayRef = useRef(shouldPlay);

  useEffect(() => { retriesRef.current = retries; }, [retries]);
  useEffect(() => { exhaustedRef.current = exhausted; }, [exhausted]);
  useEffect(() => {
    shouldPlayRef.current = shouldPlay;
    if (!shouldPlay) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset retry state when this card stops being the active media
      setRetries(0);
      setExhausted(false);
    }
  }, [shouldPlay]);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handleError = useCallback(() => {
    if (!shouldPlayRef.current || exhaustedRef.current) return;
    const n = retriesRef.current;
    if (n >= MAX_AUTO_RETRIES) {
      setExhausted(true);
      return;
    }
    setRetries(n + 1);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!shouldPlayRef.current) return;
      setGeneration((g) => g + 1);
    }, BASE_RETRY_MS * Math.pow(2, n));
  }, []);

  const manualRetry = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    setRetries(0);
    setExhausted(false);
    setGeneration((g) => g + 1);
  }, []);

  const handleStarted = useCallback(() => {
    setRetries(0);
    setExhausted(false);
  }, []);

  // When connectivity returns, immediately recover from a failed/backoff state.
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onOnline = () => {
      if (!shouldPlayRef.current) return;
      if (exhaustedRef.current || retriesRef.current > 0) {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        setRetries(0);
        setExhausted(false);
        setGeneration((g) => g + 1);
      }
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return (
    <PostVideoInner
      key={`${props.path}|${generation}`}
      {...props}
      exhausted={exhausted}
      onManualRetry={manualRetry}
      onMediaError={handleError}
      onPlaybackStarted={handleStarted}
    />
  );
}

function PostVideoInner({ path, style, testID, volume = 1, muted = false, active = true, paused = false, dataSaver = false, positionKey, onPlayingChange, onTime, exhausted, onManualRetry, onMediaError, onPlaybackStarted }: InnerProps) {
  const { colors } = useTheme();
  const uri = imgSrc(path)?.uri ?? null;
  const player = useVideoPlayer(uri, (p) => { p.loop = true; p.audioMixingMode = "mixWithOthers"; });
  const feed = useFeedPlayback();
  const { autoplayBlocked, gestureNonce, pressure, reportAutoplayBlocked } = feed;
  const desiredMuted = Boolean(muted) || autoplayBlocked || clampGain(volume) <= 0;
  const shouldPlay = active && !paused;

  const [actualPlaying, setActualPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const reportRef = useRef(reportAutoplayBlocked);
  const playingCbRef = useRef(onPlayingChange);
  const timeCbRef = useRef(onTime);
  const shouldPlayRef = useRef(shouldPlay);
  const desiredMutedRef = useRef(desiredMuted);
  const positionKeyRef = useRef(positionKey);
  const onErrorRef = useRef(onMediaError);
  const onStartedRef = useRef(onPlaybackStarted);
  const errorReportedRef = useRef(false);

  useEffect(() => {
    reportRef.current = reportAutoplayBlocked;
    playingCbRef.current = onPlayingChange;
    timeCbRef.current = onTime;
    shouldPlayRef.current = shouldPlay;
    desiredMutedRef.current = desiredMuted;
    positionKeyRef.current = positionKey;
    onErrorRef.current = onMediaError;
    onStartedRef.current = onPlaybackStarted;
  }, [reportAutoplayBlocked, onPlayingChange, onTime, shouldPlay, desiredMuted, positionKey, onMediaError, onPlaybackStarted]);

  const reportFailure = useCallback(() => {
    if (errorReportedRef.current) return;
    errorReportedRef.current = true;
    onErrorRef.current?.();
  }, []);

  // Adaptive quality and buffering: prefer a track within the network/device budget.
  useEffect(() => {
    const budget = getPlaybackBudget(dataSaver, pressure);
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
  }, [player, dataSaver, pressure]);

  // Keep player mute/volume in sync; muting never pauses playback.
  useEffect(() => {
    try {
      const v = clampGain(volume);
      player.volume = v;
    } catch {}
    setPlayerMuted(player, desiredMuted);
  }, [player, volume, desiredMuted]);

  // Player status/playing events drive the UI instead of optimistic state.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sync UI with the mounted player's real state
    setActualPlaying(isPlayerActuallyPlaying(player));
    let statusSub: any = null;
    let playSub: any = null;
    try {
      statusSub = player.addListener("statusChange", (e: any) => {
        const status = e?.status ?? (player as any).status;
        if (status === "error") reportFailure();
        else if (status === "readyToPlay") setLoading(false);
      });
      playSub = player.addListener("playingChange", (e: any) => {
        const pl = Boolean(e?.isPlaying ?? (player as any).playing);
        // expo-video emits playingChange on the play event, before any frame is ready.
        // On web only report playing once the element can actually render frames.
        const really = pl && (Platform.OS !== "web" || isPlayerActuallyPlaying(player));
        setActualPlaying(really);
        playingCbRef.current?.(really);
        if (really) {
          errorReportedRef.current = false;
          setLoading(false);
          onStartedRef.current?.();
        }
      });
    } catch {}
    try {
      if ((player as any).status === "error") reportFailure();
    } catch {}
    return () => {
      try { statusSub?.remove?.(); } catch {}
      try { playSub?.remove?.(); } catch {}
    };
  }, [player, reportFailure]);

  // Start/stop playback in one place, waiting for the <video> to mount on web and retrying with backoff.
  useEffect(() => {
    if (!shouldPlay) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let waitCount = 0;
    let seekWait = 0;
    let failedAttempts = 0;
    errorReportedRef.current = false;

    const attempt = async () => {
      if (cancelled) return;
      if (Platform.OS === "web" && mountedVideos(player).length === 0) {
        // useVideoPlayer creates the player before VideoView mounts the <video>.
        waitCount += 1;
        if (waitCount > 40) { reportFailure(); return; }
        timer = setTimeout(attempt, 45);
        return;
      }
      applyPlayerLoop(player, true);
      setPlayerMuted(player, desiredMuted);
      if (positionKeyRef.current) {
        const saved = mediaPlaybackManager.getPosition(positionKeyRef.current);
        const dur = playerDuration(player);
        if (saved > 0.2 && (dur <= 0 || saved < dur - 0.25)) {
          // On web, wait for metadata before seeking so playback starts at the remembered position,
          // not at 0 for a moment before the seek lands.
          if (Platform.OS === "web" && dur <= 0 && seekWait < 40) {
            seekWait += 1;
            timer = setTimeout(attempt, 50);
            return;
          }
          const cur = currentPlayerTime(player);
          if (Math.abs(cur - saved) > 0.35) seekPlayerTo(player, saved);
        }
      }
      let result = await playPlayerSafely(player, {
        muted: desiredMuted,
        loop: true,
        onBlocked: () => { reportRef.current?.(); },
      });
      if (cancelled) return;
      if (result === "pending") {
        waitCount += 1;
        if (waitCount > 40) { reportFailure(); return; }
        timer = setTimeout(attempt, 45);
        return;
      }
      if (result === "failed") {
        failedAttempts += 1;
        if (failedAttempts < 3) {
          timer = setTimeout(attempt, 250 * failedAttempts);
        } else {
          reportFailure();
        }
        return;
      }
      if (result === "cancelled") return;
      // Verify the element is really playing (catches silent policy/stall failures).
      timer = setTimeout(() => {
        if (cancelled || !shouldPlayRef.current) return;
        if (isPlayerActuallyPlaying(player)) {
          setActualPlaying(true);
          errorReportedRef.current = false;
          setLoading(false);
          playingCbRef.current?.(true);
          onStartedRef.current?.();
        } else if (result === "blocked" && !desiredMutedRef.current) {
          // Still paused after a blocked unmuted attempt: ask the coordinator for sound, then fail over.
          reportRef.current?.();
          reportFailure();
        } else {
          reportFailure();
        }
      }, 350);
    };
    void attempt();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [player, shouldPlay, desiredMuted, gestureNonce, reportFailure]);

  // Pause when inactive / manually paused and remember the exact playhead position.
  useEffect(() => {
    if (shouldPlay) return;
    setPlayerMuted(player, desiredMuted);
    const t = currentPlayerTime(player);
    // A freshly mounted, paused player reports 0 before loading; never overwrite a remembered position with it.
    if (positionKeyRef.current && t > 0.05) mediaPlaybackManager.savePosition(positionKeyRef.current, t);
    pausePlayerSafely(player);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reflect paused state in controls
    setActualPlaying(false);
    setLoading(false);
    playingCbRef.current?.(false);
  }, [player, shouldPlay, desiredMuted]);

  // Save on unmount so opening comments can resume at the same position.
  useEffect(() => {
    return () => {
      try {
        const t = currentPlayerTime(player);
        if (positionKeyRef.current && t > 0.05) mediaPlaybackManager.savePosition(positionKeyRef.current, t);
        pausePlayerSafely(player);
      } catch {}
    };
  }, [player]);

  // Report the playhead for attached-music sync and position memory.
  useEffect(() => {
    if (!actualPlaying || !shouldPlay) return;
    const report = () => {
      const t = currentPlayerTime(player);
      if (positionKeyRef.current && t > 0.05) mediaPlaybackManager.savePosition(positionKeyRef.current, t);
      timeCbRef.current?.(t);
    };
    report();
    const iv = setInterval(report, 250);
    return () => { clearInterval(iv); report(); };
  }, [actualPlaying, shouldPlay, player]);

  // Lightweight loading indicator when playback is needed but not running yet.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hide spinner as soon as playback starts or stops
    if (!shouldPlay || actualPlaying || exhausted) { setLoading(false); return; }
    const t = setTimeout(() => setLoading(true), 350);
    return () => clearTimeout(t);
  }, [shouldPlay, actualPlaying, exhausted]);

  // Recover from a silent stall (network interruption that did not emit an error).
  useEffect(() => {
    if (!shouldPlay || actualPlaying || exhausted) return;
    const t = setTimeout(() => {
      if (shouldPlayRef.current && !isPlayerActuallyPlaying(player)) reportFailure();
    }, 9000);
    return () => clearTimeout(t);
  }, [player, shouldPlay, actualPlaying, exhausted, reportFailure]);

  return (
    <View style={[styles.wrap, { backgroundColor: colors.surfaceInverse }, style]}>
      <VideoView
        testID={testID}
        player={player}
        style={[StyleSheet.absoluteFill, styles.video]}
        contentFit="cover"
        nativeControls={false}
        playsInline
        allowsPictureInPicture={false}
        fullscreenOptions={{ enable: false }}
      />
      {loading && shouldPlay && !exhausted && (
        <View testID="post-video-loading" accessibilityLabel="Loading video" pointerEvents="none" style={styles.loading}>
          <ActivityIndicator size="small" color={colors.accent4} />
        </View>
      )}
      {exhausted && (
        <View testID="post-video-error" style={[styles.error, { backgroundColor: colors.surface + "E6" }]}>
          <Icon name="cloud-offline-outline" size={22} color={colors.onSurface} />
          <Text style={[styles.errorText, { color: colors.onSurface }]}>Couldn&apos;t play video</Text>
          <Pressable testID="post-video-retry" accessibilityRole="button" accessibilityLabel="Retry video" onPress={onManualRetry} style={[styles.retry, { backgroundColor: colors.accent4 }]}>
            <Icon name="refresh-outline" size={14} color={contrastInk(colors.accent4)} />
            <Text style={[styles.retryText, { color: contrastInk(colors.accent4) }]}>Retry</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function clampGain(v: number) {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

const styles = StyleSheet.create({
  wrap: { overflow: "hidden" },
  video: { width: "100%", height: "100%" },
  loading: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  error: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 8, padding: spacing.md },
  errorText: { fontFamily: font, fontWeight: "700", fontSize: 13, textAlign: "center" },
  retry: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 14, borderRadius: 17 },
  retryText: { fontFamily: font, fontWeight: "900", fontSize: 12 },
});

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
