import Slider from "@react-native-community/slider";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useVideoPlayer, VideoView } from "expo-video";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, PanResponder, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { imgSrc } from "@/src/api";
import { FilterOverlay } from "@/src/components/filters";
import { Icon } from "@/src/components/ui";
import { GLIMPSE_BGS } from "@/src/glimpses";
import { LUX } from "@/src/liveUI";
import { font, spacing } from "@/src/theme";

export type GlimpseAdjustments = { brightness: number; contrast: number; saturation: number; exposure: number; warmth: number; sharpness: number };
export type GlimpseTransform = { scale: number; x: number; y: number; rotation: number; flipH: boolean; flipV: boolean; cropAspect: string };
export type GlimpseOverlay = {
  id: string; kind: "text" | "emoji" | "sticker" | "gif" | "drawing";
  x: number; y: number; scale: number; rotation: number;
  text?: string; color?: string; bg?: string; size?: number; fontWeight?: string; fontStyle?: string;
  animation?: string;
  url?: string; aspect?: number;
  points?: { x: number; y: number }[]; stroke?: string; strokeWidth?: number;
  start?: number | null; end?: number | null;
};
export type GlimpseClip = { id: string; start: number; end: number };
export type GlimpseVideoEdit = { clips: GlimpseClip[]; speed: number; transition: string; originalVolume: number };
export type GlimpseEdit = {
  version: 1;
  transform: GlimpseTransform;
  adjustments: GlimpseAdjustments;
  filter: string;
  effects: string[];
  overlays: GlimpseOverlay[];
  video: GlimpseVideoEdit;
};

