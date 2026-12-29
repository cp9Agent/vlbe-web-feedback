import Slider from "@react-native-community/slider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, transcribe, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { FilterPicker } from "@/src/components/filters";
import { GifPicker } from "@/src/components/GifPicker";
import {
  fmtDuration, GLIMPSE_CROPS, GLIMPSE_EFFECTS, GLIMPSE_TRANSITIONS, GlimpseRender, newGlimpseEdit, normalizeGlimpseEdit,
  type GlimpseEdit, type GlimpseOverlay,
} from "@/src/components/GlimpseRender";
import { MusicSelection } from "@/src/components/MusicEditor";
import { RealWaveform } from "@/src/components/loopz/RealWaveform";
import { useSelectionPlayer } from "@/src/components/MusicPlayback";
import { SongLibrary } from "@/src/components/SongLibrary";
import { LoopzBottomNav } from "@/src/components/LoopzBottomNav";
import { Icon, toast } from "@/src/components/ui";
import { VoiceBubble, VoiceRecorder, type Recording } from "@/src/components/VoiceNote";
import { LUX } from "@/src/liveUI";
import {
  emptyLoopzData, fmtTime, LOOPZ_CATEGORIES, LOOPZ_DRAFT_KEY, LOOPZ_DURATIONS, uploadLoopzAsset,
  type LoopzData, type LoopzDraft, type LoopzMode, type LoopzPost, type LoopzSound, type LoopzStudio,
} from "@/src/loopz";
import { floatingTabBarSpace } from "@/src/navigation";
import { contrastInk, font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";

type ClipAsset = {
  id: string; uri: string; type: "video" | "image"; fileName?: string | null; mimeType?: string | null;
  durationMs?: number; start?: number; end?: number; speed?: number; reverse?: boolean; freeze?: boolean;
};
type Snap = { edit: GlimpseEdit; clips: ClipAsset[]; studio: LoopzStudio };
type SecKey = "capture" | "timeline" | "adjust" | "effects" | "text" | "layout" | "audio" | "captions" | "publish" | "publishAdvanced";

const ADJUST_KEYS: { key: keyof GlimpseEdit["adjustments"]; label: string }[] = [
  { key: "brightness", label: "Brightness" }, { key: "contrast", label: "Contrast" }, { key: "saturation", label: "Saturation" },
  { key: "exposure", label: "Exposure" }, { key: "warmth", label: "Warmth" }, { key: "sharpness", label: "Sharpness" },
];
const COLOR_GRADES = ["none", "cinematic", "golden", "teal_orange", "noir", "vibrant"];
const LIGHTING = ["none", "golden_hour", "soft_ring", "neon", "candle", "studio"];
const AR_EFFECTS = ["none", "sparkles", "hearts", "confetti", "halo", "cyber"];
const ANIMATED_TEXT = ["none", "pop", "typewriter", "glow", "slide", "bounce"];
const VOICE_EFFECTS = ["none", "robot", "chipmunk", "deep", "echo"];
const TEXT_COLORS = ["#F5F5F5", "#D4AF37", "#FFD700", "#FF6B6B", "#60A5FA", "#4ADE80", "#F472B6", "#111111"];
const EMOJIS = ["😀", "😍", "🔥", "✨", "💎", "👑", "💖", "😎", "🥳", "😂", "🙌", "💯", "🎉", "🌙", "⭐", "🦋", "👀", "🤩", "🎶", "📸"];
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4];
const REMIX_LAYOUTS = [
  { id: "side_by_side", label: "Side by side" }, { id: "top_bottom", label: "Top and bottom" },
  { id: "green_screen", label: "Green screen" }, { id: "picture_in_picture", label: "Picture-in-picture" },
];
const LAYOUTS = [
  { id: "single", label: "Single" }, { id: "pip", label: "Picture-in-picture" }, { id: "split_screen", label: "Split screen" },
];
const DISCLOSURES = [
  { id: "paid_partnership", label: "Paid partnership" }, { id: "ai_generated", label: "AI-generated" },
  { id: "sensitive", label: "Sensitive content" }, { id: "none", label: "No disclosures" },
];
const AUDIENCES: { id: LoopzData["audience"]; label: string; hint: string }[] = [
  { id: "all", label: "Everyone", hint: "Anyone on VlBΞ" }, { id: "followers", label: "Followers", hint: "People who follow you" },
  { id: "close", label: "Close friends", hint: "Your close friends list" }, { id: "private", label: "Only me", hint: "Private archive" },
];
const SCHEDULE_MODES = [{ id: "now", label: "Publish now" }, { id: "schedule", label: "Schedule" }];
const COUNTDOWNS = [0, 3, 10];

