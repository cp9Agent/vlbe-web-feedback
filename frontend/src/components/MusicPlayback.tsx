import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useCallback, useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { fmtTime, MusicSelection, selectionAudioSource } from "@/src/components/MusicEditor";
import { LUX } from "@/src/liveUI";
import { useFeedPlayback } from "@/src/media/FeedPlayback";
import { font, spacing } from "@/src/theme";

// When a video offers this clock, the music clip follows the edited video timeline instead of its own timer.
export type TimelineSync = { time: number; playing: boolean; windowStart?: number | null; windowEnd?: number | null };
type PlayOpts = { autoPlay?: boolean; paused?: boolean; muted?: boolean; hasOriginalAudio?: boolean; onEnd?: () => void; sync?: TimelineSync | null; gestureNonce?: number; onAutoplayBlocked?: () => void };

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
  const { paused, muted, autoPlay, gestureNonce = 0 } = opts;
  const onEndRef = useRef(opts.onEnd);
  const blockedRef = useRef(opts.onAutoplayBlocked);
  useEffect(() => { onEndRef.current = opts.onEnd; blockedRef.current = opts.onAutoplayBlocked; }, [opts.onEnd, opts.onAutoplayBlocked]);
  // Surface browser autoplay blocks (expo-audio reports them through the status error instead of throwing).
  useEffect(() => {
    const err = String((st as any)?.error ?? "");
    if (err && /notallowed|not allowed|gesture/i.test(err)) blockedRef.current?.();
  }, [st]);
  // While music is not playing, the video keeps its own original_volume (no headroom is needed).
  const originalGain = hasOriginalAudio ? (st.playing ? gains.original : rangeOriginalVolume) : 1;

  // Autoplay once the source is ready; always start inside the selected range.
  useEffect(() => {
    if (!src || !autoPlay || paused || hasSync) return;
    const t = setTimeout(() => {
      try {
        ended.current = false;
        if (st.currentTime < start || st.currentTime >= end - 0.05 || st.didJustFinish) player.seekTo(start);
        player.play();
      } catch {}
    }, 450);
    return () => clearTimeout(t);
  }, [src, autoPlay, paused, hasSync, gestureNonce, muted]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!src || hasSync) return;
    try {
      if (paused) player.pause();
      else if (autoPlay) player.play();
    } catch {}
  }, [paused, src, autoPlay, player, hasSync, gestureNonce, muted]);

  useEffect(() => {
    if (!src) return;
    // eslint-disable-next-line react-hooks/immutability -- expo-audio players expose muting as a mutable property
    try { player.muted = Boolean(muted); } catch {}
  }, [muted, src, player]);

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
    if (!st.playing) ended.current = false;
    if (!Number.isFinite(cur) || Math.abs(cur - pos) > 0.35 || cur < start - 0.1) {
      try { player.seekTo(Math.max(0, pos)); } catch {}
    }
    if (!st.playing) { try { player.play(); } catch {} }
  }, [src, sync?.time, sync?.playing, sync?.windowStart, sync?.windowEnd, paused, loop, start, end, trackLen, player]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep playback inside the selection; loop seamlessly or stop at the end marker.
  useEffect(() => {
    if (!src || hasSync) return;
    try {
      if (st.playing && st.currentTime >= end - 0.02) {
        if (loop) { player.seekTo(start); }
        else {
          player.pause();
          player.seekTo(start);
          if (!ended.current) { ended.current = true; onEndRef.current?.(); }
        }
      } else if (st.playing && st.currentTime < start - 0.15) {
        player.seekTo(start);
      }
    } catch {}
  }, [st.currentTime, st.playing, start, end, loop, src, hasSync]); // eslint-disable-line react-hooks/exhaustive-deps

  // Status updates arrive every ~500 ms, which is too late for a precise clip end. Watch the media
  // clock directly while playing so the creator's end timestamp is respected and the loop restarts tightly.
  useEffect(() => {
    if (!src || hasSync || !st.playing) return;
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
  }, [src, st.playing, hasSync, loop, start, end, player]);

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
      if (st.playing) player.pause();
      else {
        ended.current = false;
        if (st.currentTime < start || st.currentTime >= end - 0.05 || st.didJustFinish) player.seekTo(start);
        player.play();
      }
    } catch {}
  }, [src, st.playing, st.currentTime, st.didJustFinish, start, end, player]);

  return { player, status: st, toggle, hasAudio: !!src, start, end, originalGain, musicGain: gains.music, limitedMix: gains.limited, beatStep: beats.step, beatBpm: beats.bpm, beatAligned: !!beats.step };
}