export const GLIMPSE_EFFECTS = ["grain", "vignette", "glow", "lightleak", "bokeh", "flicker"] as const;
export const GLIMPSE_TRANSITIONS = ["none", "fade", "zoom", "slide", "flash", "glitch"] as const;
export const GLIMPSE_CROPS = ["original", "9:16", "1:1", "4:5", "16:9"] as const;
export const GLIMPSE_OVERLAY_ANIMATIONS = ["none", "pop", "float", "pulse", "slide", "typewriter"] as const;

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
const clampNum = (v: any, lo: number, hi: number, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

export function newGlimpseEdit(): GlimpseEdit {
  return {
    version: 1,
    transform: { scale: 1, x: 0, y: 0, rotation: 0, flipH: false, flipV: false, cropAspect: "original" },
    adjustments: { brightness: 0, contrast: 0, saturation: 0, exposure: 0, warmth: 0, sharpness: 0 },
    filter: "none",
    effects: [],
    overlays: [],
    video: { clips: [], speed: 1, transition: "none", originalVolume: 1 },
  };
}

export function normalizeGlimpseEdit(raw?: Partial<GlimpseEdit> | null): GlimpseEdit {
  const base = newGlimpseEdit();
  if (!raw || typeof raw !== "object") return base;
  const t: any = raw.transform ?? {};
  const a: any = raw.adjustments ?? {};
  const v: any = raw.video ?? {};
  const overlays: GlimpseOverlay[] = [];
  for (const o of Array.isArray(raw.overlays) ? raw.overlays.slice(0, 40) : []) {
    if (!o || typeof o !== "object") continue;
    const kind = (o as any).kind;
    if (!["text", "emoji", "sticker", "gif", "drawing"].includes(kind)) continue;
    const item: GlimpseOverlay = {
      id: String((o as any).id || `ov_${Math.random().toString(36).slice(2, 9)}`).slice(0, 40),
      kind, x: clampNum((o as any).x, -0.5, 1.5, 0.15), y: clampNum((o as any).y, -0.5, 1.5, 0.2),
      scale: clampNum((o as any).scale, 0.2, 5, 1), rotation: clampNum((o as any).rotation, -360, 360, 0),
      text: (o as any).text != null ? String((o as any).text).slice(0, 200) : undefined,
      color: (o as any).color ? String((o as any).color).slice(0, 24) : undefined,
      bg: (o as any).bg ? String((o as any).bg).slice(0, 32) : undefined,
      size: (o as any).size != null ? clampNum((o as any).size, 8, 160, 24) : undefined,
      fontWeight: (o as any).fontWeight ? String((o as any).fontWeight).slice(0, 8) : undefined,
      fontStyle: (o as any).fontStyle ? String((o as any).fontStyle).slice(0, 10) : undefined,
      animation: (GLIMPSE_OVERLAY_ANIMATIONS as readonly string[]).includes(String((o as any).animation || "")) ? String((o as any).animation) : undefined,
      url: (o as any).url ? String((o as any).url).slice(0, 600) : undefined,
      aspect: (o as any).aspect != null ? clampNum((o as any).aspect, 0.2, 5, 1) : undefined,
      stroke: (o as any).stroke ? String((o as any).stroke).slice(0, 24) : undefined,
      strokeWidth: (o as any).strokeWidth != null ? clampNum((o as any).strokeWidth, 1, 80, 8) : undefined,
      start: (o as any).start != null && Number.isFinite(Number((o as any).start)) ? Math.max(0, Number((o as any).start)) : null,
      end: (o as any).end != null && Number.isFinite(Number((o as any).end)) ? Math.max(0, Number((o as any).end)) : null,
    };
    if (kind === "drawing") {
      const pts = Array.isArray((o as any).points) ? (o as any).points.slice(0, 800) : [];
      const cleanPts = pts.map((p: any) => ({ x: clampNum(p?.x, 0, 1, 0), y: clampNum(p?.y, 0, 1, 0) }));
      if (cleanPts.length < 2) continue;
      item.points = cleanPts;
    } else if (kind === "gif") {
      if (!item.url) continue;
    } else if (!item.text) continue;
    overlays.push(item);
  }
  const clips: GlimpseClip[] = [];
  for (const c of Array.isArray(v.clips) ? v.clips.slice(0, 30) : []) {
    if (!c || typeof c !== "object") continue;
    const start = clampNum((c as any).start, 0, 3600, 0);
    const end = clampNum((c as any).end, 0, 3600, 0);
    if (end > start + 0.02) clips.push({ id: String((c as any).id || `clip_${clips.length}`).slice(0, 40), start, end });
  }
  const effects = Array.isArray(raw.effects) ? raw.effects.filter((x: any) => (GLIMPSE_EFFECTS as readonly string[]).includes(x)).slice(0, 8) : [];
  return {
    version: 1,
    transform: {
      scale: clampNum(t.scale, 0.2, 6, 1), x: clampNum(t.x, -1, 1, 0), y: clampNum(t.y, -1, 1, 0),
      rotation: clampNum(t.rotation, -360, 360, 0), flipH: Boolean(t.flipH), flipV: Boolean(t.flipV),
      cropAspect: (GLIMPSE_CROPS as readonly string[]).includes(t.cropAspect) ? t.cropAspect : "original",
    },
    adjustments: {
      brightness: clampNum(a.brightness, -1, 1, 0), contrast: clampNum(a.contrast, -1, 1, 0),
      saturation: clampNum(a.saturation, -1, 1, 0), exposure: clampNum(a.exposure, -1, 1, 0),
      warmth: clampNum(a.warmth, -1, 1, 0), sharpness: clampNum(a.sharpness, -1, 1, 0),
    },
    filter: String(raw.filter || "none").slice(0, 30),
    effects,
    overlays,
    video: {
      clips,
      speed: clampNum(v.speed, 0.25, 4, 1),
      transition: (GLIMPSE_TRANSITIONS as readonly string[]).includes(v.transition) ? v.transition : "none",
      originalVolume: clampNum(v.originalVolume, 0, 1, 1),
    },
  };
}

// Local file/content/blob/data URIs must never be sent through the server file URL builder.
export function resolveMediaUri(path?: string | null): string | null {
  if (!path) return null;
  const s = String(path);
  if (/^(file|content|data|blob|ph|assets-library|http|https):/i.test(s)) return s;
  return imgSrc(s)?.uri ?? null;
}

export function adjustmentsToFilter(a: GlimpseAdjustments): string {
  const brightness = Math.max(0.2, 1 + a.brightness * 0.55 + a.exposure * 0.5);
  const contrast = Math.max(0.2, 1 + a.contrast * 0.6 + a.sharpness * 0.18);
  const saturate = Math.max(0, 1 + a.saturation * 0.85);
  return `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) saturate(${saturate.toFixed(2)})`;
}

const GRAIN = Array.from({ length: 54 }, (_, i) => ({ left: `${(i * 37) % 97}%`, top: `${(i * 61) % 95}%`, size: 1 + ((i * 3) % 3), o: 0.05 + ((i * 7) % 10) / 100 }));
const BOKEH = Array.from({ length: 12 }, (_, i) => ({ left: `${(i * 29 + 7) % 90}%`, top: `${(i * 43 + 3) % 88}%`, size: 14 + ((i * 11) % 30), o: 0.08 + ((i * 5) % 8) / 100 }));

function EffectLayers({ effects }: { effects: string[] }) {
  if (!effects.length) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {effects.includes("grain") && <View testID="effect-grain" style={StyleSheet.absoluteFill}>{GRAIN.map((g, i) => <View key={i} style={{ position: "absolute", left: g.left as any, top: g.top as any, width: g.size, height: g.size, borderRadius: 1, backgroundColor: `rgba(255,255,255,${g.o})` }} />)}</View>}
      {effects.includes("vignette") && (
        <View testID="effect-vignette" style={StyleSheet.absoluteFill}>
          <LinearGradient colors={["rgba(0,0,0,0.62)", "transparent"]} style={{ position: "absolute", left: 0, right: 0, top: 0, height: "24%" }} />
          <LinearGradient colors={["transparent", "rgba(0,0,0,0.62)"]} style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "24%" }} />
          <LinearGradient colors={["rgba(0,0,0,0.45)", "transparent"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: "18%" }} />
          <LinearGradient colors={["transparent", "rgba(0,0,0,0.45)"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: "18%" }} />
        </View>
      )}
      {effects.includes("glow") && <LinearGradient testID="effect-glow" colors={["rgba(255,232,170,0.26)", "transparent", "rgba(212,175,55,0.2)"]} style={StyleSheet.absoluteFill} pointerEvents="none" />}
      {effects.includes("lightleak") && <LinearGradient testID="effect-lightleak" colors={["rgba(255,196,110,0.42)", "rgba(255,120,80,0.12)", "transparent"]} start={{ x: 1, y: 0 }} end={{ x: 0.2, y: 0.8 }} style={StyleSheet.absoluteFill} pointerEvents="none" />}
      {effects.includes("bokeh") && <View testID="effect-bokeh" style={StyleSheet.absoluteFill}>{BOKEH.map((b, i) => <View key={i} style={{ position: "absolute", left: b.left as any, top: b.top as any, width: b.size, height: b.size, borderRadius: b.size / 2, backgroundColor: `rgba(255,225,150,${b.o})` }} />)}</View>}
      {effects.includes("flicker") && <LinearGradient testID="effect-flicker" colors={["rgba(255,255,255,0.08)", "transparent", "rgba(0,0,0,0.16)"]} style={StyleSheet.absoluteFill} pointerEvents="none" />}
    </View>
  );
}

