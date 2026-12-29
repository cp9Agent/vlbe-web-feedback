import { createAudioPlayer, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { api, imgSrc } from "@/src/api";
import { useRealWaveform } from "@/src/components/loopz/useRealWaveform";
import { Icon } from "@/src/components/ui";
import { BUILTIN } from "@/src/giftSound";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";

export type MusicLyricLine = { t: number; text: string };

// Shared shape used by every song library and every surface (profile, Glimpses, Loopz, posts, live).
export type MusicSelection = {
  source: string;
  provider?: string;
  ext_id?: string | null;
  sound_id?: string | null;
  path?: string | null;
  url?: string | null;
  builtin?: string | null;
  title: string;
  artist?: string;
  album?: string;
  genre?: string;
  mood?: string;
  cover?: string | null;
  preview_url?: string | null;
  start_sec: number;
  end_sec: number;
  duration: number;
  track_duration?: number;
  full_length?: boolean;
  commercial_ok?: boolean;
  popularity?: number;
  max_clip_sec?: number;
  min_clip_sec?: number;
  volume: number;
  original_volume: number;
  fade_in: number;
  fade_out: number;
  loop: boolean;
  beat_sync: boolean;
  bpm?: number | null;
  beat_source?: string | null;
  label?: string | null;
  lyrics?: MusicLyricLine[];
  lyrics_available?: boolean;
  license?: string;
  contexts?: string[];
  region?: string | null;
  frame_rate?: number;
  playable?: boolean;
  solved?: boolean;
};

export type MusicContext = "profile" | "glimpse" | "loopz" | "post" | "live";

const CONTEXT_LABEL: Record<MusicContext, string> = { profile: "profile music", glimpse: "Glimpses", loopz: "Loopz", post: "posts", live: "livestreams" };
const LABEL_PRESETS = ["intro", "verse", "chorus", "bridge", "hook", "instrumental", "outro", "custom"] as const;
const MAX_DEFAULT_CTX: Record<MusicContext, number> = { profile: 30, glimpse: 30, loopz: 30, post: 30, live: 30 };
const DURATION_PRESETS = [5, 10, 15, 20, 30];
const FRAME_RATE = 30;

// Read the real length of an uploaded/recorded audio file so the editor shows the true waveform range.
export function probeAudioDuration(uri: string, fallback = 120): Promise<number> {
  return new Promise((resolve) => {
    let done = false;
    let p: any = null;
    let sub: any = null;
    let iv: any = null;
    let to: any = null;
    const finish = (d: number) => {
      if (done) return;
      done = true;
      try { sub?.remove?.(); } catch {}
      try { clearInterval(iv); } catch {}
      try { clearTimeout(to); } catch {}
      try { p?.remove?.(); } catch {}
      resolve(d > 0 ? Math.max(0.5, Math.min(3600, d)) : fallback);
    };
    try {
      p = createAudioPlayer({ uri });
      sub = p.addListener("playbackStatusUpdate", (s: any) => { if (Number(s?.duration) > 0) finish(Number(s.duration)); });
      iv = setInterval(() => { if (Number(p?.duration) > 0) finish(Number(p.duration)); }, 150);
      to = setTimeout(() => finish(Number(p?.duration || 0)), 2800);
    } catch { finish(fallback); }
  });
}

export const fmtTime = (t: number, ms = false) => {
  const safe = Math.max(0, t || 0);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return ms ? `${m}:${String(s).padStart(2, "0")}.${String(Math.floor((safe % 1) * 100)).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
};

// Accept "1:23.4", "83.4" or "1:23" from the timestamp inputs.
export const parseTime = (raw: string): number | null => {
  const v = raw.trim();
  if (!v) return null;
  const parts = v.split(":");
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (!Number.isFinite(m) || !Number.isFinite(s) || m < 0 || s < 0 || s >= 60) return null;
    return m * 60 + s;
  }
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Playable source for any saved selection (fresh Deezer URL, uploaded file, Freesound preview or built-in).
export function selectionAudioSource(s?: Partial<MusicSelection> | null): any {
  if (!s) return null;
  if (s.url) return { uri: s.url };
  if (s.preview_url) return { uri: s.preview_url };
  if (s.builtin && BUILTIN[s.builtin]) return BUILTIN[s.builtin];
  if (s.path) return imgSrc(s.path);
  if (s.sound_id?.startsWith("builtin:")) {
    const k = s.sound_id.split(":", 2)[1];
    if (BUILTIN[k]) return BUILTIN[k];
  }
  return null;
}

// Deterministic, smooth waveform that is different for every song and stays the same between sessions.
function waveHeights(seed: string, n = 64): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rnd = (i: number) => { const x = Math.sin((h % 9973) * 0.001 + i * 12.9898) * 43758.5453; return Math.abs(x - Math.floor(x)); };
  return Array.from({ length: n }, (_, i) => {
    const env = 0.55 + 0.45 * Math.sin((i / n) * Math.PI * 3.1 + (h % 17));
    return Math.max(0.16, Math.min(1, 0.3 + 0.45 * env + 0.35 * rnd(i)));
  });
}

function snapBeat(t: number, beatSync: boolean, bpm: number): number {
  if (!beatSync) return t;
  const step = 60 / Math.max(30, Math.min(300, bpm || 120));
  return Math.round(t / step) * step;
}

function clampStartCalc(v: number, end: number, duration: number, maxClip: number, beatSync: boolean, bpm: number): number {
  let n = snapBeat(Math.max(0, Math.min(v, end - 0.5)), beatSync, bpm);
  if (end - n > maxClip) n = end - maxClip;
  return Math.max(0, Math.min(duration - 0.5, Math.round(n * 1000) / 1000));
}

function clampEndCalc(v: number, start: number, duration: number, maxClip: number, beatSync: boolean, bpm: number): number {
  let n = snapBeat(Math.max(start + 0.5, Math.min(v, Math.min(duration, start + maxClip))), beatSync, bpm);
  if (n - start > maxClip) n = start + maxClip;
  return Math.min(duration, Math.max(0.5, Math.round(n * 1000) / 1000));
}

type EditorProps = {
  visible: boolean;
  track: Partial<MusicSelection> | null;
  context: MusicContext;
  initial?: Partial<MusicSelection> | null;
  onClose: () => void;
  onConfirm: (selection: MusicSelection) => void;
};

// Universal liquid-glass music editor: waveform trim, gold markers, live preview, lyrics, beat sync,
// fades/loop/volumes, frame nudges, advanced tools collapsed by default. Same component everywhere.
function useMusicTheme() {
  const es = useStyles();
  const { colors, scheme } = useTheme();
  const goldInk = readableAccent(colors.accent4, scheme);
  return { es, colors, th: colors, LUX: { obsidian: colors.onAccent, gold: colors.accent4, goldInk, muted: colors.muted, pearl: colors.onSurface } };
}

export function MusicEditor({ visible, track, context, initial, onClose, onConfirm }: EditorProps) {
  const duration = Math.max(0.5, Number(initial?.duration ?? track?.duration ?? 30));
  const ctxMax = Number(initial?.max_clip_sec ?? track?.max_clip_sec ?? MAX_DEFAULT_CTX[context] ?? 30);
  const maxClip = Math.max(0.5, Math.min(duration, ctxMax));
  const allowed = (track?.contexts ?? initial?.contexts) ? (track?.contexts ?? initial?.contexts ?? []).includes(context) : true;
  const seed = `${track?.ext_id ?? track?.sound_id ?? track?.path ?? track?.title ?? "song"}-${duration}`;
  const audioSrc = selectionAudioSource({ ...track, ...initial });
  const audioUri = audioSrc && typeof audioSrc === "object" && "uri" in audioSrc ? (audioSrc as any).uri : typeof audioSrc === "string" ? audioSrc : null;
  const realWave = useRealWaveform(audioUri, 72);
  // Real decoded peaks when available; the deterministic preview is used only until/where decoding is unavailable.
  const bars = useMemo(() => realWave.peaks ?? waveHeights(seed, 72), [seed, realWave.peaks]);
  const player = useAudioPlayer(audioSrc);
  const st = useAudioPlayerStatus(player);
  const { es, colors, th, LUX } = useMusicTheme();

  const [start, setStart] = useState(Number(initial?.start_sec ?? track?.start_sec ?? 0));
  const [end, setEnd] = useState(Math.min(duration, Number(initial?.end_sec ?? track?.end_sec ?? Math.min(duration, maxClip))));
  const [volume, setVolume] = useState(Number(initial?.volume ?? track?.volume ?? 0.7));
  const [muted, setMuted] = useState(false);
  const [originalVolume, setOriginalVolume] = useState(Number(initial?.original_volume ?? track?.original_volume ?? 1));
  const [fadeIn, setFadeIn] = useState(Number(initial?.fade_in ?? track?.fade_in ?? 0));
  const [fadeOut, setFadeOut] = useState(Number(initial?.fade_out ?? track?.fade_out ?? 0));
  const [loop, setLoop] = useState(Boolean(initial?.loop ?? track?.loop ?? false));
  const [beatSync, setBeatSync] = useState(Boolean(initial?.beat_sync ?? track?.beat_sync ?? false));
  const [bpm, setBpm] = useState<number>(Number(initial?.bpm ?? track?.bpm ?? 120));
  const [label, setLabel] = useState<string>((initial?.label ?? track?.label ?? "") || "");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [floatLyrics, setFloatLyrics] = useState<MusicLyricLine[]>(Array.isArray(initial?.lyrics) ? initial!.lyrics! : Array.isArray(track?.lyrics) ? track!.lyrics! : []);
  const [waveW, setWaveW] = useState(0);
  const [activeHandle, setActiveHandle] = useState<"start" | "end" | null>(null);
  const [startTxt, setStartTxt] = useState(fmtTime(Number(initial?.start_sec ?? track?.start_sec ?? 0), true));
  const [endTxt, setEndTxt] = useState(fmtTime(Math.min(duration, Number(initial?.end_sec ?? track?.end_sec ?? Math.min(duration, maxClip))), true));
  const [busy, setBusy] = useState<"draft" | "confirm" | null>(null);
  const [err, setErr] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState("");

  // Reset the editor whenever another track opens.
  useEffect(() => {
    if (!visible) return;
    const s0 = Math.max(0, Math.min(duration - 0.5, Number(initial?.start_sec ?? track?.start_sec ?? 0)));
    const e0 = Math.max(s0 + 0.5, Math.min(duration, Number(initial?.end_sec ?? track?.end_sec ?? Math.min(duration, maxClip))));
    /* eslint-disable react-hooks/set-state-in-effect -- hydrate the form when the sheet opens on a track */
    setStart(s0); setEnd(e0);
    setStartTxt(fmtTime(s0, true)); setEndTxt(fmtTime(e0, true));
    setVolume(Number(initial?.volume ?? track?.volume ?? 0.7));
    setMuted(false);
    setOriginalVolume(Number(initial?.original_volume ?? track?.original_volume ?? 1));
    setFadeIn(Number(initial?.fade_in ?? track?.fade_in ?? 0));
    setFadeOut(Number(initial?.fade_out ?? track?.fade_out ?? 0));
    setLoop(Boolean(initial?.loop ?? track?.loop ?? false));
    setBeatSync(Boolean(initial?.beat_sync ?? track?.beat_sync ?? false));
    setBpm(Number(initial?.bpm ?? track?.bpm ?? 120));
    setLabel((initial?.label ?? track?.label ?? "") || "");
    setFloatLyrics(Array.isArray(initial?.lyrics) ? initial!.lyrics! : Array.isArray(track?.lyrics) ? track!.lyrics! : []);
    setShowAdvanced(false); setErr(""); setDraftId(null); setSavedNote(""); setActiveHandle(null);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, track?.ext_id, track?.sound_id, track?.path, initial?.start_sec, initial?.end_sec]);

  useEffect(() => {
    if (!visible) { try { player.pause(); } catch {} }
  }, [visible, player]);

  const length = Math.max(0, end - start);
  const beatStep = 60 / Math.max(30, Math.min(300, bpm || 120));
  const clampStart = (v: number) => clampStartCalc(v, end, duration, maxClip, beatSync, bpm);
  const clampEnd = (v: number) => clampEndCalc(v, start, duration, maxClip, beatSync, bpm);

  const setStartAt = (v: number) => {
    const n = clampStart(v);
    setStart(n); setStartTxt(fmtTime(n, true));
    if (end - n < 0.5) { const e = Math.min(duration, n + 0.5); setEnd(e); setEndTxt(fmtTime(e, true)); }
  };
  const setEndAt = (v: number) => {
    const n = clampEnd(v);
    setEnd(n); setEndTxt(fmtTime(n, true));
    if (n - start < 0.5) { const s0 = Math.max(0, n - 0.5); setStart(s0); setStartTxt(fmtTime(s0, true)); }
  };

  // Audio preview: stay inside the selected range, loop when asked, apply music volume + fades live.
  useEffect(() => {
    if (!audioSrc) return;
    try {
      if (st.playing && st.currentTime >= end - 0.02) {
        if (loop) player.seekTo(Math.max(0, start));
        else { player.pause(); player.seekTo(Math.max(0, start)); }
      } else if (st.playing && st.currentTime < start - 0.12) {
        player.seekTo(Math.max(0, start));
      }
    } catch {}
  }, [st.currentTime, st.playing, start, end, loop, audioSrc]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!audioSrc) return;
    let g = muted ? 0 : Math.max(0, Math.min(1, volume));
    const t = st.currentTime;
    if (fadeIn > 0 && t >= start && t < start + fadeIn) g *= Math.max(0, (t - start) / fadeIn);
    if (fadeOut > 0 && t > end - fadeOut && t <= end) g *= Math.max(0, (end - t) / fadeOut);
    // eslint-disable-next-line react-hooks/immutability -- expo-audio players take gain through a mutable property
    try { player.volume = Math.max(0, Math.min(1, g)); } catch {}
  }, [st.currentTime, volume, muted, fadeIn, fadeOut, start, end, audioSrc, player]);

  // While dragging markers, restart the preview from the new start so the cut is heard in real time.
  useEffect(() => {
    if (!audioSrc || !st.playing) return;
    const t = setTimeout(() => { try { player.seekTo(Math.max(0, start)); } catch {} }, 120);
    return () => clearTimeout(t);
  }, [start, end]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePlay = () => {
    if (!audioSrc) { setErr("Preview isn't ready for this track. Pick it from the library or upload it first."); return; }
    setErr("");
    try {
      if (st.playing) player.pause();
      else {
        if (st.currentTime < start || st.currentTime >= end - 0.05) player.seekTo(Math.max(0, start));
        player.play();
      }
    } catch { setErr("Couldn't start the preview on this device."); }
  };

  const resetSelection = () => {
    setStart(0); setEnd(Math.min(duration, maxClip)); setStartTxt(fmtTime(0, true)); setEndTxt(fmtTime(Math.min(duration, maxClip), true));
    setErr("");
  };
  const useFullAllowed = () => { setStart(0); setEnd(Math.min(duration, maxClip)); setStartTxt(fmtTime(0, true)); setEndTxt(fmtTime(Math.min(duration, maxClip), true)); };

  // Draggable gold markers and a draggable selection window (touch + mouse).
  const contentW = Math.max(1, waveW);
  const fullW = Math.max(waveW || 320, Math.min(1200, duration * 18));
  /* eslint-disable react-hooks/refs -- stable gesture handlers read latest bounds from a ref only on touch/mouse events */
  const dragOrigin = useRef({ s: 0, e: 0 });
  const latestDrag = useRef({ start: 0, end: Math.min(duration, maxClip), duration, fullW, maxClip, beatSync, bpm });
  useEffect(() => { latestDrag.current = { start, end, duration, fullW, maxClip, beatSync, bpm }; }, [start, end, duration, fullW, maxClip, beatSync, bpm]);
  const pans = useMemo(() => {
    const windowPan = PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => { setActiveHandle("start"); const L = latestDrag.current; dragOrigin.current = { s: L.start, e: L.end }; },
      onPanResponderMove: (_, g) => {
        const L = latestDrag.current;
        const len = Math.max(0.5, dragOrigin.current.e - dragOrigin.current.s);
        const delta = (g.dx / Math.max(1, L.fullW)) * L.duration;
        let ns = Math.max(0, Math.min(L.duration - len, dragOrigin.current.s + delta));
        if (L.beatSync) { const step = 60 / Math.max(30, Math.min(300, L.bpm || 120)); ns = Math.round(ns / step) * step; }
        ns = Math.round(Math.max(0, Math.min(L.duration - len, ns)) * 1000) / 1000;
        const ne = Math.round(Math.min(L.duration, ns + len) * 1000) / 1000;
        setStart(ns); setEnd(ne); setStartTxt(fmtTime(ns, true)); setEndTxt(fmtTime(ne, true));
      },
      onPanResponderRelease: () => { setActiveHandle(null); },
      onPanResponderTerminate: () => { setActiveHandle(null); },
    });
    const makeMarkerPan = (which: "start" | "end") => PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => { setActiveHandle(which); const L = latestDrag.current; dragOrigin.current = { s: L.start, e: L.end }; },
      onPanResponderMove: (_, g) => {
        const L = latestDrag.current;
        const delta = (g.dx / Math.max(1, L.fullW)) * L.duration;
        if (which === "start") {
          const n = clampStartCalc(dragOrigin.current.s + delta, L.end, L.duration, L.maxClip, L.beatSync, L.bpm);
          setStart(n); setStartTxt(fmtTime(n, true));
          if (L.end - n < 0.5) { const e = Math.min(L.duration, n + 0.5); setEnd(e); setEndTxt(fmtTime(e, true)); }
        } else {
          const n = clampEndCalc(dragOrigin.current.e + delta, L.start, L.duration, L.maxClip, L.beatSync, L.bpm);
          setEnd(n); setEndTxt(fmtTime(n, true));
          if (n - L.start < 0.5) { const s0 = Math.max(0, n - 0.5); setStart(s0); setStartTxt(fmtTime(s0, true)); }
        }
      },
      onPanResponderRelease: () => { setActiveHandle(null); },
      onPanResponderTerminate: () => { setActiveHandle(null); },
    });
    return { windowPan, startPan: makeMarkerPan("start"), endPan: makeMarkerPan("end") };
  }, []);
  const { windowPan, startPan, endPan } = pans;
  /* eslint-enable react-hooks/refs */

  const xOf = (t: number) => Math.max(0, Math.min(fullW, (t / duration) * fullW));
  const onWaveLayout = (e: any) => { const w = e?.nativeEvent?.layout?.width ?? 0; if (w > 0) setWaveW(w); };
  const onWavePress = (e: any) => {
    const x = Number(e?.nativeEvent?.locationX ?? 0);
    if (fullW > contentW) { /* ScrollView adds scroll offset; only use when not scrolled */ }
    const t = Math.max(0, Math.min(duration, (x / fullW) * duration));
    if (Math.abs(t - start) <= Math.abs(t - end)) setStartAt(t); else setEndAt(t);
    setErr("");
  };

  const activeLyric = floatLyrics.reduce<number>((found, line, i) => (st.currentTime >= line.t - 0.15 ? i : found), -1);

  const payload = () => ({
    ...(track || {}),
    ...(initial || {}),
    source: track?.source ?? initial?.source ?? "deezer",
    ext_id: track?.ext_id ?? initial?.ext_id ?? null,
    sound_id: track?.sound_id ?? initial?.sound_id ?? null,
    path: track?.path ?? initial?.path ?? null,
    url: track?.url ?? initial?.url ?? null,
    builtin: track?.builtin ?? initial?.builtin ?? null,
    title: track?.title ?? initial?.title ?? "",
    artist: track?.artist ?? initial?.artist ?? "",
    album: track?.album ?? initial?.album ?? "",
    genre: track?.genre ?? initial?.genre ?? "",
    mood: track?.mood ?? initial?.mood ?? "",
    cover: track?.cover ?? initial?.cover ?? null,
    preview_url: track?.preview_url ?? initial?.preview_url ?? null,
    duration,
    track_duration: track?.track_duration ?? initial?.track_duration ?? duration,
    full_length: track?.full_length ?? initial?.full_length ?? (track?.source === "jamendo" || track?.source === "upload" || initial?.source === "jamendo" || initial?.source === "upload"),
    commercial_ok: track?.commercial_ok ?? initial?.commercial_ok ?? true,
    start_sec: start,
    end_sec: end,
    volume: muted ? 0 : volume,
    original_volume: originalVolume,
    fade_in: Math.min(fadeIn, Math.max(0, length / 2)),
    fade_out: Math.min(fadeOut, Math.max(0, length / 2)),
    loop,
    beat_sync: beatSync,
    bpm: bpm || null,
    label: label || null,
    lyrics: floatLyrics,
    context,
  });

  const persist = async (draftOnly: boolean) => {
    if (!allowed) { setErr(`This track's license does not allow use in ${CONTEXT_LABEL[context]}.`); return; }
    if (end - start < 0.5) { setErr("Pick at least half a second of music."); return; }
    if (end - start > maxClip + 0.001) { setErr(`Clips here can be at most ${maxClip}s long.`); return; }
    if (fadeIn + fadeOut > length + 0.001) { setErr("Fade in plus fade out can't be longer than the clip."); return; }
    setBusy(draftOnly ? "draft" : "confirm"); setErr(""); setSavedNote("");
    try {
      const r = await api<{ selection: MusicSelection; draft_id?: string | null }>("/music/selection", {
        method: "POST",
        body: { selection: payload(), context, draft_id: draftId, save_draft: true },
      });
      if (r.draft_id) setDraftId(r.draft_id);
      if (Array.isArray(r.selection?.lyrics)) setFloatLyrics(r.selection.lyrics);
      if (draftOnly) setSavedNote("Draft saved. Your timestamps are kept.");
      else { try { player.pause(); } catch {} onConfirm(r.selection); }
    } catch (e: any) {
      const msg = String(e?.message || "Couldn't save this selection");
      setErr(msg);
    }
    setBusy(null);
  };

  const applyTimeInputs = () => {
    const s1 = parseTime(startTxt);
    const e1 = parseTime(endTxt);
    if (s1 != null) setStartAt(s1);
    if (e1 != null) setEndAt(e1);
    if ((s1 != null && s1 < 0) || (e1 != null && e1 > duration)) setErr(`Times must be between 0:00 and ${fmtTime(duration)}.`);
    else setErr("");
  };
  const nudge = (which: "start" | "end", dir: -1 | 1) => {
    const step = 1 / FRAME_RATE;
    if (which === "start") setStartAt(start + dir * step); else setEndAt(end + dir * step);
  };
  const title = track?.title ?? initial?.title ?? "Select music";
  const artist = track?.artist ?? initial?.artist ?? "";
  const cover = track?.cover ?? initial?.cover ?? null;
  const source = track?.source ?? initial?.source ?? "deezer";
  const fullLength = Boolean(track?.full_length ?? initial?.full_length) || source === "jamendo" || source === "upload";
  const trackLen = Number(track?.track_duration ?? initial?.track_duration ?? duration);
  const pctPlay = length > 0 ? Math.max(0, Math.min(1, (st.currentTime - start) / length)) : 0;

  const chip = (on: boolean) => [es.chip, on && { backgroundColor: colors.surfaceSecondary, borderColor: colors.accent4 }];

  return (
    <LiquidGlassBottomSheet testID="music-editor" visible={visible} onClose={onClose} title="Music editor" maxHeight={0.96}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xl }}>
        <View style={es.trackHead}>
          {cover ? <Image source={{ uri: cover }} style={es.art} contentFit="cover" /> : <View style={es.art}><Icon name="musical-notes-outline" size={22} color={LUX.goldInk} /></View>}
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={es.title}>{title}</Text>
            <Text numberOfLines={1} style={es.artist}>{artist || "VlBΞ library"}{track?.album ? ` · ${track.album}` : ""}</Text>
            <Text numberOfLines={1} style={es.license}>{fullLength ? `Full song ${fmtTime(trackLen)}` : `Licensed preview ${fmtTime(duration)}`} · max {Math.round(maxClip)}s in {CONTEXT_LABEL[context]}</Text>
          </View>
        </View>
        {!allowed && <Text testID="music-editor-license" style={es.warn}>This track&apos;s license does not allow use in {CONTEXT_LABEL[context]}. Pick an uploaded or licensed track instead.</Text>}

        <View style={es.glass} onLayout={onWaveLayout}>
          <View style={es.timesRow}>
            <Text style={es.time}>{fmtTime(st.currentTime, true)}</Text>
            <Text style={es.timeMuted}>{fmtTime(start)} → {fmtTime(end)} · {length.toFixed(2)}s selected</Text>
            <Text style={es.timeMuted}>{fmtTime(duration)}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ width: fullW, height: 112 }}>
            <Pressable testID="music-waveform" onPress={onWavePress} style={{ width: fullW, height: 112, justifyContent: "center" }}>
              {beatSync && (
                <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                  {Array.from({ length: Math.min(80, Math.floor(duration / beatStep) + 1) }).map((_, i) => (
                    <View key={i} style={[es.beatTick, { left: xOf(i * beatStep) }]} />
                  ))}
                </View>
              )}
              <View pointerEvents="none" style={es.barsRow}>
                {bars.map((h, i) => {
                  const barT = ((i + 0.5) / bars.length) * duration;
                  const inside = barT >= start && barT <= end;
                  return <View key={i} style={[es.bar, { height: Math.round(14 + h * 58), backgroundColor: inside ? LUX.gold : th.border }]} />;
                })}
              </View>
              <View pointerEvents="none" style={[es.selShade, { left: xOf(start), width: Math.max(2, xOf(end) - xOf(start)) }]} />
              <View pointerEvents="none" style={[es.playhead, { left: xOf(Math.min(duration, Math.max(0, st.currentTime))) }]} />
              <View pointerEvents="none" style={[es.markerGlow, { left: xOf(start) - 2, backgroundColor: LUX.gold, opacity: 0.35 }]} />
              <View pointerEvents="none" style={[es.markerGlow, { left: xOf(end) - 2, backgroundColor: LUX.gold, opacity: 0.35 }]} />
            </Pressable>
            <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
              <View testID="music-selection-window" accessibilityLabel="Drag selection window" {...windowPan.panHandlers}
                style={[es.windowHandle, { left: xOf(start), width: Math.max(10, xOf(end) - xOf(start)) }]} />
              <View testID="music-marker-start" accessibilityLabel="Drag start marker" style={[es.marker, { left: xOf(start) - 13 }, activeHandle === "start" && es.markerOn]} {...startPan.panHandlers}>
                <View style={es.markerLine} />
                <View style={es.markerGrip}><Text style={es.gripText}>S</Text></View>
              </View>
              <View testID="music-marker-end" accessibilityLabel="Drag end marker" style={[es.marker, { left: xOf(end) - 13 }, activeHandle === "end" && es.markerOn]} {...endPan.panHandlers}>
                <View style={es.markerLine} />
                <View style={es.markerGrip}><Text style={es.gripText}>E</Text></View>
              </View>
            </View>
          </ScrollView>
          <View style={es.progressTrack}><View style={[es.progressFill, { width: `${pctPlay * 100}%` }]} /></View>
          <Text testID={realWave.status === "real" ? "music-waveform-real" : "music-waveform-preview"} style={es.hint}>{realWave.status === "real" ? "Real waveform from the decoded audio." : realWave.status === "loading" ? "Measuring real waveform…" : "Waveform preview (real waveform unavailable for this source here)."} Drag the gold S and E markers, tap the waveform, or type exact timestamps.</Text>
        </View>

        <View style={es.controlsRow}>
          <Pressable testID="music-play-toggle" accessibilityLabel={st.playing ? "Pause preview" : "Play selection"} onPress={togglePlay} style={es.playBtn}>
            <Icon name={st.playing ? "pause" : "play"} size={22} color={LUX.obsidian} />
          </Pressable>
          <Pressable testID="music-trim-reset" onPress={resetSelection} style={es.ctrlBtn}><Icon name="reload-outline" size={17} color={LUX.pearl} /><Text style={es.ctrlText}>Trim</Text></Pressable>
          <Pressable testID="music-full-allowed" onPress={useFullAllowed} style={es.ctrlBtn}><Icon name="resize-outline" size={17} color={LUX.pearl} /><Text style={es.ctrlText}>Max {Math.round(maxClip)}s</Text></Pressable>
          <Pressable testID="music-volume-minus" onPress={() => setVolume((v) => Math.max(0, Math.round((v - 0.25) * 100) / 100))} style={es.ctrlBtn}>
            <Icon name="volume-medium-outline" size={17} color={LUX.pearl} /><Text style={es.ctrlText}>{Math.round(volume * 100)}%</Text>
          </Pressable>
          <Pressable testID="music-volume-plus" onPress={() => setVolume((v) => Math.min(1, Math.round((v + 0.25) * 100) / 100))} style={es.ctrlBtn}>
            <Icon name="volume-high-outline" size={17} color={LUX.pearl} />
          </Pressable>
          <Pressable testID="music-mute-toggle" accessibilityLabel={muted ? "Unmute music preview" : "Mute music preview"} onPress={() => setMuted((v) => !v)} style={[es.ctrlBtn, muted && { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.2)" }]}>
            <Icon name={muted ? "volume-mute-outline" : "volume-high-outline"} size={17} color={muted ? LUX.goldInk : LUX.pearl} /><Text style={es.ctrlText}>{muted ? "Muted" : "Mute"}</Text>
          </Pressable>
        </View>

        <View style={es.rowWrap}>
          <Text style={[es.fieldLabel, { alignSelf: "center" }]}>CLIP LENGTH</Text>
          {DURATION_PRESETS.filter((d) => d <= maxClip + 0.001).map((d) => {
            const on = Math.abs(length - d) < 0.05;
            return (
              <Pressable key={d} testID={`music-duration-${d}`} accessibilityState={{ selected: on }}
                onPress={() => { setEndAt(Math.min(duration, start + d)); setErr(""); }} style={chip(on)}>
                <Text style={[es.chipText, on && { color: LUX.pearl }]}>{d}s</Text>
              </Pressable>
            );
          })}
          <Text style={[es.timeMuted, { alignSelf: "center" }]}>{length.toFixed(2)}s selected</Text>
        </View>

        <View style={es.rowWrap}>
          {LABEL_PRESETS.map((p) => (
            <Pressable key={p} testID={`music-label-${p}`} onPress={() => setLabel(label === p ? "" : p)} style={chip(label === p)}>
              <Text style={[es.chipText, label === p && { color: LUX.pearl }]}>{p === "instrumental" ? "Instrumental" : p[0].toUpperCase() + p.slice(1)}</Text>
            </Pressable>
          ))}
        </View>

        <View style={es.timeGrid}>
          <View style={{ flex: 1 }}>
            <Text style={es.fieldLabel}>START</Text>
            <View style={es.timeInputRow}>
              <TextInput testID="music-start-input" value={startTxt} onChangeText={setStartTxt} onEndEditing={applyTimeInputs} onSubmitEditing={applyTimeInputs}
                placeholder="0:00.00" placeholderTextColor={LUX.muted} style={es.timeInput} keyboardType="numbers-and-punctuation" />
              <Pressable testID="music-frame-start-back" onPress={() => nudge("start", -1)} style={es.frameBtn}><Text style={es.frameText}>−1f</Text></Pressable>
              <Pressable testID="music-frame-start-fwd" onPress={() => nudge("start", 1)} style={es.frameBtn}><Text style={es.frameText}>+1f</Text></Pressable>
            </View>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={es.fieldLabel}>END</Text>
            <View style={es.timeInputRow}>
              <TextInput testID="music-end-input" value={endTxt} onChangeText={setEndTxt} onEndEditing={applyTimeInputs} onSubmitEditing={applyTimeInputs}
                placeholder="0:30.00" placeholderTextColor={LUX.muted} style={es.timeInput} keyboardType="numbers-and-punctuation" />
              <Pressable testID="music-frame-end-back" onPress={() => nudge("end", -1)} style={es.frameBtn}><Text style={es.frameText}>−1f</Text></Pressable>
              <Pressable testID="music-frame-end-fwd" onPress={() => nudge("end", 1)} style={es.frameBtn}><Text style={es.frameText}>+1f</Text></Pressable>
            </View>
          </View>
        </View>

        <View style={es.lyricsBox}>
          <Text style={es.fieldLabel}>SYNCHRONIZED LYRICS</Text>
          {floatLyrics.length === 0 ? (
            <Text style={es.lyricsEmpty}>No licensed lyrics are available for this track. Tap a lyric line to jump the start marker to it when available.</Text>
          ) : (
            <ScrollView style={{ maxHeight: 108 }} nestedScrollEnabled>
              {floatLyrics.map((line, i) => (
                <Pressable key={i} testID={`music-lyric-${i}`} onPress={() => setStartAt(line.t)} style={[es.lyricRow, i === activeLyric && es.lyricRowOn]}>
                  <Text style={es.lyricTime}>{fmtTime(line.t)}</Text>
                  <Text style={[es.lyricText, i === activeLyric && { color: LUX.pearl }]}>{line.text}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </View>

        <Pressable testID="music-advanced-toggle" onPress={() => setShowAdvanced((v) => !v)} style={es.advToggle}>
          <Icon name="options-outline" size={17} color={LUX.goldInk} />
          <Text style={es.advTitle}>Advanced audio controls</Text>
          <Text style={es.advMeta}>{loop ? "Loop · " : ""}{beatSync ? "Beat sync · " : ""}{fadeIn || fadeOut ? "Fades" : "Volumes, fades, loop, beat sync"}</Text>
          <Icon name={showAdvanced ? "chevron-up" : "chevron-down"} size={18} color={LUX.muted} />
        </Pressable>

        {showAdvanced && (
          <View testID="music-advanced" style={es.advBox}>
            <Text style={es.fieldLabel}>MUSIC VOLUME · {Math.round(volume * 100)}%</Text>
            <View style={es.rowWrap}>
              {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <Pressable key={v} testID={`music-vol-${v}`} onPress={() => setVolume(v)} style={chip(volume === v)}><Text style={es.chipText}>{Math.round(v * 100)}%</Text></Pressable>
              ))}
            </View>
            <Text style={es.fieldLabel}>ORIGINAL VIDEO VOLUME · {Math.round(originalVolume * 100)}%</Text>
            <View style={es.rowWrap}>
              {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <Pressable key={v} testID={`music-orig-vol-${v}`} onPress={() => setOriginalVolume(v)} style={chip(originalVolume === v)}><Text style={es.chipText}>{Math.round(v * 100)}%</Text></Pressable>
              ))}
            </View>
            <Text style={es.fieldLabel}>FADE IN · {fadeIn}s</Text>
            <View style={es.rowWrap}>
              {[0, 0.5, 1, 2, 3].map((v) => (
                <Pressable key={v} testID={`music-fade-in-${v}`} onPress={() => setFadeIn(v)} style={chip(fadeIn === v)}><Text style={es.chipText}>{v === 0 ? "Off" : `${v}s`}</Text></Pressable>
              ))}
            </View>
            <Text style={es.fieldLabel}>FADE OUT · {fadeOut}s</Text>
            <View style={es.rowWrap}>
              {[0, 0.5, 1, 2, 3].map((v) => (
                <Pressable key={v} testID={`music-fade-out-${v}`} onPress={() => setFadeOut(v)} style={chip(fadeOut === v)}><Text style={es.chipText}>{v === 0 ? "Off" : `${v}s`}</Text></Pressable>
              ))}
            </View>
            <View style={es.switchRow}>
              <Pressable testID="music-loop-toggle" onPress={() => setLoop((v) => !v)} style={[es.switchBtn, loop && es.switchOn]}>
                <Icon name="repeat" size={16} color={loop ? LUX.goldInk : LUX.muted} /><Text style={[es.switchText, loop && { color: LUX.pearl }]}>Seamless loop {loop ? "on" : "off"}</Text>
              </Pressable>
              <Pressable testID="music-beat-toggle" onPress={() => setBeatSync((v) => !v)} style={[es.switchBtn, beatSync && es.switchOn]}>
                <Icon name="pulse-outline" size={16} color={beatSync ? LUX.goldInk : LUX.muted} /><Text style={[es.switchText, beatSync && { color: LUX.pearl }]}>Beat sync {beatSync ? "on" : "off"}</Text>
              </Pressable>
            </View>
            {beatSync && (
              <View style={es.bpmRow}>
                <Text style={es.bpmLabel}>Beat grid {track?.beat_source === "track" || initial?.beat_source === "track" ? "(from track)" : "(estimated — adjust)"}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Pressable testID="music-bpm-minus" onPress={() => setBpm((b) => Math.max(30, b - 1))} style={es.frameBtn}><Text style={es.frameText}>−</Text></Pressable>
                  <TextInput testID="music-bpm-input" value={String(bpm)} onChangeText={(v) => setBpm(Math.max(30, Math.min(300, Number(v.replace(/\D/g, "")) || 30)))} keyboardType="number-pad" style={es.bpmInput} />
                  <Text style={es.frameText}>BPM</Text>
                  <Pressable testID="music-bpm-plus" onPress={() => setBpm((b) => Math.min(300, b + 1))} style={es.frameBtn}><Text style={es.frameText}>+</Text></Pressable>
                </View>
              </View>
            )}
            <Text style={es.hint}>Frame accuracy: {FRAME_RATE} fps. Beat sync snaps the start and end markers to the beat grid. Original video volume is saved with your selection and applied during playback.</Text>
          </View>
        )}

        {!!err && <Text testID="music-editor-error" style={es.warn}>{err}</Text>}
        {!!savedNote && <Text testID="music-editor-saved" style={es.saved}>{savedNote}</Text>}

        <View style={es.footerRow}>
          <Pressable testID="music-save-draft" disabled={!!busy || !allowed} onPress={() => persist(true)} style={[es.secondaryBtn, (!!busy || !allowed) && { opacity: 0.5 }]}>
            <Icon name="save-outline" size={17} color={LUX.pearl} /><Text style={es.secondaryText}>{busy === "draft" ? "Saving…" : "Save draft"}</Text>
          </Pressable>
          <Pressable testID="music-confirm" disabled={!!busy || !allowed} onPress={() => persist(false)} style={[es.confirmBtn, (!!busy || !allowed) && { opacity: 0.5 }]}>
            <Icon name="checkmark" size={19} color={LUX.obsidian} /><Text style={es.confirmText}>{busy === "confirm" ? "Checking license…" : "Use this clip"}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </LiquidGlassBottomSheet>
  );
}

const useStyles = makeStyles((th) => {
  const LUX = { obsidian: th.onAccent, gold: th.accent4, muted: th.muted, pearl: th.onSurface, line: th.border, lineSoft: th.border };
  return {
  trackHead: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  art: { width: 52, height: 52, borderRadius: 14, backgroundColor: "rgba(212,175,55,0.16)", alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, overflow: "hidden" },
  title: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 16 },
  artist: { color: LUX.muted, fontFamily: font, fontSize: 12 },
  license: { color: LUX.pearl, fontFamily: font, fontSize: 11, marginTop: 2 },
  glass: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.35)", backgroundColor: th.surfaceSecondary, padding: spacing.sm, gap: spacing.xs, overflow: "hidden" },
  timesRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 },
  time: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 13 },
  timeMuted: { color: LUX.muted, fontFamily: font, fontSize: 11 },
  barsRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 6, height: 88 },
  bar: { width: 4, borderRadius: 2 },
  selShade: { position: "absolute", top: 6, bottom: 6, backgroundColor: "rgba(212,175,55,0.10)", borderRadius: 6 },
  playhead: { position: "absolute", top: 2, bottom: 2, width: 1.5, backgroundColor: LUX.pearl },
  beatTick: { position: "absolute", top: 0, bottom: 0, width: 1, backgroundColor: "rgba(212,175,55,0.16)" },
  markerGlow: { position: "absolute", top: 0, bottom: 0, width: 4, borderRadius: 2 },
  windowHandle: { position: "absolute", top: 6, bottom: 6, borderRadius: 8, backgroundColor: "rgba(212,175,55,0.10)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.40)", zIndex: 2 },
  marker: { position: "absolute", top: 0, bottom: 0, width: 26, alignItems: "center", zIndex: 5 },
  markerOn: { opacity: 0.95 },
  markerLine: { position: "absolute", top: 0, bottom: 18, width: 2.5, backgroundColor: LUX.gold, borderRadius: 2 },
  markerGrip: { position: "absolute", bottom: 0, width: 24, height: 24, borderRadius: 12, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.5)" },
  gripText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 11 },
  hint: { color: LUX.muted, fontFamily: font, fontSize: 11, lineHeight: 15 },
  progressTrack: { height: 3, borderRadius: 2, backgroundColor: th.border, marginHorizontal: 4, overflow: "hidden" },
  progressFill: { height: 3, backgroundColor: LUX.gold },
  controlsRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm },
  playBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  ctrlBtn: { minHeight: 40, borderRadius: 20, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  ctrlText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12 },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: 18, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft, backgroundColor: th.surfaceSecondary },
  chipText: { color: LUX.muted, fontFamily: font, fontWeight: "700", fontSize: 12 },
  timeGrid: { flexDirection: "row", gap: spacing.sm },
  fieldLabel: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 10, letterSpacing: 1.1 },
  timeInputRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 },
  timeInput: { flex: 1, height: 42, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, backgroundColor: th.surfaceTertiary, color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 14, paddingHorizontal: spacing.sm },
  frameBtn: { minWidth: 36, height: 42, paddingHorizontal: 6, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  frameText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 10 },
  lyricsBox: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft, backgroundColor: th.surfaceSecondary, padding: spacing.md, gap: 6 },
  lyricsEmpty: { color: LUX.muted, fontFamily: font, fontSize: 12, lineHeight: 17 },
  lyricRow: { flexDirection: "row", gap: spacing.sm, paddingVertical: 4, borderRadius: 8, paddingHorizontal: 6 },
  lyricRowOn: { backgroundColor: "rgba(212,175,55,0.14)" },
  lyricTime: { color: LUX.muted, fontFamily: font, fontSize: 11, width: 40 },
  lyricText: { flex: 1, color: LUX.pearl, fontFamily: font, fontSize: 13 },
  advToggle: { minHeight: 48, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, backgroundColor: "rgba(212,175,55,0.08)", paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  advTitle: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 13 },
  advMeta: { flex: 1, color: LUX.muted, fontFamily: font, fontSize: 10 },
  advBox: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft, backgroundColor: th.surfaceSecondary, padding: spacing.md, gap: spacing.sm },
  switchRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  switchBtn: { minHeight: 40, borderRadius: 14, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", gap: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft, backgroundColor: th.surfaceSecondary },
  switchOn: { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.16)" },
  switchText: { color: LUX.muted, fontFamily: font, fontWeight: "700", fontSize: 12 },
  bpmRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  bpmLabel: { flex: 1, color: LUX.muted, fontFamily: font, fontSize: 11 },
  bpmInput: { width: 54, height: 40, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, backgroundColor: th.surfaceTertiary, color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 13, textAlign: "center" },
  warn: { color: th.error, fontFamily: font, fontSize: 12, lineHeight: 17 },
  saved: { color: th.success, fontFamily: font, fontSize: 12 },
  footerRow: { flexDirection: "row", gap: spacing.sm },
  secondaryBtn: { flex: 1, minHeight: 50, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: th.surfaceSecondary },
  secondaryText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 13 },
  confirmBtn: { flex: 1.4, minHeight: 50, borderRadius: radius.md, backgroundColor: LUX.gold, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  confirmText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 14 },
  };
});