const one = (v: any) => (Array.isArray(v) ? String(v[0] ?? "") : v ? String(v) : "");
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
const round2 = (n: number) => Math.round(n * 100) / 100;
const nowMs = () => Date.now();
const makeId = (prefix: string, len = 7) => `${prefix}_${nowMs().toString(36)}_${Math.random().toString(36).slice(2, len)}`;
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
  const tail = (asset.uri || "").split("?")[0].split("/").pop() || "";
  if (asset.fileName) return asset.fileName;
  if (/\.[a-z0-9]{2,5}$/i.test(tail)) return tail;
  return asset.type === "video" ? "loopz-clip.mp4" : "loopz-photo.jpg";
};
const toClip = (uri: string, type: "video" | "image", extra: Partial<ClipAsset> = {}): ClipAsset => ({
  id: `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, uri, type,
  fileName: nameFor({ uri, type, fileName: extra.fileName }), mimeType: extra.mimeType ?? mimeFor({ uri, type, fileName: extra.fileName }), ...extra,
});

function useCreateTheme() {
  const st = useStyles();
  const { colors, scheme } = useTheme();
  return {
    st, colors, INK: colors.onSurface, MUTED: colors.muted, GOLD: readableAccent(colors.accent4, scheme), GOLD_SOFT: colors.border,
    CARD: colors.surfaceSecondary, CARD_EDGE: colors.border, OBSIDIAN: colors.surface,
    LUX: { obsidian: contrastInk(colors.accent4), gold: readableAccent(colors.accent4, scheme), muted: colors.muted, pearl: colors.onSurface },
  };
}

function Chip({ label, active, onPress, testID, icon }: { label: string; active?: boolean; onPress: () => void; testID?: string; icon?: any }) {
  const { st, INK, LUX } = useCreateTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected: !!active }} onPress={onPress}
      style={({ pressed }) => [st.chip, active && st.chipOn, pressed && { opacity: 0.7 }]}>
      {!!icon && <Icon name={icon} size={14} color={active ? LUX.obsidian : INK} />}
      <Text style={[st.chipText, active && { color: LUX.obsidian }]}>{label}</Text>
    </Pressable>
  );
}

function ToggleRow({ label, hint, value, onChange, testID }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const { st } = useCreateTheme();
  return (
    <Pressable testID={testID} accessibilityRole="switch" accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={st.toggleRow}>
      <View style={{ flex: 1 }}>
        <Text style={st.toggleLabel}>{label}</Text>
        {!!hint && <Text style={st.toggleHint}>{hint}</Text>}
      </View>
      <View style={[st.switchTrack, value && st.switchTrackOn]}><View style={[st.switchKnob, value && st.switchKnobOn]} /></View>
    </Pressable>
  );
}

function Section({ id, title, icon, open, onToggle, badge, children }: { id: string; title: string; icon: any; open: boolean; onToggle: () => void; badge?: string; children: React.ReactNode }) {
  const { st, GOLD, MUTED } = useCreateTheme();
  return (
    <View style={st.card}>
      <Pressable testID={`section-${id}`} accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={onToggle} style={st.secHead}>
        <View style={st.secIcon}><Icon name={icon} size={18} color={GOLD} /></View>
        <Text style={st.secTitle}>{title}</Text>
        {!!badge && <Text style={st.secBadge}>{badge}</Text>}
        <Icon name={open ? "chevron-up" : "chevron-down"} size={18} color={MUTED} />
      </Pressable>
      {open && <View style={{ gap: spacing.sm }}>{children}</View>}
    </View>
  );
}

function SliderRow({ label, value, min = 0, max = 1, step = 0.05, onChange, format }: { label: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  const { st, colors } = useCreateTheme();
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={st.fieldLabel}>{label}</Text>
        <Text style={st.fieldValue}>{format ? format(value) : Math.round(value * 100) + "%"}</Text>
      </View>
      <Slider minimumValue={min} maximumValue={max} step={step} value={value} onSlidingComplete={onChange} minimumTrackTintColor={colors.accent4} maximumTrackTintColor={colors.borderStrong} thumbTintColor={colors.accent4} style={{ height: 32 }} />
    </View>
  );
}

function Field({ label, value, onChangeText, placeholder, multiline, keyboardType, testID }: { label?: string; value: string; onChangeText: (t: string) => void; placeholder?: string; multiline?: boolean; keyboardType?: any; testID?: string }) {
  const { st, colors } = useCreateTheme();
  return (
    <View style={{ gap: 4, flex: 1 }}>
      {!!label && <Text style={st.fieldLabel}>{label}</Text>}
      <TextInput testID={testID} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={colors.muted} multiline={multiline} keyboardType={keyboardType}
        style={[st.input, multiline && { minHeight: 76, textAlignVertical: "top", paddingTop: spacing.sm }]} />
    </View>
  );
}

function useAppActive() {
  const [active, setActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => sub.remove();
  }, []);
  return active;
}

export default function LoopzCreateScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { st, colors, INK, MUTED, GOLD, LUX } = useCreateTheme();
  const params = useLocalSearchParams<{ mode?: string; source?: string; layout?: string; comment_id?: string; chain_id?: string; together_id?: string; sound?: string }>();
  const rawMode = one(params.mode) || "standard";
  const mode: LoopzMode = (["standard", "quick", "remix", "continue", "chain", "together", "vibe_back"].includes(rawMode) ? rawMode : "standard") as LoopzMode;
  const sourceId = one(params.source);
  const chainId = one(params.chain_id);
  const togetherId = one(params.together_id);
  const soundParam = one(params.sound);
  const appActive = useAppActive();

  const [data, setData] = useState<LoopzData>(() => ({ ...emptyLoopzData(), mode, quick_loop: mode === "quick" }));
  const [studio, setStudioState] = useState<LoopzStudio>(() => ({ ...(emptyLoopzData().studio || {}), aspect: "9:16", loop: true }));
  const studioRef = useRef(studio);
  const dataRef = useRef(data);
  useEffect(() => { studioRef.current = studio; }, [studio]);
  useEffect(() => { dataRef.current = data; }, [data]);

  const [edit, setEditState] = useState<GlimpseEdit>(() => newGlimpseEdit());
  const editRef = useRef(edit);
  useEffect(() => { editRef.current = edit; }, [edit]);
  const [clips, setClipsState] = useState<ClipAsset[]>([]);
  const clipsRef = useRef(clips);
  useEffect(() => { clipsRef.current = clips; }, [clips]);
  const [undoStack, setUndoStack] = useState<Snap[]>([]);
  const [redoStack, setRedoStack] = useState<Snap[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const activeClip = clips.length ? clips[Math.min(activeIdx, clips.length - 1)] : null;

  const [sec, setSec] = useState<Record<SecKey, boolean>>({ capture: true, timeline: true, adjust: false, effects: false, text: false, layout: false, audio: false, captions: false, publish: true, publishAdvanced: false });
  const toggleSec = (k: SecKey) => setSec((s) => ({ ...s, [k]: !s[k] }));

  const [caption, setCaption] = useState("");
  const [hashtagInput, setHashtagInput] = useState("");
  const [taggedInput, setTaggedInput] = useState("");
  const [location, setLocation] = useState("");
  const [remixLayout, setRemixLayout] = useState(one(params.layout) || "side_by_side");
  const [fromSec, setFromSec] = useState("0");
  const [toSec, setToSec] = useState("6");
  const [vibeCommentId, setVibeCommentId] = useState(one(params.comment_id));
  const [chainTitle, setChainTitle] = useState("");
  const [togetherTitle, setTogetherTitle] = useState("");
  const [togetherInvited, setTogetherInvited] = useState("");
  const [scheduleMode, setScheduleMode] = useState("now");
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleTime, setScheduleTime] = useState("18:00");

  // ---- music / sound / voice ----
  const [music, setMusic] = useState<MusicSelection | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [originalSoundAsset, setOriginalSoundAsset] = useState<Recording | null>(null);
  const [recordingSound, setRecordingSound] = useState(false);
  const [soundTitle, setSoundTitle] = useState("");
  const [soundGenre, setSoundGenre] = useState("original");
  const [soundMood, setSoundMood] = useState("gold");
  const [allowSoundReuse, setAllowSoundReuse] = useState(true);
  const [voiceoverAsset, setVoiceoverAsset] = useState<Recording | null>(null);
  const [recordingVoiceover, setRecordingVoiceover] = useState(false);

  // ---- captions / overlays ----
  const [captions, setCaptions] = useState<{ t: number; text: string }[]>([]);
  const [captionDraft, setCaptionDraft] = useState("");
  const [textDraft, setTextDraft] = useState("");
  const [textColor, setTextColor] = useState(TEXT_COLORS[0]);
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const [selectedOverlayText, setSelectedOverlayText] = useState("");
  const [gifOpen, setGifOpen] = useState(false);

  // ---- drafts ----
  const [drafts, setDrafts] = useState<LoopzDraft[]>([]);
  const [draftOpen, setDraftOpen] = useState(false);
  const draftIdRef = useRef<string | null>(null);

  // ---- publish ----
  const [coverAsset, setCoverAsset] = useState<{ uri: string; fileName?: string | null; mimeType?: string | null } | null>(null);
  const [busy, setBusy] = useState<"" | "publish" | "draft">("");
  const [progress, setProgress] = useState(0);
  const [publishError, setPublishError] = useState("");
  const uploadedRef = useRef<Record<string, string>>({});

  // ---- preview state ----
  const [manualPaused, setManualPaused] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoDur, setVideoDur] = useState(0);
  const [clipDurs, setClipDurs] = useState<Record<string, number>>({});
  const activeSourceDur = activeClip ? clipDurs[activeClip.id] ?? 0 : 0;
  const previewSeekRef = useRef<((t: number) => void) | null>(null);

  // ---- camera state ----
  const camRef = useRef<CameraView>(null);
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [micPerm, requestMicPerm] = useMicrophonePermissions();
  const [camOpen, setCamOpen] = useState(false);
  const [camReady, setCamReady] = useState(false);
  const [facing, setFacing] = useState<"front" | "back">("front");
  const [torch, setTorch] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [durationSec, setDurationSec] = useState<number>(mode === "quick" ? 6 : 15);
  const durationRef = useRef(durationSec);
  useEffect(() => { durationRef.current = durationSec; }, [durationSec]);
  const [countdown, setCountdown] = useState(3);
  const [handsFree, setHandsFree] = useState(true);
  const [quickAssist, setQuickAssist] = useState(true);
  const [recording, setRecording] = useState(false);
  const [pausedRec, setPausedRec] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [countSec, setCountSec] = useState<number | null>(null);
  const recordingRef = useRef(false);
  const pausedRef = useRef(false);
  const recSecRef = useRef(0);
  const recTimer = useRef<any>(null);
  const stopTimer = useRef<any>(null);
  const beginRef = useRef<() => void>(() => {});

  // ---- source / collaboration queries ----
  const sourceQ = useQuery({
    queryKey: ["loopz-source", sourceId], enabled: !!sourceId,
    queryFn: async () => {
      try { return await api<LoopzPost>(`/loopz/${sourceId}`); }
      catch { return await api<LoopzPost>(`/posts/${sourceId}`); }
    },
  });
  const source = sourceQ.data;
  const canRemix = source?.loopz?.permissions?.remix !== false;
  const canContinue = source?.loopz?.permissions?.continue !== false;

  const chainQ = useQuery({
    queryKey: ["loopz-chain", chainId], enabled: !!chainId,
    queryFn: () => api<{ chain_id: string; title?: string; owner_id?: string; contributors?: User[]; open?: boolean; posts?: LoopzPost[] }>(`/loopz/chains/${chainId}`),
  });
  const togetherQ = useQuery({
    queryKey: ["loopz-together", togetherId], enabled: !!togetherId,
    queryFn: () => api<{ id: string; title?: string; owner_id?: string; invited?: string[]; clips?: { user_id: string; username?: string; media_path: string }[]; participants?: User[] }>(`/loopz/together/${togetherId}`),
  });
  const presetSoundQ = useQuery({
    queryKey: ["loopz-sound-preset", soundParam], enabled: !!soundParam,
    queryFn: async () => {
      const r = await api<{ sounds: LoopzSound[] }>(`/loopz/sounds?q=${encodeURIComponent(soundParam)}`);
      return (r.sounds || []).find((s) => s.sound_key === soundParam) || (r.sounds || [])[0] || null;
    },
  });
  const presetSound = presetSoundQ.data ?? null;

  // ---- history helpers ----
  const pushUndo = () => {
    setUndoStack((u) => [...u.slice(-29), { edit: editRef.current, clips: clipsRef.current, studio: studioRef.current }]);
    setRedoStack([]);
  };
  const commitEdit = (fn: (e: GlimpseEdit) => GlimpseEdit) => {
    pushUndo();
    const next = fn(editRef.current);
    editRef.current = next; setEditState(next);
  };
  const commitStudio = (patch: Partial<LoopzStudio>) => {
    pushUndo();
    const next = { ...studioRef.current, ...patch };
    studioRef.current = next; setStudioState(next);
  };
  const liveStudio = (patch: Partial<LoopzStudio>) => {
    const next = { ...studioRef.current, ...patch };
    studioRef.current = next; setStudioState(next);
  };
  const commitClips = (fn: (list: ClipAsset[]) => ClipAsset[]) => {
    pushUndo();
    const next = fn(clipsRef.current);
    clipsRef.current = next; setClipsState(next);
    if (!next.length) setActiveIdx(0);
  };
  const undo = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, { edit: editRef.current, clips: clipsRef.current, studio: studioRef.current }]);
    editRef.current = prev.edit; setEditState(prev.edit);
    clipsRef.current = prev.clips; setClipsState(prev.clips);
    studioRef.current = prev.studio; setStudioState(prev.studio);
    setActiveIdx((i) => Math.min(i, Math.max(0, prev.clips.length - 1)));
    setVideoTime(0);
  };
  const redo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, { edit: editRef.current, clips: clipsRef.current, studio: studioRef.current }]);
    editRef.current = next.edit; setEditState(next.edit);
    clipsRef.current = next.clips; setClipsState(next.clips);
    studioRef.current = next.studio; setStudioState(next.studio);
    setActiveIdx((i) => Math.min(i, Math.max(0, next.clips.length - 1)));
  };

  const updateData = (patch: Partial<LoopzData>) => setData((d) => ({ ...d, ...patch }));
  const updatePermissions = (patch: Partial<LoopzData["permissions"]>) => setData((d) => ({ ...d, permissions: { ...d.permissions, ...patch } }));

  // ---- preview edit for the active clip ----
  const previewEdit = useMemo<GlimpseEdit>(() => {
    if (!activeClip) return edit;
    const sp = activeClip.speed ?? edit.video.speed ?? 1;
    const sd = activeSourceDur;
    let seg: GlimpseEdit["video"]["clips"] = [];
    if (activeClip.type === "video" && sd > 0.05) {
      const start = clamp(activeClip.start ?? 0, 0, Math.max(0, sd - 0.1));
      const end = clamp(activeClip.end ?? sd, start + 0.05, sd);
      seg = [{ id: activeClip.id, start, end }];
    }
    return { ...edit, video: { ...edit.video, speed: sp, clips: seg } };
  }, [edit, activeClip, activeSourceDur]);

  const previewPaused = manualPaused || libOpen || draftOpen || gifOpen || !appActive || recording || countSec !== null;
  const sync = activeClip?.type === "video" ? { time: videoTime, playing: videoPlaying && !previewPaused, windowStart: 0, windowEnd: null } : null;
  const musicForPlay = useMemo<Partial<MusicSelection> | null>(() => (music ? { ...music, source: music.source ?? "deezer", artist: music.artist ?? "" } : null), [music]);
  const { originalGain } = useSelectionPlayer(musicForPlay, { autoPlay: true, paused: previewPaused, hasOriginalAudio: activeClip?.type === "video", sync });
  const origVol = studio.original_volume ?? 1;
  const videoVolume = music ? clamp(originalGain * origVol, 0, 1) : clamp(origVol, 0, 1);

  useEffect(() => {
    // Reset the preview clock when the selected clip changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVideoTime(0); setVideoDur(0); setVideoPlaying(false); setManualPaused(false);
  }, [activeClip?.id]);

  // keep clips/audio inputs from running wild on small screens
  const openOverlayText = (o: GlimpseOverlay | undefined) => setSelectedOverlayText(o?.text || "");

  // ---- gallery / pickers ----
  const gallery = async () => {
    try {
      let perm = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!perm.granted && perm.canAskAgain) perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return toast("Gallery access is off. Enable it in Settings.");
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], allowsEditing: false, allowsMultipleSelection: true, selectionLimit: 10, quality: 1, videoMaxDuration: 600 });
      if (r.canceled || !r.assets?.length) return;
      const added: ClipAsset[] = r.assets.filter((a) => !!a.uri).map((a) => {
        const mime = String(a.mimeType || "").toLowerCase();
        const type: "video" | "image" = a.type === "video" || mime.startsWith("video/") ? "video" : "image";
        return toClip(a.uri, type, { fileName: a.fileName ?? null, mimeType: a.mimeType ?? null, durationMs: a.duration ?? undefined });
      });
      if (!added.length) return toast("Couldn't read those files. Try again.");
      pushUndo();
      const next = [...clipsRef.current, ...added];
      clipsRef.current = next; setClipsState(next); setActiveIdx(clipsRef.current.length - added.length);
      toast(`${added.length} clip${added.length > 1 ? "s" : ""} added — photos and videos can be mixed`);
    } catch (e: any) { toast(e?.message || "Couldn't open the gallery"); }
  };

  const pickCover = async () => {
    try {
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [9, 16], quality: 0.9 });
      if (!r.canceled && r.assets?.[0]?.uri) setCoverAsset({ uri: r.assets[0].uri, fileName: r.assets[0].fileName ?? null, mimeType: r.assets[0].mimeType ?? null });
    } catch (e: any) { toast(e?.message || "Couldn't pick a cover"); }
  };

  // ---- camera ----
  const openCamera = async () => {
    try {
      setCamReady(false);
      let cp = camPerm;
      if (!cp?.granted && cp?.canAskAgain) cp = await requestCamPerm();
      let mp = micPerm;
      if (!mp?.granted && mp?.canAskAgain) mp = await requestMicPerm();
      if (!cp?.granted) return toast("Camera access is off. Use Gallery or enable camera in Settings.");
      if (!mp?.granted) toast("Microphone access is off — videos will record without sound.");
      setCamOpen(true);
    } catch (e: any) { toast(e?.message || "Couldn't open the camera"); }
  };

  const addRecordedClip = (uri: string, sec: number) => {
    const clip = toClip(uri, "video", { fileName: `loopz-${nowMs()}.mp4`, mimeType: "video/mp4", durationMs: Math.round(sec * 1000), start: 0, end: sec });
    pushUndo();
    const next = [...clipsRef.current, clip];
    clipsRef.current = next; setClipsState(next); setActiveIdx(next.length - 1);
    toast("Clip added to your LOOPZ");
  };

  const clearRecTimers = () => {
    if (recTimer.current) { clearInterval(recTimer.current); recTimer.current = null; }
    if (stopTimer.current) { clearTimeout(stopTimer.current); stopTimer.current = null; }
  };

  const beginRecording = async () => {
    const cam = camRef.current;
    if (!cam || recordingRef.current) return;
    const limit = Math.max(1, durationRef.current || 15);
    recordingRef.current = true; pausedRef.current = false; recSecRef.current = 0;
    setRecording(true); setPausedRec(false); setRecSec(0); setManualPaused(true);
    recTimer.current = setInterval(() => {
      if (pausedRef.current) return;
      recSecRef.current = Math.min(limit, recSecRef.current + 0.1);
      setRecSec(recSecRef.current);
    }, 100);
    stopTimer.current = setTimeout(() => { try { camRef.current?.stopRecording(); } catch {} }, limit * 1000 + 250);
    try {
      const res = await cam.recordAsync({ maxDuration: limit, progressUpdateInterval: 0.5 } as any);
      if (res?.uri) addRecordedClip(res.uri, Math.max(0.5, Math.min(limit, recSecRef.current || limit)));
    } catch (e: any) {
      const m = String(e?.message || "").toLowerCase();
      if (m && !m.includes("stop") && !m.includes("cancel")) toast(e?.message || "Recording stopped");
    } finally {
      clearRecTimers();
      recordingRef.current = false; pausedRef.current = false;
      setRecording(false); setPausedRec(false); setRecSec(0); setManualPaused(false);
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

  useEffect(() => () => {
    clearRecTimers();
    try { if (recordingRef.current) camRef.current?.stopRecording(); } catch {}
  }, []);

  const startRecordingFlow = async () => {
    if (recordingRef.current || countSec !== null) return;
    if (!camReady || !camRef.current) return toast("Camera is warming up...");
    setManualPaused(true);
    setCamOpen(true);
    if (countdown > 0) setCountSec(countdown);
    else beginRecording();
  };
  const stopRecording = () => { try { camRef.current?.stopRecording(); } catch {} };
  const pauseResumeRecording = async () => {
    if (!recordingRef.current) return;
    const cam: any = camRef.current;
    try {
      if (cam?.toggleRecordingAsyncAvailable) {
        await cam.toggleRecordingAsync();
        pausedRef.current = !pausedRef.current; setPausedRec(pausedRef.current);
      } else {
        toast("Pause and resume isn't supported by this camera — let it finish or stop the clip.");
      }
    } catch { toast("Couldn't pause right now — clip will keep recording."); }
  };

  // ---- clip operations ----
  const durOfClip = (c: ClipAsset) => {
    if (c.type === "video") {
      const sd = clipDurs[c.id] ?? 0;
      if (sd > 0.05 && c.start != null && c.end != null) return Math.max(0.1, (c.end - c.start) / Math.max(0.25, c.speed ?? 1));
      if (c.durationMs) return Math.max(0.1, (c.start != null && c.end != null ? (c.end - c.start) / Math.max(0.25, c.speed ?? 1) : c.durationMs / 1000));
      return c.start != null && c.end != null ? Math.max(0.1, (c.end - c.start) / Math.max(0.25, c.speed ?? 1)) : 6;
    }
    return 3;
  };
  const totalDurationEstimate = useMemo(() => clips.reduce((s, c) => s + durOfClip(c), 0), [clips, clipDurs]); // eslint-disable-line react-hooks/exhaustive-deps

  const removeClip = (i: number) => {
    commitClips((list) => list.filter((_, idx) => idx !== i));
    setActiveIdx((prev) => Math.max(0, Math.min(prev >= i ? prev - 1 : prev, clipsRef.current.length - 1)));
  };
  const moveClip = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= clips.length) return;
    commitClips((list) => { const copy = [...list]; [copy[i], copy[j]] = [copy[j], copy[i]]; return copy; });
    if (activeIdx === i) setActiveIdx(j); else if (activeIdx === j) setActiveIdx(i);
  };
  const patchActiveClip = (patch: Partial<ClipAsset>, extraEdit?: (e: GlimpseEdit) => GlimpseEdit) => {
    if (!activeClip) return;
    pushUndo();
    const nextClips = clipsRef.current.map((c) => (c.id === activeClip.id ? { ...c, ...patch } : c));
    clipsRef.current = nextClips; setClipsState(nextClips);
    if (extraEdit) { const ne = extraEdit(editRef.current); editRef.current = ne; setEditState(ne); }
  };
  const setSpeed = (v: number) => {
    if (!activeClip) return;
    patchActiveClip({ speed: v }, (e) => ({ ...e, video: { ...e.video, speed: v } }));
    liveStudio({ speed: v });
  };
  const splitActive = () => {
    if (!activeClip || activeClip.type !== "video") return toast("Split is available for video clips");
    const sd = activeSourceDur;
    if (sd <= 0.1) return toast("Let the clip load first, then split at the playhead");
    const sp = activeClip.speed ?? edit.video.speed ?? 1;
    const start = clamp(activeClip.start ?? 0, 0, sd);
    const end = clamp(activeClip.end ?? sd, start + 0.05, sd);
    const at = start + videoTime * sp;
    if (at <= start + 0.4 || at >= end - 0.4) return toast("Move the playhead away from the clip edges to split");
    commitClips((list) => {
      const idx = list.findIndex((c) => c.id === activeClip.id);
      if (idx < 0) return list;
      const left: ClipAsset = { ...activeClip, id: `clip_${Date.now().toString(36)}_a`, start, end: at };
      const right: ClipAsset = { ...activeClip, id: `clip_${Date.now().toString(36)}_b`, start: at, end };
      return [...list.slice(0, idx), left, right, ...list.slice(idx + 1)];
    });
    toast("Clip split at the playhead");
  };
  const trimActive = (edge: "start" | "end", delta: number) => {
    if (!activeClip || activeClip.type !== "video") return toast("Trim is available for video clips");
    const sd = activeSourceDur;
    const hasBounds = activeClip.start != null || activeClip.end != null;
    if (sd <= 0.1 && !hasBounds) return toast("Let the clip load first, then trim");
    const curStart = clamp(activeClip.start ?? 0, 0, sd || 3600);
    const curEnd = clamp(activeClip.end ?? sd, curStart + 0.05, sd || 3600);
    const minLen = 0.5;
    let nextStart = curStart, nextEnd = curEnd;
    if (edge === "start") nextStart = clamp(curStart + delta, 0, curEnd - minLen);
    else nextEnd = clamp(curEnd + delta, curStart + minLen, sd || 3600);
    patchActiveClip({ start: round2(nextStart), end: round2(nextEnd) });
    toast(edge === "start" ? `Trim start ${fmtDuration(nextStart)}` : `Trim end ${fmtDuration(nextEnd)}`);
  };
  const activeSpeed = activeClip?.speed ?? 1;

  // ---- overlays ----
  const addOverlay = (o: Partial<GlimpseOverlay> & Pick<GlimpseOverlay, "kind">) => {
    const count = editRef.current.overlays.length;
    const next: GlimpseOverlay = {
      id: makeId("ov", 6),
      x: o.x ?? clamp(0.14 + (count % 3) * 0.05, 0, 0.78), y: o.y ?? clamp(0.18 + (count % 4) * 0.07, 0, 0.78),
      scale: 1, rotation: 0, start: null, end: null, ...o,
    };
    commitEdit((prev) => ({ ...prev, overlays: [...prev.overlays, next] }));
    setSelectedOverlay(next.id); setSelectedOverlayText(next.text || "");
    return next;
  };
  const addText = () => {
    if (!textDraft.trim()) return toast("Type some text first");
    addOverlay({ kind: "text", text: textDraft.trim(), color: textColor, bg: "rgba(0,0,0,0.45)", size: 24, fontWeight: "800", fontStyle: "normal" });
    setTextDraft("");
  };
  const removeOverlay = (id: string) => {
    commitEdit((prev) => ({ ...prev, overlays: prev.overlays.filter((o) => o.id !== id) }));
    if (selectedOverlay === id) { setSelectedOverlay(null); setSelectedOverlayText(""); }
  };
  const patchOverlay = (id: string, patch: Partial<GlimpseOverlay>) => {
    commitEdit((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)) }));
  };
  const selectedOverlayObj = edit.overlays.find((o) => o.id === selectedOverlay) || null;

  // ---- captions ----
  const addCaption = () => {
    if (!captionDraft.trim()) return toast("Type a caption line first");
    const item = { t: round2(videoTime), text: captionDraft.trim() };
    const next = [...captions, item].sort((a, b) => a.t - b.t);
    setCaptions(next); setCaptionDraft("");
    liveStudio({ captions_enabled: true, captions: next });
    toast(`Caption added at ${fmtTime(item.t)}`);
  };
  const removeCaptionAt = (i: number) => {
    const next = captions.filter((_, idx) => idx !== i);
    setCaptions(next); liveStudio({ captions: next });
  };
  const editCaptionAt = (i: number, text: string) => {
    const next = captions.map((c, idx) => (idx === i ? { ...c, text } : c));
    setCaptions(next); liveStudio({ captions: next });
  };
  const autoCaptions = async () => {
    if (!voiceoverAsset) return toast("Record a voiceover first, or add caption lines manually.");
    try {
      toast("Listening to your voiceover...");
      const text = (await transcribeRecording(voiceoverAsset)).trim();
      if (!text) return toast("We didn't catch any words — try a clearer voiceover.");
      const words = text.split(/\s+/);
      const chunks: string[] = [];
      for (let i = 0; i < words.length; i += 7) chunks.push(words.slice(i, i + 7).join(" "));
      const span = Math.max(2, videoDur || totalDurationEstimate || voiceoverAsset.ms / 1000 || 6);
      const step = span / Math.max(1, chunks.length);
      const next = chunks.map((t, i) => ({ t: round2(i * step), text: t }));
      setCaptions(next); liveStudio({ captions_enabled: true, captions: next });
      toast(`${next.length} caption lines created — edit any line below`);
    } catch (e: any) { toast(e?.message || "Couldn't create automatic captions"); }
  };
  async function transcribeRecording(rec: Recording): Promise<string> {
    return transcribe({ uri: rec.uri, fileName: rec.fileName, mimeType: rec.mimeType });
  }

  // ---- music ----
  const pickMusic = (sel: MusicSelection) => {
    setMusic(sel);
    liveStudio({ music_volume: sel.volume ?? 0.7, original_volume: sel.original_volume ?? 1, beat_sync: sel.beat_sync ?? studio.beat_sync });
    toast(`Music added: ${sel.title}`);
  };
  const changeMusicVolume = (v: number) => {
    liveStudio({ music_volume: v });
    setMusic((m) => (m ? { ...m, volume: v } : m));
  };
  const changeOriginalVolume = (v: number) => {
    liveStudio({ original_volume: v });
    setMusic((m) => (m ? { ...m, original_volume: v } : m));
  };

  // ---- drafts ----
  const loadDraftList = async () => {
    try {
      const raw = (await storage.getItem(LOOPZ_DRAFT_KEY, "")) || "";
      const list = raw ? JSON.parse(raw) : [];
      setDrafts(Array.isArray(list) ? list : []);
    } catch { setDrafts([]); }
  };
  useEffect(() => {
    let alive = true;
    storage.getItem(LOOPZ_DRAFT_KEY, "").then((raw) => {
      if (!alive) return;
      try {
        const list = raw ? JSON.parse(String(raw)) : [];
        setDrafts(Array.isArray(list) ? list : []);
      } catch { setDrafts([]); }
    }).catch(() => { if (alive) setDrafts([]); });
    return () => { alive = false; };
  }, []);

  const buildDraft = (): LoopzDraft => {
    const id = draftIdRef.current || `draft_${nowMs().toString(36)}`;
    draftIdRef.current = id;
    const clipMeta = clips.map((c) => ({ id: c.id, uri: c.uri, media_path: c.uri, media_type: c.type, duration_ms: c.durationMs, start: c.start, end: c.end, speed: c.speed, reverse: c.reverse, freeze: c.freeze })) as any;
    return { id, updated_at: nowMs(), caption, category: data.category, data: { ...data, studio: { ...studio, edit: editRef.current, captions, captions_enabled: !!studio.captions_enabled } }, clips: clipMeta, ...( { music } as any ) } as LoopzDraft;
  };
  const persistDrafts = async (list: LoopzDraft[]) => {
    setDrafts(list);
    await storage.setItem(LOOPZ_DRAFT_KEY, JSON.stringify(list.slice(0, 12)));
  };
  const saveDraft = async (silent = false) => {
    if (!clips.length && !caption.trim()) { if (!silent) toast("Add a clip or caption before saving a draft"); return; }
    try {
      setBusy("draft");
      const draft = buildDraft();
      const rest = drafts.filter((d) => d.id !== draft.id);
      await persistDrafts([draft, ...rest]);
      if (!silent) toast("Draft saved on this device");
    } catch (e: any) { if (!silent) toast(e?.message || "Couldn't save draft"); }
    setBusy("");
  };
  const applyDraft = (d: LoopzDraft) => {
    const loadedStudio = { ...(d.data?.studio || {}) };
    const loadedClips: ClipAsset[] = ((d.clips || []) as any[]).map((c, i): ClipAsset => ({
      id: c.id || `draftclip_${i}`, uri: c.uri || c.media_path, type: c.media_type === "image" ? "image" : "video",
      fileName: c.file_name ?? c.fileName ?? null, mimeType: c.mime_type ?? c.mimeType ?? null, durationMs: c.duration_ms ?? c.durationMs,
      start: c.start, end: c.end, speed: c.speed, reverse: c.reverse, freeze: c.freeze,
    })).filter((c) => !!c.uri) as ClipAsset[];
    const loadedEdit = normalizeGlimpseEdit(loadedStudio.edit || null);
    editRef.current = loadedEdit; setEditState(loadedEdit);
    studioRef.current = loadedStudio; setStudioState(loadedStudio);
    clipsRef.current = loadedClips; setClipsState(loadedClips);
    setActiveIdx(0); setVideoTime(0); setUndoStack([]); setRedoStack([]);
    setData({ ...emptyLoopzData(), ...d.data, studio: loadedStudio });
    setCaption(d.caption || "");
    setMusic(((d as any).music as MusicSelection | null) ?? null);
    draftIdRef.current = d.id;
    setDraftOpen(false);
    toast("Draft loaded");
  };
  const deleteDraft = async (id: string) => {
    const list = drafts.filter((d) => d.id !== id);
    await persistDrafts(list);
    if (draftIdRef.current === id) draftIdRef.current = null;
  };

  // ---- publishing ----
  const buildLoopzPayload = (clipsPayload: any[], voiceoverPath: string | null, coverPath: string | null, soundPayload: any | null, scheduledAt: string | null) => {
    const isQuick = mode === "quick" || !!data.quick_loop;
    const bonus: any = {};
    if (mode === "remix") bonus.remix_of = { post_id: sourceId, layout: remixLayout };
    if (mode === "continue") bonus.continue_of = { post_id: sourceId, from_sec: round2(Number(fromSec) || 0), to_sec: round2(Number(toSec) || 0) };
    if (mode === "vibe_back") bonus.reply_to = { post_id: sourceId, comment_id: vibeCommentId.trim() || null };
    if (mode === "together" && !togetherId) bonus.together = { title: togetherTitle.trim() || "Loop Together", invited: parseUserList(togetherInvited) };
    if (mode === "chain" && !chainId) bonus.chain = { title: chainTitle.trim() || "Loop Chain" };
    const mergedStudio: LoopzStudio = {
      ...studio,
      aspect: studio.aspect || "9:16",
      loop: isQuick ? true : studio.loop !== false,
      seamless_loop: isQuick ? quickAssist : studio.seamless_loop,
      edit: editRef.current,
      captions,
      captions_enabled: !!studio.captions_enabled,
      voiceover_path: voiceoverPath,
      clips: clipsPayload.map((c: any, i: number) => ({ id: `clip_${i}`, start: c.start, end: c.end, speed: c.speed, reverse: c.reverse, freeze: c.freeze, media_path: c.media_path, media_type: c.media_type, duration_ms: c.duration_ms })),
      device_clips: clipsPayload.map((c: any) => ({ media_path: c.media_path, media_type: c.media_type, duration_ms: c.duration_ms })),
      speed: studio.speed ?? editRef.current.video.speed ?? 1,
      transition: studio.transition ?? editRef.current.video.transition ?? "none",
    };
    const hashtags = hashtagInput.split(/[\s,]+/).map((x) => x.replace(/^#+/, "").trim()).filter(Boolean).slice(0, 30);
    const tagged = parseUserList(taggedInput).slice(0, 20);
    return {
      ...data,
      ...bonus,
      mode: mode === "quick" ? "quick" : mode,
      quick_loop: isQuick,
      category: data.category || "lifestyle",
      hashtags,
      tagged_users: tagged,
      location: location.trim() || null,
      cover: coverPath || data.cover || null,
      captions,
      captions_enabled: !!studio.captions_enabled,
      permissions: data.permissions,
      audience: data.audience,
      disclosures: data.disclosures,
      scheduled_at: scheduledAt,
      studio: mergedStudio,
      sound: soundPayload || undefined,
      sound_key: soundPayload?.sound_key ?? presetSound?.sound_key ?? ((soundParam || null) || undefined),
      pinned: !!data.pinned,
      archived: false,
    };
  };
  function parseUserList(raw: string) {
    return raw.split(/[,\s]+/).map((x) => x.replace(/^@+/, "").trim()).filter(Boolean);
  }

  const publish = async () => {
    if (busy) return;
    if (!clips.length) return toast("Record or import at least one clip first");
    if ((mode === "remix" || mode === "continue" || mode === "vibe_back") && !sourceId) return toast("Choose the LOOPZ you're responding to first");
    if (mode === "remix" && source && !canRemix) return toast("The creator turned off remixes for this LOOPZ");
    if (mode === "continue" && source && !canContinue) return toast("The creator didn't allow continuing this LOOPZ");
    const fromN = Number(fromSec), toN = Number(toSec);
    if (mode === "continue" && (!Number.isFinite(fromN) || !Number.isFinite(toN) || fromN < 0 || toN <= fromN)) return toast("Pick an authorized portion with end time after start time");
    if (mode === "vibe_back" && !vibeCommentId.trim() && !sourceId) return toast("Pick a comment to reply to");
    let scheduledAt: string | null = null;
    if (scheduleMode === "schedule") {
      if (!scheduleDate.trim()) return toast("Enter a schedule date like 2026-12-31");
      const dt = new Date(`${scheduleDate.trim()}T${(scheduleTime || "18:00").trim()}`);
      if (Number.isNaN(dt.getTime())) return toast("Schedule date or time isn't valid. Use YYYY-MM-DD and HH:MM");
      if (dt.getTime() <= nowMs()) return toast("Pick a future time to schedule this LOOPZ");
      scheduledAt = dt.toISOString();
    }
    setBusy("publish"); setPublishError(""); setProgress(2);
    try {
      const units = clips.length + (voiceoverAsset ? 1 : 0) + (originalSoundAsset ? 1 : 0) + (coverAsset ? 1 : 0);
      let done = 0;
      const report = (p: number) => setProgress(Math.max(2, Math.min(88, Math.round(((done + clamp(p, 0, 100) / 100) / Math.max(1, units)) * 88))));
      const clipsPayload: any[] = [];
      for (const c of clips) {
        const key = `${c.id}|${c.uri}|${c.fileName || ""}`;
        let path = uploadedRef.current[key];
        if (!path) {
          path = await uploadLoopzAsset({ uri: c.uri, fileName: c.fileName || nameFor(c), mimeType: c.mimeType || mimeFor(c) }, (p) => report(p));
          uploadedRef.current[key] = path;
        } else report(100);
        done++;
        clipsPayload.push({
          media_path: path, media_type: c.type, duration_ms: c.durationMs ?? Math.round(durOfClip(c) * 1000),
          start: c.start, end: c.end, speed: c.speed ?? 1, reverse: !!c.reverse, freeze: !!c.freeze,
        });
      }
      let voiceoverPath: string | null = null;
      if (voiceoverAsset) {
        voiceoverPath = await uploadLoopzAsset({ uri: voiceoverAsset.uri, fileName: voiceoverAsset.fileName, mimeType: voiceoverAsset.mimeType }, (p) => report(p));
        done++;
      }
      let soundPayload: any | null = presetSound ? { ...presetSound } : null;
      if (originalSoundAsset) {
        const soundPath = await uploadLoopzAsset({ uri: originalSoundAsset.uri, fileName: originalSoundAsset.fileName, mimeType: originalSoundAsset.mimeType }, (p) => report(p));
        done++;
        soundPayload = {
          title: soundTitle.trim() || `@${user?.username || user?.name || "creator"} original sound`, artist: user?.username || user?.name || "VlBΞ creator",
          source: "original", original: true, path: soundPath, duration: round2(originalSoundAsset.ms / 1000), reuse_allowed: allowSoundReuse,
          owner_id: user?.user_id ?? null, genre: soundGenre.trim() || "original", mood: soundMood.trim() || "gold", license: "original",
        };
      }
      let coverPath: string | null = null;
      if (coverAsset) {
        coverPath = await uploadLoopzAsset({ uri: coverAsset.uri, fileName: coverAsset.fileName || "loopz-cover.jpg", mimeType: coverAsset.mimeType || "image/jpeg" }, (p) => report(p));
        done++;
      }
      const primary = clipsPayload[0];
      const media_type = primary.media_type === "video" ? "video" : "image";
      const loopzPayload = buildLoopzPayload(clipsPayload, voiceoverPath, coverPath, soundPayload, scheduledAt);
      const musicPayload = music ? {
        ...music,
        fade_in: Math.max(Number(music.fade_in || 0), Number(studio.fade_in || 0)),
        fade_out: Math.max(Number(music.fade_out || 0), Number(studio.fade_out || 0)),
        volume: studio.music_volume ?? music.volume,
        original_volume: studio.original_volume ?? music.original_volume,
        context: "loopz",
      } : null;
      setProgress(92);
      let endpoint = "/loopz";
      if (mode === "remix") endpoint = `/loopz/${sourceId}/remix`;
      else if (mode === "continue") endpoint = `/loopz/${sourceId}/continue`;
      else if (mode === "vibe_back") endpoint = `/loopz/${sourceId}/vibe-back`;
      else if (mode === "chain" && chainId) endpoint = `/loopz/chains/${chainId}/join`;
      else if (mode === "together" && togetherId) endpoint = `/loopz/together/${togetherId}/clip`;
      const body: any = { image: primary.media_path, media_path: primary.media_path, caption: caption.trim(), media_type, loopz: loopzPayload, music: musicPayload, clips: clipsPayload };
      if (mode === "vibe_back") body.comment_id = vibeCommentId.trim() || null;
      if (mode === "together" && togetherId) body.duration_ms = primary.duration_ms;
      const res = await api<LoopzPost & { post_id?: string; together?: any }>(endpoint, { method: "POST", body });
      setProgress(100);
      if (draftIdRef.current) {
        const publishedDraftId = draftIdRef.current;
        try {
          const rawDrafts = (await storage.getItem(LOOPZ_DRAFT_KEY, "")) || "";
          const parsedDrafts: LoopzDraft[] = rawDrafts ? JSON.parse(rawDrafts) : [];
          await persistDrafts((Array.isArray(parsedDrafts) ? parsedDrafts : []).filter((d) => d.id !== publishedDraftId));
        } catch {}
        draftIdRef.current = null;
      }
      qc.invalidateQueries({ queryKey: ["loopz-feed"] });
      qc.invalidateQueries({ queryKey: ["loopz-analytics"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
      const pid = res?.post_id;
      toast(mode === "together" && togetherId && !pid ? "Clip added to Loop Together" : scheduledAt ? "LOOPZ scheduled" : "Your LOOPZ is live");
      if (pid) router.replace(`/loopz?start=${pid}` as any);
      else router.back();
    } catch (e: any) {
      const msg = e?.message || "Couldn't publish your LOOPZ. Check your connection and try again.";
      setPublishError(msg); toast(msg); setBusy(""); setProgress(0);
    }
  };

  // ---- styles / derived UI ----
  const title = mode === "quick" ? "Quick Loop" : mode === "remix" ? "Remix LOOPZ" : mode === "continue" ? "Continue LOOPZ" : mode === "chain" ? "Loop Chain" : mode === "together" ? "Loop Together" : mode === "vibe_back" ? "Vibe Back" : "New LOOPZ";
  const aspect = studio.aspect || "9:16";
  const aspectStyle = aspect === "16:9" ? { width: "100%" as const, aspectRatio: 16 / 9 } : aspect === "1:1" ? { width: "78%" as const, aspectRatio: 1 } : aspect === "4:5" ? { width: "70%" as const, aspectRatio: 4 / 5 } : { width: "58%" as const, aspectRatio: 9 / 16 };
  const currentCaption = captions.filter((c) => videoTime + 0.05 >= c.t).slice(-1)[0]?.text;
  const totalEstimate = Math.max(0.1, totalDurationEstimate);
  const sourceThumb = source?.image ? imgSrc(source.image) : undefined;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <LinearGradient pointerEvents="none" colors={["rgba(212,175,55,0.13)", "transparent", "rgba(80,60,160,0.08)"]} style={StyleSheet.absoluteFill} />
      <View style={[st.header, { paddingTop: insets.top + spacing.xs }]}>
        <Pressable testID="loopz-create-close" accessibilityLabel="Go back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/create" as any))} style={st.hIcon}><Icon name="chevron-down" size={22} color={INK} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={st.headerTitle}>{title}</Text>
          <Text style={st.headerSub}>{clips.length ? `${clips.length} clip${clips.length > 1 ? "s" : ""} · ~${fmtTime(totalEstimate)}` : "Capture, create, publish"}</Text>
        </View>
        <Pressable testID="loopz-undo" accessibilityLabel="Undo" disabled={!undoStack.length} onPress={undo} style={[st.hIcon, !undoStack.length && { opacity: 0.35 }]}><Icon name="arrow-undo" size={20} color={GOLD} /></Pressable>
        <Pressable testID="loopz-redo" accessibilityLabel="Redo" disabled={!redoStack.length} onPress={redo} style={[st.hIcon, !redoStack.length && { opacity: 0.35 }]}><Icon name="arrow-redo" size={20} color={GOLD} /></Pressable>
        <Pressable testID="loopz-drafts-open" accessibilityLabel="Drafts" onPress={() => { setDraftOpen(true); loadDraftList(); }} style={st.hIcon}><Icon name="albums-outline" size={20} color={INK} /></Pressable>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: spacing.md, gap: spacing.md, paddingBottom: floatingTabBarSpace(insets.bottom) + spacing.xl + 72 }}>
        {/* ---------- Source / mode context ---------- */}
        {(mode === "remix" || mode === "continue" || mode === "vibe_back" || chainId || togetherId) && (
          <View style={[st.card, { borderColor: colors.border }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
              <View style={st.secIcon}><Icon name={mode === "remix" ? "git-compare-outline" : mode === "continue" ? "play-forward-outline" : mode === "vibe_back" ? "chatbubble-ellipses-outline" : "people-outline"} size={18} color={GOLD} /></View>
              <Text style={st.secTitle}>{mode === "remix" ? "Remixing" : mode === "continue" ? "Continuing" : mode === "vibe_back" ? "Vibe Back" : chainId ? "Joining Loop Chain" : "Loop Together"}</Text>
            </View>
            {!!sourceId && sourceQ.isLoading && <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}><ActivityIndicator color={GOLD} /><Text style={st.hint}>Loading the original LOOPZ...</Text></View>}
            {!!sourceId && source && (
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                {!!sourceThumb && <Image source={sourceThumb} style={st.sourceThumb} contentFit="cover" />}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={st.sourceAuthor}>@{source.author?.username || source.author?.name || "creator"} · original credit will be attached</Text>
                  <Text numberOfLines={2} style={st.hint}>{source.caption || "No caption"}</Text>
                  {!!source.loopz?.sound?.title && <Text style={st.sourceMeta}>♫ {source.loopz.sound.title}</Text>}
                </View>
              </View>
            )}
            {!!sourceId && !sourceQ.isLoading && !source && <Text style={st.warn}>Couldn&apos;t load the original LOOPZ. Check your connection or go back and pick it again.</Text>}
            {mode === "remix" && <>
              <Text style={st.fieldLabel}>Remix layout{source && !canRemix ? " · remixes are turned off by the creator" : ""}</Text>
              <View style={st.wrapRow}>{REMIX_LAYOUTS.map((l) => <Chip key={l.id} label={l.label} active={remixLayout === l.id} onPress={() => setRemixLayout(l.id)} testID={`remix-layout-${l.id}`} />)}</View>
              {!!source && !canRemix && <Text style={st.warn}>This creator didn&apos;t allow remixes. Pick another LOOPZ to remix.</Text>}
            </>}
            {mode === "continue" && <>
              <Text style={st.fieldLabel}>Authorized portion of the original (seconds){source && !canContinue ? " · continuing is turned off" : ""}</Text>
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Field label="From" value={fromSec} onChangeText={setFromSec} keyboardType="decimal-pad" placeholder="0" testID="continue-from" />
                <Field label="To" value={toSec} onChangeText={setToSec} keyboardType="decimal-pad" placeholder="6" testID="continue-to" />
              </View>
              <Text style={st.hint}>Only this selected portion is used as your starting point. Keep it fair to the original creator.</Text>
              {!!source && !canContinue && <Text style={st.warn}>This creator didn&apos;t allow their LOOPZ to be continued. Pick another one.</Text>}
            </>}
            {mode === "vibe_back" && <>
              <Field label="Replying to comment" value={vibeCommentId} onChangeText={setVibeCommentId} placeholder="Comment being answered" testID="vibe-comment-id" />
              <Text style={st.hint}>Your video response will appear as a Vibe Back reply to that comment/video.</Text>
            </>}
            {!!chainId && (
              <View style={{ gap: 4 }}>
                <Text style={st.fieldLabel}>Chain</Text>
                <Text style={st.bodyText}>{chainQ.data?.title || chainId}</Text>
                {!!chainQ.data?.contributors?.length && <Text style={st.hint}>Contributors: {chainQ.data.contributors.map((u) => "@" + (u.username || u.name)).join(" ")}</Text>}
                <Text style={st.hint}>Your clip joins the collaborative chain and you&apos;ll get contributor credit.</Text>
              </View>
            )}
            {!!togetherId && (
              <View style={{ gap: 4 }}>
                <Text style={st.fieldLabel}>Loop Together</Text>
                <Text style={st.bodyText}>{togetherQ.data?.title || togetherId}</Text>
                <Text style={st.hint}>{(togetherQ.data?.clips?.length || 0)} clip{togetherQ.data?.clips?.length === 1 ? "" : "s"} already recorded. Your recording is combined with your friends&apos; clips.</Text>
              </View>
            )}
            {mode === "chain" && !chainId && <Field label="Chain title" value={chainTitle} onChangeText={setChainTitle} placeholder="e.g. Golden hour relay" />}
            {mode === "together" && !togetherId && <>
              <Field label="Together title" value={togetherTitle} onChangeText={setTogetherTitle} placeholder="e.g. Sunday dance" />
              <Field label="Invite friends (usernames separated by commas)" value={togetherInvited} onChangeText={setTogetherInvited} placeholder="@maya, @jules" />
            </>}
          </View>
        )}

        {/* ---------- Capture / import ---------- */}
        <Section id="capture" title="Record or import" icon="videocam-outline" open={sec.capture} onToggle={() => toggleSec("capture")} badge={clips.length ? `${clips.length} clip${clips.length > 1 ? "s" : ""}` : "Start here"}>
          <Text style={st.fieldLabel}>Recording length</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs }}>
            {LOOPZ_DURATIONS.map((d) => (
              <Chip key={d.sec} testID={`duration-${d.sec}`} label={d.label} active={durationSec === d.sec} onPress={() => { setDurationSec(d.sec); liveStudio({ loop: d.sec === 6 || studio.loop !== false }); if (d.sec === 6) setQuickAssist(true); }} />
            ))}
          </ScrollView>
          <Text style={st.hint}>{LOOPZ_DURATIONS.find((d) => d.sec === durationSec)?.hint} · auto-stop at {fmtTime(durationSec)}</Text>
          <View style={st.wrapRow}>
            <Pressable testID="open-loopz-camera" onPress={() => (camOpen ? setCamOpen(false) : openCamera())} style={[st.primaryAction, { flex: 1 }]}>
              <LinearGradient colors={["#F6D77A", "#C99A2E"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.primaryActionBg} />
              <Icon name={camOpen ? "close" : "videocam"} size={18} color={LUX.obsidian} />
              <Text style={st.primaryActionText}>{camOpen ? "Close camera" : "Open VlBΞ camera"}</Text>
            </Pressable>
            <Pressable testID="import-loopz-gallery" onPress={gallery} style={[st.secondaryAction, { flex: 1 }]}>
              <Icon name="images-outline" size={18} color={GOLD} />
              <Text style={st.secondaryActionText}>Import photos + videos</Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <View style={{ flex: 1 }}><ToggleRow label="Hands-free" hint="Auto start after countdown, auto stop" value={handsFree} onChange={setHandsFree} testID="toggle-hands-free" /></View>
            <View style={{ flex: 1 }}><ToggleRow label="Loop assist" hint="Smooth auto loop transition" value={quickAssist} onChange={(v) => { setQuickAssist(v); liveStudio({ seamless_loop: v }); }} testID="toggle-loop-assist" /></View>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Text style={st.fieldLabel}>Countdown</Text>
            {COUNTDOWNS.map((c) => <Chip key={c} label={c === 0 ? "Off" : `${c}s`} active={countdown === c} onPress={() => setCountdown(c)} testID={`countdown-${c}`} />)}
          </View>

          {camOpen && (
            <View style={st.cameraShell}>
              {!camPerm?.granted ? (
                <View style={st.cameraPerm}>
                  <Icon name="camera-outline" size={30} color={GOLD} />
                  <Text style={[st.bodyText, { color: "#FFFFFF" }]}>Allow camera and microphone access to record LOOPZ videos.</Text>
                  <Pressable testID="allow-loopz-camera" onPress={openCamera} style={st.goldBtn}><Text style={st.goldBtnText}>Allow camera</Text></Pressable>
                </View>
              ) : (
                <View style={st.cameraBox}>
                  <CameraView ref={camRef} style={StyleSheet.absoluteFill} facing={facing} mode="video" enableTorch={torch} zoom={zoom}
                    onCameraReady={() => setCamReady(true)} animateShutter={false} />
                  <View pointerEvents="box-none" style={st.camTop}>
                    <Pressable testID="loopz-cam-flip" onPress={() => setFacing((f) => (f === "front" ? "back" : "front"))} style={st.camRound}><Icon name="camera-reverse" size={18} color={INK} /></Pressable>
                    <Pressable testID="loopz-cam-torch" onPress={() => setTorch((t) => !t)} style={[st.camRound, torch && { backgroundColor: "rgba(212,175,55,0.85)" }]}><Icon name={torch ? "flashlight" : "flashlight-outline"} size={18} color={torch ? LUX.obsidian : INK} /></Pressable>
                    <Text style={st.camTime}>{recording ? fmtTime(recSec) + (pausedRec ? " · paused" : "") : fmtTime(durationSec) + " max"}</Text>
                    <Pressable testID="loopz-cam-zoom-out" onPress={() => setZoom((z) => clamp(z - 0.1, 0, 1))} style={st.camRound}><Icon name="remove" size={18} color={INK} /></Pressable>
                    <Pressable testID="loopz-cam-zoom-in" onPress={() => setZoom((z) => clamp(z + 0.1, 0, 1))} style={st.camRound}><Icon name="add" size={18} color={INK} /></Pressable>
                  </View>
                  {countSec !== null && (
                    <View pointerEvents="none" style={st.countOverlay}><Text style={st.countNumber}>{countSec === 0 ? "GO" : countSec}</Text><Text style={st.countLabel}>Hands-free starts in a moment</Text></View>
                  )}
                  <View style={st.camBottom}>
                    {!recording ? (
                      <Pressable testID="loopz-record-button" onPress={startRecordingFlow} style={st.recordBtn}>
                        <View style={[st.recordDot, { backgroundColor: colors.error }]} />
                      </Pressable>
                    ) : (
                      <View style={{ flexDirection: "row", gap: spacing.md, alignItems: "center" }}>
                        <Pressable testID="loopz-record-pause" onPress={pauseResumeRecording} style={st.camRound}><Icon name={pausedRec ? "play" : "pause"} size={20} color={INK} /></Pressable>
                        <Pressable testID="loopz-record-stop" onPress={stopRecording} style={[st.recordBtn, { borderColor: colors.error }]}><View style={{ width: 24, height: 24, borderRadius: 6, backgroundColor: colors.error }} /></Pressable>
                      </View>
                    )}
                    <Text style={st.camHint}>{recording ? "Tap square to finish this clip" : handsFree ? "Tap once — records and stops for you" : "Tap to record this clip"}</Text>
                  </View>
                </View>
              )}
            </View>
          )}

          {clips.length > 0 && (
            <View style={{ gap: spacing.xs }}>
              <Text style={st.fieldLabel}>Your clips ({clips.length})</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingVertical: 2 }}>
                {clips.map((c, i) => (
                  <Pressable key={c.id} testID={`clip-card-${i}`} onPress={() => setActiveIdx(i)} style={[st.clipCard, i === Math.min(activeIdx, clips.length - 1) && st.clipCardOn]}>
                    {c.type === "image" ? <Image source={{ uri: c.uri }} style={st.clipThumb} contentFit="cover" />
                      : <View style={[st.clipThumb, st.clipVideoThumb]}><Icon name="videocam" size={22} color={GOLD} /><Text style={st.clipDur}>{fmtTime((c.start != null && c.end != null ? c.end - c.start : (c.durationMs || 6000) / 1000))}</Text></View>}
                    <Text numberOfLines={1} style={st.clipName}>{c.type === "image" ? "Photo" : "Video"} {i + 1}</Text>
                    <Pressable testID={`clip-remove-${i}`} accessibilityLabel={`Remove clip ${i + 1}`} onPress={() => removeClip(i)} hitSlop={8} style={st.clipX}><Icon name="close" size={12} color={INK} /></Pressable>
                  </Pressable>
                ))}
                <Pressable onPress={() => setCamOpen(true)} style={[st.clipCard, { alignItems: "center", justifyContent: "center" }]}><Icon name="add" size={24} color={GOLD} /><Text style={st.clipName}>Add more</Text></Pressable>
              </ScrollView>
            </View>
          )}
          {!clips.length && <Text style={st.hint}>Record in the VlBΞ camera or import up to 10 photos and videos, then mix them into one LOOPZ. Edits never change your originals.</Text>}
        </Section>

        {/* ---------- Preview + timeline ---------- */}
        {clips.length > 0 && activeClip && (
          <>
            <View style={[st.card, { padding: spacing.sm, alignItems: "center" }]}>
              <View style={[st.previewShell, aspectStyle]}>
                <GlimpseRender key={activeClip.id} uri={activeClip.uri} mediaType={activeClip.type} edit={previewEdit} paused={previewPaused} volume={videoVolume}
                  loop={studio.loop !== false} seekRef={previewSeekRef} onTime={(t) => setVideoTime(t)} onDuration={(ms) => setVideoDur(ms / 1000)}
                  onSourceDuration={(d) => setClipDurs((prev) => ({ ...prev, [activeClip.id]: d }))} onPlayingChange={setVideoPlaying} testID="loopz-preview" />
                {!!currentCaption && studio.captions_enabled !== false && (
                  <View pointerEvents="none" style={st.captionOverlay}><Text style={st.captionOverlayText}>{currentCaption}</Text></View>
                )}
                <Pressable testID="loopz-preview-toggle" accessibilityLabel={manualPaused ? "Play preview" : "Pause preview"} onPress={() => setManualPaused((p) => !p)} style={st.previewTap}>
                  {manualPaused && activeClip.type === "video" && <View style={st.bigPlay}><Icon name="play" size={26} color={LUX.obsidian} /></View>}
                </Pressable>
                {studio.aspect && studio.aspect !== "9:16" && <View style={st.aspectBadge}><Text style={st.aspectBadgeText}>{studio.aspect}</Text></View>}
                {(studio.pip || studio.split_screen || studio.layout === "pip" || studio.layout === "split_screen") && <View style={st.layoutBadge}><Text style={st.aspectBadgeText}>{studio.layout === "split_screen" || studio.split_screen ? "Split screen" : "PiP"}</Text></View>}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, width: "100%", paddingHorizontal: spacing.xs }}>
                <Pressable testID="loopz-preview-play" onPress={() => setManualPaused((p) => !p)} style={st.previewBtn}><Icon name={manualPaused ? "play" : "pause"} size={16} color={LUX.obsidian} /></Pressable>
                <Text style={st.timeText}>{fmtTime(videoTime)} / {fmtTime(videoDur || (activeSourceDur / Math.max(0.25, activeSpeed)) || (activeClip.durationMs ? activeClip.durationMs / 1000 : 0))}</Text>
                <Pressable testID="loopz-preview-mute" onPress={() => { if (music) setLibOpen(false); changeOriginalVolume(origVol > 0 ? 0 : 1); }} style={st.previewBtnGhost}><Icon name={origVol > 0 ? "volume-high" : "volume-mute"} size={16} color={INK} /></Pressable>
              </View>
              <View style={{ width: "100%", paddingHorizontal: spacing.xs }}>
                <Slider minimumValue={0} maximumValue={Math.max(0.1, videoDur || (activeSourceDur / Math.max(0.25, activeSpeed)) || 1)} value={Math.min(videoTime, Math.max(0.1, videoDur || activeSourceDur || 1))}
                  onSlidingComplete={(v) => { previewSeekRef.current?.(v); }} minimumTrackTintColor={GOLD} maximumTrackTintColor={colors.border} thumbTintColor={GOLD} style={{ height: 30 }} />
              </View>
              <Text style={st.hint}>Clip {Math.min(activeIdx, clips.length - 1) + 1} of {clips.length} · tap the preview to pause or play</Text>
            </View>

            <Section id="timeline" title="Timeline & clips" icon="film-outline" open={sec.timeline} onToggle={() => toggleSec("timeline")} badge={fmtTime(totalEstimate)}>
              <View style={st.trackBox}>
                <Text style={st.trackLabel}>VIDEO TRACK</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 3, alignItems: "center", paddingVertical: 3 }}>
                  {clips.map((c, i) => {
                    const w = clamp((durOfClip(c) / totalEstimate) * 300, 42, 300);
                    return (
                      <Pressable key={c.id} testID={`timeline-clip-${i}`} onPress={() => setActiveIdx(i)} style={[st.tlClip, { width: w }, i === Math.min(activeIdx, clips.length - 1) && st.tlClipOn]}>
                        {c.type === "image" ? <Image source={{ uri: c.uri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <LinearGradient colors={["rgba(212,175,55,0.5)", "rgba(30,26,46,0.9)"]} style={StyleSheet.absoluteFill} />}
                        {!!(c.reverse || c.freeze || (c.speed && c.speed !== 1)) && <Text style={st.tlBadge}>{[c.freeze ? "FRZ" : "", c.reverse ? "REV" : "", c.speed && c.speed !== 1 ? `${c.speed}x` : ""].filter(Boolean).join(" ")}</Text>}
                        <Text style={st.tlIndex}>{i + 1}</Text>
                      </Pressable>
                    );
                  })}
                  <View style={st.tlPlayhead} />
                </ScrollView>
                <Text style={st.trackLabel}>MUSIC TRACK</Text>
                <View style={st.trackLane}>
                  {music ? <View style={[st.trackBar, { width: `${clamp((music.end_sec - music.start_sec) / Math.max(1, totalEstimate), 0.15, 1) * 100}%`, backgroundColor: "rgba(212,175,55,0.55)" }]}><Text numberOfLines={1} style={st.trackBarText}>♫ {music.title}</Text></View>
                    : presetSound ? <View style={[st.trackBar, { width: "72%", backgroundColor: "rgba(212,175,55,0.33)" }]}><Text numberOfLines={1} style={st.trackBarText}>♫ {presetSound.title}</Text></View>
                    : <Text style={st.trackEmpty}>No music yet</Text>}
                </View>
                <Text style={st.trackLabel}>VOICEOVER TRACK</Text>
                <View style={st.trackLane}>
                  {voiceoverAsset ? <View style={[st.trackBar, { width: "65%", backgroundColor: "rgba(96,165,250,0.45)" }]}><Text numberOfLines={1} style={st.trackBarText}>🎙 Voiceover {fmtTime(voiceoverAsset.ms / 1000)}</Text></View> : <Text style={st.trackEmpty}>No voiceover yet</Text>}
                </View>
                <Text style={st.trackLabel}>TEXT & OVERLAY TRACK</Text>
                <View style={st.trackLane}>
                  {edit.overlays.length ? <View style={{ flexDirection: "row", gap: 4 }}>{edit.overlays.slice(0, 5).map((o, i) => <Pressable key={o.id} onPress={() => { setSelectedOverlay(o.id); openOverlayText(o); toggleSec("text"); }} style={[st.overlayLaneItem, i === 0 && { marginLeft: 8 }]}><Text numberOfLines={1} style={st.trackBarText}>{o.text || "GIF"}</Text></Pressable>)}</View>
                    : <Text style={st.trackEmpty}>No text, stickers or captions</Text>}
                </View>
              </View>

              <View style={st.wrapRow}>
                <Chip label="Move left" icon="chevron-back" onPress={() => moveClip(Math.min(activeIdx, clips.length - 1), -1)} testID="clip-move-left" />
                <Chip label="Move right" icon="chevron-forward" onPress={() => moveClip(Math.min(activeIdx, clips.length - 1), 1)} testID="clip-move-right" />
                <Chip label="Split at playhead" icon="cut-outline" onPress={splitActive} testID="clip-split" />
                <Chip label="Trim start +0.5s" onPress={() => trimActive("start", 0.5)} testID="trim-start-plus" />
                <Chip label="Trim start -0.5s" onPress={() => trimActive("start", -0.5)} testID="trim-start-minus" />
                <Chip label="Trim end -0.5s" onPress={() => trimActive("end", -0.5)} testID="trim-end-minus" />
                <Chip label="Trim end +0.5s" onPress={() => trimActive("end", 0.5)} testID="trim-end-plus" />
                <Chip label="Remove clip" icon="trash-outline" onPress={() => removeClip(Math.min(activeIdx, clips.length - 1))} testID="clip-remove-active" />
              </View>
              <Text style={st.fieldLabel}>Speed / slow motion</Text>
              <View style={st.wrapRow}>{SPEEDS.map((s) => <Chip key={s} label={s === 1 ? "1x" : `${s}x`} active={Math.abs((activeClip.speed ?? 1) - s) < 0.01} onPress={() => setSpeed(s)} testID={`speed-${s}`} />)}</View>
              <ToggleRow label="Speed ramp" hint="Ease between normal and slow motion in the final render" value={!!studio.speed_ramp} onChange={(v) => commitStudio({ speed_ramp: v })} testID="toggle-speed-ramp" />
              <View style={st.wrapRow}>
                <Chip label={activeClip.reverse ? "Reverse: on" : "Reverse playback"} active={!!activeClip.reverse} icon="swap-horizontal" onPress={() => { patchActiveClip({ reverse: !activeClip.reverse }); liveStudio({ reverse: !activeClip.reverse }); }} testID="toggle-reverse" />
                <Chip label={activeClip.freeze ? "Freeze frame: on" : "Freeze frame"} active={!!activeClip.freeze} icon="snow-outline" onPress={() => { patchActiveClip({ freeze: !activeClip.freeze }); liveStudio({ freeze: !activeClip.freeze }); }} testID="toggle-freeze" />
                <Chip label={studio.loop !== false ? "Seamless loop: on" : "Seamless loop"} active={studio.loop !== false} icon="repeat" onPress={() => commitStudio({ loop: studio.loop === false })} testID="toggle-seamless-loop" />
              </View>
              <Text style={st.fieldLabel}>Video transitions</Text>
              <View style={st.wrapRow}>{GLIMPSE_TRANSITIONS.map((tr) => <Chip key={tr} label={tr === "none" ? "None" : tr[0].toUpperCase() + tr.slice(1)} active={(edit.video.transition || "none") === tr} onPress={() => { commitEdit((e) => ({ ...e, video: { ...e.video, transition: tr } })); liveStudio({ transition: tr }); }} testID={`transition-${tr}`} />)}</View>
            </Section>

            <Section id="adjust" title="Color grade, beauty & lighting" icon="color-filter-outline" open={sec.adjust} onToggle={() => toggleSec("adjust")} badge={edit.filter !== "none" ? edit.filter : undefined}>
              <Text style={st.fieldLabel}>Beauty filters & color looks</Text>
              <FilterPicker value={edit.filter} level={12} onChange={(id, locked) => { if (locked) return toast("Level up to unlock this filter in live streams"); commitEdit((e) => ({ ...e, filter: id })); liveStudio({ beauty: id === "none" ? null : id }); }} />
              <Text style={st.fieldLabel}>Cinematic color grading</Text>
              <View style={st.wrapRow}>
                {COLOR_GRADES.map((g) => <Chip key={g} label={g === "none" ? "Original" : g.replace("_", " ")} active={(studio.color_grade?.preset || "none") === g} onPress={() => {
                  commitStudio({ color_grade: { preset: g, intensity: studio.color_grade?.intensity ?? 0.6 } });
                  if (g === "golden") commitEdit((e) => ({ ...e, filter: "golden" }));
                  else if (g === "cinematic") commitEdit((e) => ({ ...e, filter: "vhs" }));
                  else if (g === "noir") commitEdit((e) => ({ ...e, filter: "none", adjustments: { ...e.adjustments, saturation: -0.8, contrast: 0.35 } }));
                  else if (g === "vibrant") commitEdit((e) => ({ ...e, filter: "neon", adjustments: { ...e.adjustments, saturation: 0.45 } }));
                  else if (g === "teal_orange") commitEdit((e) => ({ ...e, filter: "aurora" }));
                  else if (g === "none") commitEdit((e) => ({ ...e, filter: "none" }));
                }} testID={`color-grade-${g}`} />)}
              </View>
              <SliderRow label="Grading intensity" value={studio.color_grade?.intensity ?? 0.6} onChange={(v) => liveStudio({ color_grade: { preset: studio.color_grade?.preset || "none", intensity: v } })} />
              {ADJUST_KEYS.map(({ key, label }) => (
                <SliderRow key={key} label={label} value={edit.adjustments[key]} min={-1} max={1} step={0.05}
                  format={(v) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`}
                  onChange={(v) => commitEdit((e) => ({ ...e, adjustments: { ...e.adjustments, [key]: round2(v) } }))} />
              ))}
              <Text style={st.fieldLabel}>Virtual lighting</Text>
              <View style={st.wrapRow}>{LIGHTING.map((l) => <Chip key={l} label={l === "none" ? "Off" : l.replace("_", " ")} active={(studio.lighting || "none") === l} onPress={() => {
                commitStudio({ lighting: l === "none" ? null : l });
                const map: Record<string, Partial<GlimpseEdit["adjustments"]>> = { golden_hour: { warmth: 0.35, brightness: 0.12, exposure: 0.1 }, soft_ring: { brightness: 0.2, sharpness: 0.1, saturation: 0.08 }, neon: { saturation: 0.35, contrast: 0.2 }, candle: { warmth: 0.25, brightness: -0.08 }, studio: { brightness: 0.18, contrast: 0.12, exposure: 0.12 } };
                commitEdit((e) => ({ ...e, adjustments: { ...e.adjustments, ...(map[l] || {}) } }));
              }} testID={`lighting-${l}`} />)}</View>
            </Section>

            <Section id="effects" title="Effects, AR & stabilization" icon="sparkles-outline" open={sec.effects} onToggle={() => toggleSec("effects")} badge={`${edit.effects.length} effects`}>
              <Text style={st.fieldLabel}>Film effects</Text>
              <View style={st.wrapRow}>{GLIMPSE_EFFECTS.map((ef) => {
                const on = edit.effects.includes(ef);
                return <Chip key={ef} label={ef} active={on} onPress={() => commitEdit((e) => ({ ...e, effects: on ? e.effects.filter((x) => x !== ef) : [...e.effects, ef] }))} testID={`effect-${ef}`} />;
              })}</View>
              <Text style={st.fieldLabel}>AR effects</Text>
              <View style={st.wrapRow}>{AR_EFFECTS.map((a) => <Chip key={a} label={a === "none" ? "Off" : a} active={(studio.ar_effect || "none") === a} onPress={() => commitStudio({ ar_effect: a === "none" ? null : a })} testID={`ar-${a}`} />)}</View>
              <ToggleRow label="Green screen" hint="Replace the background with your chosen backdrop" value={!!studio.green_screen} onChange={(v) => commitStudio({ green_screen: v })} testID="toggle-green-screen" />
              <ToggleRow label="Background removal" hint="Cut yourself out without a green screen" value={!!studio.remove_bg} onChange={(v) => commitStudio({ remove_bg: v })} testID="toggle-remove-bg" />
              <ToggleRow label="Video stabilization" hint="Smoother handheld footage" value={studio.stabilize !== false} onChange={(v) => commitStudio({ stabilize: v })} testID="toggle-stabilize" />
              <ToggleRow label="Noise reduction" hint="Clean up wind and background hiss" value={!!studio.noise_reduction} onChange={(v) => commitStudio({ noise_reduction: v })} testID="toggle-noise-reduction" />
              <Text style={st.fieldLabel}>Voice effects</Text>
              <View style={st.wrapRow}>{VOICE_EFFECTS.map((ve) => <Chip key={ve} label={ve === "none" ? "Natural" : ve} active={(studio.voice_effect || "none") === ve} onPress={() => commitStudio({ voice_effect: ve === "none" ? null : ve })} testID={`voice-effect-${ve}`} />)}</View>
              <ToggleRow label="Beat sync" hint="Snap transitions and effects to the music beat" value={!!studio.beat_sync} onChange={(v) => { liveStudio({ beat_sync: v }); setMusic((m) => (m ? { ...m, beat_sync: v } : m)); }} testID="toggle-beat-sync" />
            </Section>

            <Section id="text" title="Text, stickers, GIFs & overlays" icon="text-outline" open={sec.text} onToggle={() => toggleSec("text")} badge={edit.overlays.length ? `${edit.overlays.length} overlays` : undefined}>
              <Field label="Animated text" value={textDraft} onChangeText={setTextDraft} placeholder="Write a headline or caption..." testID="overlay-text-input" />
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.xs }}>
                <Text style={st.fieldLabel}>Color</Text>
                {TEXT_COLORS.map((c) => <Pressable key={c} onPress={() => setTextColor(c)} accessibilityLabel={`Text color ${c}`} style={[st.swatch, { backgroundColor: c }, textColor === c && { borderColor: GOLD, borderWidth: 2 }]} />)}
              </View>
              <View style={st.wrapRow}>
                <Pressable testID="add-text-overlay" onPress={addText} style={st.goldBtn}><Text style={st.goldBtnText}>Add text</Text></Pressable>
                <Pressable testID="open-gif-picker" onPress={() => setGifOpen(true)} style={st.secondaryAction}><Icon name="film-outline" size={16} color={GOLD} /><Text style={st.secondaryActionText}>Add GIF</Text></Pressable>
              </View>
              <Text style={st.fieldLabel}>Emoji stickers</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs }}>
                {EMOJIS.map((e) => <Pressable key={e} testID={`emoji-${e}`} onPress={() => addOverlay({ kind: "emoji", text: e, size: 42, x: 0.18 + Math.random() * 0.45, y: 0.22 + Math.random() * 0.4 })} style={st.emojiBtn}><Text style={{ fontSize: 24 }}>{e}</Text></Pressable>)}
              </ScrollView>
              <Text style={st.fieldLabel}>Animated text style</Text>
              <View style={st.wrapRow}>{ANIMATED_TEXT.map((a) => <Chip key={a} label={a === "none" ? "Static" : a} active={(studio.animated_text || "none") === a} onPress={() => commitStudio({ animated_text: a === "none" ? null : a })} testID={`animated-text-${a}`} />)}</View>
              {edit.overlays.length > 0 && (
                <View style={{ gap: spacing.xs }}>
                  <Text style={st.fieldLabel}>Overlays</Text>
                  {edit.overlays.map((o) => (
                    <Pressable key={o.id} onPress={() => { setSelectedOverlay(o.id); setSelectedOverlayText(o.text || ""); }} style={[st.overlayRow, selectedOverlay === o.id && { borderColor: GOLD }]}>
                      <Icon name={o.kind === "gif" ? "film-outline" : o.kind === "text" ? "text-outline" : "happy-outline"} size={16} color={GOLD} />
                      <Text numberOfLines={1} style={{ flex: 1, color: INK, fontFamily: font, fontSize: 13 }}>{o.kind === "gif" ? "GIF overlay" : o.text || "Overlay"}</Text>
                      <Pressable testID={`overlay-remove-${o.id}`} onPress={() => removeOverlay(o.id)} hitSlop={8}><Icon name="trash-outline" size={16} color={colors.error} /></Pressable>
                    </Pressable>
                  ))}
                  {!!selectedOverlayObj && (
                    <View style={{ gap: spacing.xs }}>
                      {selectedOverlayObj.kind !== "gif" && (
                        <Field label="Edit selected overlay" value={selectedOverlayText} onChangeText={(t) => { setSelectedOverlayText(t); patchOverlay(selectedOverlayObj.id, { text: t }); }} placeholder="Overlay text" />
                      )}
                      <View style={{ flexDirection: "row", gap: spacing.sm }}>
                        <Pressable onPress={() => patchOverlay(selectedOverlayObj.id, { size: clamp((selectedOverlayObj.size || 24) + 4, 10, 120) })} style={st.secondaryAction}><Text style={st.secondaryActionText}>Bigger</Text></Pressable>
                        <Pressable onPress={() => patchOverlay(selectedOverlayObj.id, { size: clamp((selectedOverlayObj.size || 24) - 4, 10, 120) })} style={st.secondaryAction}><Text style={st.secondaryActionText}>Smaller</Text></Pressable>
                        <Pressable onPress={() => patchOverlay(selectedOverlayObj.id, { start: round2(videoTime) })} style={st.secondaryAction}><Text style={st.secondaryActionText}>Start here</Text></Pressable>
                      </View>
                    </View>
                  )}
                </View>
              )}
            </Section>

            <Section id="layout" title="Aspect ratio, crop & layout" icon="crop-outline" open={sec.layout} onToggle={() => toggleSec("layout")} badge={aspect}>
              <Text style={st.fieldLabel}>Frame format</Text>
              <View style={st.wrapRow}>
                {(["9:16", "16:9", "1:1", "4:5"] as const).map((a) => <Chip key={a} label={a === "9:16" ? "9:16 Vertical" : a === "16:9" ? "16:9 Wide" : a === "1:1" ? "1:1 Square" : "4:5 Portrait"} active={aspect === a} onPress={() => commitStudio({ aspect: a })} testID={`aspect-${a}`} />)}
              </View>
              <Text style={st.fieldLabel}>Crop</Text>
              <View style={st.wrapRow}>{GLIMPSE_CROPS.map((c) => <Chip key={c} label={c === "original" ? "Original" : c} active={edit.transform.cropAspect === c} onPress={() => commitEdit((e) => ({ ...e, transform: { ...e.transform, cropAspect: c } }))} testID={`crop-${c}`} />)}</View>
              <Text style={st.fieldLabel}>Composition</Text>
              <View style={st.wrapRow}>
                {LAYOUTS.map((l) => <Chip key={l.id} label={l.label} active={(studio.layout || (studio.pip ? "pip" : studio.split_screen ? "split_screen" : "single")) === l.id} onPress={() => commitStudio({ layout: l.id, pip: l.id === "pip", split_screen: l.id === "split_screen" })} testID={`layout-${l.id}`} />)}
              </View>
            </Section>

            <Section id="audio" title="Music, sound & voiceover" icon="musical-notes-outline" open={sec.audio} onToggle={() => toggleSec("audio")} badge={music?.title || (originalSoundAsset ? "Original sound" : presetSound?.title || "Add sound")}>
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Pressable testID="open-loopz-music-library" onPress={() => setLibOpen(true)} style={[st.goldBtn, { flex: 1 }]}><Icon name="musical-notes" size={16} color={LUX.obsidian} /><Text style={st.goldBtnText}>{music ? "Change music" : "Licensed sound library"}</Text></Pressable>
                {!!music && <Pressable testID="remove-loopz-music" onPress={() => setMusic(null)} style={st.secondaryAction}><Icon name="trash-outline" size={16} color={colors.error} /></Pressable>}
              </View>
              {!!music && (
                <View style={st.musicBox}>
                  <Text style={st.bodyStrong}>♫ {music.title}</Text>
                  <Text style={st.hint}>{music.artist || "VlBΞ licensed library"} · {fmtTime(music.start_sec)}–{fmtTime(music.end_sec)} · {music.license || "licensed"}</Text>
                  <RealWaveform testID="loopz-music-waveform" src={music.url} path={music.path} bars={56} height={40} color={GOLD} dim={colors.border} showLabel />
                  {!!music.lyrics?.length && <Text numberOfLines={2} style={st.lyricText}>{music.lyrics.slice(0, 4).map((l) => l.text).join(" · ")}</Text>}
                </View>
              )}
              {!music && !!presetSound && <View style={st.musicBox}><Text style={st.bodyStrong}>♫ {presetSound.title}</Text><Text style={st.hint}>{presetSound.artist || "VlBΞ sound"} · {presetSound.license || "cleared sound"}{presetSound.reuse_allowed === false ? " · reuse not permitted" : ""}</Text></View>}
              {!music && !presetSound && !originalSoundAsset && <Text style={st.hint}>Search licensed songs by title, artist, genre or mood in the sound library, or record your own original sound below. Copyrighted music from other platforms is never imported automatically.</Text>}

              <View style={st.divider} />
              <Text style={st.fieldLabel}>Original sound</Text>
              {originalSoundAsset ? (
                <View style={{ gap: spacing.xs }}>
                  <VoiceBubble src={originalSoundAsset.uri} ms={originalSoundAsset.ms} testID="loopz-original-sound-preview" />
                  <RealWaveform testID="loopz-original-sound-waveform" src={originalSoundAsset.uri} bars={52} height={38} color={GOLD} showLabel />
                  <Field label="Sound name" value={soundTitle} onChangeText={setSoundTitle} placeholder={`@${user?.username || "you"} original sound`} testID="original-sound-title" />
                  <View style={{ flexDirection: "row", gap: spacing.sm }}>
                    <Field label="Genre" value={soundGenre} onChangeText={setSoundGenre} placeholder="original" />
                    <Field label="Mood" value={soundMood} onChangeText={setSoundMood} placeholder="gold" />
                  </View>
                  <ToggleRow label="Allow others to reuse this sound" value={allowSoundReuse} onChange={setAllowSoundReuse} testID="toggle-sound-reuse" />
                  <Pressable onPress={() => setOriginalSoundAsset(null)} style={st.secondaryAction}><Icon name="trash-outline" size={15} color={colors.error} /><Text style={st.secondaryActionText}>Remove original sound</Text></Pressable>
                </View>
              ) : recordingSound ? (
                <View style={st.recordBox}>
                  <Text style={st.hint}>Tap the mic to start recording your original sound, tap stop when done (up to 60s).</Text>
                  <VoiceRecorder onDone={(r) => { setOriginalSoundAsset(r); setRecordingSound(false); setSoundTitle((t) => t || `@${user?.username || "creator"} original sound`); toast("Original sound recorded"); }} />
                  <Pressable onPress={() => setRecordingSound(false)} style={st.secondaryAction}><Text style={st.secondaryActionText}>Cancel</Text></Pressable>
                </View>
              ) : (
                <Pressable testID="record-original-sound" onPress={() => setRecordingSound(true)} style={st.secondaryAction}><Icon name="mic-outline" size={16} color={GOLD} /><Text style={st.secondaryActionText}>Record original sound</Text></Pressable>
              )}

              <View style={st.divider} />
              <Text style={st.fieldLabel}>Voiceover</Text>
              {voiceoverAsset ? (
                <View style={{ gap: spacing.xs }}>
                  <VoiceBubble src={voiceoverAsset.uri} ms={voiceoverAsset.ms} testID="loopz-voiceover-preview" />
                  <RealWaveform testID="loopz-voiceover-waveform" src={voiceoverAsset.uri} bars={52} height={38} color="#60A5FA" showLabel />
                  <View style={{ flexDirection: "row", gap: spacing.sm }}>
                    <Pressable onPress={() => setRecordingVoiceover(true)} style={st.secondaryAction}><Icon name="refresh" size={15} color={GOLD} /><Text style={st.secondaryActionText}>Re-record</Text></Pressable>
                    <Pressable onPress={() => setVoiceoverAsset(null)} style={st.secondaryAction}><Icon name="trash-outline" size={15} color={colors.error} /><Text style={st.secondaryActionText}>Remove</Text></Pressable>
                  </View>
                </View>
              ) : recordingVoiceover || recordingSound ? null : (
                <Pressable testID="record-voiceover" onPress={() => setRecordingVoiceover(true)} style={st.secondaryAction}><Icon name="mic-outline" size={16} color={GOLD} /><Text style={st.secondaryActionText}>Record voiceover</Text></Pressable>
              )}
              {recordingVoiceover && (
                <View style={st.recordBox}>
                  <Text style={st.hint}>Tap the mic to record your voiceover, then stop. You can use it for automatic captions too.</Text>
                  <VoiceRecorder onDone={(r) => { setVoiceoverAsset(r); setRecordingVoiceover(false); liveStudio({ voiceover_volume: 0.85 }); toast("Voiceover recorded"); }} />
                  <Pressable onPress={() => setRecordingVoiceover(false)} style={st.secondaryAction}><Text style={st.secondaryActionText}>Cancel</Text></Pressable>
                </View>
              )}

              <View style={st.divider} />
              <Text style={st.fieldLabel}>Audio mixing</Text>
              <SliderRow label="Music volume" value={studio.music_volume ?? music?.volume ?? 0.7} onChange={changeMusicVolume} />
              <SliderRow label="Original video volume" value={studio.original_volume ?? 1} onChange={changeOriginalVolume} />
              <SliderRow label="Voiceover volume" value={studio.voiceover_volume ?? 0.85} onChange={(v) => liveStudio({ voiceover_volume: v })} />
              <SliderRow label="Fade in" value={studio.fade_in ?? 0} min={0} max={3} step={0.1} format={(v) => `${v.toFixed(1)}s`} onChange={(v) => liveStudio({ fade_in: round2(v) })} />
              <SliderRow label="Fade out" value={studio.fade_out ?? 0} min={0} max={3} step={0.1} format={(v) => `${v.toFixed(1)}s`} onChange={(v) => liveStudio({ fade_out: round2(v) })} />
            </Section>

            <Section id="captions" title="Captions" icon="chatbox-ellipses-outline" open={sec.captions} onToggle={() => toggleSec("captions")} badge={captions.length ? `${captions.length} lines` : undefined}>
              <ToggleRow label="Show captions on video" value={studio.captions_enabled !== false} onChange={(v) => liveStudio({ captions_enabled: v, captions })} testID="toggle-captions" />
              <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "flex-end" }}>
                <Field label={`Caption at ${fmtTime(videoTime)}`} value={captionDraft} onChangeText={setCaptionDraft} placeholder="Type a caption line..." testID="caption-input" />
                <Pressable testID="add-caption" onPress={addCaption} style={[st.goldBtn, { marginBottom: 2 }]}><Text style={st.goldBtnText}>Add</Text></Pressable>
              </View>
              <Pressable testID="auto-captions" onPress={autoCaptions} style={st.secondaryAction}><Icon name="sparkles-outline" size={16} color={GOLD} /><Text style={st.secondaryActionText}>{voiceoverAsset ? "Auto captions from voiceover" : "Auto captions (record a voiceover first)"}</Text></Pressable>
              {captions.map((c, i) => (
                <View key={`${i}-${c.t}`} style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                  <Text style={st.captionTime}>{fmtTime(c.t)}</Text>
                  <TextInput value={c.text} onChangeText={(t) => editCaptionAt(i, t)} style={[st.input, { flex: 1, minHeight: 40 }]} />
                  <Pressable testID={`caption-remove-${i}`} onPress={() => removeCaptionAt(i)} hitSlop={8}><Icon name="trash-outline" size={16} color={colors.error} /></Pressable>
                </View>
              ))}
              {!captions.length && <Text style={st.hint}>Add lines at the playhead, edit them any time, or record a voiceover and tap Auto captions to create timed lines.</Text>}
            </Section>
          </>
        )}

        {/* ---------- Publish ---------- */}
        <Section id="publish" title="Publish your LOOPZ" icon="send-outline" open={sec.publish} onToggle={() => toggleSec("publish")} badge={data.audience === "all" ? "Everyone" : data.audience}>
          <Field label="Caption" value={caption} onChangeText={setCaption} placeholder="Tell viewers about your loop..." multiline testID="loopz-caption-input" />
          <Field label="Hashtags" value={hashtagInput} onChangeText={setHashtagInput} placeholder="#loopz #goldenhour (space or comma separated)" testID="loopz-hashtags-input" />
          <Text style={st.fieldLabel}>Category</Text>
          <View style={st.wrapRow}>{LOOPZ_CATEGORIES.map((c) => <Chip key={c} label={c[0].toUpperCase() + c.slice(1)} active={data.category === c} onPress={() => updateData({ category: c })} testID={`category-${c}`} />)}</View>
          <Field label="Tagged users" value={taggedInput} onChangeText={setTaggedInput} placeholder="@friend, @collaborator" testID="loopz-tagged-input" />
          <Field label="Location (optional)" value={location} onChangeText={setLocation} placeholder="Add a place" testID="loopz-location-input" />
          <Text style={st.fieldLabel}>Cover image</Text>
          <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
            {(coverAsset?.uri || data.cover) && <Image source={coverAsset?.uri ? { uri: coverAsset.uri } : imgSrc(data.cover)} style={st.coverThumb} contentFit="cover" />}
            <Pressable testID="pick-loopz-cover" onPress={pickCover} style={st.secondaryAction}><Icon name="image-outline" size={16} color={GOLD} /><Text style={st.secondaryActionText}>{coverAsset || data.cover ? "Change cover" : "Choose cover"}</Text></Pressable>
            {!!coverAsset && <Pressable onPress={() => setCoverAsset(null)} style={st.secondaryAction}><Text style={st.secondaryActionText}>Remove</Text></Pressable>}
          </View>
          <Text style={st.fieldLabel}>Audience visibility</Text>
          <View style={st.wrapRow}>{AUDIENCES.map((a) => <Chip key={a.id} label={a.label} active={data.audience === a.id} onPress={() => updateData({ audience: a.id })} testID={`audience-${a.id}`} />)}</View>
          <Text style={st.hint}>{AUDIENCES.find((a) => a.id === data.audience)?.hint}</Text>

          <Pressable testID="publish-advanced-toggle" onPress={() => toggleSec("publishAdvanced")} style={st.advToggle}>
            <Icon name="options-outline" size={16} color={GOLD} />
            <Text style={st.advToggleText}>Permissions, disclosures & scheduling</Text>
            <Icon name={sec.publishAdvanced ? "chevron-up" : "chevron-down"} size={16} color={MUTED} />
          </Pressable>
          {sec.publishAdvanced && (
            <View style={{ gap: spacing.xs }}>
              <Text style={st.fieldLabel}>Interaction permissions</Text>
              <ToggleRow label="Allow comments" value={data.permissions.comments} onChange={(v) => updatePermissions({ comments: v })} testID="perm-comments" />
              <ToggleRow label="Allow remixes" value={data.permissions.remix} onChange={(v) => updatePermissions({ remix: v })} testID="perm-remix" />
              <ToggleRow label="Allow Continue" hint="Others can continue an authorized portion" value={data.permissions.continue} onChange={(v) => updatePermissions({ continue: v })} testID="perm-continue" />
              <ToggleRow label="Allow downloads" value={data.permissions.download} onChange={(v) => updatePermissions({ download: v })} testID="perm-download" />
              <ToggleRow label="Allow original sound reuse" value={data.permissions.sound_reuse} onChange={(v) => updatePermissions({ sound_reuse: v })} testID="perm-sound-reuse" />
              <ToggleRow label="Gift eligible" hint="Eligible creators can receive virtual gifts on this LOOPZ" value={data.permissions.gifts} onChange={(v) => updatePermissions({ gifts: v })} testID="perm-gifts" />
              <Text style={st.fieldLabel}>Content disclosures</Text>
              <View style={st.wrapRow}>{DISCLOSURES.map((d) => <Chip key={d.id} label={d.label} active={data.disclosures.includes(d.id)} onPress={() => {
                if (d.id === "none") return updateData({ disclosures: [] });
                const has = data.disclosures.includes(d.id);
                updateData({ disclosures: has ? data.disclosures.filter((x) => x !== d.id) : [...data.disclosures.filter((x) => x !== "none"), d.id] });
              }} testID={`disclosure-${d.id}`} />)}</View>
              <Text style={st.fieldLabel}>Scheduled publishing</Text>
              <View style={st.wrapRow}>{SCHEDULE_MODES.map((s) => <Chip key={s.id} label={s.label} active={scheduleMode === s.id} onPress={() => setScheduleMode(s.id)} testID={`schedule-${s.id}`} />)}</View>
              {scheduleMode === "schedule" && (
                <View style={{ flexDirection: "row", gap: spacing.sm }}>
                  <Field label="Date (YYYY-MM-DD)" value={scheduleDate} onChangeText={setScheduleDate} placeholder="2026-12-31" testID="schedule-date" />
                  <Field label="Time (HH:MM)" value={scheduleTime} onChangeText={setScheduleTime} placeholder="18:00" testID="schedule-time" />
                </View>
              )}
            </View>
          )}

          {!!publishError && <Text style={st.warn}>{publishError} You can retry — already uploaded clips won&apos;t upload again.</Text>}
          {busy === "publish" && (
            <View style={{ gap: 4 }}>
              <View style={st.progressTrack}><View style={[st.progressFill, { width: `${progress}%` }]} /></View>
              <Text style={st.hint}>{progress < 90 ? `Uploading media... ${progress}%` : progress < 100 ? "Publishing your LOOPZ..." : "Finishing up..."}</Text>
            </View>
          )}
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Pressable testID="save-loopz-draft" disabled={!!busy} onPress={() => saveDraft(false)} style={[st.secondaryAction, { flex: 1, justifyContent: "center" }, !!busy && { opacity: 0.5 }]}>
              {busy === "draft" ? <ActivityIndicator color={GOLD} /> : <Icon name="save-outline" size={16} color={GOLD} />}
              <Text style={st.secondaryActionText}>Save draft</Text>
            </Pressable>
            <Pressable testID="publish-loopz-button" disabled={!!busy || !clips.length} onPress={publish} style={[st.publishBtn, (!!busy || !clips.length) && { opacity: 0.55 }]}>
              <LinearGradient colors={["#F6D77A", "#C99A2E"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
              {busy === "publish" ? <ActivityIndicator color={LUX.obsidian} /> : <Icon name="rocket-outline" size={18} color={LUX.obsidian} />}
              <Text style={st.publishBtnText}>{publishError ? "Retry publish" : scheduleMode === "schedule" ? "Schedule LOOPZ" : mode === "quick" ? "Publish Quick Loop" : "Publish LOOPZ"}</Text>
            </Pressable>
          </View>
          {!clips.length && <Text style={st.hint}>Add at least one clip above to publish.</Text>}
        </Section>
      </ScrollView>

      {/* Sticky bottom bar */}
      <View style={[st.bottomBar, { bottom: floatingTabBarSpace(insets.bottom), paddingBottom: spacing.sm }]}>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={st.bottomTitle}>{title}</Text>
          <Text style={st.bottomSub}>{clips.length ? `${clips.length} clip${clips.length > 1 ? "s" : ""} · ~${fmtTime(totalEstimate)} · ${data.audience === "all" ? "Everyone" : data.audience}` : "Record or import a clip"}</Text>
        </View>
        <Pressable testID="loopz-quick-publish" disabled={!!busy || !clips.length} onPress={publish} style={[st.bottomPublish, (!!busy || !clips.length) && { opacity: 0.5 }]}>
          {busy === "publish" ? <ActivityIndicator color={LUX.obsidian} size="small" /> : <Icon name="arrow-up" size={16} color={LUX.obsidian} />}
          <Text style={st.bottomPublishText}>{mode === "quick" ? "Post loop" : "Publish"}</Text>
        </Pressable>
      </View>
      <LoopzBottomNav />

      <SongLibrary visible={libOpen} context="loopz" initial={music} onClose={() => setLibOpen(false)} onPick={pickMusic} />
      <GifPicker visible={gifOpen} onClose={() => setGifOpen(false)} onPick={(url) => { addOverlay({ kind: "gif", url, x: 0.25, y: 0.3, aspect: 1 }); setGifOpen(false); }} onPickLocal={async (asset) => { if (!asset?.uri) return; try { const path = await uploadLoopzAsset({ uri: asset.uri, fileName: asset.fileName || "loopz.gif", mimeType: asset.mimeType || "image/gif" }); addOverlay({ kind: "gif", url: path, x: 0.25, y: 0.3, aspect: 1 }); setGifOpen(false); toast("GIF added"); } catch (e: any) { toast(e?.message || "Couldn't add that GIF"); } }} />

      <Modal visible={draftOpen} transparent animationType="slide" onRequestClose={() => setDraftOpen(false)}>
        <Pressable style={st.backdrop} onPress={() => setDraftOpen(false)} />
        <View style={[st.draftSheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={st.sheetTitle}>Your LOOPZ drafts</Text>
            <Pressable onPress={() => setDraftOpen(false)} hitSlop={8}><Icon name="close" size={22} color={INK} /></Pressable>
          </View>
          <Text style={st.hint}>Drafts are saved on this device. Loading a draft restores its clips (still on this device), edits and publish settings.</Text>
          <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ gap: spacing.sm }}>
            {drafts.length === 0 && <Text style={[st.hint, { paddingVertical: spacing.lg, textAlign: "center" }]}>No drafts yet. Tap Save draft while creating a LOOPZ.</Text>}
            {drafts.map((d) => (
              <View key={d.id} style={st.draftRow}>
                <Pressable testID={`draft-load-${d.id}`} style={{ flex: 1 }} onPress={() => applyDraft(d)}>
                  <Text numberOfLines={1} style={st.bodyStrong}>{d.caption || "Untitled LOOPZ"}</Text>
                  <Text style={st.hint}>{(d.clips?.length || 0)} clip{(d.clips?.length || 0) === 1 ? "" : "s"} · {new Date(d.updated_at).toLocaleString()}</Text>
                </Pressable>
                <Pressable testID={`draft-delete-${d.id}`} onPress={() => deleteDraft(d.id)} hitSlop={8}><Icon name="trash-outline" size={18} color={colors.error} /></Pressable>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}


const useStyles = makeStyles((c) => {
  const GOLD = c.accent4;
  const GOLD_SOFT = c.border;
  const CARD = c.surfaceSecondary;
  const CARD_EDGE = c.border;
  const MUTED = c.muted;
  const INK = c.onSurface;
  const OBSIDIAN = c.surface;
  const LUX = { obsidian: contrastInk(c.accent4), gold: c.accent4, muted: c.muted, pearl: c.onSurface };
  return {
  header: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: CARD_EDGE, backgroundColor: c.surface, zIndex: 5 },
  hIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary },
  headerTitle: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 18, letterSpacing: 0.2 },
  headerSub: { color: MUTED, fontFamily: font, fontSize: 11, marginTop: 1 },
  card: { backgroundColor: CARD, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: CARD_EDGE, padding: spacing.md, gap: spacing.sm },
  secHead: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 38 },
  secIcon: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(212,175,55,0.12)", borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  secTitle: { flex: 1, color: INK, fontFamily: font, fontWeight: "800", fontSize: 15 },
  secBadge: { color: GOLD, fontFamily: font, fontWeight: "700", fontSize: 11, maxWidth: 120 },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceSecondary },
  chipOn: { backgroundColor: GOLD, borderColor: GOLD },
  chipText: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 12 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, alignItems: "center" },
  hint: { color: MUTED, fontFamily: font, fontSize: 12, lineHeight: 17 },
  bodyText: { color: INK, fontFamily: font, fontSize: 13, lineHeight: 19 },
  bodyStrong: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 14 },
  warn: { color: c.error, fontFamily: font, fontSize: 12, lineHeight: 17 },
  fieldLabel: { color: c.muted, fontFamily: font, fontWeight: "800", fontSize: 11, letterSpacing: 0.5, textTransform: "uppercase" },
  fieldValue: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 11 },
  input: { minHeight: 46, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, color: INK, fontFamily: font, fontSize: 14 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 42, paddingVertical: 4 },
  toggleLabel: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 13 },
  toggleHint: { color: MUTED, fontFamily: font, fontSize: 11, marginTop: 1 },
  switchTrack: { width: 48, height: 28, borderRadius: 14, backgroundColor: c.borderStrong, padding: 3, justifyContent: "center" },
  switchTrackOn: { backgroundColor: GOLD },
  switchKnob: { width: 22, height: 22, borderRadius: 11, backgroundColor: c.onSurface },
  switchKnobOn: { alignSelf: "flex-end", backgroundColor: c.onGold },
  primaryAction: { minHeight: 48, borderRadius: 24, overflow: "hidden", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.sm },
  primaryActionBg: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  primaryActionText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 13 },
  secondaryAction: { minHeight: 44, borderRadius: 22, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  secondaryActionText: { color: INK, fontFamily: font, fontWeight: "800", fontSize: 12 },
  goldBtn: { minHeight: 44, borderRadius: 22, paddingHorizontal: spacing.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: GOLD },
  goldBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 13 },
  cameraShell: { borderRadius: radius.lg, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT, backgroundColor: "#000" },
  cameraBox: { height: 330, backgroundColor: "#000" },
  cameraPerm: { height: 220, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  camTop: { position: "absolute", top: spacing.sm, left: spacing.sm, right: spacing.sm, flexDirection: "row", alignItems: "center", gap: 6 },
  camRound: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong },
  camTime: { flex: 1, textAlign: "center", color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12, backgroundColor: c.surface, paddingVertical: 5, paddingHorizontal: 8, borderRadius: 12, alignSelf: "center" },
  camBottom: { position: "absolute", bottom: spacing.md, left: 0, right: 0, alignItems: "center", gap: 6 },
  recordBtn: { width: 70, height: 70, borderRadius: 35, borderWidth: 4, borderColor: c.onSurface, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary },
  recordDot: { width: 50, height: 50, borderRadius: 25 },
  camHint: { color: c.onSurface, backgroundColor: c.surface, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, overflow: "hidden", fontFamily: font, fontSize: 11, fontWeight: "700" },
  countOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.38)" },
  countNumber: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 84 },
  countLabel: { color: c.onSurface, backgroundColor: c.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 4, overflow: "hidden", textAlign: "center", fontFamily: font, fontWeight: "700", fontSize: 12 },
  clipCard: { width: 86, height: 108, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceSecondary, overflow: "hidden", padding: 4, gap: 3 },
  clipCardOn: { borderColor: GOLD, borderWidth: 2 },
  clipThumb: { width: "100%", height: 70, borderRadius: 10 },
  clipVideoThumb: { backgroundColor: "rgba(212,175,55,0.12)", alignItems: "center", justifyContent: "center" },
  clipDur: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 10, marginTop: 2 },
  clipName: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 10, textAlign: "center" },
  clipX: { position: "absolute", top: 6, right: 6, width: 20, height: 20, borderRadius: 10, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" },
  previewShell: { borderRadius: 18, overflow: "hidden", backgroundColor: "#000", maxHeight: 430 },
  previewTap: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  bigPlay: { width: 58, height: 58, borderRadius: 29, backgroundColor: GOLD, alignItems: "center", justifyContent: "center" },
  captionOverlay: { position: "absolute", left: 10, right: 10, bottom: 16, alignItems: "center" },
  captionOverlayText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13, textAlign: "center", backgroundColor: c.surface, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: "hidden" },
  aspectBadge: { position: "absolute", top: 8, right: 8, backgroundColor: c.surface, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  layoutBadge: { position: "absolute", top: 8, left: 8, backgroundColor: c.surface, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  aspectBadgeText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 10 },
  previewBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: GOLD, alignItems: "center", justifyContent: "center" },
  previewBtnGhost: { width: 32, height: 32, borderRadius: 16, backgroundColor: c.surfaceSecondary, alignItems: "center", justifyContent: "center" },
  timeText: { flex: 1, color: INK, fontFamily: font, fontWeight: "700", fontSize: 12 },
  trackBox: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceTertiary, padding: spacing.sm, gap: 5 },
  trackLabel: { color: MUTED, fontFamily: font, fontWeight: "800", fontSize: 9, letterSpacing: 1 },
  tlClip: { height: 54, borderRadius: 8, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, alignItems: "center", justifyContent: "center" },
  tlClipOn: { borderColor: GOLD, borderWidth: 2 },
  tlBadge: { position: "absolute", top: 2, left: 3, right: 3, color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 8, textAlign: "center", backgroundColor: c.surface },
  tlIndex: { color: c.onSurface, backgroundColor: c.surface, borderRadius: 6, paddingHorizontal: 4, overflow: "hidden", fontFamily: font, fontWeight: "900", fontSize: 13 },
  tlPlayhead: { position: "absolute", top: 0, bottom: 0, left: 150, width: 2, backgroundColor: GOLD, borderRadius: 1 },
  trackLane: { minHeight: 30, borderRadius: 8, backgroundColor: c.surfaceTertiary, justifyContent: "center", paddingHorizontal: 3, overflow: "hidden" },
  trackBar: { height: 24, borderRadius: 7, justifyContent: "center", paddingHorizontal: 6, minWidth: 46 },
  trackBarText: { color: INK, fontFamily: font, fontWeight: "700", fontSize: 10 },
  trackEmpty: { color: MUTED, fontFamily: font, fontSize: 10, paddingHorizontal: 6 },
  overlayLaneItem: { height: 24, borderRadius: 7, backgroundColor: "rgba(244,114,182,0.4)", paddingHorizontal: 6, justifyContent: "center", maxWidth: 90 },
  sourceThumb: { width: 64, height: 84, borderRadius: 10 },
  sourceAuthor: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 12 },
  sourceMeta: { color: MUTED, fontFamily: font, fontSize: 11 },
  swatch: { width: 24, height: 24, borderRadius: 12 },
  emojiBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  overlayRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, minHeight: 40, paddingHorizontal: spacing.sm, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceTertiary },
  musicBox: { borderRadius: 14, backgroundColor: "rgba(212,175,55,0.09)", borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT, padding: spacing.sm, gap: 3 },
  lyricText: { color: GOLD, fontFamily: font, fontSize: 11, fontStyle: "italic" },
  recordBox: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT, padding: spacing.sm, gap: spacing.sm, backgroundColor: c.surfaceTertiary },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginVertical: 2 },
  captionTime: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 11, width: 40 },
  coverThumb: { width: 48, height: 64, borderRadius: 10 },
  advToggle: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.sm, borderRadius: 14, backgroundColor: "rgba(212,175,55,0.08)", borderWidth: StyleSheet.hairlineWidth, borderColor: GOLD_SOFT },
  advToggleText: { flex: 1, color: INK, fontFamily: font, fontWeight: "800", fontSize: 12 },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: c.border, overflow: "hidden" },
  progressFill: { height: 8, borderRadius: 4, backgroundColor: GOLD },
  publishBtn: { flex: 1.5, minHeight: 52, borderRadius: 26, overflow: "hidden", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.md },
  publishBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 14 },
  bottomBar: { position: "absolute", left: 0, right: 0, bottom: 0, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: 16, paddingTop: spacing.sm, backgroundColor: c.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: CARD_EDGE },
  bottomTitle: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 14 },
  bottomSub: { color: MUTED, fontFamily: font, fontSize: 11, marginTop: 1 },
  bottomPublish: { minHeight: 44, borderRadius: 22, paddingHorizontal: spacing.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: GOLD },
  bottomPublishText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 13 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)" },
  draftSheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.sm, maxHeight: "82%" },
  sheetTitle: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 18 },
  draftRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: 14, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  };
});