export function fmtDuration(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  return `${m}:${String(rem).padStart(2, "0")}`;
}

function OverlayItem({ o, w, h, time, interactive, selected, onSelect, onMove, onTransform, onDragStart }: {
  o: GlimpseOverlay; w: number; h: number; time: number; interactive?: boolean; selected?: boolean;
  onSelect?: (id: string) => void; onMove?: (id: string, x: number, y: number) => void;
  onTransform?: (id: string, scale: number, rotation: number) => void; onDragStart?: (id: string) => void;
}) {
  const origin = useRef({ x: o.x, y: o.y });
  const latest = useRef({ x: o.x, y: o.y, scale: o.scale || 1, rotation: o.rotation || 0, id: o.id, w, h });
  const gesture = useRef({ pinch: 0, angle: 0, scale: 1, rotation: 0 });
  const cb = useRef({ onSelect, onMove, onTransform, onDragStart });
  useEffect(() => {
    latest.current = { x: o.x, y: o.y, scale: o.scale || 1, rotation: o.rotation || 0, id: o.id, w, h };
  }, [o.x, o.y, o.scale, o.rotation, o.id, w, h]);
  useEffect(() => {
    cb.current = { onSelect, onMove, onTransform, onDragStart };
  }, [onSelect, onMove, onTransform, onDragStart]);
  // eslint-disable-next-line react-hooks/refs -- stable pan handlers only read these refs on touch events
  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !!interactive,
    onMoveShouldSetPanResponder: (_, g) => !!interactive && Math.abs(g.dx) + Math.abs(g.dy) > 3,
    onPanResponderGrant: (e) => {
      origin.current = { x: latest.current.x, y: latest.current.y };
      const touches = e.nativeEvent.touches ?? [];
      const dx = touches.length >= 2 ? touches[0].pageX - touches[1].pageX : 0;
      const dy = touches.length >= 2 ? touches[0].pageY - touches[1].pageY : 0;
      gesture.current = { pinch: Math.hypot(dx, dy), angle: Math.atan2(dy, dx), scale: latest.current.scale, rotation: latest.current.rotation };
      cb.current.onSelect?.(latest.current.id);
      cb.current.onDragStart?.(latest.current.id);
    },
    onPanResponderMove: (e, g) => {
      const { w: W, h: H, id } = latest.current;
      const touches = e.nativeEvent.touches ?? [];
      if (touches.length >= 2 && cb.current.onTransform) {
        const dx = touches[0].pageX - touches[1].pageX;
        const dy = touches[0].pageY - touches[1].pageY;
        const dist = Math.hypot(dx, dy);
        const angle = Math.atan2(dy, dx);
        if (gesture.current.pinch > 0 && dist > 0) {
          const scale = clampNum(gesture.current.scale * (dist / gesture.current.pinch), 0.2, 5, 1);
          let delta = (angle - gesture.current.angle) * 180 / Math.PI;
          if (delta > 180) delta -= 360; else if (delta < -180) delta += 360;
          cb.current.onTransform(id, Math.round(scale * 100) / 100, Math.round((gesture.current.rotation + delta) * 10) / 10);
        }
        return;
      }
      cb.current.onMove?.(id, clampNum(origin.current.x + g.dx / Math.max(1, W), -0.2, 1.2, 0.1), clampNum(origin.current.y + g.dy / Math.max(1, H), -0.2, 1.2, 0.1));
    },
  }), [interactive]);

  const animKind = o.kind === "drawing" ? "none" : (o.animation || "none");
  const wave = useSharedValue(0);
  const enter = useSharedValue(animKind === "pop" || animKind === "slide" ? 0 : 1);
  const [chars, setChars] = useState(0);
  useEffect(() => {
    if (animKind === "float" || animKind === "pulse") {
      wave.value = withRepeat(withTiming(1, { duration: animKind === "float" ? 1500 : 900, easing: Easing.inOut(Easing.ease) }), -1, true);
    } else {
      wave.value = 0;
    }
    if (animKind === "pop" || animKind === "slide") {
      enter.value = 0;
      enter.value = withTiming(1, { duration: 320, easing: Easing.out(Easing.back(1.4)) });
    } else { enter.value = 1; }
  }, [animKind, wave, enter]);
  useEffect(() => {
    if (animKind !== "typewriter" || o.kind !== "text") return;
    const total = (o.text || "").length;
    if (!total) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restart the reveal when the text changes
    setChars(0);
    const t = setInterval(() => setChars((c) => (c >= total ? (clearInterval(t), c) : c + 1)), 45);
    return () => clearInterval(t);
  }, [animKind, o.kind, o.text]);
  const portrait = useAnimatedStyle(() => {
    if (animKind === "float") return { transform: [{ translateY: wave.value * 8 }] };
    if (animKind === "pulse") return { transform: [{ scale: 1 + wave.value * 0.08 }] };
    if (animKind === "pop") return { opacity: enter.value, transform: [{ scale: 0.6 + enter.value * 0.4 }] };
    if (animKind === "slide") return { opacity: enter.value, transform: [{ translateX: (1 - enter.value) * -44 }] };
    return {};
  }, [animKind]);

  const start = o.start ?? null;
  const end = o.end ?? null;
  const timed = start != null || end != null;
  if (timed && (time < (start ?? 0) - 0.02 || (end != null && time > end + 0.02))) return null;
  const scale = Math.max(0.2, o.scale || 1);

  if (o.kind === "drawing") {
    const pts = o.points ?? [];
    const sw = Math.max(1, o.strokeWidth ?? 8);
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {pts.map((p, i) => (
          <View key={i} style={{ position: "absolute", left: p.x * w - sw / 2, top: p.y * h - sw / 2, width: sw, height: sw, borderRadius: sw / 2, backgroundColor: o.stroke || LUX.gold, opacity: 0.95 }} />
        ))}
      </View>
    );
  }

  let body: React.ReactNode;
  if (o.kind === "text") {
    body = (
      <View style={[st.ovTextWrap, { backgroundColor: o.bg || "rgba(0,0,0,0.4)" }]}>
        <Text style={{ color: o.color || "#F5F5F5", fontFamily: font, fontWeight: (o.fontWeight as any) || "800", fontStyle: (o.fontStyle as any) || "normal", fontSize: (o.size || 22) * scale, textAlign: "center" }}>
          {animKind === "typewriter" ? (o.text || "").slice(0, chars) : o.text}
        </Text>
      </View>
    );
  } else if (o.kind === "gif") {
    const uri = resolveMediaUri(o.url);
    body = uri ? <Image source={{ uri }} style={{ width: 122 * scale, height: (122 * scale) / (o.aspect || 1), borderRadius: 12 }} contentFit="contain" autoplay /> : null;
  } else {
    body = <Text style={{ fontSize: (o.size || 40) * scale }}>{o.text}</Text>;
  }
  return (
    <View
      {...(interactive ? pan.panHandlers : {})}
      pointerEvents={interactive ? "auto" : "none"}
      testID={interactive ? `glimpse-overlay-${o.id}` : undefined}
      style={[
        { position: "absolute", left: o.x * w, top: o.y * h, transform: [{ rotate: `${o.rotation || 0}deg` }] },
        selected && { borderWidth: 1, borderColor: LUX.gold, borderStyle: "dashed", padding: 2, borderRadius: 8 },
      ]}
    >
      <Animated.View style={portrait}>{body}</Animated.View>
    </View>
  );
}

