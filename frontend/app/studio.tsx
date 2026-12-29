/* eslint-disable react-hooks/refs */
import Slider from "@react-native-community/slider";
import { useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, KeyboardAvoidingView, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, transcribe } from "@/src/api";
import { useAuth } from "@/src/auth";
import { GifPicker } from "@/src/components/GifPicker";
import { FILTERS, FilterOverlay, FilterPicker } from "@/src/components/filters";
import {
  fmtDuration, GLIMPSE_CROPS, GLIMPSE_EFFECTS, GLIMPSE_OVERLAY_ANIMATIONS, GLIMPSE_TRANSITIONS,
  GlimpseRender, newGlimpseEdit, normalizeGlimpseEdit, type GlimpseEdit, type GlimpseOverlay,
} from "@/src/components/GlimpseRender";
import { MusicEditor, type MusicSelection } from "@/src/components/MusicEditor";
import { useSelectionPlayer } from "@/src/components/MusicPlayback";
import { SongLibrary, type LibrarySong } from "@/src/components/SongLibrary";
import { VoiceBubble, VoiceRecorder, type Recording } from "@/src/components/VoiceNote";
import { Icon, toast } from "@/src/components/ui";
import { playSound, stopSounds } from "@/src/giftSound";
import { GLIMPSE_BGS } from "@/src/glimpses";
import { LUX } from "@/src/liveUI";
import { uploadLoopzAsset } from "@/src/loopz";
import { contrastInk, font, makeStyles, radius, readableAccent, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";

type Format = "post" | "glimpse" | "loopz";
type StudioClip = {
  id: string; uri: string; type: "image" | "video"; fileName?: string | null; mimeType?: string | null;
  durationMs?: number; start?: number; end?: number; speed?: number; reverse?: boolean;
};
type CaptionLine = { t: number; text: string };
type Snapshot = { edit: GlimpseEdit; clips: StudioClip[] };
type Targets = { post: boolean; glimpse: boolean; loopz: boolean };
type TargetKey = keyof Targets;
type Audience = "all" | "followers" | "close" | "private";
type ToolId = "text" | "stickers" | "music" | "voice" | "sfx" | "mixer" | "captions" | "draw" | "filters" | "effects" | "edit" | "layout" | "vibe" | "publish";
type SfxCue = { id: string; key: string; title: string; at: number };

const REC_RED = "#E5484D";
const REC_INK = contrastInk(REC_RED);
const CAMERA_INK = "#FFFFFF";
const CAMERA_MUTED = "rgba(255,255,255,0.86)";

const FORMATS: { id: Format; label: string; icon: any }[] = [
  { id: "post", label: "Post", icon: "image-outline" },
  { id: "glimpse", label: "Glimpse", icon: "aperture-outline" },
  { id: "loopz", label: "Loopz", icon: "film-outline" },
];
const AUDIENCES = [
  { id: "all", label: "Public" }, { id: "followers", label: "Followers" }, { id: "close", label: "Close friends" }, { id: "private", label: "Private" },
] as const;
const TARGET_LABEL: Record<TargetKey, string> = { post: "Posts", glimpse: "Glimpses", loopz: "LOOPZ" };
const TARGET_AUDIENCES: Record<TargetKey, Audience[]> = { post: ["all"], glimpse: ["all", "close"], loopz: ["all", "followers", "close", "private"] };
const AUDIENCE_LABEL: Record<Audience, string> = { all: "Public", followers: "Followers", close: "Close friends", private: "Private" };
const targetSupportsAudience = (target: TargetKey, audience: Audience) => TARGET_AUDIENCES[target].includes(audience);
const LIGHTING = [
  { id: "none", label: "Off" }, { id: "golden_hour", label: "Golden" }, { id: "soft_ring", label: "Soft ring" },
  { id: "neon", label: "Neon" }, { id: "candle", label: "Candle" }, { id: "studio", label: "Studio" },
] as const;
const LIGHTING_ADJ: Record<string, Partial<GlimpseEdit["adjustments"]>> = {
  none: { brightness: 0, warmth: 0, exposure: 0 },
  golden_hour: { warmth: 0.35, brightness: 0.12, exposure: 0.1 },
  soft_ring: { brightness: 0.2, sharpness: 0.1, saturation: 0.08 },
  neon: { saturation: 0.35, contrast: 0.2 },
  candle: { warmth: 0.25, brightness: -0.08 },
  studio: { brightness: 0.18, contrast: 0.12, exposure: 0.12 },
};
const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4];
const RECORD_LIMITS = [{ sec: 15, label: "15s" }, { sec: 30, label: "30s" }, { sec: 60, label: "60s" }, { sec: 180, label: "3m" }];
const COUNTDOWNS = [0, 3, 10];
const TEXT_COLORS = ["#F5F5F5", "#D4AF37", "#FFD700", "#FF6B6B", "#60A5FA", "#4ADE80", "#F472B6", "#111111"];
const TEXT_BGS = ["transparent", "rgba(0,0,0,0.46)", "rgba(212,175,55,0.82)", "rgba(255,255,255,0.86)", "rgba(20,16,32,0.78)"];
const EMOJIS = ["😀", "😍", "🔥", "✨", "💎", "👑", "💖", "😎", "🥳", "😂", "🙌", "💯", "🎉", "🌙", "⭐", "🦋", "🌹", "🍾", "👀", "🤩", "💫", "🎶", "📸"];
const STICKERS = ["💎", "👑", "✨", "🔥", "💖", "🎉", "⭐", "🌙", "🦋", "🌹", "🍾", "🏆", "🌈", "⚡", "💫"];
const DRAW_COLORS = ["#D4AF37", "#F5F5F5", "#FF5A5F", "#4DA3FF", "#4ADE80", "#FF8AD8", "#111111"];
const ANIM_LABELS: Record<string, string> = { none: "Static", pop: "Pop", float: "Float", pulse: "Pulse", slide: "Slide", typewriter: "Typewriter" };
const VIBE_LOOKS: { id: string; label: string; filter: string; effects: string[]; adjustments: Partial<GlimpseEdit["adjustments"]> }[] = [
  { id: "gold", label: "Gold Hour", filter: "golden", effects: ["glow"], adjustments: { warmth: 0.28, brightness: 0.1, contrast: 0.06 } },
  { id: "cinema", label: "Cinema", filter: "vhs", effects: ["vignette", "grain"], adjustments: { contrast: 0.22, saturation: -0.1 } },
  { id: "neon", label: "Neon", filter: "neon", effects: ["lightleak"], adjustments: { saturation: 0.32, contrast: 0.16 } },
  { id: "dream", label: "Dream", filter: "dream", effects: ["bokeh", "glow"], adjustments: { brightness: 0.12, saturation: 0.1, sharpness: -0.1 } },
  { id: "noir", label: "Noir", filter: "none", effects: ["vignette", "grain"], adjustments: { saturation: -0.85, contrast: 0.38 } },
  { id: "aurora", label: "Aurora", filter: "aurora", effects: ["flicker"], adjustments: { saturation: 0.22, brightness: 0.06 } },
  { id: "holo", label: "Holo Prism", filter: "prism", effects: ["glow", "lightleak"], adjustments: { saturation: 0.2, brightness: 0.08 } },
];
const SFX: { key: string; title: string }[] = [
  { key: "airhorn", title: "Airhorn" }, { key: "applause", title: "Applause" }, { key: "drumroll", title: "Drum roll" },
  { key: "rimshot", title: "Rimshot" }, { key: "bell", title: "Bell" }, { key: "laser", title: "Laser" },
  { key: "boing", title: "Boing" }, { key: "siren", title: "Siren" },
];
const TOOL_META: Record<Exclude<ToolId, "publish">, { icon: any; label: string }> = {
  text: { icon: "text-outline", label: "Text" },
  filters: { icon: "color-filter-outline", label: "Filters" },
  music: { icon: "musical-notes-outline", label: "Music" },
  stickers: { icon: "happy-outline", label: "Stickers" },
  captions: { icon: "chatbox-ellipses-outline", label: "Captions" },
  edit: { icon: "cut-outline", label: "Trim & speed" },
  voice: { icon: "mic-outline", label: "Voice" },
  sfx: { icon: "volume-high-outline", label: "SFX" },
  draw: { icon: "brush-outline", label: "Draw" },
  effects: { icon: "sparkles-outline", label: "Effects" },
  layout: { icon: "crop-outline", label: "Layout" },
  mixer: { icon: "options-outline", label: "Mixer" },
  vibe: { icon: "diamond-outline", label: "VlBΞ tools" },
};
const TOOL_TITLES: Record<ToolId, string> = {
  text: "Text & animated typography", stickers: "Stickers, GIFs & emojis", music: "Music & audio library", voice: "Voiceover",
  sfx: "Sound effects", mixer: "Audio mixer", captions: "Captions, mentions & hashtags", draw: "Draw on video",
  filters: "Filters, Glow & adjustments", effects: "Vibe FX & Teleport", edit: "Trim, split & speed",
  layout: "Crop, resize & layout", vibe: "VlBΞ studio tools", publish: "Publish & share",
};

const nowId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const one = (v: any) => (Array.isArray(v) ? String(v[0] ?? "") : v ? String(v) : "");
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
const round2 = (n: number) => Math.round(n * 100) / 100;
const mimeFor = (asset: { uri: string; type: "video" | "image"; fileName?: string | null; mimeType?: string | null }) => {
  if (asset.mimeType) return asset.mimeType;
  const n = (asset.fileName || asset.uri || "").split("?")[0].toLowerCase();
  if (asset.type === "video") return n.endsWith(".mov") ? "video/quicktime" : "video/mp4";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".gif")) return "image/gif";
  if (n.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
};
const nameFor = (asset: { uri: string; type: "video" | "image"; fileName?: string | null }) => {
  if (asset.fileName) return asset.fileName;
  const tail = (asset.uri || "").split("?")[0].split("/").pop() || "";
  if (/\.[a-z0-9]{2,5}$/i.test(tail)) return tail;
  return asset.type === "video" ? "studio-video.mp4" : "studio-photo.jpg";
};
const makeClip = (uri: string, type: "video" | "image", extra: Partial<StudioClip> = {}): StudioClip => ({
  id: extra.id || nowId("clip"), uri, type,
  fileName: nameFor({ uri, type, fileName: extra.fileName }), mimeType: mimeFor({ uri, type, fileName: extra.fileName }), ...extra,
});
const durableUri = (uri?: string | null) => !!uri && /^(file|content|ph|assets-library):/i.test(uri);
const restorableUri = (uri?: string | null) => durableUri(uri) || /^data:/i.test(String(uri || ""));
// Keep web picks recordable in drafts after a reload; native file URIs are already durable.
const toDraftUri = async (uri: string): Promise<string> => {
  if (Platform.OS !== "web" || !uri.startsWith("blob:")) return uri;
  try {
    const blob = await (await fetch(uri)).blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || uri));
      reader.onerror = () => reject(new Error("Couldn't read file"));
      reader.readAsDataURL(blob);
    });
  } catch { return uri; }
};

function useAppActive() {
  const [active, setActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => sub.remove();
  }, []);
  return active;
}

function useStudioTheme() {
  const st = useStyles();
  const { colors, scheme } = useTheme();
  return {
    st, colors, th: colors, INK: colors.onSurface, MUTED: colors.muted, GOLD: colors.accent4, GOLD_INK: readableAccent(colors.accent4, scheme), GOLD_SOFT: colors.border,
    EDGE: colors.border, OBSIDIAN: colors.surface,
    LUX: { obsidian: contrastInk(colors.accent4), gold: colors.accent4, muted: colors.muted, pearl: colors.onSurface },
  };
}

function ActionChip({ label, active, onPress, testID, icon }: { label: string; active?: boolean; onPress: () => void; testID?: string; icon?: any }) {
  const { st, INK, LUX } = useStudioTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!active }} onPress={onPress}
      style={({ pressed }) => [st.chip, active && st.chipOn, pressed && { opacity: 0.7 }]}>
      {!!icon && <Icon name={icon} size={13} color={active ? LUX.obsidian : INK} />}
      <Text style={[st.chipText, active && { color: LUX.obsidian }]}>{label}</Text>
    </Pressable>
  );
}

function ToggleRow({ label, hint, value, onChange, testID }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const { st, colors } = useStudioTheme();
  return (
    <Pressable testID={testID} accessibilityRole="switch" accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={st.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={st.toggleLabel}>{label}</Text>
        {!!hint && <Text style={st.toggleHint}>{hint}</Text>}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent4, false: colors.borderStrong }} thumbColor={colors.surface} />
    </Pressable>
  );
}

function SliderRow({ label, value, min = 0, max = 1, step = 0.05, onChange, format }: {
  label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string;
}) {
  const { st, colors } = useStudioTheme();
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={st.fieldLabel}>{label}</Text>
        <Text style={st.fieldValue}>{format ? format(value) : `${Math.round(value * 100)}%`}</Text>
      </View>
      <Slider minimumValue={min} maximumValue={max} step={step} value={value} onSlidingComplete={onChange}
        minimumTrackTintColor={colors.accent4} maximumTrackTintColor={colors.borderStrong} thumbTintColor={colors.accent4} style={{ height: 32 }} />
    </View>
  );
}

function Field({ label, value, onChangeText, placeholder, multiline, testID }: {
  label?: string; value: string; onChangeText: (t: string) => void; placeholder?: string; multiline?: boolean; testID?: string;
}) {
  const { st, colors } = useStudioTheme();
  return (
    <View style={{ gap: 4, flex: 1 }}>
      {!!label && <Text style={st.fieldLabel}>{label}</Text>}
      <TextInput testID={testID} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.muted} multiline={multiline}
        style={[st.input, multiline && { minHeight: 76, textAlignVertical: "top", paddingTop: 10 }]} />
    </View>
  );
}

function formatAspect(format: Format, crop: string): number {
  if (crop === "16:9") return 16 / 9;
  if (crop === "1:1") return 1;
  if (crop === "4:5") return 4 / 5;
  if (crop === "9:16") return 9 / 16;
  return format === "post" ? 1 : 9 / 16;
}

