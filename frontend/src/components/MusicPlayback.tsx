import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { fmtTime, MusicSelection, selectionAudioSource } from "@/src/components/MusicEditor";
import { useFeedPlayback } from "@/src/media/FeedPlayback";
import { mediaPlaybackManager } from "@/src/media/MediaPlaybackManager";
import { font, makeStyles, readableAccent, spacing, useTheme } from "@/src/theme";

// When a video offers this clock, the music clip follows the edited video timeline instead of its own timer.
export type TimelineSync = { time: number; playing: boolean; windowStart?: number | null; windowEnd?: number | null };
type PlayOpts = { autoPlay?: boolean; paused?: boolean; muted?: boolean; hasOriginalAudio?: boolean; onEnd?: () => void; sync?: TimelineSync | null; gestureNonce?: number; onAutoplayBlocked?: () => void; positionKey?: string };
const MAX_MUSIC_RETRIES = 3;
const BASE_MUSIC_RETRY_MS = 800;
const isBlockedError = (msg: string) => /notallowed|not allowed|gesture|interact|user did not/i.test(msg);

export const clampGain = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

// Beat grid for a selection. Beat sync uses the saved BPM, or an estimated 120 BPM when the track has none.
export function beatStepFor(selection?: Partial<MusicSelection> | null): number | null {
  if (!selection?.beat_sync) return null;
  const bpm = Number(selection.bpm || 120);
  const safe = Number.isFinite(bpm) ? Math.max(30, Math.min(300, bpm)) : 120;
  return 60 / safe;
}

// Position a clip start on the beat grid at playback time (not only when it was saved).
export function beatAlignedStart(selection?: Partial<MusicSelection> | null, baseStart?: number): { start: number; step: number | null; bpm: number | null } {
  const raw = Math.max(0, Number(baseStart ?? selection?.start_sec ?? 0) || 0);
  const step = beatStepFor(selection);
  if (!step) return { start: Math.round(raw * 1000) / 1000, step: null, bpm: null };
  const end = selection?.end_sec != null ? Number(selection.end_sec) : Number.POSITIVE_INFINITY;
  let aligned = Math.round(raw / step) * step;
  // Keep the whole clip playable: never push the start past the end marker.
  if (Number.isFinite(end) && end - aligned < 0.05) aligned = Math.floor(raw / step) * step;
  if (!Number.isFinite(aligned) || aligned < 0) aligned = raw;
  if (Number.isFinite(end) && aligned > end - 0.05) aligned = Math.max(0, raw);
  return { start: Math.round(Math.max(0, aligned) * 1000) / 1000, step, bpm: Math.round(60 / step) };
}

// Mix music and original video audio with shared headroom so the two players never sum above 1.0 (no clipping).
// Keep the clip end on the beat grid too when beat sync is on, without leaving a too-short or out-of-range clip.
export function beatAlignedEnd(selection?: Partial<MusicSelection> | null, alignedStart = 0, rawEnd?: number): number {
  if (rawEnd == null || !Number.isFinite(rawEnd)) return Number(rawEnd ?? Number.POSITIVE_INFINITY);
  const step = beatStepFor(selection);
  if (!step) return rawEnd;
  let e = Math.round(rawEnd / step) * step;
  if (e - alignedStart < 0.05) e = Math.floor(rawEnd / step) * step;
  const duration = Number(selection?.duration ?? rawEnd);
  if (e - alignedStart < 0.05 || (Number.isFinite(duration) && e > duration + 1e-6)) return rawEnd;
  return Math.round(e * 1000) / 1000;
}

export function mixMusicAndVideo(musicVolume: number, originalVolume: number, hasOriginalAudio: boolean): { music: number; original: number; limited: boolean } {
  const m = clampGain(musicVolume);
  if (!hasOriginalAudio) return { music: m, original: 0, limited: false };
  const o = clampGain(originalVolume);
  const total = m + o;
  if (total <= 1) return { music: m, original: o, limited: false };
  return { music: m / total, original: o / total, limited: true };
}