export function GlimpseOverlays({ overlays, w, h, time, interactive, selectedId, onSelect, onMove, onTransform, onDragStart }: {
  overlays: GlimpseOverlay[]; w: number; h: number; time: number; interactive?: boolean; selectedId?: string | null;
  onSelect?: (id: string) => void; onMove?: (id: string, x: number, y: number) => void;
  onTransform?: (id: string, scale: number, rotation: number) => void; onDragStart?: (id: string) => void;
}) {
  if (w <= 0 || h <= 0) return null;
  return (
    <View pointerEvents={interactive ? "box-none" : "none"} style={StyleSheet.absoluteFill}>
      {overlays.map((o) => (
        <OverlayItem key={o.id} o={o} w={w} h={h} time={time} interactive={interactive} selected={selectedId === o.id} onSelect={onSelect} onMove={onMove} onTransform={onTransform} onDragStart={onDragStart} />
      ))}
    </View>
  );
}

type RenderProps = {
  uri?: string | null;
  mediaType: "image" | "video" | "text";
  bg?: string;
  edit?: Partial<GlimpseEdit> | null;
  paused?: boolean;
  muted?: boolean;
  onToggleMute?: () => void;
  volume?: number;
  loop?: boolean;
  showControls?: boolean;
  interactive?: boolean;
  selectedOverlayId?: string | null;
  onSelectOverlay?: (id: string | null) => void;
  onMoveOverlay?: (id: string, x: number, y: number) => void;
  onTransformOverlay?: (id: string, scale: number, rotation: number) => void;
  onOverlayDragStart?: (id: string) => void;
  onTime?: (seconds: number) => void;
  onDuration?: (ms: number) => void;
  onSourceDuration?: (seconds: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onAutoplayBlocked?: () => void;
  onEnd?: () => void;
  seekRef?: { current: ((t: number) => void) | null };
  toggleRef?: { current: (() => void) | null };
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function GlimpseRender(props: RenderProps) {
  const key = `${resolveMediaUri(props.uri) ?? "none"}|${props.mediaType}`;
  return <GlimpseRenderInner key={key} {...props} />;
}

function GlimpseRenderInner({
  uri, mediaType, bg = "obsidian", edit: rawEdit, paused, muted, onToggleMute, volume = 1, loop = false,
  showControls, interactive, selectedOverlayId, onSelectOverlay, onMoveOverlay, onTransformOverlay, onOverlayDragStart,
  onTime, onDuration, onSourceDuration, onPlayingChange, onAutoplayBlocked, onEnd, seekRef, toggleRef, testID, style,
}: RenderProps) {
  const edit = useMemo(() => normalizeGlimpseEdit(rawEdit), [rawEdit]);
  const resolved = resolveMediaUri(uri);
  const isVideo = mediaType === "video" && !!resolved;
  const [layout, setLayout] = useState({ w: 0, h: 0 });
  const [time, setTime] = useState(0);
  const [naturalDur, setNaturalDur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [localMuted, setLocalMuted] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [errorSrc, setErrorSrc] = useState<string | null>(null);
  const loadFailed = !!resolved && failedSrc === resolved;
  const videoError = !!resolved && errorSrc === resolved;
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  const effectivePaused = Boolean(paused) || !appActive;
  const speed = Math.max(0.25, Math.min(4, edit.video.speed || 1));

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setAppActive(s === "active"));
    return () => sub.remove();
  }, []);
  const player = useVideoPlayer(isVideo ? resolved : null, (p) => { p.loop = false; p.muted = true; });

  const clipsKey = JSON.stringify(edit.video.clips);
  const clips = useMemo<GlimpseClip[]>(() => {
    const raw = edit.video.clips;
    const list: GlimpseClip[] = [];
    for (const c of raw) {
      const start = naturalDur > 0 ? Math.max(0, Math.min(c.start, naturalDur)) : Math.max(0, c.start);
      const end = naturalDur > 0 ? Math.max(0, Math.min(c.end, naturalDur)) : Math.max(0, c.end);
      if (end > start + 0.02) list.push({ ...c, start, end });
    }
    if (list.length) return list;
    return naturalDur > 0 ? [{ id: "full", start: 0, end: naturalDur }] : [];
  }, [clipsKey, naturalDur]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalDur = useMemo(() => clips.reduce((sum, c) => sum + (c.end - c.start), 0) / speed, [clips, speed]);

  const clipsRef = useRef(clips);
  const speedRef = useRef(speed);
  const totalRef = useRef(totalDur);
  const loopRef = useRef(loop);
  const pausedRef = useRef(effectivePaused);
  const clipIdxRef = useRef(0);
  const endedRef = useRef(false);
  const timeRef = useRef(0);
  const onTimeRef = useRef(onTime);
  const onDurationRef = useRef(onDuration);
  const onSourceDurationRef = useRef(onSourceDuration);
  const onEndRef = useRef(onEnd);
  const onPlayingRef = useRef(onPlayingChange);
  const onBlockedRef = useRef(onAutoplayBlocked);
  useEffect(() => {
    onBlockedRef.current = onAutoplayBlocked;
    clipsRef.current = clips;
    speedRef.current = speed;
    totalRef.current = totalDur;
    loopRef.current = loop;
    pausedRef.current = effectivePaused;
    onTimeRef.current = onTime;
    onDurationRef.current = onDuration;
    onSourceDurationRef.current = onSourceDuration;
    onEndRef.current = onEnd;
    onPlayingRef.current = onPlayingChange;
    onBlockedRef.current = onAutoplayBlocked;
  }, [clips, speed, totalDur, loop, effectivePaused, onTime, onDuration, onSourceDuration, onEnd, onPlayingChange, onAutoplayBlocked]);

  const seekPlayer = useCallback((sec: number) => {
    // expo-video exposes relative seeking with seekBy; currentTime is read-only here.
    try {
      const target = Math.max(0, sec);
      const cur = Number(player.currentTime || 0);
      if (Math.abs(target - cur) > 0.01) player.seekBy(target - cur);
    } catch {}
  }, [player]);

  // Track the source duration. Some platforms do not emit sourceLoad for local files, so poll too.
  useEffect(() => {
    if (!isVideo) return;
    let found = false;
    const setD = (d: any) => {
      const n = Number(d || 0);
      if (Number.isFinite(n) && n > 0.02) {
        found = true;
        onSourceDurationRef.current?.(n);
        setNaturalDur((prev) => (Math.abs(prev - n) < 0.01 ? prev : n));
      }
    };
    try { setD(player.duration); } catch {}
    let sub: any = null;
    try { sub = player.addListener("sourceLoad", (e: any) => setD(e?.duration ?? player.duration)); } catch {}
    const startedAt = Date.now();
    const iv = setInterval(() => {
      if (found || Date.now() - startedAt > 15000) { clearInterval(iv); return; }
      try { setD(player.duration); } catch {}
    }, 350);
    return () => { try { sub?.remove?.(); } catch {} clearInterval(iv); };
  }, [player, isVideo]);

  // Report timeline length in ms.
  useEffect(() => {
    if (isVideo && totalDur > 0) onDurationRef.current?.(totalDur * 1000);
  }, [totalDur, isVideo]);

  // Audio, speed and play/pause state stay in one place, so original audio never duplicates.
  // eslint-disable-next-line react-hooks/immutability -- expo-video exposes volume, mute and speed as mutable player properties
  useEffect(() => {
    if (!isVideo) return;
    const v = clamp01(volume);
    try {
      // eslint-disable-next-line react-hooks/immutability -- expo-video exposes volume as a mutable player property
      player.volume = v;
      player.muted = Boolean(muted) || localMuted || v <= 0;
      player.playbackRate = speed;
    } catch {}
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the timeline tick in sync with expo-video playback
      if (effectivePaused) { player.pause(); setPlaying(false); onPlayingRef.current?.(false); }
      else {
        const blocked = () => {
          try { player.muted = true; player.play(); } catch {}
          onBlockedRef.current?.();
        };
        try {
          const result: any = player.play();
          if (result && typeof result.catch === "function") {
            result.catch((err: any) => { if (/notallowed|not allowed|gesture/i.test(`${err?.name ?? ""} ${err?.message ?? ""}`)) blocked(); });
          }
          // Web expo-video hides HTMLVideoElement.play()'s promise; guard it so a blocked autoplay asks for one tap.
          const mounted = (player as any).mountedVideos ?? (player as any)._mountedVideos;
          if (mounted && typeof mounted.forEach === "function") {
            mounted.forEach((video: any) => {
              if (!video) return;
              const pr = video.play?.();
              if (pr && typeof pr.catch === "function") {
                pr.catch((err: any) => { if (/notallowed|not allowed|gesture/i.test(`${err?.name ?? ""} ${err?.message ?? ""}`)) blocked(); });
              }
              setTimeout(() => { if (video.paused && !pausedRef.current && video.muted === false) blocked(); }, 90);
            });
          }
        } catch (err: any) {
          if (/notallowed|not allowed|gesture/i.test(`${err?.name ?? ""} ${err?.message ?? ""}`)) blocked();
        }
        setPlaying(true); onPlayingRef.current?.(true);
      }
    } catch {}
  }, [player, isVideo, volume, muted, localMuted, speed, effectivePaused]);

  useEffect(() => {
    if (!isVideo) return;
    let sub: any = null;
    let errSub: any = null;
    try {
      sub = player.addListener("playingChange", (e: any) => {
        const pl = Boolean(e?.isPlaying ?? (player as any).playing);
        if (!pl) {
          // At a natural clip end, let the timeline tick advance or loop instead of stopping it.
          const list = clipsRef.current;
          const idx = Math.max(0, Math.min(clipIdxRef.current, list.length - 1));
          const clip = list[idx];
          let cur = 0;
          try { cur = Number(player.currentTime || 0); } catch {}
          const canContinue = !!clip && cur >= clip.end - 0.25 && (loopRef.current || idx < list.length - 1);
          if (canContinue) return;
        }
        setPlaying(pl);
        onPlayingRef.current?.(pl);
      });
      errSub = player.addListener("statusChange", (e: any) => {
        if (e?.status === "error" || (player as any).status === "error") setErrorSrc(resolved);
      });
    } catch {}
    return () => { try { sub?.remove?.(); } catch {} try { errSub?.remove?.(); } catch {} };
  }, [player, isVideo, resolved]);

  // Seek to the first clip once the video is ready, and keep playback inside the ordered clip list.
  useEffect(() => {
    if (!isVideo || !clips.length) return;
    if (clipIdxRef.current >= clips.length) clipIdxRef.current = 0;
    const clip = clips[clipIdxRef.current];
    let cur = 0;
    try { cur = Number(player.currentTime || 0); } catch {}
    if (cur < clip.start - 0.25 || cur > clip.end + 0.25) { seekPlayer(clip.start); }
    if (!pausedRef.current) { try { player.play(); } catch {} }
  }, [isVideo, clips, player, seekPlayer]);

  const seekToOutput = useCallback((out: number) => {
    if (!isVideo) return;
    const list = clipsRef.current;
    if (!list.length) return;
    const sp = speedRef.current;
    const target = Math.max(0, Math.min(totalRef.current || 0, Number(out) || 0));
    let acc = 0;
    let idx = 0;
    let local = 0;
    for (let i = 0; i < list.length; i++) {
      const d = (list[i].end - list[i].start) / sp;
      if (target <= acc + d + 1e-6 || i === list.length - 1) { idx = i; local = Math.max(0, Math.min(list[i].end - list[i].start, (target - acc) * sp)); break; }
      acc += d;
    }
    clipIdxRef.current = idx;
    endedRef.current = false;
    seekPlayer(list[idx].start + local);
    timeRef.current = target;
    setTime(target);
    onTimeRef.current?.(target);
    if (!pausedRef.current) { try { player.play(); } catch {} }
  }, [isVideo, player, seekPlayer]);

  useEffect(() => {
    if (!seekRef) return;
    seekRef.current = seekToOutput;
    return () => { if (seekRef.current === seekToOutput) seekRef.current = null; };
  }, [seekRef, seekToOutput]);

  const togglePlay = useCallback(() => {
    if (!isVideo) return;
    try {
      if ((player as any).playing) { player.pause(); setPlaying(false); onPlayingRef.current?.(false); return; }
      endedRef.current = false;
      const list = clipsRef.current;
      if (list.length) {
        const idx = Math.min(clipIdxRef.current, list.length - 1);
        const clip = list[idx];
        let cur = 0;
        try { cur = Number(player.currentTime || 0); } catch {}
        if (cur < clip.start - 0.1 || cur >= clip.end - 0.05) seekPlayer(clip.start);
      }
      player.play();
      setPlaying(true);
      onPlayingRef.current?.(true);
    } catch {}
  }, [isVideo, player, seekPlayer]);

  useEffect(() => {
    if (!toggleRef) return;
    toggleRef.current = togglePlay;
    return () => { if (toggleRef.current === togglePlay) toggleRef.current = null; };
  }, [toggleRef, togglePlay]);

  // Timeline tick: advance between ordered clips, loop, obey speed and report the output clock for synced overlays.
  // Stops completely while paused to save battery.
  useEffect(() => {
    if (!isVideo || effectivePaused || !playing) return;
    const iv = setInterval(() => {
      if (pausedRef.current) return;
      const list = clipsRef.current;
      if (!list.length) return;
      let idx = Math.max(0, Math.min(clipIdxRef.current, list.length - 1));
      let clip = list[idx];
      let cur = 0;
      let isPlaying = false;
      try { cur = Number(player.currentTime || 0); isPlaying = Boolean((player as any).playing); } catch {}
      // External seeks or early loads can land outside the active clip.
      if (cur < clip.start - 0.35 || cur > clip.end + 0.35) {
        const found = list.findIndex((c) => cur >= c.start - 0.35 && cur <= c.end + 0.35);
        if (found >= 0) { idx = found; clip = list[found]; clipIdxRef.current = found; }
        else { seekPlayer(clip.start); cur = clip.start; }
      }
      const atEnd = cur >= clip.end - 0.05 || (!isPlaying && cur >= clip.end - 0.15);
      if (atEnd) {
        const nextIdx = idx + 1;
        if (nextIdx < list.length) {
          clipIdxRef.current = nextIdx;
          seekPlayer(list[nextIdx].start);
          try { player.play(); } catch {}
        } else if (loopRef.current) {
          clipIdxRef.current = 0;
          seekPlayer(list[0].start);
          try { player.play(); } catch {}
        } else if (!endedRef.current) {
          endedRef.current = true;
          try { player.pause(); } catch {}
          setPlaying(false);
          onPlayingRef.current?.(false);
          onEndRef.current?.();
        }
        return;
      }
      const sp = speedRef.current;
      const before = list.slice(0, idx).reduce((sum, c) => sum + (c.end - c.start), 0) / sp;
      const localOut = Math.max(0, Math.min((clip.end - clip.start) / sp, (cur - clip.start) / sp));
      const out = before + localOut;
      if (Math.abs(out - timeRef.current) > 0.02) {
        timeRef.current = out;
        setTime(out);
        onTimeRef.current?.(out);
      }
    }, 100);
    return () => clearInterval(iv);
  }, [isVideo, player, seekPlayer, effectivePaused, playing]);

  const t = edit.transform;
  const adj = edit.adjustments;
  const cssFilter = adjustmentsToFilter(adj);
  // Crop aspect: show a centered frame with the chosen ratio, clipped inside the 9:16 canvas.
  const ratioFor: Record<string, number> = { "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5, "16:9": 16 / 9 };
  const cropRatio = ratioFor[t.cropAspect];
  let frameW = layout.w;
  let frameH = layout.h;
  const hasCrop = !!cropRatio && layout.w > 0 && layout.h > 0;
  if (hasCrop && cropRatio) {
    if (cropRatio > layout.w / layout.h) frameH = layout.w / cropRatio;
    else frameW = layout.h * cropRatio;
  }
  const frameStyle: any = hasCrop
    ? { position: "absolute", left: (layout.w - frameW) / 2, top: (layout.h - frameH) / 2, width: frameW, height: frameH, overflow: "hidden", borderRadius: 4 }
    : StyleSheet.absoluteFill;
  const mediaStyle: any = {
    transform: [
      { translateX: t.x * frameW }, { translateY: t.y * frameH }, { rotate: `${t.rotation}deg` },
      { scale: t.scale }, { scaleX: t.flipH ? -1 : 1 }, { scaleY: t.flipV ? -1 : 1 },
    ],
    filter: cssFilter,
  };
  const warm = adj.warmth;
  const effectiveMute = Boolean(muted) || localMuted;

  return (
    <View testID={testID} style={[st.root, style]} onLayout={(e) => { const { width, height } = e.nativeEvent.layout; if (width > 0 && height > 0) setLayout({ w: width, h: height }); }}>
      {mediaType === "text" || !resolved ? (
        <LinearGradient colors={GLIMPSE_BGS[bg] ?? GLIMPSE_BGS.obsidian} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      ) : (
        <View testID="glimpse-crop-frame" pointerEvents="none" style={frameStyle}>
          {mediaType === "image" ? (
            <>
              <Image testID="glimpse-render-image" source={{ uri: resolved }} style={[StyleSheet.absoluteFill, mediaStyle]} contentFit="cover" transition={0} onError={() => setFailedSrc(resolved)} />
              {warm > 0.01 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(255,140,50,${Math.min(0.35, warm * 0.35)})` }]} />}
              {warm < -0.01 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(70,140,255,${Math.min(0.35, -warm * 0.35)})` }]} />}
            </>
          ) : (
            <>
              <VideoView testID="glimpse-render-video" player={player} style={[StyleSheet.absoluteFill, mediaStyle]} nativeControls={false} allowsPictureInPicture={false} contentFit="cover" />
              {warm > 0.01 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(255,140,50,${Math.min(0.35, warm * 0.35)})` }]} />}
              {warm < -0.01 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(70,140,255,${Math.min(0.35, -warm * 0.35)})` }]} />}
            </>
          )}
        </View>
      )}
      {edit.filter && edit.filter !== "none" && <FilterOverlay id={edit.filter} />}
      <EffectLayers effects={edit.effects} />
      {mediaType === "image" && resolved && loadFailed && (
        <View testID="glimpse-render-error" style={st.error} pointerEvents="none">
          <Icon name="image-outline" size={28} color={LUX.gold} />
          <Text style={st.errorText}>Preview unavailable. Pick the photo again.</Text>
        </View>
      )}
      {isVideo && videoError && (
        <View testID="glimpse-render-video-error" style={st.error} pointerEvents="none">
          <Icon name="videocam-outline" size={28} color={LUX.gold} />
          <Text style={st.errorText}>This video format can&apos;t play here. Try an MP4 or MOV file.</Text>
        </View>
      )}
      {isVideo && edit.video.transition !== "none" && clips.length > 1 && (() => {
        let acc = 0;
        let phase = 1;
        for (const c of clips) {
          const d = (c.end - c.start) / speed;
          if (time >= acc && time <= acc + 0.4) { phase = Math.min(1, Math.max(0, (time - acc) / 0.4)); break; }
          acc += d;
        }
        if (phase >= 1) return null;
        const o = 1 - phase;
        const tr = edit.video.transition;
        if (tr === "fade") return <View pointerEvents="none" testID={`glimpse-transition-${tr}`} style={[StyleSheet.absoluteFill, { backgroundColor: "#000", opacity: o }]} />;
        if (tr === "flash") return <View pointerEvents="none" testID={`glimpse-transition-${tr}`} style={[StyleSheet.absoluteFill, { backgroundColor: "#FFF", opacity: o * 0.85 }]} />;
        if (tr === "zoom") return <View pointerEvents="none" testID={`glimpse-transition-${tr}`} style={[st.transitionRing, { opacity: o }]} />;
        if (tr === "slide") return <LinearGradient pointerEvents="none" testID={`glimpse-transition-${tr}`} colors={[`rgba(212,175,55,${o * 0.6})`, "transparent"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />;
        return <View pointerEvents="none" testID={`glimpse-transition-${tr}`} style={[StyleSheet.absoluteFill, { backgroundColor: `rgba(0,0,0,${o * 0.45})` }]}>{[0, 1, 2, 3, 4].map((i) => <View key={i} style={{ position: "absolute", left: 0, right: 0, top: `${12 + i * 18}%`, height: 4, backgroundColor: `rgba(255,255,255,${o * 0.35})` }} />)}</View>;
      })()}
      <GlimpseOverlays overlays={edit.overlays} w={layout.w} h={layout.h} time={time} interactive={interactive} selectedId={selectedOverlayId} onSelect={(id) => onSelectOverlay?.(id)} onMove={onMoveOverlay} onTransform={onTransformOverlay} onDragStart={onOverlayDragStart} />
      {showControls && isVideo && (
        <View testID="glimpse-video-controls" style={st.controls}>
          <Pressable testID="glimpse-video-play" accessibilityLabel={playing ? "Pause video" : "Play video"} onPress={togglePlay} style={st.ctrlBtn}>
            <Icon name={playing ? "pause" : "play"} size={17} color={LUX.obsidian} />
          </Pressable>
          <Text testID="glimpse-video-time" style={st.time}>{fmtDuration(time)} / {fmtDuration(totalDur)}</Text>
          <Slider
            testID="glimpse-video-timeline"
            style={st.slider}
            minimumValue={0}
            maximumValue={Math.max(0.1, totalDur)}
            value={Math.min(time, Math.max(0.1, totalDur))}
            minimumTrackTintColor={LUX.gold}
            maximumTrackTintColor="rgba(245,245,245,0.3)"
            thumbTintColor={LUX.gold}
            onSlidingComplete={(v) => seekToOutput(v)}
          />
          <Pressable
            testID="glimpse-video-mute"
            accessibilityLabel={effectiveMute ? "Unmute video" : "Mute video"}
            onPress={() => { if (onToggleMute) onToggleMute(); else setLocalMuted((m) => !m); }}
            style={st.ctrlBtnGhost}
          >
            <Icon name={effectiveMute ? "volume-mute" : "volume-high"} size={16} color={LUX.pearl} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  root: { width: "100%", height: "100%", overflow: "hidden", backgroundColor: "#0A0A0A" },
  error: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg, backgroundColor: "rgba(10,10,10,0.82)" },
  errorText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13, textAlign: "center" },
  ovTextWrap: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4, maxWidth: 260 },
  controls: { position: "absolute", left: spacing.sm, right: spacing.sm, bottom: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 40, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: 20, backgroundColor: "rgba(10,10,10,0.72)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.35)" },
  ctrlBtn: { width: 30, height: 30, borderRadius: 15, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  ctrlBtnGhost: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(245,245,245,0.1)" },
  time: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 10, minWidth: 62 },
  slider: { flex: 1, height: 30 },
  transitionRing: { ...StyleSheet.absoluteFill, borderWidth: 10, borderColor: "rgba(212,175,55,0.55)", borderRadius: 12 },
});