type MusicClipChipProps = {
  selection: Partial<MusicSelection>; onEdit?: () => void; autoPlay?: boolean; testID?: string;
  hasOriginalAudio?: boolean; onOriginalGain?: (gain: number) => void;
  paused?: boolean; muted?: boolean; mounted?: boolean;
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
  return (
    <View testID={testID ?? "music-clip-chip"} style={ps.chip}>
      <View style={ps.play}><Icon name="musical-notes" size={15} color={LUX.obsidian} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={ps.title}>♫ {selection.title || "Music"}{selection.artist ? ` · ${selection.artist}` : ""}</Text>
        <View style={ps.track} />
        <Text numberOfLines={1} style={ps.meta}>Clip {fmtTime(Number(selection.start_sec ?? 0))}–{fmtTime(Number(selection.end_sec ?? selection.duration ?? 0))}</Text>
      </View>
    </View>
  );
}

function MusicClipPlayer({ selection, onEdit, autoPlay = false, testID, hasOriginalAudio = false, onOriginalGain, paused, muted }: MusicClipChipProps) {
  const feed = useFeedPlayback();
  const { status, toggle, hasAudio, start, end, originalGain, beatAligned, beatBpm } = useSelectionPlayer(selection, {
    autoPlay, paused, muted: Boolean(muted) || feed.autoplayBlocked, hasOriginalAudio,
    gestureNonce: feed.gestureNonce, onAutoplayBlocked: feed.reportAutoplayBlocked,
  });
  useEffect(() => { onOriginalGain?.(originalGain); }, [originalGain, onOriginalGain]);
  const len = Math.max(0.05, (Number.isFinite(end) ? end : start + Number(selection.duration ?? 0)) - start);
  const pct = Number.isFinite(end) ? Math.max(0, Math.min(1, (status.currentTime - start) / len)) : 0;
  return (
    <View testID={testID ?? "music-clip-chip"} style={ps.chip}>
      <Pressable testID="music-clip-toggle" accessibilityLabel={status.playing ? "Pause music" : "Play music"} onPress={toggle} disabled={!hasAudio} style={ps.play}>
        <Icon name={status.playing ? "pause" : "play"} size={15} color={LUX.obsidian} />
      </Pressable>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={ps.title}>♫ {selection.title || "Music"}{selection.artist ? ` · ${selection.artist}` : ""}</Text>
        <View style={ps.track}><View style={[ps.fill, { width: `${pct * 100}%` }]} /></View>
        <Text style={ps.meta}>
          Clip {fmtTime(start)}–{fmtTime(Number.isFinite(end) ? end : selection.duration ?? end)}{selection.label ? ` · ${selection.label}` : ""}{selection.loop ? " · loops" : ""}{beatAligned ? ` · beat ${beatBpm} BPM` : selection.beat_sync ? " · beat sync" : ""}{hasOriginalAudio && selection.original_volume != null ? ` · video ${Math.round(clampGain(Number(selection.original_volume)) * 100)}%` : ""}
        </Text>
      </View>
      {!!onEdit && (
        <Pressable testID="music-clip-edit" accessibilityLabel="Edit music" onPress={onEdit} style={ps.edit}>
          <Icon name="options-outline" size={15} color={LUX.gold} />
        </Pressable>
      )}
    </View>
  );
}

const ps = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: 16, backgroundColor: "rgba(10,10,10,0.62)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.34)" },
  play: { width: 34, height: 34, borderRadius: 17, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  title: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 12 },
  track: { height: 3, borderRadius: 2, backgroundColor: "rgba(245,245,245,0.18)", overflow: "hidden" },
  fill: { height: 3, backgroundColor: LUX.gold },
  meta: { color: LUX.muted, fontFamily: font, fontSize: 10 },
  edit: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(212,175,55,0.14)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
});