// Plays exactly the selected portion of any saved music selection: beat-aligned start, end range,
// music volume + fades, seamless loop, and safe mixing headroom with original video audio.
export function useSelectionPlayer(selection?: Partial<MusicSelection> | null, opts: PlayOpts = {}) {
  const src = selectionAudioSource(selection);
  const player = useAudioPlayer(src);
  const st = useAudioPlayerStatus(player);
  const ended = useRef(false);
  const beats = beatAlignedStart(selection);
  const start = beats.start;
  const hasRange = selection?.end_sec != null || selection?.duration != null;
  const rawEnd = selection?.end_sec ?? selection?.duration;
  // Published selections are capped at 30 seconds in the app as well as on the server.
  const MAX_PUBLISHED_CLIP = 30;
  const alignedEnd = hasRange ? beatAlignedEnd(selection, start, Number(rawEnd ?? 0)) : Number.POSITIVE_INFINITY;
  // Legacy songs without a selected range keep playing to their natural end.
  const end = hasRange ? Math.max(start + 0.05, Math.min(alignedEnd, start + MAX_PUBLISHED_CLIP)) : Number.POSITIVE_INFINITY;
  const volume = clampGain(Number(selection?.volume ?? 0.7));
  const rangeOriginalVolume = clampGain(Number(selection?.original_volume ?? 1));
  const hasOriginalAudio = Boolean(opts.hasOriginalAudio);
  const gains = mixMusicAndVideo(volume, rangeOriginalVolume, hasOriginalAudio);
  const fadeIn = Math.max(0, Number(selection?.fade_in ?? 0));
  const fadeOut = Math.max(0, Number(selection?.fade_out ?? 0));
  const loop = Boolean(selection?.loop);
  const sync = opts.sync ?? null;
  const hasSync = !!sync;
  const trackLen = Number.isFinite(end) ? Math.max(0.05, end - start) : (Number(selection?.duration) > start ? Math.max(0.05, Number(selection?.duration) - start) : Number.POSITIVE_INFINITY);
  const { paused, muted, autoPlay, gestureNonce = 0, positionKey } = opts;
  const onEndRef = useRef(opts.onEnd);
  const blockedRef = useRef(opts.onAutoplayBlocked);
  const positionKeyRef = useRef(positionKey);
  const wasPlayingRef = useRef(false);
  const error = String((st as any)?.error ?? "");
  // On WebKit, streaming MP3s that are being re-seeked for video sync can stay at readyState 2, which makes
  // expo-audio report playing=false even while the element is audibly playing. Read the element state directly.
  const isPlaying = Boolean(src && (st.playing || (!st.didJustFinish && Number(st.currentTime || 0) > 0 && (player as any).paused === false)));
  useEffect(() => { onEndRef.current = opts.onEnd; blockedRef.current = opts.onAutoplayBlocked; positionKeyRef.current = positionKey; }, [opts.onEnd, opts.onAutoplayBlocked, positionKey]);
  // Surface browser autoplay blocks (expo-audio reports them through the status error instead of throwing).
  useEffect(() => {
    if (error && isBlockedError(error)) blockedRef.current?.();
  }, [error]);
  // While music is not playing, the video keeps its own original_volume (no headroom is needed).
  const originalGain = hasOriginalAudio ? (isPlaying ? gains.original : rangeOriginalVolume) : 1;

  // Selected clips loop by range, never by the whole track.
  useEffect(() => {
    if (!src) return;
    // eslint-disable-next-line react-hooks/immutability -- expo-audio players expose loop as a mutable property
    try { player.loop = false; } catch {}
  }, [src, player]);

  // Autoplay once the source is ready; start inside the selected range (or the remembered position).
  useEffect(() => {
    if (!src || !autoPlay || paused || hasSync) return;
    const t = setTimeout(() => {
      try {
        ended.current = false;
        if (isPlaying) return;
        const saved = positionKeyRef.current ? mediaPlaybackManager.getPosition(positionKeyRef.current) : 0;
        const inRange = saved >= start + 0.05 && saved < end - 0.05;
        let cur = Number(player.currentTime || 0);
        if (!Number.isFinite(cur) || cur < start || cur >= end - 0.05 || st.didJustFinish || (inRange && Math.abs(cur - saved) > 0.6)) {
          cur = inRange ? saved : start;
          player.seekTo(cur);
        }
        player.play();
      } catch {}
    }, 120);
    return () => clearTimeout(t);
  }, [src, autoPlay, paused, hasSync, gestureNonce, muted]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pausing always stops music; playback starts only through the range-aware effect above or the video sync clock.
  useEffect(() => {
    if (!src || hasSync) return;
    try {
      if (paused) player.pause();
    } catch {}
  }, [paused, src, player, hasSync]);

  useEffect(() => {
    if (!src) return;
    // eslint-disable-next-line react-hooks/immutability -- expo-audio players expose muting as a mutable property
    try { player.muted = Boolean(muted); } catch {}
  }, [muted, src, player]);

  // Remember the clip position for photo music when comments/interactions temporarily unmount it.
  useEffect(() => {
    if (!src || hasSync) return;
    if (isPlaying) {
      wasPlayingRef.current = true;
      return;
    }
    if (wasPlayingRef.current) {
      wasPlayingRef.current = false;
      try {
        const t = Number(player.currentTime || 0);
        if (positionKeyRef.current && t > 0.05) mediaPlaybackManager.savePosition(positionKeyRef.current, t);
      } catch {}
    }
  }, [isPlaying, src, hasSync, player]);

  useEffect(() => {
    if (!src || hasSync || !positionKey) return;
    const save = () => {
      try {
        const t = Number(player.currentTime || 0);
        if (t > 0.05) mediaPlaybackManager.savePosition(positionKey, t);
      } catch {}
    };
    save();
    const iv = setInterval(save, 500);
    return () => { clearInterval(iv); save(); };
  }, [src, hasSync, positionKey, player]);

  useEffect(() => {
    return () => {
      if (src && !hasSync && positionKeyRef.current) {
        try {
          const t = Number(player.currentTime || 0);
          if (t > 0.05) mediaPlaybackManager.savePosition(positionKeyRef.current, t);
        } catch {}
      }
    };
  }, [src, hasSync, player]);

  // With a video clock, pause, resume, seek and loop the music with the edited video clips.
  useEffect(() => {
    if (!src || !sync) return;
    if (!sync.playing || paused) { try { player.pause(); } catch {} return; }
    const wStart = Math.max(0, Number(sync.windowStart ?? 0) || 0);
    const wEnd = sync.windowEnd != null ? Math.max(wStart, Number(sync.windowEnd)) : null;
    const t = Math.max(0, Number(sync.time) || 0);
    if (t < wStart - 0.05) { try { player.pause(); } catch {} ended.current = false; return; }
    if (wEnd != null && t > wEnd + 0.02) { try { player.pause(); } catch {} return; }
    const offset = Math.max(0, t - wStart);
    const windowLen = wEnd != null ? Math.max(0.05, wEnd - wStart) : Number.POSITIVE_INFINITY;
    const usable = Math.min(trackLen, windowLen);
    if (Number.isFinite(usable) && offset >= usable && !loop) {
      try { player.pause(); } catch {}
      if (!ended.current) { ended.current = true; onEndRef.current?.(); }
      return;
    }
    const pos = start + (Number.isFinite(usable) && usable > 0 ? (loop ? offset % usable : Math.min(offset, usable)) : offset);
    let cur = 0;
    try { cur = Number(st.currentTime || 0); } catch {}
    if (!isPlaying) ended.current = false;
    if (!Number.isFinite(cur) || Math.abs(cur - pos) > 0.35 || cur < start - 0.1) {
      try { player.seekTo(Math.max(0, pos)); } catch {}
    }
    if (!isPlaying) { try { player.play(); } catch {} }
  }, [src, sync?.time, sync?.playing, sync?.windowStart, sync?.windowEnd, paused, loop, start, end, trackLen, player, muted, gestureNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep playback inside the selection; loop seamlessly or stop at the end marker.
  useEffect(() => {
    if (!src || hasSync) return;
    try {
      if (isPlaying && st.currentTime >= end - 0.02) {
        if (loop) { player.seekTo(start); }
        else {
          player.pause();
          player.seekTo(start);
          if (!ended.current) { ended.current = true; onEndRef.current?.(); }
        }
      } else if (isPlaying && st.currentTime < start - 0.15) {
        player.seekTo(start);
      }
    } catch {}
  }, [st.currentTime, isPlaying, start, end, loop, src, hasSync]); // eslint-disable-line react-hooks/exhaustive-deps

  // Status updates arrive every ~500 ms, which is too late for a precise clip end. Watch the media
  // clock directly while playing so the creator's end timestamp is respected and the loop restarts tightly.
  useEffect(() => {
    if (!src || hasSync || !isPlaying) return;
    const tick = () => {
      try {
        let cur = 0;
        try { cur = Number(player.currentTime || 0); } catch {}
        if (!Number.isFinite(cur) || cur < start - 0.15) { player.seekTo(start); return; }
        if (Number.isFinite(end) && cur >= end - 0.025) {
          if (loop) { player.seekTo(start); }
          else {
            player.pause();
            player.seekTo(start);
            if (!ended.current) { ended.current = true; onEndRef.current?.(); }
          }
        }
      } catch {}
    };
    const iv = setInterval(tick, 30);
    return () => clearInterval(iv);
  }, [src, isPlaying, hasSync, loop, start, end, player]);

  // Music gain uses the mix headroom and fades; the video player receives originalGain in parallel,
  // so music + original audio stays at or below 1.0 and never clips.
  useEffect(() => {
    if (!src) return;
    const t = st.currentTime;
    let g = gains.music;
    const len = Number.isFinite(end) ? end - start : 0;
    if (fadeIn > 0 && t >= start && t < start + Math.min(fadeIn, len)) g *= Math.max(0, (t - start) / Math.min(fadeIn, len));
    if (Number.isFinite(end) && fadeOut > 0 && t > end - Math.min(fadeOut, len) && t <= end) g *= Math.max(0, (end - t) / Math.min(fadeOut, len));
    // eslint-disable-next-line react-hooks/immutability -- expo-audio players take gain through a mutable property
    try { player.volume = clampGain(g); } catch {}
  }, [st.currentTime, volume, rangeOriginalVolume, hasOriginalAudio, fadeIn, fadeOut, start, end, src, player]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = useCallback(() => {
    if (!src) return;
    try {
      if (isPlaying) player.pause();
      else {
        ended.current = false;
        if (st.currentTime < start || st.currentTime >= end - 0.05 || st.didJustFinish) player.seekTo(start);
        player.play();
      }
    } catch {}
  }, [src, isPlaying, st.currentTime, st.didJustFinish, start, end, player]);

  return { player, status: st, playing: isPlaying, toggle, hasAudio: !!src, start, end, originalGain, musicGain: gains.music, limitedMix: gains.limited, beatStep: beats.step, beatBpm: beats.bpm, beatAligned: !!beats.step, error };
}

type MusicClipChipProps = {
  selection: Partial<MusicSelection>; onEdit?: () => void; autoPlay?: boolean; testID?: string;
  hasOriginalAudio?: boolean; onOriginalGain?: (gain: number) => void;
  paused?: boolean; muted?: boolean; mounted?: boolean; sync?: TimelineSync | null; positionKey?: string;
};

// Compact liquid-glass music chip used under posts and in other cards.
// `onEdit` lets the owner replace or reposition music without losing their post edits.
// `hasOriginalAudio` mixes the clip with the post video; `onOriginalGain` feeds the safe video volume to the video player.
// `mounted={false}` keeps a lightweight, player-free placeholder for cards far off screen.
export function MusicClipChip(props: MusicClipChipProps) {
  if (props.mounted === false) return <MusicClipIdle selection={props.selection} testID={props.testID} />;
  return <MusicClipPlayer {...props} />;
}

function MusicClipIdle({ selection, testID }: { selection: Partial<MusicSelection>; testID?: string }) {
  const ps = useStyles();
  const { colors } = useTheme();
  return (
    <View testID={testID ?? "music-clip-chip"} style={ps.chip}>
      <View style={ps.play}><Icon name="musical-notes" size={15} color={colors.onAccent} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={ps.title}>♫ {selection.title || "Music"}{selection.artist ? ` · ${selection.artist}` : ""}</Text>
        <View style={ps.track} />
        <Text numberOfLines={1} style={ps.meta}>Clip {fmtTime(Number(selection.start_sec ?? 0))}–{fmtTime(Number(selection.end_sec ?? selection.duration ?? 0))}</Text>
      </View>
    </View>
  );
}

function MusicClipPlayer(props: MusicClipChipProps) {
  const { selection, autoPlay = false, paused, mounted } = props;
  const shouldPlay = !!autoPlay && !paused && mounted !== false;
  const [generation, setGeneration] = useState(0);
  const [retries, setRetries] = useState(0);
  const [exhausted, setExhausted] = useState(false);
  const retriesRef = useRef(retries);
  const exhaustedRef = useRef(exhausted);
  const shouldPlayRef = useRef(shouldPlay);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { retriesRef.current = retries; }, [retries]);
  useEffect(() => { exhaustedRef.current = exhausted; }, [exhausted]);
  useEffect(() => {
    shouldPlayRef.current = shouldPlay;
    if (!shouldPlay) {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset retry state when this clip stops being active
      setRetries(0);
      setExhausted(false);
    }
  }, [shouldPlay]);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handleError = useCallback(() => {
    if (!shouldPlayRef.current || exhaustedRef.current) return;
    const n = retriesRef.current;
    if (n >= MAX_MUSIC_RETRIES) { setExhausted(true); return; }
    setRetries(n + 1);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (shouldPlayRef.current) setGeneration((g) => g + 1);
    }, BASE_MUSIC_RETRY_MS * Math.pow(2, n));
  }, []);

  const manualRetry = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    setRetries(0);
    setExhausted(false);
    setGeneration((g) => g + 1);
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onOnline = () => {
      if (!shouldPlayRef.current) return;
      if (exhaustedRef.current || retriesRef.current > 0) {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        setRetries(0); setExhausted(false); setGeneration((g) => g + 1);
      }
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  return (
    <MusicClipPlayerInner
      key={`${selectionAudioSource(selection) ?? "none"}|${generation}`}
      {...props}
      exhausted={exhausted}
      onManualRetry={manualRetry}
      onMediaError={handleError}
    />
  );
}

function MusicClipPlayerInner({ selection, onEdit, autoPlay = false, testID, hasOriginalAudio = false, onOriginalGain, paused, muted, sync, positionKey, exhausted, onManualRetry, onMediaError }: MusicClipChipProps & { exhausted: boolean; onManualRetry: () => void; onMediaError: () => void }) {
  const feed = useFeedPlayback();
  const ps = useStyles();
  const { colors, scheme } = useTheme();
  const goldInk = readableAccent(colors.accent4, scheme);
  const { status, playing, toggle, hasAudio, start, end, originalGain, beatAligned, beatBpm, error } = useSelectionPlayer(selection, {
    autoPlay, paused, muted: Boolean(muted) || feed.autoplayBlocked, hasOriginalAudio,
    gestureNonce: feed.gestureNonce, onAutoplayBlocked: feed.reportAutoplayBlocked, sync, positionKey,
  });
  const onErrorRef = useRef(onMediaError);
  useEffect(() => { onErrorRef.current = onMediaError; }, [onMediaError]);
  useEffect(() => {
    // Autoplay blocks are handled by the sound gate/muted fallback, not as media failures.
    if (error && !isBlockedError(error)) onErrorRef.current?.();
  }, [error]);
  useEffect(() => { onOriginalGain?.(originalGain); }, [originalGain, onOriginalGain]);
  const len = Math.max(0.05, (Number.isFinite(end) ? end : start + Number(selection.duration ?? 0)) - start);
  const pct = Number.isFinite(end) ? Math.max(0, Math.min(1, (status.currentTime - start) / len)) : 0;
  return (
    <View testID={testID ?? "music-clip-chip"} style={ps.chip}>
      <Pressable testID="music-clip-toggle" accessibilityRole="button" accessibilityLabel={exhausted ? "Retry music" : playing ? "Pause music" : "Play music"} onPress={exhausted ? onManualRetry : toggle} disabled={!hasAudio} style={ps.play}>
        <Icon name={exhausted ? "refresh-outline" : playing ? "pause" : "play"} size={15} color={colors.onAccent} />
      </Pressable>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={ps.title}>♫ {selection.title || "Music"}{selection.artist ? ` · ${selection.artist}` : ""}</Text>
        <View style={ps.track}><View style={[ps.fill, { width: `${pct * 100}%` }]} /></View>
        <Text style={ps.meta}>
          Clip {fmtTime(start)}–{fmtTime(Number.isFinite(end) ? end : selection.duration ?? end)}{selection.label ? ` · ${selection.label}` : ""}{selection.loop ? " · loops" : ""}{beatAligned ? ` · beat ${beatBpm} BPM` : selection.beat_sync ? " · beat sync" : ""}{hasOriginalAudio && selection.original_volume != null ? ` · video ${Math.round(clampGain(Number(selection.original_volume)) * 100)}%` : ""}{exhausted ? " · tap retry" : ""}
        </Text>
      </View>
      {exhausted && (
        <Pressable testID="music-clip-retry" accessibilityRole="button" accessibilityLabel="Retry music" onPress={onManualRetry} style={ps.edit}>
          <Icon name="refresh-outline" size={15} color={goldInk} />
        </Pressable>
      )}
      {!!onEdit && (
        <Pressable testID="music-clip-edit" accessibilityLabel="Edit music" onPress={onEdit} style={ps.edit}>
          <Icon name="options-outline" size={15} color={goldInk} />
        </Pressable>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  chip: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: 16, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  play: { width: 34, height: 34, borderRadius: 17, backgroundColor: c.accent4, alignItems: "center", justifyContent: "center" },
  title: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  track: { height: 3, borderRadius: 2, backgroundColor: c.border, overflow: "hidden" },
  fill: { height: 3, backgroundColor: c.accent4 },
  meta: { color: c.muted, fontFamily: font, fontSize: 10 },
  edit: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
}));