export default function CreativeStudio() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { st, colors, th, INK, MUTED, GOLD, GOLD_INK, LUX } = useStudioTheme();
  const params = useLocalSearchParams<{ format?: string }>();
  const { width: winW, height: winH } = useWindowDimensions();
  const appActive = useAppActive();
  const initFormat: Format = (["post", "glimpse", "loopz"] as const).includes(one(params.format) as Format) ? (one(params.format) as Format) : "loopz";
  const draftKey = `vlbe_studio_draft_v1_${user?.user_id ?? "anon"}`;
  const presetKey = `vlbe_studio_presets_v1_${user?.user_id ?? "anon"}`;

  const [format, setFormatState] = useState<Format>(initFormat);
  const [stage, setStage] = useState<"camera" | "edit">("camera");
  const [clips, setClipsState] = useState<StudioClip[]>([]);
  const clipsRef = useRef(clips);
  const [activeIdx, setActiveIdx] = useState(0);
  const activeClip = clips.length ? clips[Math.min(activeIdx, clips.length - 1)] : null;

  const [edit, setEditState] = useState<GlimpseEdit>(() => newGlimpseEdit());
  const editRef = useRef(edit);
  const [undoStack, setUndoStack] = useState<Snapshot[]>([]);
  const [redoStack, setRedoStack] = useState<Snapshot[]>([]);
  const applyEdit = (next: GlimpseEdit) => { editRef.current = next; setEditState(next); };
  const applyClips = (next: StudioClip[]) => { clipsRef.current = next; setClipsState(next); };
  const pushHistory = () => {
    setUndoStack((u) => [...u.slice(-24), { edit: editRef.current, clips: clipsRef.current.map((c) => ({ ...c })) }]);
    setRedoStack([]);
  };
  const commitEdit = (fn: (e: GlimpseEdit) => GlimpseEdit) => { pushHistory(); applyEdit(fn(editRef.current)); };
  const liveEdit = (fn: (e: GlimpseEdit) => GlimpseEdit) => { applyEdit(fn(editRef.current)); };
  const commitClips = (fn: (list: StudioClip[]) => StudioClip[]) => {
    pushHistory();
    const next = fn(clipsRef.current);
    applyClips(next);
    setActiveIdx((i) => Math.min(i, Math.max(0, next.length - 1)));
  };
  const undo = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r.slice(-24), { edit: editRef.current, clips: clipsRef.current.map((c) => ({ ...c })) }]);
    applyEdit(prev.edit); applyClips(prev.clips);
    setActiveIdx((i) => Math.min(i, Math.max(0, prev.clips.length - 1)));
    setVideoTime(0);
  };
  const redo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-24), { edit: editRef.current, clips: clipsRef.current.map((c) => ({ ...c })) }]);
    applyEdit(next.edit); applyClips(next.clips);
    setActiveIdx((i) => Math.min(i, Math.max(0, next.clips.length - 1)));
  };

  // ---- camera state ----
  const camRef = useRef<CameraView>(null);
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [micPerm, requestMicPerm] = useMicrophonePermissions();
  const [camReady, setCamReady] = useState(false);
  const [camError, setCamError] = useState("");
  const [facing, setFacing] = useState<"front" | "back">("front");
  const [torch, setTorch] = useState(false);
  const [flash, setFlash] = useState<"off" | "on" | "auto">("off");
  const [mirror, setMirror] = useState(true);
  const [zoom, setZoom] = useState(0);
  const [exposure, setExposure] = useState(0);
  const [lighting, setLighting] = useState("none");
  const [focusPoint, setFocusPoint] = useState<{ x: number; y: number; key: number } | null>(null);
  const [captureMode, setCaptureMode] = useState<"photo" | "video">("video");
  const [recordLimit, setRecordLimit] = useState(30);
  const [countdown, setCountdown] = useState(3);
  const [handsFree, setHandsFree] = useState(true);
  const [recSpeed, setRecSpeed] = useState(1);
  const [quality, setQuality] = useState<"720p" | "1080p" | "2160p">(Platform.OS === "web" ? "720p" : "1080p");
  const [camRailOpen, setCamRailOpen] = useState(true);
  const [camControl, setCamControl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [countSec, setCountSec] = useState<number | null>(null);
  const recordingRef = useRef(false);
  const recSecRef = useRef(0);
  const recTimer = useRef<any>(null);
  const stopTimer = useRef<any>(null);
  const beginRef = useRef<() => void>(() => {});
  const heldRef = useRef(false);
  const pressTimer = useRef<any>(null);
  const focusTimer = useRef<any>(null);
  const askedCamRef = useRef(false);

  // ---- editor state ----
  const [tool, setTool] = useState<ToolId | null>(null);
  const [railOpen, setRailOpen] = useState(true);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoDur, setVideoDur] = useState(0);
  const [clipDurs, setClipDurs] = useState<Record<string, number>>({});
  const [previewBox, setPreviewBox] = useState({ w: 0, h: 0 });
  const canvasLayout = useRef({ w: 0, h: 0 });
  const [canvasBox, setCanvasBox] = useState({ w: 0, h: 0 });
  const seekRef = useRef<((t: number) => void) | null>(null);
  const toggleRef = useRef<(() => void) | null>(null);
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]);
  const [drawWidth, setDrawWidth] = useState(8);
  const [drawPoints, setDrawPoints] = useState<{ x: number; y: number }[]>([]);
  const drawRef = useRef({ drawing: false, points: [] as { x: number; y: number }[] });
  const [gifOpen, setGifOpen] = useState(false);

  // ---- overlay / text state ----
  const [textDraft, setTextDraft] = useState("");
  const [textColor, setTextColor] = useState(TEXT_COLORS[0]);
  const [textBg, setTextBg] = useState(TEXT_BGS[1]);
  const [textSize, setTextSize] = useState(24);
  const [textBold, setTextBold] = useState(true);
  const [textItalic, setTextItalic] = useState(false);
  const [textAnim, setTextAnim] = useState("none");

  // ---- captions ----
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  const [captionDraft, setCaptionDraft] = useState("");

  // ---- audio ----
  const [music, setMusic] = useState<MusicSelection | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [musicEditOpen, setMusicEditOpen] = useState(false);
  const [voiceover, setVoiceover] = useState<Recording | null>(null);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [sfxCues, setSfxCues] = useState<SfxCue[]>([]);
  const [voiceVolume, setVoiceVolume] = useState(0.85);
  const [sfxVolume, setSfxVolume] = useState(0.8);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [beatSync, setBeatSync] = useState(false);
  const [noiseReduction, setNoiseReduction] = useState(false);

  // ---- text card / layout / effects ----
  const [bg, setBg] = useState("obsidian");
  const [layout, setLayout] = useState("single");
  const [teleportGreen, setTeleportGreen] = useState(false);
  const [teleportRemove, setTeleportRemove] = useState(false);
  const [remixId, setRemixId] = useState("");
  const [remixTitle, setRemixTitle] = useState("");
  const [remixInput, setRemixInput] = useState("");
  const [togetherId, setTogetherId] = useState("");
  const [collabTitle, setCollabTitle] = useState("");
  const [collabInvited, setCollabInvited] = useState("");
  const [presetName, setPresetName] = useState("");
  const [presets, setPresets] = useState<{ name: string; edit: GlimpseEdit; layout?: string }[]>([]);

  // ---- publish ----
  const [targets, setTargets] = useState<Targets>(() => ({ post: initFormat === "post", glimpse: initFormat === "glimpse", loopz: initFormat === "loopz" }));
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [tagged, setTagged] = useState("");
  const [location, setLocation] = useState("");
  const [audience, setAudience] = useState<Audience>("all");
  const [disclosures, setDisclosures] = useState<string[]>([]);
  const [coverAsset, setCoverAsset] = useState<{ uri: string; fileName?: string | null; mimeType?: string | null } | null>(null);
  const [busy, setBusy] = useState<"" | "publish" | "draft">("");
  const [progress, setProgress] = useState(0);
  const [publishError, setPublishError] = useState("");
  const uploadCache = useRef<Record<string, string>>({});
  const [draftStatus, setDraftStatus] = useState<"" | "saved">("");
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [published, setPublished] = useState<Partial<Record<TargetKey, boolean>>>({});
  const publishedRef = useRef<Partial<Record<TargetKey, boolean>>>({});
  const [publishSession, setPublishSession] = useState(() => nowId("studio_pub"));
  const publishedLoopzRef = useRef("");
  const draftDoneRef = useRef(false);

  useEffect(() => { clipsRef.current = clips; }, [clips]);
  useEffect(() => { editRef.current = edit; }, [edit]);
  useEffect(() => () => {
    clearInterval(recTimer.current); clearTimeout(stopTimer.current); clearTimeout(pressTimer.current); clearTimeout(focusTimer.current);
    stopSounds();
    try { if (recordingRef.current) camRef.current?.stopRecording(); } catch {}
  }, []);

  // Request camera + microphone once when the studio opens.
  useEffect(() => {
    if (askedCamRef.current || stage !== "camera") return;
    if (camPerm && !camPerm.granted && camPerm.canAskAgain) {
      askedCamRef.current = true;
      requestCamPerm().then((r) => { if (r.granted && micPerm && !micPerm.granted && micPerm.canAskAgain) requestMicPerm(); }).catch(() => {});
    }
  }, [camPerm, micPerm, stage, requestCamPerm, requestMicPerm]);
  useEffect(() => {
    if (stage !== "camera" || !camPerm?.granted || micPerm?.granted || !micPerm?.canAskAgain) return;
    requestMicPerm().catch(() => {});
  }, [stage, camPerm?.granted, micPerm?.granted, micPerm?.canAskAgain, requestMicPerm]);

  // Restore draft + presets.
  useEffect(() => {
    let alive = true;
    (async () => {
      let restored = false;
      try {
        const raw = await storage.getItem(draftKey, "");
        if (alive && raw) {
          const d = JSON.parse(String(raw));
          if (d && typeof d === "object") {
            if (["post", "glimpse", "loopz"].includes(d.format)) { setFormatState(d.format); setTargets(d.targets || { post: d.format === "post", glimpse: d.format === "glimpse", loopz: d.format === "loopz" }); restored = true; }
            if (typeof d.caption === "string") { setCaption(d.caption); if (d.caption.trim()) restored = true; }
            if (typeof d.hashtags === "string") { setHashtags(d.hashtags); if (d.hashtags.trim()) restored = true; }
            if (typeof d.tagged === "string") { setTagged(d.tagged); if (d.tagged.trim()) restored = true; }
            if (typeof d.location === "string") { setLocation(d.location); if (d.location.trim()) restored = true; }
            if (typeof d.bg === "string" && GLIMPSE_BGS[d.bg]) { setBg(d.bg); if (d.bg !== "obsidian") restored = true; }
            if (typeof d.audience === "string" && AUDIENCES.some((a) => a.id === d.audience)) {
              const savedTargets = d.targets && typeof d.targets === "object"
                ? { post: !!d.targets.post, glimpse: !!d.targets.glimpse, loopz: !!d.targets.loopz }
                : { post: d.format === "post", glimpse: d.format === "glimpse", loopz: d.format === "loopz" };
              const keys = (Object.keys(savedTargets) as TargetKey[]).filter((t) => savedTargets[t]);
              setTargets(savedTargets);
              setAudience(keys.length && keys.every((t) => targetSupportsAudience(t, d.audience as Audience)) ? d.audience as Audience : "all");
            }
            if (typeof d.layout === "string") { setLayout(d.layout); if (d.layout !== "single") restored = true; }
            if (Array.isArray(d.disclosures)) { setDisclosures(d.disclosures); if (d.disclosures.length) restored = true; }
            if (Array.isArray(d.captions)) { setCaptions(d.captions); if (d.captions.length) restored = true; }
            if (d.music) { setMusic(d.music); restored = true; }
            if (d.edit) {
              const e = normalizeGlimpseEdit(d.edit);
              editRef.current = e; setEditState(e);
              const adjChanged = Object.values(e.adjustments).some((v) => Math.abs(Number(v) || 0) > 0.001);
              const tr = e.transform;
              const trChanged = tr.scale !== 1 || tr.x !== 0 || tr.y !== 0 || tr.rotation !== 0 || tr.flipH || tr.flipV || tr.cropAspect !== "original";
              const vChanged = e.video.clips.length > 0 || e.video.speed !== 1 || e.video.transition !== "none" || e.video.originalVolume !== 1;
              if (e.overlays.length || e.filter !== "none" || e.effects.length || adjChanged || trChanged || vChanged) restored = true;
            }
            if (Array.isArray(d.clips)) {
              const good = d.clips.filter((c: any) => c && durableUri(c.uri)).map((c: any) => makeClip(c.uri, c.type === "image" ? "image" : "video", c));
              if (good.length) { clipsRef.current = good; setClipsState(good); setActiveIdx(0); restored = true; }
            }
            if (d.voiceover && typeof d.voiceover === "object" && restorableUri(d.voiceover.uri)) {
              setVoiceover({ uri: String(d.voiceover.uri), ms: Math.max(0, Number(d.voiceover.ms) || 0), fileName: String(d.voiceover.fileName || "voice.m4a"), mimeType: String(d.voiceover.mimeType || "audio/mp4") });
              restored = true;
            }
            if (d.coverAsset && typeof d.coverAsset === "object" && restorableUri(d.coverAsset.uri)) {
              setCoverAsset({ uri: String(d.coverAsset.uri), fileName: d.coverAsset.fileName ?? null, mimeType: d.coverAsset.mimeType ?? null });
              restored = true;
            }
            if (typeof d.publishSession === "string" && d.publishSession) setPublishSession(d.publishSession);
            if (d.published && typeof d.published === "object") {
              const p = { post: !!d.published.post, glimpse: !!d.published.glimpse, loopz: !!d.published.loopz };
              publishedRef.current = p;
              setPublished(p);
            }
            if (typeof d.publishedLoopzId === "string") publishedLoopzRef.current = d.publishedLoopzId;
            if (typeof d.fadeIn === "number") setFadeIn(d.fadeIn);
            if (typeof d.fadeOut === "number") setFadeOut(d.fadeOut);
            if (typeof d.beatSync === "boolean") setBeatSync(d.beatSync);
            if (typeof d.noiseReduction === "boolean") setNoiseReduction(d.noiseReduction);
            if (typeof d.lighting === "string") setLighting(d.lighting);
            if (d.teleportGreen) setTeleportGreen(true);
            if (d.teleportRemove) setTeleportRemove(true);
            if (restored) { setStage("edit"); toast("Draft restored"); }
          }
        }
        const praw = await storage.getItem(presetKey, "");
        if (alive && praw) {
          const list = JSON.parse(String(praw));
          if (Array.isArray(list)) setPresets(list);
        }
      } catch {}
      if (alive) setDraftLoaded(true);
    })();
    return () => { alive = false; };
  }, [draftKey, presetKey]);

  // Auto-save draft settings while editing.
  useEffect(() => {
    if (!draftLoaded || draftDoneRef.current) return;
    const hasSomething = clips.length > 0 || !!caption.trim() || edit.overlays.length > 0 || edit.filter !== "none" || !!music || !!voiceover || !!coverAsset;
    if (!hasSomething) return;
    const t = setTimeout(async () => {
      const payload = {
        version: 1, format, targets, caption, hashtags, tagged, location, bg, audience, layout, disclosures, captions,
        edit: editRef.current, clips: clipsRef.current.filter((c) => durableUri(c.uri)), music,
        voiceover: voiceover && restorableUri(voiceover.uri) ? voiceover : null,
        coverAsset: coverAsset && restorableUri(coverAsset.uri) ? coverAsset : null,
        publishSession, published, publishedLoopzId: publishedLoopzRef.current || "",
        fadeIn, fadeOut, beatSync, noiseReduction, lighting, teleportGreen, teleportRemove, savedAt: Date.now(),
      };
      const ok = await storage.setItem(draftKey, JSON.stringify(payload));
      if (ok) setDraftStatus("saved");
    }, 750);
    return () => clearTimeout(t);
  }, [draftLoaded, draftKey, format, targets, caption, hashtags, tagged, location, bg, audience, layout, disclosures, captions, edit, clips, music, voiceover, coverAsset, publishSession, published, fadeIn, fadeOut, beatSync, noiseReduction, lighting, teleportGreen, teleportRemove]);

  const hasMedia = clips.length > 0 && !!activeClip;
  const activeSourceDur = activeClip ? clipDurs[activeClip.id] ?? (activeClip.durationMs ? activeClip.durationMs / 1000 : 0) : 0;
  const previewEdit = useMemo<GlimpseEdit>(() => {
    if (!activeClip) return edit;
    const sp = activeClip.speed ?? edit.video.speed ?? 1;
    let segs: GlimpseEdit["video"]["clips"] = [];
    if (activeClip.type === "video" && activeSourceDur > 0.05) {
      const start = clamp(activeClip.start ?? 0, 0, Math.max(0, activeSourceDur - 0.1));
      const end = clamp(activeClip.end ?? activeSourceDur, start + 0.05, activeSourceDur);
      segs = [{ id: activeClip.id, start, end }];
    }
    return { ...edit, video: { ...edit.video, speed: sp, clips: segs } };
  }, [edit, activeClip, activeSourceDur]);

  const previewPaused = paused || !appActive || gifOpen || libOpen || musicEditOpen || recordingVoice || busy === "publish";
  const musicForPlay = useMemo<Partial<MusicSelection> | null>(() => (music ? { ...music, source: music.source ?? "deezer", artist: music.artist ?? "", fade_in: Math.max(Number(music.fade_in || 0), fadeIn), fade_out: Math.max(Number(music.fade_out || 0), fadeOut) } : null), [music, fadeIn, fadeOut]);
  const sync = activeClip?.type === "video" ? { time: videoTime, playing: videoPlaying && !previewPaused, windowStart: 0, windowEnd: null } : null;
  const { originalGain } = useSelectionPlayer(musicForPlay, { autoPlay: true, paused: previewPaused, hasOriginalAudio: activeClip?.type === "video", sync });
  const origVol = edit.video.originalVolume ?? 1;
  const videoVolume = music ? clamp(originalGain * origVol, 0, 1) : clamp(origVol, 0, 1);
  const currentCaption = captions.filter((c) => videoTime + 0.05 >= c.t).slice(-1)[0]?.text || (!activeClip || activeClip.type !== "video" ? captions[0]?.text : "");
  const selectedOverlayObj = edit.overlays.find((o) => o.id === selectedOverlay) || null;
  const enabledTargets = (Object.keys(targets) as TargetKey[]).filter((t) => targets[t]);
  const audienceAllowed = !enabledTargets.length || enabledTargets.every((t) => targetSupportsAudience(t, audience));
  const publishedTargetNames = enabledTargets.filter((t) => published[t]).map((t) => TARGET_LABEL[t]);
  const pendingTargetNames = enabledTargets.filter((t) => !published[t]).map((t) => TARGET_LABEL[t]);
  const togglePublishTarget = (t: TargetKey) => {
    const on = !targets[t];
    if (on) {
      if (t !== "glimpse" && !hasMedia) return toast(`Add a photo or video to publish to ${TARGET_LABEL[t]}`);
      if (!targetSupportsAudience(t, audience)) {
        const allowed = TARGET_AUDIENCES[t].map((a) => AUDIENCE_LABEL[a]).join(" or ");
        return toast(`${TARGET_LABEL[t]} supports ${allowed}. Change Audience before adding ${TARGET_LABEL[t]}.`);
      }
    }
    setTargets((prev) => ({ ...prev, [t]: !prev[t] }));
  };

  // Reset preview clock when active clip changes.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preview clock follows the active clip
    setVideoTime(0); setVideoDur(0); setVideoPlaying(false); setPaused(false);
  }, [activeClip?.id]);

  const switchFormat = (f: Format) => {
    if (!targetSupportsAudience(f, audience)) setAudience("all");
    setFormatState(f);
    setTargets({ post: f === "post", glimpse: f === "glimpse", loopz: f === "loopz" });
  };
  const formatPan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
    onPanResponderRelease: (_, g) => {
      const idx = FORMATS.findIndex((f) => f.id === format);
      if (g.dx < -45 && idx < FORMATS.length - 1) switchFormat(FORMATS[idx + 1].id);
      else if (g.dx > 45 && idx > 0) switchFormat(FORMATS[idx - 1].id);
    },
  }), [format]);

  // ---- overlay helpers ----
  const addOverlay = (p: Partial<GlimpseOverlay> & Pick<GlimpseOverlay, "kind">) => {
    const count = editRef.current.overlays.length;
    const next: GlimpseOverlay = {
      id: nowId("ov"), x: p.x ?? clamp(0.16 + (count % 3) * 0.05, 0, 0.72), y: p.y ?? clamp(0.22 + (count % 4) * 0.07, 0, 0.72),
      scale: 1, rotation: 0, animation: "none", ...p,
    };
    commitEdit((prev) => ({ ...prev, overlays: [...prev.overlays, next] }));
    setSelectedOverlay(next.id);
    return next;
  };
  const patchOverlay = (id: string, patch: Partial<GlimpseOverlay>, record = true) => {
    const fn = (prev: GlimpseEdit) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
    if (record) commitEdit(fn); else liveEdit(fn);
  };
  const removeOverlay = (id: string) => {
    commitEdit((prev) => ({ ...prev, overlays: prev.overlays.filter((o) => o.id !== id) }));
    if (selectedOverlay === id) setSelectedOverlay(null);
  };
  const selectOverlay = (id: string | null) => {
    setSelectedOverlay(id);
    if (!id) return;
    const o = editRef.current.overlays.find((x) => x.id === id);
    if (o?.kind === "text") {
      setTextDraft(o.text || ""); setTextColor(o.color || TEXT_COLORS[0]); setTextBg(o.bg || TEXT_BGS[1]);
      setTextSize(o.size || 24); setTextBold((o.fontWeight || "800") !== "400" && o.fontWeight !== "normal"); setTextItalic(o.fontStyle === "italic"); setTextAnim(o.animation || "none");
    }
  };
  const openTextPanel = () => {
    const sel = editRef.current.overlays.find((o) => o.id === selectedOverlay);
    if (sel?.kind === "text") {
      setTextDraft(sel.text || ""); setTextColor(sel.color || TEXT_COLORS[0]); setTextBg(sel.bg || TEXT_BGS[1]);
      setTextSize(sel.size || 24); setTextBold((sel.fontWeight || "800") !== "400" && sel.fontWeight !== "normal"); setTextItalic(sel.fontStyle === "italic"); setTextAnim(sel.animation || "none");
    } else {
      setTextDraft(""); setTextColor(TEXT_COLORS[0]); setTextBg(TEXT_BGS[1]); setTextSize(24); setTextBold(true); setTextItalic(false); setTextAnim("none");
    }
    setTool("text");
  };
  const applyTextOverlay = () => {
    if (!textDraft.trim()) return toast("Type some text first");
    const props = { text: textDraft.trim(), color: textColor, bg: textBg, size: textSize, fontWeight: textBold ? "800" : "400", fontStyle: textItalic ? "italic" : "normal", animation: textAnim };
    if (selectedOverlayObj?.kind === "text") {
      patchOverlay(selectedOverlayObj.id, props);
      toast("Text updated");
    } else {
      addOverlay({ kind: "text", x: 0.16, y: 0.36, ...props });
      toast("Text added — drag it, pinched to resize, or twist to rotate");
    }
  };
  const addEmoji = (emoji: string) => { addOverlay({ kind: "emoji", text: emoji, size: 46, x: 0.32, y: 0.34 }); setTool(null); toast("Emoji added — drag or pinch it on the video"); };
  const addSticker = (sticker: string) => { addOverlay({ kind: "sticker", text: sticker, size: 66, x: 0.28, y: 0.3 }); setTool(null); toast("Sticker added — drag or pinch it on the video"); };
  const addGif = (url: string) => { addOverlay({ kind: "gif", url, aspect: 1, x: 0.22, y: 0.24 }); setGifOpen(false); setTool(null); toast("GIF added — drag it on the video"); };
  const pickLocalGif = async (asset: any) => {
    if (!asset?.uri) return;
    try {
      const path = await uploadLoopzAsset({ uri: asset.uri, fileName: asset.fileName || "studio.gif", mimeType: asset.mimeType || "image/gif" });
      addGif(path);
    } catch (e: any) { toast(e?.message || "Couldn't add that GIF"); }
  };
  const overlayControls = (o: GlimpseOverlay) => (
    <View style={st.overlayCtl}>
      <Text style={st.fieldLabel}>Selected element</Text>
      <View style={st.wrapRow}>
        <ActionChip label="Smaller" icon="remove" onPress={() => patchOverlay(o.id, { scale: clamp(round2((o.scale || 1) - 0.12), 0.2, 5) })} />
        <ActionChip label="Bigger" icon="add" onPress={() => patchOverlay(o.id, { scale: clamp(round2((o.scale || 1) + 0.12), 0.2, 5) })} />
        <ActionChip label="Rotate −15°" icon="refresh" onPress={() => patchOverlay(o.id, { rotation: clamp((o.rotation || 0) - 15, -360, 360) })} />
        <ActionChip label="Rotate +15°" icon="refresh" onPress={() => patchOverlay(o.id, { rotation: clamp((o.rotation || 0) + 15, -360, 360) })} />
        <ActionChip label="Delete" icon="trash-outline" onPress={() => removeOverlay(o.id)} />
      </View>
      <Text style={st.hint}>Drag on the video to move. Pinch with two fingers to resize and rotate.</Text>
    </View>
  );

  // ---- drawing ----
  const drawPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => drawMode,
    onMoveShouldSetPanResponder: () => drawMode,
    onPanResponderGrant: (e) => {
      const { locationX, locationY } = e.nativeEvent;
      const { w, h } = canvasLayout.current;
      if (w <= 0 || h <= 0) return;
      const p = { x: clamp(locationX / w, 0, 1), y: clamp(locationY / h, 0, 1) };
      drawRef.current = { drawing: true, points: [p] };
      setDrawPoints([p]);
    },
    onPanResponderMove: (e) => {
      if (!drawRef.current.drawing) return;
      const { locationX, locationY } = e.nativeEvent;
      const { w, h } = canvasLayout.current;
      if (w <= 0 || h <= 0) return;
      const p = { x: clamp(locationX / w, 0, 1), y: clamp(locationY / h, 0, 1) };
      const last = drawRef.current.points[drawRef.current.points.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.008) return;
      if (drawRef.current.points.length >= 650) return;
      drawRef.current.points.push(p);
      setDrawPoints([...drawRef.current.points]);
    },
    onPanResponderRelease: () => {
      const pts = drawRef.current.points;
      drawRef.current = { drawing: false, points: [] };
      setDrawPoints([]);
      if (pts.length >= 2) addOverlay({ kind: "drawing", points: pts, stroke: drawColor, strokeWidth: drawWidth, x: 0, y: 0 });
    },
    onPanResponderTerminate: () => { drawRef.current = { drawing: false, points: [] }; setDrawPoints([]); },
  }), [drawMode, drawColor, drawWidth]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- camera actions ----
  const addClip = (clip: StudioClip, enter = true) => {
    pushHistory();
    const next = [...clipsRef.current, clip];
    applyClips(next);
    setActiveIdx(next.length - 1);
    previewSeekToZero();
    if (enter) { setStage("edit"); setTool(null); setDrawMode(false); }
  };
  const previewSeekToZero = () => { setVideoTime(0); setPaused(false); };
  const takePhoto = async () => {
    if (!camRef.current || !camReady) return toast("Camera is warming up. Try again in a moment.");
    try {
      const photo: any = await camRef.current.takePictureAsync({ quality: quality === "2160p" ? 1 : 0.9, skipProcessing: false } as any);
      if (!photo?.uri) throw new Error("No photo captured");
      addClip(makeClip(photo.uri, "image", { fileName: `${nowId("photo")}.jpg`, mimeType: "image/jpeg" }));
    } catch (e: any) {
      toast(e?.message || "Couldn't take the photo. Import media from your device instead.");
    }
  };
  const clearRecTimers = () => {
    if (recTimer.current) { clearInterval(recTimer.current); recTimer.current = null; }
    if (stopTimer.current) { clearTimeout(stopTimer.current); stopTimer.current = null; }
  };
  const beginRecording = async () => {
    const cam = camRef.current;
    if (!cam || recordingRef.current) return;
    const limit = Math.max(1, recordLimit);
    recordingRef.current = true;
    recSecRef.current = 0;
    setRecording(true); setRecSec(0); setPaused(true); setCamControl(null);
    recTimer.current = setInterval(() => {
      recSecRef.current = Math.min(limit, recSecRef.current + 0.1);
      setRecSec(recSecRef.current);
    }, 100);
    stopTimer.current = setTimeout(() => { try { camRef.current?.stopRecording(); } catch {} }, limit * 1000 + 200);
    try {
      const res = await cam.recordAsync({ maxDuration: limit, progressUpdateInterval: 0.4 } as any);
      if (res?.uri) {
        const sec = Math.max(0.5, Math.min(limit, recSecRef.current || limit));
        if (!clipsRef.current.length) liveEdit((e) => ({ ...e, video: { ...e.video, speed: recSpeed } }));
        addClip(makeClip(res.uri, "video", { fileName: `${nowId("video")}.mp4`, mimeType: "video/mp4", durationMs: Math.round(sec * 1000), start: 0, end: sec, speed: recSpeed }));
      }
    } catch (e: any) {
      const m = String(e?.message || "");
      if (m && !m.toLowerCase().includes("stop") && !m.toLowerCase().includes("cancel")) toast(m || "Recording stopped");
      if (Platform.OS === "web") toast("Video capture isn't supported in this browser. Use Import to add a video.");
    } finally {
      clearRecTimers();
      recordingRef.current = false; heldRef.current = false;
      setRecording(false); setRecSec(0); setPaused(false);
    }
  };
  useEffect(() => { beginRef.current = beginRecording; });
  useEffect(() => {
    if (countSec === null) return;
    if (countSec <= 0) {
      const t = setTimeout(() => { setCountSec(null); beginRef.current(); }, 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setCountSec((c) => (c == null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countSec]);
  const startRecordFlow = () => {
    if (recordingRef.current || countSec !== null) return;
    if (!camReady || !camRef.current) return toast("Camera is warming up. Tap again in a moment.");
    setCamControl(null);
    if (countdown > 0) setCountSec(countdown);
    else beginRecording();
  };
  const stopRecording = () => { try { camRef.current?.stopRecording(); } catch {} };
  const shutterPressIn = () => {
    if (recordingRef.current || countSec !== null) return;
    heldRef.current = false;
    clearTimeout(pressTimer.current);
    if (!handsFree) pressTimer.current = setTimeout(() => { heldRef.current = true; startRecordFlow(); }, 300);
  };
  const shutterPressOut = () => {
    clearTimeout(pressTimer.current);
    if (!handsFree && heldRef.current && countSec !== null) {
      heldRef.current = false;
      setCountSec(null);
      return;
    }
    if (recordingRef.current) {
      heldRef.current = false;
      stopRecording();
      return;
    }
    if (heldRef.current) return;
    if (captureMode !== "video" || countSec !== null) return;
    if (handsFree) startRecordFlow();
    else toast("Hold the shutter to record");
  };
  const toggleHandsFree = () => {
    if (recordingRef.current || countSec !== null) return toast("Stop recording before changing Hands-free");
    setHandsFree((h) => !h);
  };
  const flipCamera = () => {
    if (recordingRef.current) return toast("Stop recording before switching camera");
    setCamReady(false); setCamError(""); setFacing((f) => (f === "front" ? "back" : "front"));
  };
  const toggleTorch = () => setTorch((t) => !t);
  const cycleFlash = () => { setFlash((f) => (f === "off" ? "on" : f === "on" ? "auto" : "off")); setTorch(false); };
  const setCapture = (m: "photo" | "video") => { if (recordingRef.current) return; setCaptureMode(m); setCamReady(false); };
  const onCameraTap = (e: any) => {
    const { locationX, locationY } = e.nativeEvent;
    setFocusPoint({ x: locationX, y: locationY, key: Date.now() });
    clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => setFocusPoint(null), 1300);
  };
  const chooseLighting = (id: string) => {
    setLighting(id);
    const adj = LIGHTING_ADJ[id] || {};
    commitEdit((e) => ({ ...e, adjustments: { ...e.adjustments, ...adj } }));
  };
  const gallery = async () => {
    try {
      let perm = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!perm.granted && perm.canAskAgain) perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return toast("Photo access is off. Enable it in Settings.");
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], allowsEditing: false, allowsMultipleSelection: true, selectionLimit: 10, quality: 1, videoMaxDuration: 600 });
      if (r.canceled || !r.assets?.length) return;
      const added: StudioClip[] = r.assets.filter((a) => !!a.uri).map((a) => {
        const mime = String(a.mimeType || "").toLowerCase();
        const type: "image" | "video" = a.type === "video" || mime.startsWith("video/") ? "video" : "image";
        return makeClip(a.uri, type, { fileName: a.fileName ?? null, mimeType: a.mimeType ?? null, durationMs: a.duration ?? undefined });
      });
      if (!added.length) return toast("Couldn't read those files. Try again.");
      pushHistory();
      const next = [...clipsRef.current, ...added];
      applyClips(next);
      setActiveIdx(next.length - added.length);
      setStage("edit"); setTool(null); setPaused(false); setVideoTime(0);
      toast(`${added.length} clip${added.length > 1 ? "s" : ""} added — edit them now`);
    } catch (e: any) { toast(e?.message || "Couldn't open the gallery"); }
  };
  const deviceCamera = async () => {
    try {
      const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images", "videos"], quality: 1, videoMaxDuration: 180 });
      if (r.canceled || !r.assets?.[0]?.uri) return;
      const a = r.assets[0];
      const mime = String(a.mimeType || "").toLowerCase();
      const type: "image" | "video" = a.type === "video" || mime.startsWith("video/") ? "video" : "image";
      addClip(makeClip(a.uri, type, { fileName: a.fileName ?? null, mimeType: a.mimeType ?? null, durationMs: a.duration ?? undefined }));
    } catch (e: any) { toast(e?.message || "Couldn't open the device camera"); }
  };
  const leaveStudio = () => { if (router.canGoBack()) router.back(); else router.replace("/create" as any); };

  // ---- clip editing ----
  const removeClip = (i: number) => {
    if (recordingRef.current) return;
    commitClips((list) => list.filter((_, idx) => idx !== i));
    setActiveIdx((prev) => Math.max(0, Math.min(prev >= i ? prev - 1 : prev, clipsRef.current.length - 1)));
  };
  const moveClip = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= clips.length) return;
    commitClips((list) => { const copy = [...list]; [copy[i], copy[j]] = [copy[j], copy[i]]; return copy; });
    if (activeIdx === i) setActiveIdx(j); else if (activeIdx === j) setActiveIdx(i);
  };
  const patchActiveClip = (patch: Partial<StudioClip>) => {
    if (!activeClip) return;
    commitClips((list) => list.map((c) => (c.id === activeClip.id ? { ...c, ...patch } : c)));
  };
  const setSpeed = (v: number) => {
    if (!activeClip) return;
    patchActiveClip({ speed: v });
    liveEdit((e) => ({ ...e, video: { ...e.video, speed: v } }));
    toast(`Playback speed ${v}×`);
  };
  const splitActive = () => {
    if (!activeClip || activeClip.type !== "video") return toast("Split is available for video clips");
    const sd = activeSourceDur;
    if (sd <= 0.15) return toast("Let the clip load first, then split at the playhead");
    const sp = activeClip.speed ?? 1;
    const start = clamp(activeClip.start ?? 0, 0, sd);
    const end = clamp(activeClip.end ?? sd, start + 0.05, sd);
    const at = start + videoTime * sp;
    if (at <= start + 0.3 || at >= end - 0.3) return toast("Move the playhead away from the clip edges to split");
    const idx = clips.findIndex((c) => c.id === activeClip.id);
    if (idx < 0) return;
    const left: StudioClip = { ...activeClip, id: nowId("clip"), start: round2(start), end: round2(at) };
    const right: StudioClip = { ...activeClip, id: nowId("clip"), start: round2(at), end: round2(end) };
    commitClips((list) => [...list.slice(0, idx), left, right, ...list.slice(idx + 1)]);
    setActiveIdx(idx);
    setVideoTime(0);
    toast("Clip split at the playhead");
  };
  const trimActive = (edge: "start" | "end", delta: number) => {
    if (!activeClip || activeClip.type !== "video") return toast("Trim is available for video clips");
    const sd = activeSourceDur;
    if (sd <= 0.15) return toast("Let the clip load first, then trim");
    const curStart = clamp(activeClip.start ?? 0, 0, sd);
    const curEnd = clamp(activeClip.end ?? sd, curStart + 0.05, sd);
    let nextStart = curStart, nextEnd = curEnd;
    if (edge === "start") nextStart = clamp(round2(curStart + delta), 0, curEnd - 0.3);
    else nextEnd = clamp(round2(curEnd + delta), curStart + 0.3, sd);
    if (nextStart === curStart && nextEnd === curEnd) return;
    patchActiveClip({ start: nextStart, end: nextEnd });
    setVideoTime(0);
    toast(edge === "start" ? `Trim start ${fmtDuration(nextStart)}` : `Trim end ${fmtDuration(nextEnd)}`);
  };
  const reverseActive = () => {
    if (!activeClip) return;
    patchActiveClip({ reverse: !activeClip.reverse });
    toast(!activeClip.reverse ? "Bounce reverse enabled for this clip" : "Bounce reverse off");
  };
  const vibeCut = (mode: "edges" | "highlight") => {
    if (!activeClip || activeClip.type !== "video") return toast("VibeCut works on video clips");
    const sd = activeSourceDur;
    if (sd <= 0.4) return toast("Let the clip load first");
    const curStart = clamp(activeClip.start ?? 0, 0, sd);
    const curEnd = clamp(activeClip.end ?? sd, curStart + 0.1, sd);
    if (mode === "edges") {
      const nextStart = round2(clamp(curStart + Math.min(0.35, (curEnd - curStart) * 0.08), 0, curEnd - 0.3));
      const nextEnd = round2(clamp(curEnd - Math.min(0.35, (curEnd - curStart) * 0.08), nextStart + 0.3, sd));
      patchActiveClip({ start: nextStart, end: nextEnd });
      setVideoTime(0);
      toast("VibeCut trimmed start and end edges");
    } else {
      const len = Math.min(15, curEnd - curStart);
      const center = curStart + ((curEnd - curStart) - len) / 2;
      patchActiveClip({ start: round2(center), end: round2(center + len) });
      setVideoTime(0);
      toast(`VibeCut kept the middle ${Math.round(len)}s`);
    }
  };

  // ---- captions ----
  const addCaption = () => {
    if (!captionDraft.trim()) return toast("Type a caption line first");
    const item = { t: round2(videoTime), text: captionDraft.trim() };
    const next = [...captions, item].sort((a, b) => a.t - b.t);
    setCaptions(next);
    setCaptionDraft("");
    toast(`Caption added at ${fmtDuration(item.t)}`);
  };
  const autoCaptions = async () => {
    if (!voiceover) return toast("Record a voiceover first, or add caption lines manually.");
    try {
      toast("Listening to your voiceover...");
      const raw = await transcribe({ uri: voiceover.uri, fileName: voiceover.fileName, mimeType: voiceover.mimeType });
      const words = (raw || "").trim().split(/\s+/).filter(Boolean);
      if (!words.length) return toast("We didn't catch any words — try a clearer voiceover.");
      const chunks: string[] = [];
      for (let i = 0; i < words.length; i += 7) chunks.push(words.slice(i, i + 7).join(" "));
      const span = Math.max(2, videoDur || activeSourceDur || voiceover.ms / 1000 || 6);
      const step = span / Math.max(1, chunks.length);
      setCaptions(chunks.map((text, i) => ({ t: round2(i * step), text })));
      toast(`${chunks.length} caption lines created — edit any line below`);
    } catch (e: any) { toast(e?.message || "Couldn't create automatic captions"); }
  };
  const appendToken = (token: string) => { setCaption((c) => (c ? `${c} ${token}` : token)); };
  const addMentionOrTag = (raw: string, kind: "mention" | "hashtag") => {
    const clean = raw.trim().replace(kind === "hashtag" ? /^#+/ : /^@+/, "");
    if (!clean) return toast(kind === "hashtag" ? "Type a hashtag first" : "Type a username first");
    if (kind === "hashtag") {
      setHashtags((h) => (h.includes(`#${clean}`) ? h : `${h}${h.trim() ? " " : ""}#${clean}`));
      appendToken(`#${clean}`);
    } else {
      setTagged((t) => (t.includes(clean) ? t : `${t}${t.trim() ? ", " : ""}${clean}`));
      appendToken(`@${clean}`);
    }
    toast(kind === "hashtag" ? "Hashtag added" : "Mention added");
  };

  // ---- audio ----
  const finishVoiceover = async (r: Recording) => {
    const uri = await toDraftUri(r.uri);
    setVoiceover(uri === r.uri ? r : { ...r, uri });
    setRecordingVoice(false);
    toast("Voiceover recorded");
  };
  const playSfx = (key: string, title: string) => {
    try {
      stopSounds();
      playSound({ sound_id: `studio_${key}`, title, builtin: key, selection: { volume: sfxVolume } }, 3500);
      setSfxCues((list) => [...list.slice(-11), { id: nowId("sfx"), key, title, at: round2(videoTime) }]);
    } catch { toast("Couldn't play that sound effect"); }
  };
  const changeOriginalVolume = (v: number) => { commitEdit((e) => ({ ...e, video: { ...e.video, originalVolume: clamp(round2(v), 0, 1) } })); };
  const changeMusicVolume = (v: number) => setMusic((m) => (m ? { ...m, volume: clamp(round2(v), 0, 1) } : m));
  const applyPreset = (p: { name: string; edit: GlimpseEdit; layout?: string }) => {
    commitEdit(() => normalizeGlimpseEdit(p.edit));
    if (p.layout) setLayout(p.layout);
    toast(`Preset applied: ${p.name}`);
  };
  const savePreset = async () => {
    const name = presetName.trim();
    if (!name) return toast("Name your preset first");
    const item = { name, edit: normalizeGlimpseEdit(editRef.current), layout };
    const next = [item, ...presets.filter((p) => p.name !== name)].slice(0, 12);
    setPresets(next);
    await storage.setItem(presetKey, JSON.stringify(next));
    setPresetName("");
    toast(`Preset saved: ${name}`);
  };
  const removePreset = async (name: string) => {
    const next = presets.filter((p) => p.name !== name);
    setPresets(next);
    await storage.setItem(presetKey, JSON.stringify(next));
  };
  const applyVibeLook = (look: typeof VIBE_LOOKS[number]) => {
    commitEdit((e) => ({ ...e, filter: look.filter, effects: [...look.effects], adjustments: { ...e.adjustments, ...look.adjustments } }));
    toast(`VibeShift applied: ${look.label}`);
  };
  const addMotionOverlay = (emoji: string, animation: string) => {
    addOverlay({ kind: "emoji", text: emoji, size: 46, x: 0.34, y: 0.3, animation });
    toast(`VibeMotion preset added: ${ANIM_LABELS[animation] || animation}`);
  };
  const loadRemix = async () => {
    const id = remixInput.trim().split("/").filter(Boolean).pop() || "";
    if (!id) return toast("Enter a LOOPZ or post ID");
    try {
      let p: any;
      try { p = await api(`/loopz/${id}`); } catch { p = await api(`/posts/${id}`); }
      if (p?.loopz?.permissions?.remix === false) return toast("The creator turned off remixes for this post");
      setRemixId(id); setRemixTitle(p?.author?.username ? `@${p.author.username}` : "creator");
      setLayout("side_by_side"); setFileTargetsWithLoopz();
      toast(`Remix source ready: ${p?.author?.username ? "@" + p.author.username : "post"}`);
    } catch (e: any) { toast(e?.message || "Couldn't load that post"); }
  };
  const setFileTargetsWithLoopz = () => setTargets((t) => ({ ...t, loopz: true }));
  const startTogether = async () => {
    const title = collabTitle.trim() || "Loop Together";
    const invited = collabInvited.split(/[,\s]+/).map((x) => x.replace(/^@+/, "").trim()).filter(Boolean);
    try {
      const res = await api<{ together?: { id?: string } }>("/loopz/together", { method: "POST", body: { title, invited } });
      const id = res?.together?.id || "";
      if (!id) return toast("Couldn't create the collaborative draft");
      setTogetherId(id);
      setTargets((t) => ({ ...t, loopz: true }));
      toast(`Loop Together draft created · share code ${id}`);
    } catch (e: any) { toast(e?.message || "Couldn't create the collaborative draft"); }
  };
  const pickCover = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [9, 16], quality: 0.9 });
      const a = r.assets?.[0];
      if (!r.canceled && a?.uri) {
        const uri = await toDraftUri(a.uri);
        setCoverAsset({ uri, fileName: a.fileName ?? null, mimeType: a.mimeType ?? null });
      }
    } catch (e: any) { toast(e?.message || "Couldn't pick a cover"); }
  };

  // ---- drafts / save device / publish ----
  const saveDraft = async (silent = false) => {
    if (!hasMedia && !caption.trim() && !edit.overlays.length && !music && !voiceover && !coverAsset) { if (!silent) toast("Add media or text before saving a draft"); return; }
    setBusy("draft");
    try {
      const payload = {
        version: 1, format, targets, caption, hashtags, tagged, location, bg, audience, layout, disclosures, captions,
        edit: editRef.current, clips: clipsRef.current.filter((c) => durableUri(c.uri)), music,
        voiceover: voiceover && restorableUri(voiceover.uri) ? voiceover : null,
        coverAsset: coverAsset && restorableUri(coverAsset.uri) ? coverAsset : null,
        publishSession, published, publishedLoopzId: publishedLoopzRef.current || "",
        fadeIn, fadeOut, beatSync, noiseReduction, lighting, teleportGreen, teleportRemove, savedAt: Date.now(),
      };
      const ok = await storage.setItem(draftKey, JSON.stringify(payload));
      setDraftStatus(ok ? "saved" : "");
      const temporary = clips.some((c) => !durableUri(c.uri)) || (!!voiceover && !restorableUri(voiceover.uri)) || (!!coverAsset && !restorableUri(coverAsset.uri));
      if (!silent) toast(ok ? (temporary ? "Draft settings saved in this browser tab" : "Draft saved on this device") : "Couldn't save the draft");
    } catch (e: any) { if (!silent) toast(e?.message || "Couldn't save the draft"); }
    setBusy("");
  };
  const saveToDevice = async () => {
    if (!hasMedia || !activeClip) return toast("Add a photo or video first");
    if (Platform.OS === "web") {
      try {
        const a = document.createElement("a");
        a.href = activeClip.uri; a.download = activeClip.fileName || (activeClip.type === "video" ? "studio-video.mp4" : "studio-photo.jpg"); a.rel = "noopener";
        document.body.appendChild(a); a.click(); a.remove();
        toast("Original clip download started");
      } catch { toast("Couldn't save this file in this browser"); }
      return;
    }
    try {
      if (await Sharing.isAvailableAsync()) { await Sharing.shareAsync(activeClip.uri); toast("Choose Save to keep a copy of the original clip"); }
      else toast("Saving isn't available on this device");
    } catch { toast("Couldn't save this file"); }
  };

  const musicFor = (context: "post" | "glimpse" | "loopz"): any => {
    if (!music) return null;
    return {
      ...music, artist: music.artist ?? "", source: music.source ?? "deezer",
      fade_in: Math.max(Number(music.fade_in || 0), fadeIn), fade_out: Math.max(Number(music.fade_out || 0), fadeOut),
      volume: music.volume ?? 0.7, original_volume: editRef.current.video.originalVolume ?? 1,
      beat_sync: beatSync || !!music.beat_sync, context,
    };
  };

  const publish = async () => {
    if (busy) return;
    const enabled = (Object.keys(targets) as TargetKey[]).filter((t) => targets[t]);
    if (!enabled.length) return toast("Pick at least one place to publish");
    if (!audienceAllowed) return toast("Change Audience to one that all selected destinations support.");
    const pending = enabled.filter((t) => !publishedRef.current[t]);
    if (!pending.length) {
      draftDoneRef.current = true;
      await storage.removeItem(draftKey).catch(() => {});
      toast("All selected destinations are already published");
      if (publishedLoopzRef.current) router.replace(`/loopz?start=${publishedLoopzRef.current}` as any);
      else router.replace("/" as any);
      return;
    }
    if (!hasMedia && pending.some((t) => t !== "glimpse")) return toast("Text cards publish to Glimpses. Add a photo or video to publish to Posts or LOOPZ.");
    if (hasMedia && !caption.trim() && !edit.overlays.length && pending.includes("glimpse")) return toast("Add a caption or overlay before posting a Glimpse");
    if (remixId && pending.includes("loopz") && !clips.length) return toast("Record or import your remix video first");
    setBusy("publish"); setPublishError(""); setProgress(2);
    const markPublished = (t: TargetKey, loopzPid?: string) => {
      if (loopzPid) publishedLoopzRef.current = loopzPid;
      publishedRef.current = { ...publishedRef.current, [t]: true };
      setPublished(publishedRef.current);
    };
    // Stable per draft-session keys stop retries (including after reload) from creating duplicates.
    const keyFor = (t: TargetKey) => `${publishSession}_${t}`;
    try {
      const needLoopz = pending.includes("loopz");
      const uploadClips = needLoopz ? clips : clips.slice(0, 1);
      const units = uploadClips.length + (voiceover && needLoopz ? 1 : 0) + (coverAsset && needLoopz ? 1 : 0);
      let done = 0;
      const report = (p: number) => setProgress(Math.max(2, Math.min(88, Math.round(((done + clamp(p, 0, 100) / 100) / Math.max(1, units)) * 88))));
      const clipPayload: any[] = [];
      for (const c of uploadClips) {
        const key = `${c.id}|${c.uri}|${c.fileName || ""}`;
        let path = uploadCache.current[key];
        if (!path) {
          path = await uploadLoopzAsset({ uri: c.uri, fileName: c.fileName || nameFor(c), mimeType: c.mimeType || mimeFor(c) }, report);
          uploadCache.current[key] = path;
        } else report(100);
        done++;
        const cs = c.start ?? 0;
        const ce = c.end ?? (c.type === "video" ? (clipDurs[c.id] ?? (c.durationMs && c.durationMs > 500 ? c.durationMs / 1000 : 0)) : 0);
        const csp = c.speed ?? 1;
        const dsec = c.type === "video" && ce > cs ? (ce - cs) / csp : Math.max(1, (c.durationMs && c.durationMs > 500 ? c.durationMs : 6000) / 1000);
        clipPayload.push({ media_path: path, media_type: c.type, duration_ms: Math.max(100, Math.round(dsec * 1000)), start: cs, end: ce, speed: csp, reverse: !!c.reverse });
      }
      const primary = clipPayload[0];
      const primaryType = primary?.media_type === "video" ? "video" : "image";

      let voicePath: string | null = null;
      if (voiceover && needLoopz) {
        const vkey = `voice|${voiceover.uri}`;
        voicePath = uploadCache.current[vkey];
        if (!voicePath) { voicePath = await uploadLoopzAsset({ uri: voiceover.uri, fileName: voiceover.fileName, mimeType: voiceover.mimeType }, report); uploadCache.current[vkey] = voicePath; }
        else report(100);
        done++;
      }
      let coverPath: string | null = null;
      if (coverAsset && needLoopz) {
        const ckey = `cover|${coverAsset.uri}`;
        coverPath = uploadCache.current[ckey];
        if (!coverPath) { coverPath = await uploadLoopzAsset({ uri: coverAsset.uri, fileName: coverAsset.fileName || "studio-cover.jpg", mimeType: coverAsset.mimeType || "image/jpeg" }, report); uploadCache.current[ckey] = coverPath; }
        else report(100);
        done++;
      }
      const hashtagList = hashtags.split(/[\s,]+/).map((x) => x.replace(/^#+/, "").trim()).filter(Boolean).slice(0, 30);
      const taggedList = tagged.split(/[,\s]+/).map((x) => x.replace(/^@+/, "").trim()).filter(Boolean).slice(0, 20);
      const hashtagText = hashtagList.map((h) => `#${h}`).join(" ");
      const captionWithTags = caption.trim() + (hashtagText && pending.includes("post") ? `\n${hashtagText}` : "");

      if (pending.includes("post")) {
        setProgress((p) => Math.max(p, 90));
        await api("/posts", { method: "POST", body: { image: primary?.media_path || "", caption: captionWithTags, media_type: primaryType, source: null, music: musicFor("post"), idempotency_key: keyFor("post") } });
        markPublished("post");
      }
      if (pending.includes("glimpse")) {
        setProgress((p) => Math.max(p, 91));
        const captionLines: GlimpseOverlay[] = captions.map((c, i) => ({
          id: nowId("cap"), kind: "text", text: c.text, color: "#F5F5F5", bg: "rgba(0,0,0,0.46)", size: 18, fontWeight: "800", fontStyle: "normal",
          x: 0.12, y: 0.78, scale: 1, rotation: 0, start: c.t, end: captions[i + 1]?.t ?? null,
        }));
        const glimpseEdit: GlimpseEdit = captions.length ? { ...editRef.current, overlays: [...editRef.current.overlays, ...captionLines].slice(0, 40) } : editRef.current;
        const gMusic = musicFor("glimpse");
        let stickers: any[] = [];
        if (gMusic) {
          const { url: _u, preview_url: _p, ...cleanMusic } = gMusic as any;
          stickers = [{ ...cleanMusic, type: "music", deezer_id: music?.ext_id ?? undefined, title: music?.title || "Music", artist: music?.artist || "", cover: music?.cover ?? null }];
        }
        const cardText = hasMedia ? caption.trim() : (caption.trim() || editRef.current.overlays.find((o) => o.kind === "text")?.text || "");
        const glimpseText = [cardText.trim(), hashtagText].filter(Boolean).join("\n").slice(0, 300);
        const r = await api<{ glimpse_id?: string }>("/glimpses", {
          method: "POST",
          body: {
            media_path: primary?.media_path || undefined,
            text: glimpseText,
            bg, audience: audience === "close" ? "close" : "all", stickers, edit: glimpseEdit, idempotency_key: keyFor("glimpse"),
          },
        });
        if (!r?.glimpse_id) throw new Error("Glimpse was not published. Retry to finish it.");
        markPublished("glimpse");
      }
      if (pending.includes("loopz")) {
        if (!clipPayload.length) throw new Error("Record or import at least one clip first");
        const crop = editRef.current.transform.cropAspect;
        const aspect = crop === "16:9" ? "16:9" : crop === "1:1" ? "1:1" : crop === "4:5" ? "4:5" : "9:16";
        const mergedStudio: any = {
          aspect, loop: true, seamless_loop: true, layout, lighting: lighting === "none" ? null : lighting,
          green_screen: teleportGreen, remove_bg: teleportRemove, noise_reduction: noiseReduction, beat_sync: beatSync,
          music_volume: music?.volume ?? 0.7, original_volume: editRef.current.video.originalVolume ?? 1,
          voiceover_volume: voiceVolume, fade_in: fadeIn, fade_out: fadeOut,
          speed: editRef.current.video.speed ?? 1, transition: editRef.current.video.transition ?? "none",
          reverse: activeClip?.reverse ?? false,
          captions, captions_enabled: !!captions.length, voiceover_path: voicePath,
          edit: editRef.current,
          clips: clipPayload.map((c, i) => ({ id: `clip_${i}`, media_path: c.media_path, media_type: c.media_type, duration_ms: c.duration_ms, start: c.start, end: c.end, speed: c.speed, reverse: c.reverse })),
          device_clips: clipPayload.map((c) => ({ media_path: c.media_path, media_type: c.media_type, duration_ms: c.duration_ms })),
        };
        const loopzData: any = {
          mode: remixId ? "remix" : "standard", quick_loop: false, category: "lifestyle",
          hashtags: hashtagList, tagged_users: taggedList, location: location.trim() || null, cover: coverPath,
          audience, disclosures, permissions: { comments: true, remix: true, continue: true, download: true, sound_reuse: true, gifts: true },
          captions, captions_enabled: !!captions.length, studio: mergedStudio, pinned: false, archived: false,
          ...(remixId ? { remix_of: { post_id: remixId, layout } } : {}),
        };
        setProgress((p) => Math.max(p, 93));
        const endpoint = remixId ? `/loopz/${remixId}/remix` : "/loopz";
        const res = await api<any>(endpoint, {
          method: "POST",
          body: { image: primary.media_path, media_path: primary.media_path, caption: caption.trim(), media_type: primaryType, loopz: loopzData, music: musicFor("loopz"), clips: clipPayload.map((c) => ({ media_path: c.media_path, media_type: c.media_type, duration_ms: c.duration_ms, start: c.start, end: c.end, speed: c.speed, reverse: c.reverse })), idempotency_key: keyFor("loopz") },
        });
        if (!res?.post_id) throw new Error("LOOPZ was not published. Retry to finish it.");
        markPublished("loopz", res.post_id);
      }
      setProgress(100);
      draftDoneRef.current = true;
      await storage.removeItem(draftKey).catch(() => {});
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
      qc.invalidateQueries({ queryKey: ["glimpse-feed"] });
      qc.invalidateQueries({ queryKey: ["loopz-feed"] });
      qc.invalidateQueries({ queryKey: ["loopz-analytics"] });
      qc.invalidateQueries({ queryKey: ["user"] });
      toast(enabled.length > 1 ? `Published to ${enabled.map((t) => TARGET_LABEL[t]).join(", ")}` : "Published!");
      if (publishedLoopzRef.current) router.replace(`/loopz?start=${publishedLoopzRef.current}` as any);
      else router.replace("/" as any);
    } catch (e: any) {
      const msg = e?.message || "Couldn't publish. Check your connection and try again.";
      setPublishError(msg); toast(msg);
      setBusy(""); setProgress(0);
    }
  };

  // ---- render helpers ----
  const formatIndex = FORMATS.findIndex((f) => f.id === format);
  const canvasRatio = formatAspect(format, edit.transform.cropAspect);
  let canvasW = Math.max(120, (previewBox.w || winW - 8) - (railOpen ? 46 : 0));
  let canvasH = canvasW / canvasRatio;
  if (previewBox.h > 0 && canvasH > previewBox.h) { canvasH = previewBox.h; canvasW = canvasH * canvasRatio; }
  const camGranted = !!camPerm?.granted && !camError;
  const recProgress = recordLimit > 0 ? clamp(recSec / recordLimit, 0, 1) : 0;
  const camRailItems: { id: string; icon: any; label: string; active?: boolean; onPress: () => void; testID: string }[] = [
    { id: "flip", icon: "camera-reverse-outline", label: "Switch camera", onPress: flipCamera, testID: "studio-cam-flip" },
    { id: "flash", icon: flash === "off" ? "flash-off-outline" : "flash-outline", label: `Flash ${flash}`, active: flash !== "off", onPress: cycleFlash, testID: "studio-cam-flash" },
    { id: "lighting", icon: "sunny-outline", label: "Lighting", active: lighting !== "none", onPress: () => setCamControl(camControl === "lighting" ? null : "lighting"), testID: "studio-cam-lighting" },
    { id: "zoom", icon: "search-outline", label: "Zoom", active: zoom > 0, onPress: () => setCamControl(camControl === "zoom" ? null : "zoom"), testID: "studio-cam-zoom" },
    { id: "exposure", icon: "contrast-outline", label: "Focus marker & exposure", active: exposure !== 0, onPress: () => setCamControl(camControl === "exposure" ? null : "exposure"), testID: "studio-cam-exposure" },
    { id: "timer", icon: "timer-outline", label: `Timer ${countdown}s`, active: countdown > 0, onPress: () => setCamControl(camControl === "timer" ? null : "timer"), testID: "studio-cam-timer" },
    { id: "speed", icon: "speedometer-outline", label: `Speed ${recSpeed}×`, active: recSpeed !== 1, onPress: () => setCamControl(camControl === "speed" ? null : "speed"), testID: "studio-cam-speed" },
    { id: "hands", icon: "hand-left-outline", label: "Hands-free recording", active: handsFree, onPress: toggleHandsFree, testID: "studio-cam-handsfree" },
    { id: "mode", icon: captureMode === "video" ? "videocam-outline" : "camera-outline", label: captureMode === "video" ? "Switch to photo" : "Switch to video", active: captureMode === "photo", onPress: () => setCapture(captureMode === "video" ? "photo" : "video"), testID: "studio-cam-mode" },
    { id: "mirror", icon: "swap-horizontal-outline", label: "Mirror front camera", active: mirror, onPress: () => setMirror((m) => !m), testID: "studio-cam-mirror" },
    { id: "quality", icon: "sparkles-outline", label: `Quality ${quality}`, onPress: () => setCamControl(camControl === "quality" ? null : "quality"), testID: "studio-cam-quality" },
  ];

  const renderCamControl = () => {
    if (!camControl) return null;
    return (
      <View style={st.camPanel} testID={`studio-cam-panel-${camControl}`}>
        <View style={st.rowBetween}>
          <Text style={st.panelMiniTitle}>{camControl === "lighting" ? "Lighting" : camControl === "zoom" ? "Zoom" : camControl === "exposure" ? "Focus marker & exposure" : camControl === "timer" ? "Countdown timer" : camControl === "speed" ? "Recording speed" : "Recording quality"}</Text>
          <Pressable testID="studio-cam-panel-close" onPress={() => setCamControl(null)} hitSlop={8}><Icon name="close" size={16} color={INK} /></Pressable>
        </View>
        {camControl === "lighting" && (
          <>
            <View style={st.wrapRow}>{LIGHTING.map((l) => <ActionChip key={l.id} label={l.label} active={lighting === l.id} onPress={() => chooseLighting(l.id)} testID={`studio-lighting-${l.id}`} />)}</View>
            <ActionChip label="Fill light / torch" icon="flashlight-outline" active={torch} onPress={toggleTorch} testID="studio-cam-torch" />
          </>
        )}
        {camControl === "zoom" && (
          <>
            <SliderRow label="Zoom" value={zoom} onChange={(v) => setZoom(clamp(round2(v), 0, 1))} format={(v) => `${(1 + v * 3).toFixed(1)}×`} />
            <View style={st.wrapRow}><ActionChip label="1×" onPress={() => setZoom(0)} /><ActionChip label="2×" onPress={() => setZoom(0.33)} /><ActionChip label="3×" onPress={() => setZoom(0.66)} /><ActionChip label="4×" onPress={() => setZoom(1)} /></View>
          </>
        )}
        {camControl === "exposure" && (
          <>
            <SliderRow label="Exposure" value={exposure} min={-1} max={1} step={0.1} onChange={(v) => { const val = round2(v); setExposure(val); commitEdit((e) => ({ ...e, adjustments: { ...e.adjustments, exposure: val } })); }} format={(v) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`} />
            <Text style={st.hint}>Tap the preview to place a focus marker. Exposure is saved as an edit adjustment; hardware focus stays on your device camera.</Text>
          </>
        )}
        {camControl === "timer" && (
          <>
            <View style={st.wrapRow}>{COUNTDOWNS.map((c) => <ActionChip key={c} label={c === 0 ? "Off" : `${c}s`} active={countdown === c} onPress={() => setCountdown(c)} testID={`studio-countdown-${c}`} />)}</View>
            <Text style={st.fieldLabel}>Maximum clip length</Text>
            <View style={st.wrapRow}>{RECORD_LIMITS.map((l) => <ActionChip key={l.sec} label={l.label} active={recordLimit === l.sec} onPress={() => setRecordLimit(l.sec)} testID={`studio-limit-${l.sec}`} />)}</View>
          </>
        )}
        {camControl === "speed" && (<><View style={st.wrapRow}>{[0.5, 1, 1.5, 2].map((sp) => <ActionChip key={sp} label={`${sp}×`} active={recSpeed === sp} onPress={() => setRecSpeed(sp)} testID={`studio-speed-${sp}`} />)}<ActionChip label="Slow motion" icon="hourglass-outline" active={recSpeed === 0.5} onPress={() => setRecSpeed(0.5)} /></View><Text style={st.hint}>Clip speed applies to the first clip&apos;s playback in Glimpses and LOOPZ. Posts ignore studio edits.</Text></>)}
        {camControl === "quality" && <View style={st.wrapRow}>{(["720p", "1080p", "2160p"] as const).map((q) => <ActionChip key={q} label={q === "2160p" ? "4K" : q} active={quality === q} onPress={() => setQuality(q)} testID={`studio-quality-${q}`} />)}<Text style={st.hint}>Higher quality uses more memory. The camera falls back to a supported size when 4K is unavailable.</Text></View>}
      </View>
    );
  };

  const renderCamera = () => (
    <View style={st.camRoot}>
      {camGranted ? (
        <CameraView
          ref={camRef as any}
          style={StyleSheet.absoluteFill}
          facing={facing}
          mode={captureMode === "video" ? "video" : "picture"}
          flash={captureMode === "photo" ? flash : "off"}
          enableTorch={torch}
          zoom={zoom}
          mirror={mirror && facing === "front"}
          mute={!micPerm?.granted}
          videoQuality={quality}
          onCameraReady={() => { setCamReady(true); setCamError(""); }}
          onMountError={(e: any) => setCamError(String(e?.nativeEvent?.message || e?.message || "Camera preview unavailable"))}
          animateShutter={false}
        />
      ) : (
        <LinearGradient colors={["#101018", "#050508", "#1A130A"]} style={StyleSheet.absoluteFill}>
          <View style={st.camFallback}>
            {camPerm && !camPerm.granted && camPerm.canAskAgain ? (
              <>
                <Icon name="camera-outline" size={38} color={GOLD} />
                <Text style={st.fallbackTitle}>Camera access needed</Text>
                <Text style={st.fallbackSub}>Allow camera and microphone to record in the studio. You can also import media from your device.</Text>
                <Pressable testID="studio-allow-camera" onPress={async () => { const r = await requestCamPerm(); if (r.granted) { setCamError(""); setCamReady(false); await requestMicPerm().catch(() => {}); } }} style={st.goldBtn}><Text style={st.goldBtnText}>Allow camera</Text></Pressable>
              </>
            ) : camPerm && !camPerm.granted ? (
              <>
                <Icon name="camera-outline" size={38} color={GOLD} />
                <Text style={st.fallbackTitle}>Camera is off</Text>
                <Text style={st.fallbackSub}>Turn on camera access in device settings, or import photos and videos from your device.</Text>
              </>
            ) : !camPerm ? (
              <><ActivityIndicator color={GOLD} /><Text style={st.fallbackSub}>Starting camera…</Text></>
            ) : (
              <>
                <Icon name="videocam-off-outline" size={38} color={GOLD} />
                <Text style={st.fallbackTitle}>Preview not available here</Text>
                <Text style={st.fallbackSub}>{camError || "This browser or device cannot show the camera preview."} Use the device camera or import photos and videos.</Text>
              </>
            )}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
              <Pressable testID="studio-fallback-gallery" onPress={gallery} style={st.goldBtn}><Icon name="images-outline" size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>Import media</Text></Pressable>
              <Pressable testID="studio-fallback-device-camera" onPress={deviceCamera} style={st.softBtn}><Icon name="camera-outline" size={16} color={GOLD_INK} /><Text style={st.softBtnText}>Use device camera</Text></Pressable>
            </View>
          </View>
        </LinearGradient>
      )}

      {camGranted && (
        <>
          <Pressable testID="studio-camera-focus-area" accessibilityLabel="Place focus marker" onPress={onCameraTap} style={StyleSheet.absoluteFill} />
          {!!focusPoint && <View pointerEvents="none" style={[st.focusRing, { left: focusPoint.x - 26, top: focusPoint.y - 26 }]} />}
          <FilterOverlay id={edit.filter} />
          {lighting !== "none" && (
            <LinearGradient pointerEvents="none" style={StyleSheet.absoluteFill} colors={lighting === "neon" ? ["rgba(190,80,255,0.22)", "rgba(50,240,220,0.12)"] : lighting === "candle" ? ["rgba(255,150,60,0.26)", "rgba(255,100,40,0.08)"] : lighting === "studio" ? ["rgba(255,255,255,0.14)", "transparent"] : ["rgba(255,190,90,0.24)", "rgba(255,120,80,0.08)"]} />
          )}
          {exposure !== 0 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: exposure > 0 ? `rgba(255,246,220,${Math.min(0.22, exposure * 0.2)})` : `rgba(0,0,0,${Math.min(0.35, -exposure * 0.3)})` }]} />}
        </>
      )}
      <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.72)", "transparent", "transparent", "rgba(0,0,0,0.82)"]} locations={[0, 0.2, 0.62, 1]} style={StyleSheet.absoluteFill} />

      <View style={[st.camTop, { paddingTop: Math.max(insets.top, 10) + 4 }]}>
        <Pressable testID="studio-close" accessibilityLabel="Close studio" onPress={leaveStudio} style={st.glassRound}><Icon name="close" size={22} color={INK} /></Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={st.camTitle}>Creative Studio</Text>
          <Text numberOfLines={1} style={st.camSub}>{FORMATS[formatIndex]?.label} · {captureMode === "video" ? `${handsFree ? "Hands-free" : "Hold"} video` : "Photo"} · {quality === "2160p" ? "4K" : quality}</Text>
        </View>
        <Pressable testID="studio-text-card" accessibilityLabel="Create text card" onPress={() => { if (clipsRef.current.length) return toast("Edit or publish your clips first, then start a text card"); setStage("edit"); switchFormat("glimpse"); setTool("text"); setPaused(true); }} style={st.glassRound}><Icon name="text" size={20} color={GOLD_INK} /></Pressable>
      </View>

      <View style={[st.camRail, { top: Math.max(insets.top, 10) + 64, bottom: (clips.length ? 322 : 268) + Math.max(insets.bottom, 8) }]}>
        <Pressable testID="studio-cam-rail-toggle" accessibilityLabel={camRailOpen ? "Collapse camera toolbar" : "Expand camera toolbar"} onPress={() => { setCamRailOpen((o) => !o); if (camRailOpen) setCamControl(null); }} style={[st.camRailToggle, camRailOpen && { backgroundColor: "rgba(212,175,55,0.9)" }]}>
          <Icon name={camRailOpen ? "chevron-forward" : "options-outline"} size={18} color={camRailOpen ? LUX.obsidian : INK} />
        </Pressable>
        {camRailOpen && (
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 7, paddingVertical: 6 }}>
            {camRailItems.map((it) => (
              <Pressable key={it.id} testID={it.testID} accessibilityLabel={it.label} accessibilityRole="button" accessibilityState={{ selected: !!it.active }} onPress={it.onPress}
                style={({ pressed }) => [st.camRailBtn, it.active && st.camRailBtnOn, pressed && { opacity: 0.7 }]}>
                <Icon name={it.icon} size={18} color={it.active ? LUX.obsidian : INK} />
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
      {renderCamControl()}

      <View style={[st.camBottom, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
        <View style={{ width: "100%", maxWidth: 520, alignSelf: "center", gap: 8 }}>
          {!!clips.length && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, paddingHorizontal: 2, alignItems: "center" }}>
              {clips.map((c, i) => (
                <Pressable key={c.id} testID={`studio-cam-clip-${i}`} onPress={() => setActiveIdx(i)} style={[st.camClipThumb, i === activeIdx && st.camClipOn]}>
                  {c.type === "image" ? <Image source={{ uri: c.uri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: "rgba(30,26,46,0.9)" }]}><Icon name="videocam" size={16} color={GOLD} /></View>}
                  <Text style={st.camClipNum}>{i + 1}</Text>
                </Pressable>
              ))}
              <Pressable testID="studio-cam-edit-clips" onPress={() => { setStage("edit"); setTool(null); }} style={st.camEditBtn}><Icon name="cut-outline" size={15} color={LUX.obsidian} /><Text style={st.camEditBtnText}>Edit {clips.length}</Text></Pressable>
            </ScrollView>
          )}

          <View {...formatPan.panHandlers} style={st.formatRow}>
            {FORMATS.map((f) => {
              const on = format === f.id;
              return (
                <Pressable key={f.id} testID={`studio-format-${f.id}`} accessibilityRole="button" accessibilityLabel={`${f.label} mode`} accessibilityState={{ selected: on }} onPress={() => switchFormat(f.id)} style={[st.formatBtn, on && st.formatBtnOn]}>
                  <Icon name={f.icon} size={15} color={on ? LUX.obsidian : INK} />
                  <Text style={[st.formatText, on && { color: LUX.obsidian }]}>{f.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 2, paddingVertical: 2 }} testID="studio-filter-carousel">
            {FILTERS.map((f) => {
              const on = edit.filter === f.id;
              return (
                <Pressable key={f.id} testID={`studio-cam-filter-${f.id}`} accessibilityLabel={`${f.name} filter`} accessibilityState={{ selected: on }} onPress={() => commitEdit((e) => ({ ...e, filter: f.id }))} style={{ alignItems: "center", width: 54, gap: 3 }}>
                  <View style={[st.filterTile, on && st.filterTileOn]}>
                    <LinearGradient colors={f.swatch as any} style={StyleSheet.absoluteFill} />
                    <Icon name={f.icon} size={17} color={contrastInk(f.swatch[0])} />
                  </View>
                  <Text numberOfLines={1} style={[st.filterName, on && { color: GOLD }]}>{f.name}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {(recording || countSec !== null) && (
            <View style={st.recordBanner} testID="studio-record-banner">
              <View style={st.recDot} />
              <Text style={st.recTime}>{countSec !== null ? `Starts in ${countSec}` : `${fmtDuration(recSec)} / ${fmtDuration(recordLimit)}`}</Text>
              <View style={st.recTrack}><View style={[st.recFill, { width: `${countSec !== null ? 0 : Math.round(recProgress * 100)}%` }]} /></View>
              {recording && <Pressable testID="studio-record-stop" onPress={stopRecording} style={st.recStop}><Text style={st.recStopText}>Stop</Text></Pressable>}
            </View>
          )}

          <View style={st.captureRow}>
            <Pressable testID="studio-gallery-button" accessibilityLabel="Import photos and videos" onPress={gallery} style={st.sideCaptureBtn}><Icon name="images-outline" size={22} color={INK} /><Text style={st.sideCaptureText}>Import</Text></Pressable>
            <View style={{ alignItems: "center", gap: 4 }}>
              <Pressable
                testID="studio-shutter"
                accessibilityLabel={captureMode === "photo" ? "Take photo" : recording ? "Stop recording" : "Record video"}
                disabled={countSec !== null}
                onPress={captureMode === "photo" ? takePhoto : undefined}
                onPressIn={captureMode === "video" ? shutterPressIn : undefined}
                onPressOut={captureMode === "video" ? shutterPressOut : undefined}
                style={({ pressed }) => [st.shutterOuter, (recording || countSec !== null) && { borderColor: REC_RED }, pressed && { transform: [{ scale: 0.94 }] }]}
              >
                <LinearGradient colors={recording ? ["#FF8C8C", "#E5484D"] : ["#F8E3A0", "#C99A2E"]} style={st.shutterInner}>
                  {captureMode === "photo" ? <View style={st.shutterPhoto} /> : recording ? <View style={st.shutterStop} /> : <View style={st.shutterVideo} />}
                </LinearGradient>
              </Pressable>
              <Text style={st.shutterHint}>{captureMode === "photo" ? "Tap for photo" : recording ? (handsFree ? "Tap to stop" : "Release to stop") : handsFree ? "Tap to record" : "Hold to record"}</Text>
            </View>
            <Pressable testID="studio-handsfree-button" accessibilityLabel="Hands-free recording" accessibilityState={{ selected: handsFree }} onPress={toggleHandsFree} style={[st.sideCaptureBtn, handsFree && st.sideCaptureOn]}>
              <Icon name="hand-left-outline" size={22} color={handsFree ? LUX.obsidian : INK} /><Text style={[st.sideCaptureText, handsFree && { color: LUX.obsidian }]}>Hands-free</Text>
            </Pressable>
          </View>
          <View style={st.camMetaRow}>
            <Text style={st.camMetaText}>{recSpeed}× speed</Text>
            <Text style={st.camMetaText}>{countdown ? `${countdown}s timer` : "No timer"}</Text>
            <Text style={st.camMetaText}>{recordLimit >= 60 ? `${recordLimit / 60} min max` : `${recordLimit}s max`}</Text>
          </View>
        </View>
      </View>

      {countSec !== null && <View pointerEvents="none" style={st.countOverlay}><Text style={st.countNumber}>{countSec === 0 ? "GO" : countSec}</Text><Text style={st.countLabel}>Get ready…</Text></View>}
    </View>
  );

  // ---- editor panels ----
  const selectedTextControls = () => selectedOverlayObj ? overlayControls(selectedOverlayObj) : null;

  const renderToolPanel = () => {
    if (!tool) return null;
    const title = TOOL_TITLES[tool];
    const close = () => { setTool(null); setDrawMode(false); };
    let body: React.ReactNode = null;
    if (tool === "text") {
      body = (
        <>
          <Field testID="studio-text-input" label="Text" value={textDraft} onChangeText={setTextDraft} placeholder="Write a headline or caption…" />
          <Text style={st.fieldLabel}>Color</Text>
          <View style={st.wrapRow}>{TEXT_COLORS.map((c) => <Pressable key={c} accessibilityLabel={`Text color ${c}`} onPress={() => setTextColor(c)} style={[st.swatch, { backgroundColor: c }, textColor === c && { borderColor: GOLD, borderWidth: 2 }]} />)}</View>
          <Text style={st.fieldLabel}>Background</Text>
          <View style={st.wrapRow}>{TEXT_BGS.map((b) => <Pressable key={b} accessibilityLabel={`Text background ${b}`} onPress={() => setTextBg(b)} style={[st.swatch, { backgroundColor: b === "transparent" ? "rgba(255,255,255,0.08)" : b }, textBg === b && { borderColor: GOLD, borderWidth: 2 }]} />)}</View>
          <SliderRow label="Text size" value={textSize} min={12} max={64} step={1} onChange={(v) => setTextSize(Math.round(v))} format={(v) => `${Math.round(v)}px`} />
          <View style={st.wrapRow}>
            <ActionChip label="Bold" active={textBold} onPress={() => setTextBold((b) => !b)} />
            <ActionChip label="Italic" active={textItalic} onPress={() => setTextItalic((i) => !i)} />
          </View>
          <Text style={st.fieldLabel}>Animation</Text>
          <View style={st.wrapRow}>{GLIMPSE_OVERLAY_ANIMATIONS.map((a) => <ActionChip key={a} label={ANIM_LABELS[a] || a} active={textAnim === a} onPress={() => setTextAnim(a)} testID={`studio-text-anim-${a}`} />)}</View>
          <View style={st.wrapRow}>
            <Pressable testID="studio-add-text" onPress={applyTextOverlay} style={st.goldBtn}><Icon name={selectedOverlayObj?.kind === "text" ? "checkmark" : "add"} size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>{selectedOverlayObj?.kind === "text" ? "Update text" : "Add text"}</Text></Pressable>
            {!!selectedOverlayObj && <Pressable onPress={() => removeOverlay(selectedOverlayObj.id)} style={st.softBtn}><Icon name="trash-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>Delete selected</Text></Pressable>}
          </View>
          {selectedTextControls()}
        </>
      );
    } else if (tool === "stickers") {
      body = (
        <>
          <View style={st.wrapRow}>
            <Pressable testID="studio-open-gif" onPress={() => setGifOpen(true)} style={st.goldBtn}><Icon name="film-outline" size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>Add GIF</Text></Pressable>
            {!!selectedOverlayObj && <Pressable onPress={() => removeOverlay(selectedOverlayObj.id)} style={st.softBtn}><Icon name="trash-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>Delete selected</Text></Pressable>}
          </View>
          <Text style={st.fieldLabel}>Emojis</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {EMOJIS.map((e) => <Pressable key={e} testID={`studio-emoji-${e}`} onPress={() => addEmoji(e)} style={st.emojiBtn}><Text style={{ fontSize: 26 }}>{e}</Text></Pressable>)}
          </ScrollView>
          <Text style={st.fieldLabel}>Stickers</Text>
          <View style={st.wrapRow}>{STICKERS.map((s) => <Pressable key={s} testID={`studio-sticker-${s}`} onPress={() => addSticker(s)} style={st.emojiBtn}><Text style={{ fontSize: 26 }}>{s}</Text></Pressable>)}</View>
          {selectedTextControls()}
        </>
      );
    } else if (tool === "music") {
      body = (
        <>
          {music ? (
            <View style={st.audioCard}>
              <Text style={st.audioTitle}>♫ {music.title}</Text>
              <Text style={st.hint}>{music.artist || "VlBΞ music library"} · {fmtDuration(music.start_sec)}–{fmtDuration(music.end_sec)} · {music.license || "licensed"}</Text>
              <View style={st.wrapRow}>
                <Pressable testID="studio-music-change" onPress={() => setLibOpen(true)} style={st.goldBtn}><Icon name="musical-notes" size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>Change track</Text></Pressable>
                <Pressable testID="studio-music-trim" onPress={() => setMusicEditOpen(true)} style={st.softBtn}><Icon name="cut-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>Trim clip</Text></Pressable>
                <Pressable onPress={() => setMusic(null)} style={st.softBtn}><Icon name="trash-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>Remove</Text></Pressable>
              </View>
            </View>
          ) : (
            <Pressable testID="studio-music-open" onPress={() => setLibOpen(true)} style={st.goldBtn}><Icon name="musical-notes" size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>Browse full songs & 30s clips</Text></Pressable>
          )}
          <Text style={st.hint}>Search licensed music, original sounds and effects. Choose a 30-second segment on the interactive waveform. Full songs play as licensed clips within the 30 second limit.</Text>
          <SliderRow label="Music volume" value={music?.volume ?? 0.7} onChange={changeMusicVolume} />
          <ToggleRow label="Pulse beat sync" hint="Align the music clip start and end to the beat grid" value={beatSync} onChange={(v) => { setBeatSync(v); setMusic((m) => (m ? { ...m, beat_sync: v } : m)); }} testID="studio-beat-sync" />
        </>
      );
    } else if (tool === "voice") {
      body = (
        <>
          <Text style={st.hint}>Record a voiceover to create automatic captions. The recording is saved with LOOPZ metadata; feed playback is not available yet.</Text>
          {voiceover ? (
            <View style={{ gap: 8 }}>
              <VoiceBubble src={voiceover.uri} ms={voiceover.ms} testID="studio-voice-preview" />
              <View style={st.wrapRow}>
                <Pressable onPress={() => setRecordingVoice(true)} style={st.softBtn}><Icon name="refresh" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>Re-record</Text></Pressable>
                <Pressable onPress={() => setVoiceover(null)} style={st.softBtn}><Icon name="trash-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>Remove voiceover</Text></Pressable>
              </View>
            </View>
          ) : recordingVoice ? (
            <View style={st.recordBox}>
              <Text style={st.hint}>Tap the mic to record your voiceover, then tap stop when done.</Text>
              <VoiceRecorder onDone={finishVoiceover} />
              <Pressable onPress={() => setRecordingVoice(false)} style={st.softBtn}><Text style={st.softBtnText}>Cancel</Text></Pressable>
            </View>
          ) : (
            <Pressable testID="studio-record-voice" onPress={() => setRecordingVoice(true)} style={st.goldBtn}><Icon name="mic" size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>Record voiceover</Text></Pressable>
          )}
          <SliderRow label="Voiceover volume · saved for later" value={voiceVolume} onChange={(v) => setVoiceVolume(clamp(round2(v), 0, 1))} />
        </>
      );
    } else if (tool === "sfx") {
      body = (
        <>
          <Text style={st.hint}>Tap a sound effect to play it in the studio preview. SFX cues are preview-only and are not saved to published posts.</Text>
          <View style={st.wrapRow}>
            {SFX.map((f) => <ActionChip key={f.key} label={f.title} icon="volume-high-outline" onPress={() => playSfx(f.key, f.title)} testID={`studio-sfx-${f.key}`} />)}
          </View>
          {!!sfxCues.length && (
            <>
              <Text style={st.fieldLabel}>Preview cues (not saved)</Text>
              {sfxCues.map((c) => (
                <View key={c.id} style={st.rowBetween}>
                  <Text style={st.bodyText}>🔊 {c.title} · {fmtDuration(c.at)}</Text>
                  <Pressable onPress={() => setSfxCues((list) => list.filter((x) => x.id !== c.id))} hitSlop={8}><Icon name="close" size={16} color={MUTED} /></Pressable>
                </View>
              ))}
            </>
          )}
          <SliderRow label="Sound effects volume (preview)" value={sfxVolume} onChange={(v) => setSfxVolume(clamp(round2(v), 0, 1))} />
        </>
      );
    } else if (tool === "mixer") {
      body = (
        <>
          <SliderRow label="Music volume" value={music?.volume ?? 0.7} onChange={changeMusicVolume} />
          <SliderRow label="Original video volume" value={edit.video.originalVolume ?? 1} onChange={changeOriginalVolume} />
          <SliderRow label="Voiceover volume · saved for later" value={voiceVolume} onChange={(v) => setVoiceVolume(clamp(round2(v), 0, 1))} />
          <SliderRow label="Sound effects volume (preview)" value={sfxVolume} onChange={(v) => setSfxVolume(clamp(round2(v), 0, 1))} />
          <SliderRow label="Music fade in" value={fadeIn} min={0} max={3} step={0.1} onChange={(v) => setFadeIn(round2(v))} format={(v) => `${v.toFixed(1)}s`} />
          <SliderRow label="Music fade out" value={fadeOut} min={0} max={3} step={0.1} onChange={(v) => setFadeOut(round2(v))} format={(v) => `${v.toFixed(1)}s`} />
          <ToggleRow label="Noise reduction" hint="Saved as a LOOPZ flag; audio is not cleaned yet" value={noiseReduction} onChange={setNoiseReduction} testID="studio-noise-reduction" />
          <ToggleRow label="Pulse beat sync" hint="Align the music clip start and end to the beat grid" value={beatSync} onChange={(v) => { setBeatSync(v); setMusic((m) => (m ? { ...m, beat_sync: v } : m)); }} testID="studio-mixer-beat-sync" />
          <Text style={st.hint}>Music, original audio, fades and Pulse beat sync play in the preview and on LOOPZ. Voiceover playback, noise reduction and Teleport are stored as LOOPZ metadata but not applied yet. Posts ignore studio edits; Glimpses apply filters, effects, overlays, captions, playback speed and music. SFX cues are preview-only.</Text>
        </>
      );
    } else if (tool === "captions") {
      body = (
        <>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
            <Field testID="studio-caption-line" label={`Caption at ${fmtDuration(videoTime)}`} value={captionDraft} onChangeText={setCaptionDraft} placeholder="Type a caption line…" />
            <Pressable testID="studio-add-caption" onPress={addCaption} style={[st.goldBtn, { marginBottom: 2 }]}><Text style={st.goldBtnText}>Add</Text></Pressable>
          </View>
          <Pressable testID="studio-auto-captions" onPress={autoCaptions} style={st.softBtn}><Icon name="sparkles-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>{voiceover ? "Auto captions from voiceover" : "Auto captions (record a voiceover first)"}</Text></Pressable>
          <Text style={st.fieldLabel}>Add mention or hashtag to caption</Text>
          <View style={st.wrapRow}>{hashtags.split(/[\s,]+/).filter(Boolean).map((h) => <ActionChip key={h} label={h.startsWith("#") ? h : `#${h}`} onPress={() => { const tag = h.replace(/^#+/, ""); setHashtags((x) => x.replace(new RegExp(`#?${tag}`, "i"), "").trim()); }} icon="close" />)}</View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Field testID="studio-mention-input" value={tagged.split(/[,\s]+/).filter(Boolean).slice(-1)[0] ? `@${tagged.split(/[,\s]+/).filter(Boolean).slice(-1)[0]}` : ""} onChangeText={(v) => setTagged((t) => { const parts = t.split(/[,\s]+/).filter(Boolean); if (!parts.length) return v.replace(/^@+/, ""); return [...parts.slice(0, -1), v.replace(/^@+/, "")].join(", "); })} placeholder="@mention" />
            <Field testID="studio-hashtag-input" value={hashtags.split(/[\s,]+/).filter(Boolean).slice(-1)[0] ? `#${hashtags.split(/[\s,]+/).filter(Boolean).slice(-1)[0].replace(/^#+/, "")}` : ""} onChangeText={(v) => setHashtags((h) => { const parts = h.split(/[\s,]+/).filter(Boolean); if (!parts.length) return v.replace(/^#+/, ""); return [...parts.slice(0, -1), v.replace(/^#+/, "")].join(" "); })} placeholder="#hashtag" />
          </View>
          <View style={st.wrapRow}>
            <ActionChip label="Add mention to caption" icon="at-outline" onPress={() => addMentionOrTag(tagged.split(/[,\s]+/).filter(Boolean).slice(-1)[0] || "", "mention")} />
            <ActionChip label="Add hashtag to caption" icon="pricetag-outline" onPress={() => addMentionOrTag(hashtags.split(/[\s,]+/).filter(Boolean).slice(-1)[0] || "", "hashtag")} />
          </View>
          {captions.map((c, i) => (
            <View key={`${i}-${c.t}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={st.captionTime}>{fmtDuration(c.t)}</Text>
              <TextInput value={c.text} onChangeText={(t) => setCaptions((list) => list.map((x, idx) => (idx === i ? { ...x, text: t } : x)))} style={[st.input, { flex: 1, minHeight: 40 }]} />
              <Pressable testID={`studio-caption-remove-${i}`} onPress={() => setCaptions((list) => list.filter((_, idx) => idx !== i))} hitSlop={8}><Icon name="trash-outline" size={16} color={colors.error} /></Pressable>
            </View>
          ))}
          {!captions.length && <Text style={st.hint}>Add lines at the playhead or auto-caption your voiceover. Captions save to LOOPZ and become timed text layers on Glimpses.</Text>}
        </>
      );
    } else if (tool === "draw") {
      body = (
        <>
          <ToggleRow label="Draw on the video" hint="Drag on the preview with your finger or mouse" value={drawMode} onChange={(v) => { setDrawMode(v); setDrawPoints([]); setSelectedOverlay(null); }} testID="studio-draw-toggle" />
          <Text style={st.fieldLabel}>Brush color</Text>
          <View style={st.wrapRow}>{DRAW_COLORS.map((c) => <Pressable key={c} accessibilityLabel={`Drawing color ${c}`} onPress={() => setDrawColor(c)} style={[st.swatch, { backgroundColor: c }, drawColor === c && { borderColor: GOLD, borderWidth: 2 }]} />)}</View>
          <SliderRow label="Brush size" value={drawWidth} min={2} max={28} step={1} onChange={(v) => setDrawWidth(Math.round(v))} format={(v) => `${Math.round(v)}px`} />
          <View style={st.wrapRow}>
            <ActionChip label="Clear drawings" icon="trash-outline" onPress={() => commitEdit((e) => ({ ...e, overlays: e.overlays.filter((o) => o.kind !== "drawing") }))} />
            <ActionChip label="Done drawing" icon="checkmark" onPress={() => { setDrawMode(false); setDrawPoints([]); }} />
          </View>
          <Text style={st.hint}>Each stroke is a layer. Drag overlays when drawing is off; pinch to resize or rotate.</Text>
        </>
      );
    } else if (tool === "filters") {
      body = (
        <>
          <FilterPicker value={edit.filter} level={12} onChange={(id, locked) => { if (locked) return toast("Level up to unlock this filter in live streams"); commitEdit((e) => ({ ...e, filter: id })); }} />
          <Text style={st.fieldLabel}>Glow & beauty</Text>
          <View style={st.wrapRow}>
            {[{ id: "glow", label: "Natural Glow" }, { id: "porcelain", label: "Porcelain" }, { id: "softfocus", label: "Soft Focus" }, { id: "golden", label: "Golden" }, { id: "none", label: "Off" }].map((g) => <ActionChip key={g.id} label={g.label} active={edit.filter === g.id} onPress={() => commitEdit((e) => ({ ...e, filter: g.id }))} testID={`studio-glow-${g.id}`} />)}
          </View>
          <Text style={st.fieldLabel}>Adjustments</Text>
          {([["brightness", "Brightness"], ["contrast", "Contrast"], ["saturation", "Saturation"], ["exposure", "Exposure"], ["warmth", "Warmth"], ["sharpness", "Sharpness"]] as const).map(([key, label]) => (
            <SliderRow key={key} label={label} value={edit.adjustments[key]} min={-1} max={1} step={0.05} format={(v) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`}
              onChange={(v) => commitEdit((e) => ({ ...e, adjustments: { ...e.adjustments, [key]: round2(v) } }))} />
          ))}
          <Text style={st.fieldLabel}>Cinematic color looks</Text>
          <View style={st.wrapRow}>{VIBE_LOOKS.map((look) => <ActionChip key={look.id} label={look.label} onPress={() => applyVibeLook(look)} testID={`studio-vibelook-${look.id}`} />)}</View>
        </>
      );
    } else if (tool === "effects") {
      body = (
        <>
          <Text style={st.fieldLabel}>Film effects</Text>
          <View style={st.wrapRow}>{GLIMPSE_EFFECTS.map((ef) => { const on = edit.effects.includes(ef); return <ActionChip key={ef} label={ef[0].toUpperCase() + ef.slice(1)} active={on} onPress={() => commitEdit((e) => ({ ...e, effects: on ? e.effects.filter((x) => x !== ef) : [...e.effects, ef] }))} testID={`studio-effect-${ef}`} />; })}</View>
          <Text style={st.fieldLabel}>Vibe FX</Text>
          <View style={st.wrapRow}>{VIBE_LOOKS.map((look) => <ActionChip key={look.id} label={`Vibe FX · ${look.label}`} onPress={() => applyVibeLook(look)} testID={`studio-vibefx-${look.id}`} />)}</View>
          <Text style={st.fieldLabel}>AR-style animated layers</Text>
          <View style={st.wrapRow}>
            <ActionChip label="✨ Sparkle burst" icon="sparkles-outline" onPress={() => { for (let i = 0; i < 5; i++) addOverlay({ kind: "emoji", text: "✨", size: 30, x: 0.1 + i * 0.16, y: 0.2 + (i % 2) * 0.22, animation: "float" }); toast("Sparkle animated layer added"); }} testID="studio-ar-sparkles" />
            <ActionChip label="💖 Hearts" icon="heart-outline" onPress={() => { for (let i = 0; i < 4; i++) addOverlay({ kind: "emoji", text: "💖", size: 34, x: 0.14 + i * 0.19, y: 0.28 + (i % 2) * 0.18, animation: "pulse" }); toast("Heart animated layer added"); }} testID="studio-ar-hearts" />
            <ActionChip label="🎉 Confetti" icon="sparkles-outline" onPress={() => { for (let i = 0; i < 6; i++) addOverlay({ kind: "emoji", text: "🎉", size: 30, x: 0.08 + i * 0.14, y: 0.16 + (i % 3) * 0.18, animation: "float" }); toast("Confetti animated layer added"); }} testID="studio-ar-confetti" />
          </View>
          <Text style={st.hint}>AR-style layers add animated emoji over the video. Face tracking and live AR masks are not available in this build.</Text>
          <Text style={st.fieldLabel}>Teleport backgrounds</Text>
          <ToggleRow label="Green screen replacement" hint="Saved as a LOOPZ flag; background replacement is not applied yet" value={teleportGreen} onChange={setTeleportGreen} testID="studio-teleport-green" />
          <ToggleRow label="Background removal" hint="Saved as a LOOPZ flag; background removal is not applied yet" value={teleportRemove} onChange={setTeleportRemove} testID="studio-teleport-remove" />
          <Text style={st.hint}>Vibe FX, Glow and film effects render live and are saved to Glimpses and LOOPZ. Teleport flags are saved on LOOPZ; current playback does not replace backgrounds yet.</Text>
        </>
      );
    } else if (tool === "edit") {
      body = (
        <>
          <ToggleRow label="Show multitrack timeline" hint="Video, text, music and voiceover tracks" value={timelineOpen} onChange={(v) => { setTimelineOpen(v); if (v) setTool(null); }} testID="studio-timeline-toggle" />
          {clips.length > 0 && (
            <>
              <Text style={st.fieldLabel}>Clips ({clips.length})</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {clips.map((c, i) => (
                  <Pressable key={c.id} testID={`studio-clip-${i}`} onPress={() => setActiveIdx(i)} style={[st.clipCard, i === Math.min(activeIdx, clips.length - 1) && st.clipCardOn]}>
                    {c.type === "image" ? <Image source={{ uri: c.uri }} style={st.clipThumb} contentFit="cover" /> : <View style={[st.clipThumb, { alignItems: "center", justifyContent: "center", backgroundColor: "rgba(30,26,46,0.9)" }]}><Icon name="videocam" size={20} color={GOLD} /><Text style={st.clipDur}>{fmtDuration(Math.max(0.1, ((c.end ?? (clipDurs[c.id] ?? (c.durationMs && c.durationMs > 500 ? c.durationMs / 1000 : 0))) - (c.start ?? 0)) / (c.speed ?? 1)))}</Text></View>}
                    <Text style={st.clipName}>Clip {i + 1}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              <View style={st.wrapRow}>
                <ActionChip label="Move earlier" icon="chevron-back" onPress={() => moveClip(Math.min(activeIdx, clips.length - 1), -1)} testID="studio-clip-left" />
                <ActionChip label="Move later" icon="chevron-forward" onPress={() => moveClip(Math.min(activeIdx, clips.length - 1), 1)} testID="studio-clip-right" />
                <ActionChip label="Split at playhead" icon="cut-outline" onPress={splitActive} testID="studio-split" />
                <ActionChip label="Trim start +0.5s" onPress={() => trimActive("start", 0.5)} testID="studio-trim-start-plus" />
                <ActionChip label="Trim start −0.5s" onPress={() => trimActive("start", -0.5)} testID="studio-trim-start-minus" />
                <ActionChip label="Trim end −0.5s" onPress={() => trimActive("end", -0.5)} testID="studio-trim-end-minus" />
                <ActionChip label="Trim end +0.5s" onPress={() => trimActive("end", 0.5)} testID="studio-trim-end-plus" />
                <ActionChip label="Remove clip" icon="trash-outline" onPress={() => removeClip(Math.min(activeIdx, clips.length - 1))} testID="studio-clip-remove" />
              </View>
              <Text style={st.fieldLabel}>Playback speed · slow motion & fast motion</Text>
              <View style={st.wrapRow}>{SPEEDS.map((sp) => <ActionChip key={sp} label={`${sp}×`} active={Math.abs((activeClip?.speed ?? 1) - sp) < 0.01} onPress={() => setSpeed(sp)} testID={`studio-speed-${sp}`} />)}</View>
              <View style={st.wrapRow}>
                <ActionChip label={activeClip?.reverse ? "Bounce reverse: on" : "Bounce: forward + reverse"} active={!!activeClip?.reverse} icon="swap-horizontal" onPress={reverseActive} testID="studio-bounce" />
                <ActionChip label="VibeCut · trim edges" icon="cut-outline" onPress={() => vibeCut("edges")} testID="studio-vibecut-edges" />
                <ActionChip label="VibeCut · keep middle 15s" icon="flash-outline" onPress={() => vibeCut("highlight")} testID="studio-vibecut-highlight" />
              </View>
              <Text style={st.hint}>VibeCut uses trim presets (start and end edges, or centered 15s), not scene or pause detection. Extra clips, trims, split and bounce are saved as metadata but current playback shows the first clip only. Playback speed applies to the first clip on Glimpses and LOOPZ; Posts ignore studio edits.</Text>
              <Text style={st.fieldLabel}>Transitions</Text>
              <View style={st.wrapRow}>{GLIMPSE_TRANSITIONS.map((tr) => <ActionChip key={tr} label={tr === "none" ? "None" : tr[0].toUpperCase() + tr.slice(1)} active={(edit.video.transition || "none") === tr} onPress={() => commitEdit((e) => ({ ...e, video: { ...e.video, transition: tr } }))} testID={`studio-transition-${tr}`} />)}</View>
            </>
          )}
          {!clips.length && <Text style={st.hint}>Add a photo or video to trim, split and change speed.</Text>}
        </>
      );
    } else if (tool === "layout") {
      body = (
        <>
          <Text style={st.fieldLabel}>Frame format & crop</Text>
          <View style={st.wrapRow}>{GLIMPSE_CROPS.map((c) => <ActionChip key={c} label={c === "original" ? "Original" : c} active={edit.transform.cropAspect === c} onPress={() => commitEdit((e) => ({ ...e, transform: { ...e.transform, cropAspect: c } }))} testID={`studio-crop-${c}`} />)}</View>
          <Text style={st.fieldLabel}>Splitz layouts</Text>
          <View style={st.wrapRow}>
            {[{ id: "single", label: "Single" }, { id: "pip", label: "Picture-in-picture" }, { id: "split_screen", label: "Split screen" }, { id: "side_by_side", label: "Sync side by side" }].map((l) => <ActionChip key={l.id} label={l.label} active={layout === l.id} onPress={() => setLayout(l.id)} testID={`studio-layout-${l.id}`} />)}
          </View>
          <View style={st.wrapRow}>
            <ActionChip label="Flip horizontal" active={edit.transform.flipH} onPress={() => commitEdit((e) => ({ ...e, transform: { ...e.transform, flipH: !e.transform.flipH } }))} />
            <ActionChip label="Make square" onPress={() => commitEdit((e) => ({ ...e, transform: { ...e.transform, cropAspect: "1:1" } }))} />
            <ActionChip label="Make vertical 9:16" onPress={() => commitEdit((e) => ({ ...e, transform: { ...e.transform, cropAspect: "9:16" } }))} />
          </View>
          <SliderRow label="Zoom / scale" value={edit.transform.scale} min={0.5} max={2} step={0.05} onChange={(v) => commitEdit((e) => ({ ...e, transform: { ...e.transform, scale: round2(v) } }))} format={(v) => `${v.toFixed(2)}×`} />
          <Text style={st.hint}>Crop, scale and flip apply to Glimpses and LOOPZ. Splitz layout is saved as metadata; current playback does not compose split screens or PiP.</Text>
        </>
      );
    } else if (tool === "vibe") {
      body = (
        <>
          <Text style={st.sectionTitle}>VibeShift</Text>
          <View style={st.wrapRow}>{VIBE_LOOKS.map((look) => <ActionChip key={look.id} label={look.label} onPress={() => applyVibeLook(look)} testID={`studio-vibeshift-${look.id}`} />)}</View>
          <Text style={st.sectionTitle}>VibeCut · trim-based</Text>
          <View style={st.wrapRow}>
            <ActionChip label="Trim start & end edges" icon="cut-outline" onPress={() => vibeCut("edges")} testID="studio-vibe-vibecut-edges" />
            <ActionChip label="Keep middle 15s" icon="flash-outline" onPress={() => vibeCut("highlight")} testID="studio-vibe-vibecut-highlight" />
          </View>
          <Text style={st.hint}>VibeCut uses automatic trim presets (edges or centered 15s), not scene or pause detection.</Text>
          <Text style={st.sectionTitle}>VibeLayers</Text>
          {edit.overlays.length ? edit.overlays.map((o, i) => (
            <Pressable key={o.id} onPress={() => selectOverlay(o.id)} style={[st.overlayRow, selectedOverlay === o.id && { borderColor: GOLD }]}>
              <Icon name={o.kind === "drawing" ? "brush-outline" : o.kind === "gif" ? "film-outline" : o.kind === "text" ? "text-outline" : "happy-outline"} size={15} color={GOLD} />
              <Text numberOfLines={1} style={[st.bodyText, { flex: 1 }]}>{o.kind === "gif" ? "GIF layer" : o.kind === "drawing" ? "Drawing layer" : o.text || "Layer"} {i + 1}</Text>
              <Pressable onPress={() => removeOverlay(o.id)} hitSlop={8}><Icon name="trash-outline" size={15} color={colors.error} /></Pressable>
            </Pressable>
          )) : <Text style={st.hint}>Add text, stickers or a drawing to create visual layers.</Text>}
          <Text style={st.hint}>Audio layers: music {music ? `on (${Math.round((music.volume ?? 0.7) * 100)}%)` : "off"} · original {Math.round((edit.video.originalVolume ?? 1) * 100)}% · voiceover {voiceover ? "saved" : "off"}. SFX play in preview only. Open the mixer to edit each layer.</Text>
          <ActionChip label="Open audio mixer" icon="options-outline" onPress={() => setTool("mixer")} />
          <Text style={st.sectionTitle}>VibeMotion · animated layer presets</Text>
          {selectedOverlayObj && selectedOverlayObj.kind !== "drawing" ? (
            <>
              <Text style={st.hint}>Apply a motion preset to the selected text, sticker or emoji layer. Drag it anywhere on the video.</Text>
              <View style={st.wrapRow}>{GLIMPSE_OVERLAY_ANIMATIONS.filter((a) => a !== "none").map((a) => <ActionChip key={a} label={ANIM_LABELS[a] || a} active={selectedOverlayObj.animation === a} onPress={() => { patchOverlay(selectedOverlayObj.id, { animation: a }); toast(`VibeMotion: ${ANIM_LABELS[a] || a}`); }} testID={`studio-motion-${a}`} />)}</View>
            </>
          ) : <Text style={st.hint}>Select a text or sticker layer on the preview, or add one with the VibeMotion presets below.</Text>}
          <View style={st.wrapRow}>
            <ActionChip label="Floating ✨" icon="sparkles-outline" onPress={() => addMotionOverlay("✨", "float")} testID="studio-motion-float" />
            <ActionChip label="Pulsing 💖" icon="heart-outline" onPress={() => addMotionOverlay("💖", "pulse")} testID="studio-motion-pulse" />
            <ActionChip label="Pop 💎" icon="diamond-outline" onPress={() => addMotionOverlay("💎", "pop")} testID="studio-motion-pop" />
          </View>
          <Text style={st.hint}>VibeMotion presets add animated emoji layers at fixed positions. Face and object tracking are not available in this build.</Text>
          <Text style={st.sectionTitle}>VibeSound</Text>
          <ActionChip label="Open VibeSound mixer" icon="musical-notes-outline" onPress={() => setTool("mixer")} testID="studio-vibesound" />
          <Text style={st.sectionTitle}>VibePresets</Text>
          <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
            <Field testID="studio-preset-name" label="Preset name" value={presetName} onChangeText={setPresetName} placeholder="e.g. Golden vlog" />
            <Pressable testID="studio-preset-save" onPress={savePreset} style={[st.goldBtn, { marginBottom: 2 }]}><Text style={st.goldBtnText}>Save</Text></Pressable>
          </View>
          <View style={st.wrapRow}>
            {presets.map((p) => (
              <View key={p.name} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <ActionChip label={p.name} onPress={() => applyPreset(p)} testID={`studio-preset-apply-${p.name}`} />
                <Pressable onPress={() => removePreset(p.name)} hitSlop={8}><Icon name="close" size={14} color={MUTED} /></Pressable>
              </View>
            ))}
            {!presets.length && <Text style={st.hint}>Saved presets appear here.</Text>}
          </View>
          <Text style={st.sectionTitle}>VibeCollab</Text>
          <Field testID="studio-collab-title" label="Shared draft title" value={collabTitle} onChangeText={setCollabTitle} placeholder="e.g. Sunday dance" />
          <Field testID="studio-collab-invited" label="Invite creators (@names)" value={collabInvited} onChangeText={setCollabInvited} placeholder="@maya, @leo" />
          <View style={st.wrapRow}>
            <ActionChip label="Create shared draft" icon="people-outline" onPress={startTogether} testID="studio-collab-create" />
            {!!togetherId && <ActionChip label="Open collaborative studio" icon="open-outline" onPress={() => router.push(`/loopz/create?mode=together&together_id=${togetherId}` as any)} testID="studio-collab-open" />}
          </View>
          {!!togetherId && <Text style={st.hint}>Share code {togetherId}. Invited creators can add clips from Loop Together.</Text>}
          <Text style={st.sectionTitle}>Remix & Sync</Text>
          <Field testID="studio-remix-input" label="Remix a LOOPZ or post ID" value={remixInput} onChangeText={setRemixInput} placeholder="post_… or paste a link" />
          <View style={st.wrapRow}>
            <ActionChip label={remixId ? `Remix source: ${remixTitle || remixId}` : "Load remix source"} icon="git-compare-outline" active={!!remixId} onPress={loadRemix} testID="studio-remix-load" />
            {!!remixId && <ActionChip label="Clear remix" icon="close" onPress={() => { setRemixId(""); setRemixTitle(""); }} />}
            <ActionChip label="Sync side by side" icon="browsers-outline" active={layout === "side_by_side"} onPress={() => { setLayout("side_by_side"); toast("Sync layout tag set to side by side. Current LOOPZ playback shows the first clip only."); }} testID="studio-sync" />
            <ActionChip label="DualView" icon="camera-reverse-outline" active={layout === "picture_in_picture"} onPress={() => { setLayout("picture_in_picture"); setTargets((t) => ({ ...t, loopz: true })); setStage("camera"); setFacing("front"); setCapture("video"); toast("DualView layout tag set. Record the front clip, flip, then record the rear clip. Current LOOPZ playback shows the first clip only."); }} testID="studio-dualview" />
          </View>
          <Text style={st.sectionTitle}>Live to Loopz · clip import</Text>
          <Text style={st.hint}>Direct conversion of a live replay is not available in this build. Save or export a clip from a Saved Live, then import it here to edit and publish.</Text>
          <ActionChip label="Import saved live clip" icon="cloud-download-outline" onPress={gallery} testID="studio-live-import" />
          <Text style={st.hint}>DualView records clips one after another and saves a picture-in-picture layout tag. Simultaneous recording and PiP composition are not available in this build.</Text>
        </>
      );
    } else if (tool === "publish") {
      body = (
        <>
          <Text style={st.fieldLabel}>Publish to</Text>
          <View style={st.wrapRow}>
            <ActionChip label="Posts" icon="image-outline" active={targets.post} onPress={() => togglePublishTarget("post")} testID="studio-target-post" />
            <ActionChip label="Glimpses" icon="aperture-outline" active={targets.glimpse} onPress={() => togglePublishTarget("glimpse")} testID="studio-target-glimpse" />
            <ActionChip label="LOOPZ" icon="film-outline" active={targets.loopz} onPress={() => togglePublishTarget("loopz")} testID="studio-target-loopz" />
          </View>
          <Text style={st.hint}>{hasMedia ? "One upload feeds the selected destinations. Posts and Glimpses use the first clip; LOOPZ receives every clip." : "Text cards publish to Glimpses. Add media to publish to Posts or LOOPZ."}</Text>
          <View style={{ gap: 4 }} testID="studio-publish-scope">
            {!enabledTargets.length && <Text style={st.hint}>Pick a destination to see what it applies.</Text>}
            {enabledTargets.map((t) => (
              <Text key={t} style={st.hint} testID={`studio-publish-scope-${t}`}>
                {t === "post"
                  ? "Posts: first clip only, original media, caption, hashtags and music. Studio edits, audience, tags, location, cover and disclosures are not applied."
                  : t === "glimpse"
                    ? "Glimpses: first clip only with filters, effects, overlays, captions, playback speed, hashtags and music (or a text card). Extra clips, trims, bounce and voiceover are not applied."
                    : "LOOPZ: first clip only with filters, effects, overlays, captions, playback speed, music, cover, audience, hashtags, tags, location and disclosures. Extra clips, trims, bounce, voiceover playback, Teleport, noise reduction and layouts are saved but not shown in current playback."}
              </Text>
            ))}
          </View>
          {(publishedTargetNames.length > 0 || pendingTargetNames.length > 0) && !!enabledTargets.length && (
            <Text style={[st.hint, { color: GOLD }]} testID="studio-publish-progress">
              {publishedTargetNames.length ? `Already published: ${publishedTargetNames.join(", ")}. ` : ""}
              {pendingTargetNames.length ? `${publishError ? "Retry" : "Publish"} sends only: ${pendingTargetNames.join(", ")}.` : "All selected destinations are published."}
            </Text>
          )}
          <Field testID="studio-caption" label={hasMedia ? "Caption" : "Text card"} value={caption} onChangeText={setCaption} placeholder="Write a caption or text card…" multiline />
          <Field testID="studio-publish-hashtags" label="Hashtags · caption/text + LOOPZ tags" value={hashtags} onChangeText={setHashtags} placeholder="#goldenhour #loopz" />
          {targets.loopz && <Field testID="studio-publish-tagged" label="Mentions & tagged people · LOOPZ only" value={tagged} onChangeText={setTagged} placeholder="@maya, @leo" />}
          {targets.loopz && <Field testID="studio-publish-location" label="Location · LOOPZ only" value={location} onChangeText={setLocation} placeholder="Add a place" />}
          <Text style={st.fieldLabel}>Audience</Text>
          <View style={st.wrapRow}>
            {AUDIENCES.map((a) => {
              const supported = !enabledTargets.length || enabledTargets.every((t) => targetSupportsAudience(t, a.id));
              return (
                <View key={a.id} style={!supported ? { opacity: 0.4 } : undefined}>
                  <ActionChip label={a.label} active={audience === a.id} onPress={() => {
                    if (!supported) {
                      const blocked = enabledTargets.filter((t) => !targetSupportsAudience(t, a.id)).map((t) => TARGET_LABEL[t]).join(", ");
                      return toast(`${a.label} does not work for ${blocked}. Change the selected destinations or pick Public.`);
                    }
                    setAudience(a.id);
                  }} testID={`studio-audience-${a.id}`} />
                </View>
              );
            })}
          </View>
          <Text style={st.hint}>Posts are always Public. Glimpses support Public or Close friends. LOOPZ uses your choice.{enabledTargets.length ? ` Applied: ${enabledTargets.map((t) => `${TARGET_LABEL[t]} ${t === "post" ? "Public" : AUDIENCE_LABEL[audience]}`).join(" · ")}.` : ""}</Text>
          {!hasMedia && <Text style={st.fieldLabel}>Text card background</Text>}
          {!hasMedia && <View style={st.wrapRow}>{Object.entries(GLIMPSE_BGS).map(([id, colors]) => <Pressable key={id} accessibilityLabel={`Background ${id}`} onPress={() => setBg(id)} style={[st.bgSwatch, bg === id && { borderColor: GOLD, borderWidth: 2 }]}><LinearGradient colors={colors as any} style={StyleSheet.absoluteFill} /></Pressable>)}</View>}
          {hasMedia && targets.loopz && (
            <>
              <Text style={st.fieldLabel}>Cover image · LOOPZ only</Text>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                {!!coverAsset && <Image source={{ uri: coverAsset.uri }} style={st.coverThumb} contentFit="cover" />}
                <Pressable testID="studio-pick-cover" onPress={pickCover} style={st.softBtn}><Icon name="image-outline" size={15} color={GOLD_INK} /><Text style={st.softBtnText}>{coverAsset ? "Change cover" : "Choose cover"}</Text></Pressable>
                {!!coverAsset && <Pressable onPress={() => setCoverAsset(null)} style={st.softBtn}><Text style={st.softBtnText}>Remove</Text></Pressable>}
              </View>
            </>
          )}
          {targets.loopz && (
            <>
              <Text style={st.fieldLabel}>Partnership & content disclosures · LOOPZ only</Text>
              <View style={st.wrapRow}>
                {[{ id: "paid_partnership", label: "Paid partnership" }, { id: "ai_generated", label: "AI-generated" }, { id: "sensitive", label: "Sensitive content" }].map((d) => <ActionChip key={d.id} label={d.label} active={disclosures.includes(d.id)} onPress={() => setDisclosures((list) => list.includes(d.id) ? list.filter((x) => x !== d.id) : [...list, d.id])} testID={`studio-disclosure-${d.id}`} />)}
              </View>
            </>
          )}
          {!!publishError && <Text style={st.warn}>{publishError} Retry skips destinations that already succeeded and reuses uploaded clips.</Text>}
          {busy === "publish" && (
            <View style={{ gap: 4 }}>
              <View style={st.progressTrack}><View style={[st.progressFill, { width: `${progress}%` }]} /></View>
              <Text style={st.hint}>{progress < 88 ? `Uploading media… ${progress}%` : progress < 100 ? "Finishing publish…" : "Done"}</Text>
            </View>
          )}
          <Text style={st.hint}>Each destination uses only the fields listed above. Save original clip downloads only the active source file without studio edits.</Text>
          <View style={st.wrapRow}>
            <Pressable testID="studio-save-draft" disabled={busy === "publish"} onPress={() => saveDraft(false)} style={st.softBtn}><Icon name="save-outline" size={16} color={GOLD_INK} /><Text style={st.softBtnText}>Save as draft</Text></Pressable>
            <Pressable testID="studio-save-device" onPress={saveToDevice} style={st.softBtn}><Icon name="download-outline" size={16} color={GOLD_INK} /><Text style={st.softBtnText}>Save original clip</Text></Pressable>
            <Pressable testID="studio-publish-button" disabled={!!busy} onPress={publish} style={[st.goldBtn, !!busy && { opacity: 0.6 }]}>
              {busy === "publish" ? <ActivityIndicator color={LUX.obsidian} size="small" /> : <Icon name="arrow-up" size={16} color={LUX.obsidian} />}
              <Text style={st.goldBtnText}>{publishError ? "Retry publish" : publishedTargetNames.length ? "Publish remaining" : "Publish"}</Text>
            </Pressable>
          </View>
        </>
      );
    }

    return (
      <View style={[st.sheet, { maxHeight: Math.max(280, winH * 0.56), paddingBottom: Math.max(insets.bottom, 10) + 8 }]} testID={`studio-panel-${tool}`}>
        <View style={st.sheetHead}>
          <Text numberOfLines={1} style={st.sheetTitle}>{title}</Text>
          <Pressable testID="studio-panel-close" accessibilityLabel="Close tool" onPress={close} style={st.glassRound}><Icon name="close" size={18} color={INK} /></Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingBottom: 6 }}>
          {body}
        </ScrollView>
      </View>
    );
  };

  const renderTimeline = () => {
    if (!timelineOpen || !clips.length) return null;
    return (
      <View style={[st.timeline, { bottom: Math.max(insets.bottom, 10) + 76 }]} testID="studio-timeline">
        <Text style={st.trackLabel}>VIDEO TRACK · {clips.length} clip{clips.length === 1 ? "" : "s"}</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4, paddingVertical: 2 }}>
          {clips.map((c, i) => (
            <Pressable key={c.id} testID={`studio-timeline-clip-${i}`} onPress={() => { setActiveIdx(i); setVideoTime(0); }} style={[st.tlClip, { width: clamp((c.type === "video" ? (c.end != null && c.start != null ? c.end - c.start : (c.durationMs ? c.durationMs / 1000 : 6)) : 3) / Math.max(1, clips.reduce((sum, x) => sum + (x.type === "video" ? (x.end != null && x.start != null ? x.end - x.start : (x.durationMs ? x.durationMs / 1000 : 6)) : 3), 0)) * 260, 48, 260) }, i === activeIdx && st.tlClipOn]}>
              {c.type === "image" ? <Image source={{ uri: c.uri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <LinearGradient colors={["rgba(212,175,55,0.55)", "rgba(30,26,46,0.92)"]} style={StyleSheet.absoluteFill} />}
              <Text style={st.tlIndex}>{i + 1}</Text>
              {!!c.reverse && <Text style={st.tlBadge}>REV</Text>}
            </Pressable>
          ))}
        </ScrollView>
        <Text style={st.trackLabel}>OVERLAY TRACK · {edit.overlays.length}</Text>
        <View style={st.trackLane}>
          {edit.overlays.length ? edit.overlays.slice(0, 6).map((o) => <Pressable key={o.id} onPress={() => selectOverlay(o.id)} style={st.overlayLaneItem}><Text numberOfLines={1} style={st.trackBarText}>{o.kind === "gif" ? "GIF" : o.kind === "drawing" ? "Draw" : o.text || "Overlay"}</Text></Pressable>) : <Text style={st.trackEmpty}>No text or stickers yet</Text>}
        </View>
        <Text style={st.trackLabel}>MUSIC · VOICEOVER</Text>
        <View style={st.trackLane}>
          {music ? <View style={[st.trackBar, { width: "46%", backgroundColor: "rgba(212,175,55,0.5)" }]}><Text numberOfLines={1} style={st.trackBarText}>♫ {music.title}</Text></View> : null}
          {voiceover ? <View style={[st.trackBar, { width: "28%", backgroundColor: "rgba(96,165,250,0.45)" }]}><Text numberOfLines={1} style={st.trackBarText}>🎙 {fmtDuration(voiceover.ms / 1000)}</Text></View> : null}
          {!music && !voiceover && <Text style={st.trackEmpty}>No audio layers yet</Text>}
        </View>
      </View>
    );
  };

  const renderEditor = () => (
    <KeyboardAvoidingView style={st.editRoot} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <LinearGradient pointerEvents="none" colors={["rgba(212,175,55,0.1)", "transparent", "rgba(80,60,160,0.08)"]} style={StyleSheet.absoluteFill} />
      <View style={[st.editHeader, { paddingTop: Math.max(insets.top, 10) + 2 }]}>
        <Pressable testID="studio-back-camera" accessibilityLabel="Back to camera" onPress={() => { setStage("camera"); setTool(null); setDrawMode(false); }} style={st.glassRound}><Icon name="camera-outline" size={20} color={INK} /></Pressable>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={st.editTitle}>{clips.length > 1 ? `${clips.length} clips · Edit` : hasMedia ? "Edit preview" : "Text card"}</Text>
          <Text numberOfLines={1} style={st.editSub}>{FORMATS[formatIndex]?.label} · {fmtDuration(videoDur || activeSourceDur)} · {clips.length ? `${clips.length} clip${clips.length === 1 ? "" : "s"}` : "custom background"}</Text>
        </View>
        <Pressable testID="studio-undo" accessibilityLabel="Undo" disabled={!undoStack.length} onPress={undo} style={[st.glassRound, !undoStack.length && { opacity: 0.35 }]}><Icon name="arrow-undo" size={19} color={GOLD_INK} /></Pressable>
        <Pressable testID="studio-redo" accessibilityLabel="Redo" disabled={!redoStack.length} onPress={redo} style={[st.glassRound, !redoStack.length && { opacity: 0.35 }]}><Icon name="arrow-redo" size={19} color={GOLD_INK} /></Pressable>
        <Pressable testID="studio-save-device-top" accessibilityLabel="Save original clip to device" onPress={saveToDevice} style={st.glassRound}><Icon name="download-outline" size={19} color={INK} /></Pressable>
      </View>

      <View style={[st.previewArea, { paddingRight: railOpen ? 46 : 0 }]} onLayout={(e) => setPreviewBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        <View
          testID="studio-canvas"
          style={[st.canvas, { width: canvasW, height: canvasH }]}
          onLayout={(e) => { canvasLayout.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; setCanvasBox(canvasLayout.current); }}
        >
          {hasMedia || caption.trim() || edit.overlays.length > 0 ? (
            <GlimpseRender
              key={activeClip?.id || "text-card"}
              testID="studio-preview"
              uri={activeClip?.uri ?? null}
              mediaType={activeClip?.type ?? "text"}
              bg={bg}
              edit={previewEdit}
              paused={previewPaused}
              muted={muted}
              onToggleMute={() => setMuted((m) => !m)}
              volume={videoVolume}
              loop
              showControls={false}
              interactive={!drawMode && !!activeClip}
              selectedOverlayId={selectedOverlay}
              onSelectOverlay={selectOverlay}
              onMoveOverlay={(id, x, y) => patchOverlay(id, { x, y }, false)}
              onTransformOverlay={(id, scale, rotation) => patchOverlay(id, { scale, rotation }, false)}
              onOverlayDragStart={() => pushHistory()}
              onTime={(t) => setVideoTime(t)}
              onPlayingChange={setVideoPlaying}
              onDuration={(ms) => setVideoDur(ms / 1000)}
              onSourceDuration={(d) => { if (activeClip) setClipDurs((prev) => ({ ...prev, [activeClip.id]: d })); }}
              seekRef={seekRef}
              toggleRef={toggleRef}
              style={StyleSheet.absoluteFill}
            />
          ) : (
            <LinearGradient colors={GLIMPSE_BGS[bg] || GLIMPSE_BGS.obsidian} style={StyleSheet.absoluteFill}>
              <View style={st.emptyCard}><Icon name="text-outline" size={34} color={GOLD_INK} /><Text style={st.emptyCardText}>Open the Text tool to write your card</Text></View>
            </LinearGradient>
          )}
          {!hasMedia && !!caption.trim() && (
            <View pointerEvents="none" style={st.cardTextWrap}><Text style={st.cardText}>{caption.trim()}</Text></View>
          )}
          {!!currentCaption && (
            <View pointerEvents="none" style={st.captionOverlay}><Text style={st.captionOverlayText}>{currentCaption}</Text></View>
          )}
          {layout !== "single" && hasMedia && (
            <View pointerEvents="none" style={st.layoutBadge}><Text style={st.layoutBadgeText}>{layout === "side_by_side" ? "SYNC" : layout === "split_screen" ? "SPLITZ" : layout === "picture_in_picture" ? "PIP" : layout.toUpperCase()}</Text></View>
          )}
          {!!selectedOverlay && !drawMode && !tool && (
            <Pressable pointerEvents="none" style={st.dragHint}><Text style={st.dragHintText}>Drag · pinch to resize · twist to rotate</Text></Pressable>
          )}
          {drawMode && (
            <View {...drawPan.panHandlers} style={StyleSheet.absoluteFill} testID="studio-draw-layer">
              {drawPoints.map((p, i) => (
                <View key={i} pointerEvents="none" style={{ position: "absolute", left: p.x * canvasBox.w - drawWidth / 2, top: p.y * canvasBox.h - drawWidth / 2, width: drawWidth, height: drawWidth, borderRadius: drawWidth / 2, backgroundColor: drawColor }} />
              ))}
            </View>
          )}
          {!!activeClip && !previewPaused && !videoPlaying && activeClip.type === "video" && (
            <View pointerEvents="none" style={st.preloadBadge}><Text style={st.preloadText}>Loading preview…</Text></View>
          )}
        </View>

        <View style={[st.editRailWrap, { top: Math.max(insets.top, 10) + 60, bottom: Math.max(insets.bottom, 10) + (timelineOpen ? 212 : 84) }]}>
          <Pressable testID="studio-rail-toggle" accessibilityLabel={railOpen ? "Collapse editing toolbar" : "Expand editing toolbar"} onPress={() => { setRailOpen((o) => !o); if (railOpen) setTool(null); }} style={[st.railToggle, railOpen && { backgroundColor: "rgba(212,175,55,0.92)" }]}>
            <Icon name={railOpen ? "chevron-forward" : "construct-outline"} size={18} color={railOpen ? LUX.obsidian : INK} />
          </Pressable>
          {railOpen && (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 5, paddingVertical: 5 }}>
              {(Object.keys(TOOL_META) as (keyof typeof TOOL_META)[]).map((id) => {
                const meta = TOOL_META[id];
                const on = tool === id || (id === "draw" && drawMode);
                return (
                  <Pressable key={id} testID={`studio-tool-${id}`} accessibilityLabel={meta.label} accessibilityState={{ selected: on }} onPress={() => {
                    if (id === "text") return openTextPanel();
                    if (id === "draw") { setTool("draw"); setDrawMode((d) => !d); setDrawPoints([]); setSelectedOverlay(null); return; }
                    setDrawMode(false);
                    setTool(tool === id ? null : id);
                  }} style={[st.railBtn, on && st.railBtnOn]}>
                    <Icon name={meta.icon} size={17} color={on ? LUX.obsidian : GOLD} />
                    <Text numberOfLines={1} style={[st.railLabel, on && { color: LUX.obsidian }]}>{meta.label.split(" ")[0]}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      {renderTimeline()}

      <View style={[st.editBar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <Pressable testID="studio-play-toggle" accessibilityLabel={paused ? "Play preview" : "Pause preview"} onPress={() => { setPaused((p) => !p); }} style={st.playBtn}>
          <Icon name={paused ? "play" : "pause"} size={18} color={LUX.obsidian} />
        </Pressable>
        <Text style={st.timeText}>{fmtDuration(videoTime)} / {fmtDuration(videoDur || activeSourceDur)}</Text>
        <Slider minimumValue={0} maximumValue={Math.max(0.1, videoDur || activeSourceDur || 1)} value={Math.min(videoTime, Math.max(0.1, videoDur || activeSourceDur || 1))}
          onSlidingComplete={(v) => { seekRef.current?.(v); setPaused(false); }} minimumTrackTintColor={GOLD} maximumTrackTintColor="rgba(255,255,255,0.18)" thumbTintColor={GOLD} style={{ flex: 1, height: 30 }} />
        <Pressable testID="studio-timeline-button" accessibilityLabel="Toggle multitrack timeline" onPress={() => setTimelineOpen((v) => !v)} style={[st.barIcon, timelineOpen && { backgroundColor: "rgba(212,175,55,0.25)", borderColor: GOLD }]}><Icon name="layers-outline" size={17} color={timelineOpen ? GOLD : INK} /></Pressable>
        <Pressable testID="studio-mute" accessibilityLabel={muted ? "Unmute preview" : "Mute preview"} onPress={() => setMuted((m) => !m)} style={st.barIcon}><Icon name={muted ? "volume-mute" : "volume-high"} size={17} color={INK} /></Pressable>
        <Pressable testID="studio-publish-open" accessibilityLabel="Publish" onPress={() => { setDrawMode(false); setTool("publish"); }} style={st.publishBtn}><Icon name="arrow-up" size={16} color={LUX.obsidian} /><Text style={st.publishBtnText}>Publish</Text></Pressable>
      </View>

      {renderToolPanel()}

      <SongLibrary visible={libOpen} context={format === "glimpse" ? "glimpse" : format === "post" ? "post" : "loopz"} initial={music} onClose={() => setLibOpen(false)} onPick={(sel: LibrarySong) => { setMusic(sel); setLibOpen(false); toast(`Music added: ${sel.title}`); }} />
      <MusicEditor visible={musicEditOpen} track={music} context="loopz" initial={music} onClose={() => setMusicEditOpen(false)} onConfirm={(sel) => { setMusic(sel); setMusicEditOpen(false); toast("Music clip updated"); }} />
      <GifPicker visible={gifOpen} onClose={() => setGifOpen(false)} onPick={addGif} onPickLocal={pickLocalGif} />
    </KeyboardAvoidingView>
  );

  return (
    <View style={st.root}>
      {stage === "camera" ? renderCamera() : renderEditor()}
      {(busy === "draft" || (draftStatus === "saved" && !tool)) && stage === "edit" && (
        <View pointerEvents="none" style={[st.draftBadge, { top: Math.max(insets.top, 10) + 58 }]}>{busy === "draft" ? <ActivityIndicator color={INK} size="small" /> : <Icon name="cloud-done-outline" size={13} color={INK} />}<Text style={st.draftBadgeText}>{busy === "draft" ? "Saving" : "Draft saved"}</Text></View>
      )}
    </View>
  );
}

const useStyles = makeStyles((th) => {
  const GOLD = th.accent4;
  const GOLD_SOFT = th.border;
  const EDGE = th.border;
  const INK = th.onSurface;
  const MUTED = th.muted;
  const OBSIDIAN = th.surface;
  const LUX = { obsidian: contrastInk(th.accent4), gold: th.accent4, muted: th.muted, pearl: th.onSurface };
  return {
  root: { flex: 1, backgroundColor: OBSIDIAN },
  camRoot: { flex: 1, backgroundColor: "#000000", overflow: "hidden" },
  camFallback: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, paddingLeft: 18, paddingRight: 62, paddingTop: 70, paddingBottom: 300 },
  fallbackTitle: { color: CAMERA_INK, fontFamily: font, fontWeight: "900", fontSize: 20, textAlign: "center" },
  fallbackSub: { color: CAMERA_MUTED, fontFamily: font, fontWeight: "600", fontSize: 13, lineHeight: 19, textAlign: "center", maxWidth: 340 },
  focusRing: { position: "absolute", width: 52, height: 52, borderRadius: 26, borderWidth: 2, borderColor: GOLD, backgroundColor: "rgba(212,175,55,0.1)" },
  camTop: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, zIndex: 20 },
  camTitle: { color: CAMERA_INK, fontFamily: font, fontWeight: "900", fontSize: 17 },
  camSub: { color: CAMERA_MUTED, fontFamily: font, fontWeight: "600", fontSize: 10, marginTop: 1 },
  glassRound: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: th.borderStrong },
  camRail: { position: "absolute", right: 8, width: 44, alignItems: "center", zIndex: 25, gap: 6 },
  camRailToggle: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  camRailBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  camRailBtnOn: { backgroundColor: GOLD, borderColor: GOLD },
  camPanel: { position: "absolute", right: 60, top: "38%", width: Math.min(210, 180), padding: 12, borderRadius: radius.lg, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: EDGE, gap: 8, zIndex: 35 },
  panelMiniTitle: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 12 },
  camBottom: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 10, zIndex: 30 },
  camClipThumb: { width: 38, height: 46, borderRadius: 9, overflow: "hidden", borderWidth: 2, borderColor: th.border, backgroundColor: th.surfaceTertiary },
  camClipOn: { borderColor: GOLD },
  camClipNum: { position: "absolute", bottom: 2, right: 3, color: th.onSurface, backgroundColor: th.surface, borderRadius: 4, paddingHorizontal: 2, fontFamily: font, fontWeight: "900", fontSize: 9 },
  camEditBtn: { flexDirection: "row", alignItems: "center", gap: 4, height: 38, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: GOLD },
  camEditBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12 },
  formatRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, alignSelf: "center", padding: 4, borderRadius: radius.pill, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  formatBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34, paddingHorizontal: 13, borderRadius: radius.pill },
  formatBtnOn: { backgroundColor: GOLD },
  formatText: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 12 },
  filterTile: { width: 44, height: 44, borderRadius: 13, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "transparent" },
  filterTileOn: { borderColor: GOLD },
  filterName: { color: CAMERA_MUTED, fontFamily: font, fontWeight: "700", fontSize: 8.5, textAlign: "center" },
  recordBanner: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, minHeight: 34, borderRadius: radius.pill, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(229,72,77,0.55)" },
  recDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: REC_RED },
  recTime: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 11, minWidth: 76 },
  recTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: th.border, overflow: "hidden" },
  recFill: { height: 4, backgroundColor: REC_RED },
  recStop: { paddingHorizontal: 9, minHeight: 26, justifyContent: "center", borderRadius: radius.pill, backgroundColor: REC_RED },
  recStopText: { color: REC_INK, fontFamily: font, fontWeight: "900", fontSize: 10 },
  captureRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 6 },
  sideCaptureBtn: { width: 74, minHeight: 56, borderRadius: 18, alignItems: "center", justifyContent: "center", gap: 3, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.borderStrong, paddingHorizontal: 4 },
  sideCaptureOn: { backgroundColor: GOLD, borderColor: GOLD },
  sideCaptureText: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 9.5, textAlign: "center" },
  shutterOuter: { width: 78, height: 78, borderRadius: 39, borderWidth: 3, borderColor: GOLD, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(9,9,14,0.42)" },
  shutterInner: { width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center" },
  shutterVideo: { width: 28, height: 28, borderRadius: 14, backgroundColor: REC_RED, borderWidth: 2, borderColor: "#FFF" },
  shutterPhoto: { width: 32, height: 32, borderRadius: 16, backgroundColor: "#FFFFFF" },
  shutterStop: { width: 24, height: 24, borderRadius: 6, backgroundColor: "#FFFFFF" },
  shutterHint: { color: CAMERA_MUTED, fontFamily: font, fontWeight: "700", fontSize: 9 },
  camMetaRow: { flexDirection: "row", justifyContent: "center", gap: 14, paddingBottom: 2 },
  camMetaText: { color: CAMERA_MUTED, fontFamily: font, fontWeight: "700", fontSize: 9.5 },
  countOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.36)", zIndex: 40 },
  countNumber: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 84 },
  countLabel: { color: th.onSurface, backgroundColor: th.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4, overflow: "hidden", fontFamily: font, fontWeight: "800", fontSize: 14 },
  editRoot: { flex: 1, backgroundColor: OBSIDIAN },
  editHeader: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: EDGE, backgroundColor: th.surface, zIndex: 10 },
  editTitle: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 15 },
  editSub: { color: MUTED, fontFamily: font, fontWeight: "600", fontSize: 10, marginTop: 1 },
  previewArea: { flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  canvas: { borderRadius: 14, overflow: "hidden", backgroundColor: "#000000", borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  emptyCard: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, padding: 20 },
  emptyCardText: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 13, textAlign: "center" },
  cardTextWrap: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", paddingHorizontal: 28 },
  cardText: { color: th.onSurface, fontFamily: font, fontWeight: "900", fontSize: 26, textAlign: "center", lineHeight: 33, textShadowColor: th.surface, textShadowRadius: 8 },
  captionOverlay: { position: "absolute", left: 12, right: 12, bottom: 18, alignItems: "center" },
  captionOverlayText: { color: th.onSurface, fontFamily: font, fontWeight: "800", fontSize: 15, lineHeight: 20, textAlign: "center", backgroundColor: th.surface, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, overflow: "hidden" },
  layoutBadge: { position: "absolute", top: 10, left: 10, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  layoutBadgeText: { color: th.onSurface, fontFamily: font, fontWeight: "900", fontSize: 9, letterSpacing: 0.6 },
  dragHint: { position: "absolute", left: 8, bottom: 8, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: th.surface },
  dragHintText: { color: th.onSurface, fontFamily: font, fontWeight: "700", fontSize: 9 },
  preloadBadge: { position: "absolute", top: 10, right: 10, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, backgroundColor: th.surface },
  preloadText: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 9 },
  editRailWrap: { position: "absolute", right: 6, width: 56, alignItems: "center", zIndex: 18, gap: 4 },
  railToggle: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  railBtn: { width: 50, minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", gap: 1, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border, paddingHorizontal: 2, paddingVertical: 2 },
  railBtnOn: { backgroundColor: GOLD, borderColor: GOLD },
  railLabel: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 7.5, textAlign: "center" },
  editBar: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingTop: 8, backgroundColor: th.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: EDGE, zIndex: 30 },
  playBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: GOLD, alignItems: "center", justifyContent: "center" },
  timeText: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 10, minWidth: 62 },
  barIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  publishBtn: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 38, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: GOLD },
  publishBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 14, paddingTop: 10, backgroundColor: th.surface, borderTopWidth: StyleSheet.hairlineWidth, borderColor: EDGE, zIndex: 60 },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingBottom: 8 },
  sheetTitle: { flex: 1, color: INK, fontFamily: font, fontWeight: "900", fontSize: 16 },
  timeline: { position: "absolute", left: 8, right: 8, padding: 8, borderRadius: radius.md, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: EDGE, zIndex: 25, gap: 3 },
  trackLabel: { color: th.muted, fontFamily: font, fontWeight: "800", fontSize: 8, letterSpacing: 0.5 },
  trackLane: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 24, borderRadius: 7, backgroundColor: th.surfaceTertiary, paddingHorizontal: 4, overflow: "hidden" },
  trackBar: { height: 20, borderRadius: 5, justifyContent: "center", paddingHorizontal: 6 },
  trackBarText: { color: th.onSurface, fontFamily: font, fontWeight: "800", fontSize: 8.5 },
  trackEmpty: { color: th.muted, fontFamily: font, fontWeight: "600", fontSize: 9.5, paddingHorizontal: 4 },
  tlClip: { height: 34, borderRadius: 7, overflow: "hidden", borderWidth: 2, borderColor: "transparent", alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceTertiary },
  tlClipOn: { borderColor: GOLD },
  tlIndex: { color: th.onSurface, backgroundColor: th.surface, borderRadius: 6, paddingHorizontal: 4, overflow: "hidden", fontFamily: font, fontWeight: "900", fontSize: 10 },
  tlBadge: { position: "absolute", top: 2, right: 2, color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 7 },
  overlayLaneItem: { height: 20, borderRadius: 5, justifyContent: "center", paddingHorizontal: 6, backgroundColor: "rgba(212,175,55,0.35)", maxWidth: 80 },
  draftBadge: { position: "absolute", left: "50%", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, minHeight: 26, borderRadius: 13, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT, zIndex: 50, transform: [{ translateX: -46 }] },
  draftBadgeText: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 9.5 },
  // shared controls
  chip: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 11, borderRadius: radius.pill, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  chipOn: { backgroundColor: GOLD, borderColor: GOLD },
  chipText: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 11.5 },
  fieldLabel: { color: th.muted, fontFamily: font, fontWeight: "800", fontSize: 10.5, letterSpacing: 0.3 },
  fieldValue: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 10.5 },
  input: { minHeight: 42, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: th.borderStrong, backgroundColor: th.surfaceTertiary, paddingHorizontal: 12, color: INK, fontFamily: font, fontSize: 13 },
  wrapRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  bodyText: { color: INK, fontFamily: font, fontSize: 12.5, fontWeight: "600" },
  hint: { color: th.muted, fontFamily: font, fontWeight: "600", fontSize: 11, lineHeight: 16 },
  warn: { color: th.error, fontFamily: font, fontWeight: "700", fontSize: 11.5, lineHeight: 16, backgroundColor: "rgba(229,72,77,0.16)", borderRadius: 10, padding: 8 },
  sectionTitle: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 12, marginTop: 2, letterSpacing: 0.3 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 42 },
  toggleLabel: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 12.5 },
  toggleHint: { color: MUTED, fontFamily: font, fontWeight: "600", fontSize: 10.5, marginTop: 1 },
  goldBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: GOLD },
  goldBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12.5 },
  softBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 40, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.borderStrong },
  softBtnText: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 12 },
  swatch: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderColor: th.borderStrong },
  bgSwatch: { width: 40, height: 40, borderRadius: 12, overflow: "hidden", borderWidth: 2, borderColor: th.borderStrong },
  emojiBtn: { width: 46, height: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  audioCard: { gap: 6, padding: 10, borderRadius: 14, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  audioTitle: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 13 },
  overlayCtl: { gap: 6, padding: 10, borderRadius: 14, backgroundColor: th.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  overlayRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40, paddingHorizontal: 10, borderRadius: 12, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: th.border },
  clipCard: { width: 64, gap: 3, alignItems: "center" },
  clipCardOn: { opacity: 1 },
  clipThumb: { width: 60, height: 72, borderRadius: 10, overflow: "hidden", borderWidth: 2, borderColor: "transparent" },
  clipDur: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 9, marginTop: 2 },
  clipName: { color: MUTED, fontFamily: font, fontWeight: "700", fontSize: 9 },
  recordBox: { gap: 8, padding: 10, borderRadius: 14, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  captionTime: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 10, minWidth: 34 },
  progressTrack: { height: 7, borderRadius: 4, backgroundColor: th.border, overflow: "hidden" },
  progressFill: { height: 7, borderRadius: 4, backgroundColor: GOLD },
  coverThumb: { width: 42, height: 52, borderRadius: 8 },
  };
});
