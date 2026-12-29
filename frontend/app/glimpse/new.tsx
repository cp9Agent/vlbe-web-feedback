import Slider from "@react-native-community/slider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE, uploadImage, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { GifPicker } from "@/src/components/GifPicker";
import { GlimpseRender, fmtDuration, GLIMPSE_CROPS, GLIMPSE_EFFECTS, GLIMPSE_TRANSITIONS, newGlimpseEdit, normalizeGlimpseEdit, type GlimpseClip, type GlimpseEdit, type GlimpseOverlay } from "@/src/components/GlimpseRender";
import { StickerTray, StickerView, stickerVisibleAt } from "@/src/components/GlimpseStickers";
import { FilterPicker } from "@/src/components/filters";
import { MusicSelection } from "@/src/components/MusicEditor";
import { useSelectionPlayer } from "@/src/components/MusicPlayback";
import { SongLibrary } from "@/src/components/SongLibrary";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { GLIMPSE_BGS, type Sticker } from "@/src/glimpses";
import { LUX } from "@/src/liveUI";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";
import { toFormDataPart, uploadForm } from "@/src/utils/upload";
import { storage } from "@/src/utils/storage";

type Media = { uri: string; type: "image" | "video"; fileName?: string | null; mimeType?: string | null; width?: number; height?: number };
type Tool = "" | "crop" | "adjust" | "filters" | "effects" | "text" | "emoji" | "sticker" | "layers" | "video" | "music";

const TEXT_COLORS = ["#F5F5F5", "#D4AF37", "#FFD700", "#FF6B6B", "#60A5FA", "#4ADE80", "#F472B6", "#111111"];
const TEXT_BGS = ["rgba(0,0,0,0.42)", "rgba(212,175,55,0.85)", "rgba(10,10,10,0.75)", "rgba(255,255,255,0.85)", "transparent"];
const EMOJIS = ["😀", "😍", "🔥", "✨", "💎", "👑", "💖", "😎", "🥳", "😂", "😭", "🙌", "💯", "🎉", "🌙", "⭐", "🌹", "🦋", "🍾", "👀", "🤩", "💫", "🎶", "📸"];
const STICKER_PRESETS = ["💎", "👑", "✨", "🔥", "💖", "🎉", "⭐", "🌙", "🦋", "🌹", "🍾", "😎", "💫", "🎶", "🏆", "🌈"];
const DRAW_COLORS = ["#D4AF37", "#F5F5F5", "#FF5A5F", "#4DA3FF", "#4ADE80", "#FF8AD8", "#111111"];
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const ADJUST_KEYS: { key: keyof GlimpseEdit["adjustments"]; label: string }[] = [
  { key: "brightness", label: "Brightness" }, { key: "contrast", label: "Contrast" }, { key: "saturation", label: "Saturation" },
  { key: "exposure", label: "Exposure" }, { key: "warmth", label: "Warmth" }, { key: "sharpness", label: "Sharpness" },
];

function useGlimpseEditTheme() {
  const st = useStyles();
  const { colors } = useTheme();
  return { st, colors, th: colors, LUX: { obsidian: colors.onAccent, gold: colors.accent4, muted: colors.muted, pearl: colors.onSurface, line: colors.border, lineSoft: colors.border, glass: colors.surfaceSecondary, glassStrong: colors.surfaceSecondary, glassOn: colors.surfaceTertiary } };
}

function useAppActive() {
  const [active, setActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s === "active"));
    return () => sub.remove();
  }, []);
  return active;
}

function stickerLabel(s: Sticker) {
  switch (s.type) {
    case "poll": return `Poll: ${s.question}`;
    case "question": return `Question: ${s.prompt}`;
    case "mention": return `@${s.username}`;
    case "countdown": return `Countdown: ${s.title}`;
    case "gif": return "GIF";
    case "music": return `♫ ${s.title}`;
    default: return "Sticker";
  }
}

function round2(n: number) { return Math.round(n * 100) / 100; }
function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo)); }
function getFile(media: Media) {
  const video = media.type === "video";
  const lowerUri = media.uri.split("?")[0].toLowerCase();
  const tail = lowerUri.split("/").pop() || "";
  const name = media.fileName || (/\.[a-z0-9]{2,5}$/i.test(tail) ? tail : video ? "glimpse.mp4" : "glimpse.jpg");
  const lowerName = name.toLowerCase();
  const mime = media.mimeType || (video ? "video/mp4" : lowerName.endsWith(".png") ? "image/png" : lowerName.endsWith(".gif") ? "image/gif" : lowerName.endsWith(".webp") ? "image/webp" : "image/jpeg");
  return { uri: media.uri, name, mimeType: mime };
}

async function uploadMediaWithProgress(file: { uri: string; name: string; mimeType: string }, onProgress: (p: number) => void): Promise<string> {
  const url = `${BASE}/api/upload`;
  if (Platform.OS === "web") {
    const blob = await toFormDataPart({ uri: file.uri, name: file.name, mimeType: file.mimeType });
    const form = new FormData();
    form.append("file", blob, file.name);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      const headers = authHeader();
      Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, String(v)));
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && e.total > 0) onProgress(Math.min(88, Math.round((e.loaded / e.total) * 88))); };
      xhr.onerror = () => reject(new Error("Upload failed. Check your connection and try again."));
      xhr.onload = () => {
        try {
          const j = JSON.parse(xhr.responseText || "{}");
          if (xhr.status >= 200 && xhr.status < 300 && j.path) { onProgress(90); resolve(j.path); }
          else reject(new Error(typeof j.detail === "string" ? j.detail : xhr.status === 402 ? "Storage is full right now. Try later." : "Upload failed"));
        } catch { reject(new Error("Upload failed")); }
      };
      xhr.send(form);
    });
  }
  onProgress(8);
  const res = await uploadForm(url, { headers: authHeader(), files: { file: { uri: file.uri, name: file.name, mimeType: file.mimeType } } });
  if (!res.ok) {
    let msg = "Upload failed";
    try { const j = await res.json(); if (typeof j.detail === "string") msg = j.detail; } catch {}
    throw new Error(res.status === 402 ? "Storage is full right now. Try later." : msg);
  }
  onProgress(90);
  return ((await res.json()) as { path: string }).path;
}

function outputStartOfClip(clips: GlimpseClip[], idx: number, speed: number) {
  return clips.slice(0, idx).reduce((sum, c) => sum + (c.end - c.start), 0) / Math.max(0.25, speed || 1);
}

function clipAtOutput(clips: GlimpseClip[], speed: number, out: number) {
  const sp = Math.max(0.25, speed || 1);
  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const d = (clips[i].end - clips[i].start) / sp;
    if (out <= acc + d + 1e-4 || i === clips.length - 1) {
      return { idx: i, source: clips[i].start + clamp(out - acc, 0, d) * sp };
    }
    acc += d;
  }
  return { idx: 0, source: clips[0]?.start ?? 0 };
}

// Full-screen preview: the exact same renderer, music and overlays that viewers receive.
function FullScreenPreview({ onClose, media, bg, edit, text, stickers, music, hasOriginalAudio }: {
  onClose: () => void; media: Media | null; bg: string; edit: GlimpseEdit; text: string; stickers: Sticker[]; music: any; hasOriginalAudio: boolean;
}) {
  const insets = useSafeAreaInsets();
  const appActive = useAppActive();
  const { st, colors, LUX } = useGlimpseEditTheme();
  const [muted, setMuted] = useState(false);
  const [fsTime, setFsTime] = useState(0);
  const [fsPlaying, setFsPlaying] = useState(false);
  const musicSync = media?.type === "video" ? { time: fsTime, playing: fsPlaying, windowStart: music?.show_start ?? null, windowEnd: music?.show_end ?? null } : null;
  const { originalGain } = useSelectionPlayer(music, { autoPlay: true, paused: !appActive, muted, hasOriginalAudio, sync: musicSync });
  const shownStickers = stickers.filter((s) => stickerVisibleAt(s, fsTime, media?.type === "video"));
  return (
    <View style={st.fsRoot}>
      <GlimpseRender
        testID="glimpse-fullscreen-render"
        uri={media?.uri ?? null}
        mediaType={media?.type ?? "text"}
        bg={bg}
        edit={edit}
        paused={!appActive}
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        volume={music ? originalGain : edit.video.originalVolume}
        loop
        showControls={media?.type === "video"}
        onTime={setFsTime}
        onPlayingChange={setFsPlaying}
        style={StyleSheet.absoluteFill}
      />
      {!!text.trim() && <View pointerEvents="none" style={st.fsTextWrap}><Text style={[st.fsText, media && st.canvasTextOver]}>{text.trim()}</Text></View>}
      {!!shownStickers.length && (
        <View pointerEvents="none" style={[st.fsStickers, { bottom: insets.bottom + (media?.type === "video" ? 86 : 40) }]}>
          <View style={{ alignItems: "center", gap: 4, transform: [{ scale: 0.9 }] }}>
            {shownStickers.map((s, i) => <View key={i}><StickerView s={s} /></View>)}
          </View>
        </View>
      )}
      <View style={[st.fsTop, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="glimpse-fullscreen-close" accessibilityLabel="Close preview" onPress={onClose} style={st.fab}><Icon name="close" color={LUX.pearl} /></Pressable>
        <Text style={st.fsTitle}>Preview</Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <Pressable testID="glimpse-fullscreen-mute" accessibilityLabel={muted ? "Unmute preview" : "Mute preview"} onPress={() => setMuted((m) => !m)} style={st.fab}>
            <Icon name={muted ? "volume-mute" : "volume-high"} color={LUX.pearl} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

// Create a Glimpse: camera, gallery photo/video, or a text card with a full media editor. Lasts 24 hours.
export default function NewGlimpse() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH } = useWindowDimensions();
  const qc = useQueryClient();
  const { user } = useAuth();
  const appActive = useAppActive();
  const [media, setMedia] = useState<Media | null>(null);
  const [text, setText] = useState("");
  const [bg, setBg] = useState("obsidian");
  const [audience, setAudience] = useState<"all" | "close">("all");
  const [busy, setBusy] = useState<"" | "upload" | "post">("");
  const [progress, setProgress] = useState(0);
  const [publishError, setPublishError] = useState("");
  const [cfOpen, setCfOpen] = useState(false);
  const [camBlocked, setCamBlocked] = useState(false);
  const [stickers, setStickers] = useState<Sticker[]>([]);
  const [selectedSticker, setSelectedSticker] = useState<number | null>(null);

  // Editor state with undo/redo history.
  const initialEdit = useMemo(() => newGlimpseEdit(), []);
  const [edit, setEditState] = useState<GlimpseEdit>(initialEdit);
  const editRef = useRef<GlimpseEdit>(initialEdit);
  const [undoStack, setUndoStack] = useState<GlimpseEdit[]>([]);
  const [redoStack, setRedoStack] = useState<GlimpseEdit[]>([]);
  const [tool, setTool] = useState<Tool>("");
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drawColor, setDrawColor] = useState(DRAW_COLORS[0]);
  const [drawWidth, setDrawWidth] = useState(8);
  const [drawPoints, setDrawPoints] = useState<{ x: number; y: number }[]>([]);
  const [gifOpen, setGifOpen] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftState, setDraftState] = useState<"" | "saving" | "saved">("");

  // Video timeline state.
  const [videoTime, setVideoTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [videoDur, setVideoDur] = useState(0);
  const [sourceDur, setSourceDur] = useState(0);
  const seekRef = useRef<((t: number) => void) | null>(null);
  const toggleRef = useRef<(() => void) | null>(null);
  const uploadedRef = useRef<{ key: string; path: string } | null>(null);
  const canvasRef = useRef({ w: 0, h: 0 });
  const canvasLayout = useRef({ w: 0, h: 0 });
  const [canvasBox, setCanvasBox] = useState({ w: 0, h: 0 });

  // Overlay tool drafts.
  const [textDraft, setTextDraft] = useState("");
  const [textColor, setTextColor] = useState(TEXT_COLORS[0]);
  const [textBg, setTextBg] = useState(TEXT_BGS[0]);
  const [textSize, setTextSize] = useState(24);
  const [textBold, setTextBold] = useState(true);
  const [textItalic, setTextItalic] = useState(false);
  const [gifBusy, setGifBusy] = useState(false);

  const DRAFT_KEY = `glimpse_draft_${user?.user_id ?? "anon"}`;

  const change = (fn: (e: GlimpseEdit) => GlimpseEdit) => {
    const next = fn(editRef.current);
    editRef.current = next;
    setEditState(next);
  };
  const pushHistory = () => {
    setUndoStack((s) => [...s.slice(-39), editRef.current]);
    setRedoStack([]);
  };
  const commit = (fn: (e: GlimpseEdit) => GlimpseEdit) => {
    pushHistory();
    change(fn);
  };
  const syncMusicVolume = (e: GlimpseEdit) => {
    setStickers((prev) => prev.map((s: any) => (s.type === "music" ? { ...s, original_volume: e.video.originalVolume } : s)));
  };
  const undo = () => {
    if (!undoStack.length) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack(undoStack.slice(0, -1));
    setRedoStack((r) => [...r.slice(-39), editRef.current]);
    editRef.current = prev;
    setEditState(prev);
    syncMusicVolume(prev);
    setSelectedOverlay(null);
  };
  const redo = () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack(redoStack.slice(0, -1));
    setUndoStack((u) => [...u.slice(-39), editRef.current]);
    editRef.current = next;
    setEditState(next);
    syncMusicVolume(next);
  };
  const resetEdits = () => {
    const base = newGlimpseEdit();
    commit(() => base);
    syncMusicVolume(base);
    setSelectedOverlay(null);
    setTool("");
    setDrawMode(false);
    setDrawPoints([]);
    toast("Edits reset");
  };

  // Draft auto-save and restore.
  useEffect(() => {
    let alive = true;
    (async () => {
      let restored = false;
      const raw = await storage.getItem(DRAFT_KEY, "");
      if (alive && typeof raw === "string" && raw) {
        try {
          const d = JSON.parse(raw);
          if (d && typeof d === "object") {
            if (d.media && typeof d.media.uri === "string" && !/^blob:/i.test(d.media.uri)) {
              setMedia({ uri: d.media.uri, type: d.media.type === "video" ? "video" : "image", fileName: d.media.fileName, mimeType: d.media.mimeType });
              restored = true;
            }
            if (typeof d.text === "string") { setText(d.text); restored = true; }
            if (typeof d.bg === "string" && GLIMPSE_BGS[d.bg]) setBg(d.bg);
            if (d.audience === "all" || d.audience === "close") setAudience(d.audience);
            if (Array.isArray(d.stickers)) setStickers(d.stickers);
            if (d.edit) {
              const e = normalizeGlimpseEdit(d.edit);
              editRef.current = e;
              setEditState(e);
              restored = true;
            }
          }
        } catch {}
      }
      if (alive) { setDraftLoaded(true); if (restored) toast("Draft restored"); }
    })();
    return () => { alive = false; };
  }, [DRAFT_KEY]);

  useEffect(() => {
    if (!draftLoaded) return;
    const hasSomething = !!media || !!text.trim() || stickers.length > 0 || edit.overlays.length > 0 || edit.filter !== "none" || edit.effects.length > 0;
    if (!hasSomething) return;
    setDraftState("saving");
    const t = setTimeout(async () => {
      const payload = { media, text, bg, audience, stickers, edit: editRef.current, savedAt: Date.now() };
      const ok = await storage.setItem(DRAFT_KEY, JSON.stringify(payload));
      setDraftState(ok ? "saved" : "");
    }, 650);
    return () => clearTimeout(t);
  }, [draftLoaded, media, text, bg, audience, stickers, edit, DRAFT_KEY]);

  // Play the selected music clip in the editor preview. The same clip is uploaded with the Glimpse.
  const musicSticker = (stickers.find((s) => s.type === "music") as any) || null;
  const musicForPlay = useMemo(() => (musicSticker ? { ...musicSticker, source: musicSticker.source ?? "deezer", artist: musicSticker.artist ?? "" } : null), [musicSticker]);
  const hasVideoMedia = media?.type === "video";
  const previewPaused = fullOpen || libOpen || gifOpen || !appActive;
  const musicSync = hasVideoMedia ? { time: videoTime, playing: videoPlaying, windowStart: (musicSticker as any)?.show_start ?? null, windowEnd: (musicSticker as any)?.show_end ?? null } : null;
  const { originalGain } = useSelectionPlayer(musicForPlay, { autoPlay: true, paused: previewPaused, muted: previewMuted, hasOriginalAudio: hasVideoMedia, sync: musicSync });
  const shownStickers = useMemo(() => stickers.filter((s) => stickerVisibleAt(s, videoTime, hasVideoMedia)), [stickers, videoTime, hasVideoMedia]);

  const videoClips = useMemo<GlimpseClip[]>(() => {
    if (edit.video.clips.length) return edit.video.clips;
    return sourceDur > 0.05 ? [{ id: "full", start: 0, end: sourceDur }] : [];
  }, [edit.video.clips, sourceDur]);
  const speed = Math.max(0.25, edit.video.speed || 1);
  const totalVideoDur = videoClips.reduce((sum, c) => sum + (c.end - c.start), 0) / speed;
  const activeClipIdx = videoClips.length ? clipAtOutput(videoClips, speed, videoTime).idx : 0;

  const applyAsset = (a: ImagePicker.ImagePickerAsset | null, replacing = false) => {
    if (!a || !a.uri) { toast("Couldn't read that media. Try again."); return; }
    const mime = String(a.mimeType ?? "").toLowerCase();
    const type: "image" | "video" = a.type === "video" || mime.startsWith("video/") ? "video" : "image";
    if (type === "image" && mime && !mime.startsWith("image/")) { toast("Pick a photo or video"); return; }
    setMedia({ uri: a.uri, type, fileName: a.fileName ?? null, mimeType: a.mimeType ?? null, width: a.width, height: a.height });
    commit((prev) => ({
      ...prev,
      transform: { ...newGlimpseEdit().transform, cropAspect: replacing ? prev.transform.cropAspect : "original" },
      video: { ...prev.video, clips: [] },
    }));
    setTool(""); setDrawMode(false); setDrawPoints([]); setSelectedOverlay(null);
    setVideoTime(0); setVideoPlaying(false); setVideoDur(0); setSourceDur(0);
    uploadedRef.current = null; setPublishError(""); setProgress(0);
    setDrawMode(false);
    toast(type === "video" ? "Video ready — tap to play or pause" : "Photo ready");
  };

  const fromGallery = async (replace = false) => {
    try {
      let perm = await ImagePicker.getMediaLibraryPermissionsAsync();
      if (!perm.granted && perm.canAskAgain) perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return toast("Photo access is off. Enable it in Settings.");
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], allowsEditing: false, allowsMultipleSelection: false, quality: 1, videoMaxDuration: 60 });
      if (!r.canceled && r.assets?.[0]) applyAsset(r.assets[0], replace);
    } catch (e: any) { toast(e?.message || "Couldn't open the gallery"); }
  };
  const fromCamera = async () => {
    try {
      let p = await ImagePicker.getCameraPermissionsAsync();
      if (!p.granted && p.canAskAgain) p = await ImagePicker.requestCameraPermissionsAsync();
      if (!p.granted) { setCamBlocked(!p.canAskAgain); if (p.canAskAgain) toast("Camera access is needed to take a Glimpse"); return; }
      const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images", "videos"], quality: 1, videoMaxDuration: 60 });
      if (!r.canceled && r.assets?.[0]) applyAsset(r.assets[0], false);
    } catch (e: any) { toast(e?.message || "Couldn't open the camera"); }
  };
  const clearMedia = () => {
    setMedia(null); setSelectedOverlay(null); setTool(""); setDrawMode(false); setDrawPoints([]);
    setVideoTime(0); setVideoPlaying(false); setVideoDur(0); setSourceDur(0);
    uploadedRef.current = null; setPublishError(""); setProgress(0);
  };

  // Overlay helpers.
  const addOverlay = (p: Partial<GlimpseOverlay> & Pick<GlimpseOverlay, "kind">) => {
    const count = editRef.current.overlays.length;
    const o: GlimpseOverlay = {
      id: `ov_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      x: p.x ?? clamp(0.16 + (count % 3) * 0.06, 0, 0.8), y: p.y ?? clamp(0.22 + (count % 4) * 0.06, 0, 0.8),
      scale: 1, rotation: 0, ...p,
    };
    commit((prev) => ({ ...prev, overlays: [...prev.overlays, o] }));
    setSelectedOverlay(o.id);
    return o;
  };
  const removeOverlay = (id: string) => {
    commit((prev) => ({ ...prev, overlays: prev.overlays.filter((o) => o.id !== id) }));
    if (selectedOverlay === id) setSelectedOverlay(null);
  };
  const updateStickerTiming = (idx: number, patch: Partial<Pick<Sticker, "show_start" | "show_end">>) => {
    setStickers((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };
  const selected = edit.overlays.find((o) => o.id === selectedOverlay) || null;

  const openTextTool = () => {
    const sel = editRef.current.overlays.find((o) => o.id === selectedOverlay);
    if (sel?.kind === "text") {
      setTextDraft(sel.text ?? ""); setTextColor(sel.color ?? TEXT_COLORS[0]); setTextBg(sel.bg ?? TEXT_BGS[0]);
      setTextSize(sel.size ?? 24); setTextBold((sel.fontWeight ?? "800") !== "400" && (sel.fontWeight ?? "800") !== "normal"); setTextItalic(sel.fontStyle === "italic");
    } else {
      setTextDraft(""); setTextColor(TEXT_COLORS[0]); setTextBg(TEXT_BGS[0]); setTextSize(24); setTextBold(true); setTextItalic(false);
    }
    setDrawMode(false);
    setTool("text");
  };
  const saveTextOverlay = () => {
    if (!textDraft.trim()) return toast("Type some text first");
    const props = { text: textDraft.trim(), color: textColor, bg: textBg, size: textSize, fontWeight: textBold ? "800" : "400", fontStyle: textItalic ? "italic" : "normal" };
    if (selected?.kind === "text") {
      commit((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === selected.id ? { ...o, ...props } : o)) }));
      toast("Text updated");
    } else {
      addOverlay({ kind: "text", ...props, x: 0.14, y: 0.36 });
      toast("Text added");
    }
    setTool("");
  };
  const addEmoji = (emoji: string) => {
    addOverlay({ kind: "emoji", text: emoji, size: 46, x: 0.34, y: 0.34 });
    setTool("");
    toast("Emoji added — drag it to place it");
  };
  const addSticker = (st: string) => {
    addOverlay({ kind: "sticker", text: st, size: 66, x: 0.28, y: 0.3 });
    setTool("");
    toast("Sticker added — drag it to place it");
  };
  const addGif = (url: string) => {
    addOverlay({ kind: "gif", url, aspect: 1, x: 0.22, y: 0.24 });
    setGifOpen(false);
    setTool("");
    toast("GIF added — drag it to place it");
  };
  const pickLocalGif = async (asset: any) => {
    setGifBusy(true);
    try {
      const path = await uploadImage(asset);
      addOverlay({ kind: "gif", url: path, aspect: 1, x: 0.22, y: 0.24 });
      setGifOpen(false);
      setTool("");
      toast("GIF added");
    } catch (e: any) { toast(e?.message || "Couldn't upload that GIF"); }
    setGifBusy(false);
  };

  // Drawing layer (above media, below floating controls).
  const drawRef = useRef({ drawing: false, points: [] as { x: number; y: number }[] });
  const drawPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => drawMode,
    onMoveShouldSetPanResponder: () => drawMode,
    onPanResponderGrant: (e) => {
      const { locationX, locationY } = e.nativeEvent;
      const { w, h } = canvasRef.current;
      if (w <= 0 || h <= 0) return;
      const p = { x: clamp(locationX / w, 0, 1), y: clamp(locationY / h, 0, 1) };
      drawRef.current = { drawing: true, points: [p] };
      setDrawPoints([p]);
    },
    onPanResponderMove: (e) => {
      if (!drawRef.current.drawing) return;
      const { locationX, locationY } = e.nativeEvent;
      const { w, h } = canvasRef.current;
      if (w <= 0 || h <= 0) return;
      const p = { x: clamp(locationX / w, 0, 1), y: clamp(locationY / h, 0, 1) };
      const last = drawRef.current.points[drawRef.current.points.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) < 0.006) return;
      if (drawRef.current.points.length >= 750) return;
      drawRef.current.points.push(p);
      setDrawPoints([...drawRef.current.points]);
    },
    onPanResponderRelease: () => {
      const pts = drawRef.current.points;
      drawRef.current = { drawing: false, points: [] };
      setDrawPoints([]);
      if (pts.length >= 2) {
        addOverlay({ kind: "drawing", points: pts, stroke: drawColor, strokeWidth: drawWidth, x: 0, y: 0 });
        toast("Drawing added");
      }
    },
    onPanResponderTerminate: () => { drawRef.current = { drawing: false, points: [] }; setDrawPoints([]); },
  }), [drawMode, drawColor, drawWidth]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pinch zoom, drag to reposition, tap video to play/pause.
  const gesture = useRef({ baseX: 0, baseY: 0, baseScale: 1, pinch: 0, started: 0, changed: false });
  const gestureCb = useRef({ push: pushHistory, change });
  gestureCb.current = { push: pushHistory, change };
  const mediaPan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: (e) => !drawMode && (e.nativeEvent.touches?.length ?? 0) <= 2 && !(media?.type === "video" && Number(e.nativeEvent.locationY) > canvasRef.current.h - 54),
    onMoveShouldSetPanResponder: (e) => !drawMode && !(media?.type === "video" && Number(e.nativeEvent.locationY) > canvasRef.current.h - 54),
    onPanResponderGrant: (e) => {
      const touches = e.nativeEvent.touches ?? [];
      const t = editRef.current.transform;
      const dist = touches.length >= 2 ? Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY) : 0;
      gesture.current = { baseX: t.x, baseY: t.y, baseScale: t.scale, pinch: dist, started: Date.now(), changed: false };
    },
    onPanResponderMove: (e, g) => {
      const touches = e.nativeEvent.touches ?? [];
      if (touches.length >= 2) {
        const dist = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
        if (gesture.current.pinch > 0 && dist > 0) {
          if (!gesture.current.changed) { gestureCb.current.push(); gesture.current.changed = true; }
          const nextScale = clamp(round2(gesture.current.baseScale * (dist / gesture.current.pinch)), 0.2, 6);
          gestureCb.current.change((prev) => ({ ...prev, transform: { ...prev.transform, scale: nextScale } }));
        }
      } else if (Math.abs(g.dx) + Math.abs(g.dy) > 3) {
        if (!gesture.current.changed) { gestureCb.current.push(); gesture.current.changed = true; }
        const { w, h } = canvasLayout.current;
        const nx = clamp(round2(gesture.current.baseX + g.dx / Math.max(1, w)), -1, 1);
        const ny = clamp(round2(gesture.current.baseY + g.dy / Math.max(1, h)), -1, 1);
        gestureCb.current.change((prev) => ({ ...prev, transform: { ...prev.transform, x: nx, y: ny } }));
      }
    },
    onPanResponderRelease: (_, g) => {
      if (!gesture.current.changed && Date.now() - gesture.current.started < 350 && Math.abs(g.dx) < 8 && Math.abs(g.dy) < 8) {
        if (media?.type === "video") toggleRef.current?.();
        else setSelectedOverlay(null);
      }
      gesture.current.changed = false;
    },
    onPanResponderTerminate: () => { gesture.current.changed = false; },
  }), [drawMode, media?.type]); // eslint-disable-line react-hooks/exhaustive-deps

  // Video edit operations.
  const ensureClips = (): GlimpseClip[] => {
    const cur = editRef.current;
    if (cur.video.clips.length) return cur.video.clips;
    if (sourceDur <= 0.1) { toast("Video is still loading. Try again in a second."); return []; }
    return [{ id: "full", start: 0, end: sourceDur }];
  };
  const seekClipStart = (clips: GlimpseClip[], idx: number, sp = speed) => {
    const startOut = outputStartOfClip(clips, idx, sp);
    setVideoTime(startOut);
    seekRef.current?.(startOut);
  };
  const splitVideo = () => {
    const base = ensureClips(); if (!base.length) return;
    const at = clipAtOutput(base, speed, videoTime);
    const c = base[at.idx];
    if (at.source - c.start < 0.2 || c.end - at.source < 0.2) return toast("Move the playhead away from the clip edge to split");
    const next = [...base.slice(0, at.idx), { ...c, id: `${c.id}_a`, end: at.source }, { ...c, id: `clip_${Date.now().toString(36)}`, start: at.source }, ...base.slice(at.idx + 1)];
    commit((prev) => ({ ...prev, video: { ...prev.video, clips: next } }));
    toast("Clip split at playhead");
  };
  const trimClipStart = () => {
    const base = ensureClips(); if (!base.length) return;
    const at = clipAtOutput(base, speed, videoTime);
    const c = base[at.idx];
    if (at.source >= c.end - 0.25) return toast("Move the playhead earlier to trim the start");
    const next = base.map((x, i) => (i === at.idx ? { ...x, start: round2(at.source) } : x));
    commit((prev) => ({ ...prev, video: { ...prev.video, clips: next } }));
    seekClipStart(next, at.idx);
    toast("Clip start trimmed");
  };
  const trimClipEnd = () => {
    const base = ensureClips(); if (!base.length) return;
    const at = clipAtOutput(base, speed, videoTime);
    const c = base[at.idx];
    if (at.source <= c.start + 0.25) return toast("Move the playhead later to trim the end");
    const next = base.map((x, i) => (i === at.idx ? { ...x, end: round2(at.source) } : x));
    commit((prev) => ({ ...prev, video: { ...prev.video, clips: next } }));
    seekClipStart(next, at.idx);
    toast("Clip end trimmed");
  };
  const cutClip = () => {
    const base = ensureClips(); if (!base.length) return;
    if (base.length <= 1) return toast("Split the video first to cut a section");
    const at = clipAtOutput(base, speed, videoTime);
    const next = base.filter((_, i) => i !== at.idx);
    commit((prev) => ({ ...prev, video: { ...prev.video, clips: next } }));
    seekClipStart(next, Math.min(at.idx, next.length - 1));
    setVideoTime(0); seekRef.current?.(0);
    toast("Clip removed");
  };
  const moveClip = (dir: -1 | 1) => {
    const base = ensureClips(); if (!base.length) return;
    const at = clipAtOutput(base, speed, videoTime);
    const target = at.idx + dir;
    if (target < 0 || target >= base.length) return;
    const next = [...base];
    [next[at.idx], next[target]] = [next[target], next[at.idx]];
    commit((prev) => ({ ...prev, video: { ...prev.video, clips: next } }));
    seekClipStart(next, target);
    toast(dir < 0 ? "Clip moved earlier" : "Clip moved later");
  };
  const resetClips = () => {
    if (sourceDur <= 0.05) return toast("Video is still loading. Try again in a second.");
    const next: GlimpseClip[] = [{ id: "full", start: 0, end: sourceDur }];
    commit((prev) => ({ ...prev, video: { ...prev.video, clips: next } }));
    setVideoTime(0); seekRef.current?.(0);
    toast("Timeline reset to the full video");
  };
  const setSpeed = (s: number) => {
    commit((prev) => ({ ...prev, video: { ...prev.video, speed: s } }));
    setVideoTime(0); seekRef.current?.(0);
    toast(`Playback speed ${s}×`);
  };
  const setOriginalVolume = (v: number, record = false) => {
    const val = clamp(round2(v), 0, 1);
    const apply = (e: GlimpseEdit) => ({ ...e, video: { ...e.video, originalVolume: val } });
    if (record) commit(apply); else change(apply);
    setStickers((prev) => prev.map((s) => (s.type === "music" ? { ...s, original_volume: val } : s)));
  };

  const addMusic = (sel: MusicSelection) => {
    const base: any = {
      ...sel, type: "music", deezer_id: (sel as any).deezer_id ?? sel.ext_id ?? undefined,
      title: sel.title, artist: sel.artist ?? "", cover: sel.cover,
      url: (sel as any).url ?? sel.preview_url ?? null,
    };
    setStickers((prev) => [...prev.filter((s) => s.type !== "music"), base]);
    setLibOpen(false); setTool("");
    toast("Music added — trim the exact section in the waveform editor");
  };
  const removeMusic = () => {
    setStickers((prev) => prev.filter((s) => s.type !== "music"));
    setTool("");
    toast("Music removed");
  };

  const post = async (retry = false) => {
    if (busy) return;
    if (!media && !text.trim() && !stickers.length && !edit.overlays.length) return toast("Add a photo, video, text or a sticker");
    try {
      setPublishError("");
      setProgress(2);
      let path: string | undefined;
      if (media) {
        setBusy("upload");
        const file = getFile(media);
        const key = `${file.uri}|${file.name}|${file.mimeType}`;
        if (retry && uploadedRef.current?.key === key) path = uploadedRef.current.path;
        else {
          path = await uploadMediaWithProgress(file, (p) => setProgress(p));
          uploadedRef.current = { key, path };
        }
      }
      setBusy("post");
      setProgress(94);
      const cleanStickers = stickers.map((s: any) => {
        if (s.type !== "music") return s;
        const { url: _u, ...r } = s;
        return r;
      });
      await api("/glimpses", {
        method: "POST",
        body: { media_path: path, text: text.trim(), bg, audience, stickers: cleanStickers, edit: editRef.current },
      });
      setProgress(100);
      await storage.removeItem(DRAFT_KEY);
      qc.invalidateQueries({ queryKey: ["glimpse-feed"] });
      toast(audience === "close" ? "Shared with your Close Friends for 24 hours" : "Your Glimpse is up for 24 hours");
      router.back();
    } catch (e: any) {
      const msg = e?.message || "Couldn't post. Check your connection and try again.";
      setPublishError(msg);
      toast(msg);
      setBusy("");
      setProgress(0);
    }
  };

  const canvasH = Math.max(220, Math.min(winH * 0.44, 420, (winW - 32) * 16 / 9));
  const canvasW = Math.min(winW - 32, canvasH * 9 / 16);
  const showOnboardingEmpty = !media && !edit.overlays.length;

  const tools: { id: Tool | "draw" | "gif"; icon: any; label: string }[] = [
    { id: "crop", icon: "crop-outline", label: "Crop" },
    { id: "adjust", icon: "options-outline", label: "Adjust" },
    { id: "filters", icon: "color-filter-outline", label: "Filters" },
    { id: "effects", icon: "sparkles-outline", label: "Effects" },
    { id: "text", icon: "text-outline", label: "Text" },
    { id: "emoji", icon: "happy-outline", label: "Emoji" },
    { id: "gif", icon: "film-outline", label: "GIF" },
    { id: "sticker", icon: "star-outline", label: "Sticker" },
    { id: "draw", icon: "brush-outline", label: "Draw" },
    { id: "layers", icon: "layers-outline", label: "Layers" },
    { id: "video", icon: "film-outline", label: "Video" },
    { id: "music", icon: "musical-notes-outline", label: "Music" },
  ];

  const material = useMaterial();
  const { st, colors, th, LUX } = useGlimpseEditTheme();

  return (
    <View style={[st.root, { paddingTop: insets.top }]}>
      <View style={st.head}>
        <Pressable testID="glimpse-new-close" accessibilityLabel="Close" onPress={() => router.back()} style={st.iconBtn}><Icon name="close" color={LUX.pearl} /></Pressable>
        <Text style={st.title}>New Glimpse</Text>
        <View style={[st.iconBtn, { alignItems: "center", justifyContent: "center" }]}>
          {draftState === "saved" && <Icon name="cloud-done-outline" size={19} color={LUX.gold} />}
        </View>
      </View>

      <View style={st.previewArea}>
        <View
          testID="glimpse-canvas"
          style={[st.canvas, { width: canvasW, height: canvasH }]}
          onLayout={(e) => { canvasRef.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height }; canvasLayout.current = canvasRef.current; setCanvasBox(canvasRef.current); }}
        >
          <View style={StyleSheet.absoluteFill} {...mediaPan.panHandlers}>
            <GlimpseRender
              uri={media?.uri ?? null}
              mediaType={media?.type ?? "text"}
              bg={bg}
              edit={edit}
              paused={previewPaused}
              muted={previewMuted}
              onToggleMute={() => setPreviewMuted((m) => !m)}
              volume={musicSticker ? originalGain : edit.video.originalVolume}
              showControls={media?.type === "video"}
              interactive={!drawMode && !tool}
              selectedOverlayId={selectedOverlay}
              onSelectOverlay={(id) => setSelectedOverlay(id)}
              onMoveOverlay={(id, x, y) => change((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === id ? { ...o, x, y } : o)) }))}
              onOverlayDragStart={pushHistory}
              onTime={(t) => setVideoTime(t)}
              onPlayingChange={setVideoPlaying}
              onDuration={(ms) => setVideoDur(ms / 1000)}
              onSourceDuration={(s) => setSourceDur(s)}
              seekRef={seekRef}
              toggleRef={toggleRef}
              style={StyleSheet.absoluteFill}
            />
          </View>
          {!!text.trim() && <View pointerEvents="none" style={st.textWrap}><Text style={[st.canvasText, media && st.canvasTextOver]}>{text.trim()}</Text></View>}
          {!!shownStickers.length && (
            <View pointerEvents="none" style={[st.stickerWrap, { bottom: media?.type === "video" ? 54 : spacing.md }]}>
              {shownStickers.map((s, i) => <View key={i} style={{ transform: [{ scale: 0.78 }] }}><StickerView s={s} /></View>)}
            </View>
          )}
          {drawMode && (
            <View {...drawPan.panHandlers} style={StyleSheet.absoluteFill}>
              {drawPoints.map((p, i) => (
                <View key={i} pointerEvents="none" style={{ position: "absolute", left: p.x * canvasBox.w - drawWidth / 2, top: p.y * canvasBox.h - drawWidth / 2, width: drawWidth, height: drawWidth, borderRadius: drawWidth / 2, backgroundColor: drawColor }} />
              ))}
            </View>
          )}
          {showOnboardingEmpty && !text.trim() && !stickers.length && (
            <View pointerEvents="none" style={st.emptyHint}><Icon name="images-outline" size={26} color={LUX.gold} /><Text style={st.emptyText}>Pick a photo or video to start editing</Text></View>
          )}
          <View style={st.floatTop} pointerEvents="box-none">
            <View style={st.floatRow}>
              {!!media && <Pressable testID="glimpse-media-replace" accessibilityLabel="Replace photo or video" onPress={() => fromGallery(true)} style={st.fab}><Icon name="swap-horizontal-outline" size={18} color={LUX.gold} /></Pressable>}
              {drawMode && (
                <Pressable testID="glimpse-draw-done" accessibilityLabel="Finish drawing" onPress={() => { setDrawMode(false); setDrawPoints([]); }} style={[st.fab, { backgroundColor: LUX.gold }]}>
                  <Icon name="checkmark" size={18} color={LUX.obsidian} />
                </Pressable>
              )}
            </View>
            <View style={st.floatRow}>
              <Pressable testID="glimpse-undo" accessibilityLabel="Undo" onPress={undo} style={[st.fab, !undoStack.length && { opacity: 0.4 }]}><Icon name="arrow-undo-outline" size={18} color={LUX.pearl} /></Pressable>
              <Pressable testID="glimpse-redo" accessibilityLabel="Redo" onPress={redo} style={[st.fab, !redoStack.length && { opacity: 0.4 }]}><Icon name="arrow-redo-outline" size={18} color={LUX.pearl} /></Pressable>
              <Pressable testID="glimpse-reset" accessibilityLabel="Reset edits" onPress={resetEdits} style={st.fab}><Icon name="refresh-outline" size={18} color={LUX.pearl} /></Pressable>
              <Pressable testID="glimpse-fullscreen-button" accessibilityLabel="Full-screen preview" onPress={() => { setFullOpen(true); setTool(""); setDrawMode(false); }} style={st.fab}><Icon name="expand-outline" size={18} color={LUX.pearl} /></Pressable>
              {!!media && <Pressable testID="glimpse-media-remove" accessibilityLabel="Remove photo or video" onPress={clearMedia} style={st.fab}><Icon name="trash-outline" size={18} color={LUX.pearl} /></Pressable>}
            </View>
          </View>
        </View>

        {drawMode && (
          <View testID="glimpse-draw-palette" style={st.drawPalette}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: "center" }}>
              {DRAW_COLORS.map((c) => (
                <Pressable key={c} accessibilityLabel={`Drawing color ${c}`} onPress={() => setDrawColor(c)} style={[st.drawSwatch, { backgroundColor: c }, drawColor === c && { borderColor: LUX.pearl, borderWidth: 2 }]} />
              ))}
              <Pressable onPress={() => setDrawWidth((w) => (w >= 20 ? 4 : w + 4))} style={st.drawSize}><Text style={st.drawSizeText}>{drawWidth}px</Text></Pressable>
              <Pressable testID="glimpse-draw-clear" onPress={() => commit((prev) => ({ ...prev, overlays: prev.overlays.filter((o) => o.kind !== "drawing") }))} style={st.drawSize}><Text style={st.drawSizeText}>Clear</Text></Pressable>
            </ScrollView>
          </View>
        )}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={st.toolRail} contentContainerStyle={{ gap: 10, paddingHorizontal: spacing.md, paddingVertical: 4 }}>
          {tools.map((t) => {
            const on = tool === t.id || (t.id === "draw" && drawMode);
            const disabled = (t.id === "video" || t.id === "music") && false;
            return (
              <Pressable
                key={t.id}
                testID={`glimpse-tool-${t.id}`}
                accessibilityLabel={t.label}
                accessibilityState={{ selected: on }}
                disabled={disabled}
                onPress={() => {
                  if (t.id === "gif") { setDrawMode(false); setTool(""); setGifOpen(true); return; }
                  if (t.id === "draw") { setTool(""); setSelectedOverlay(null); setDrawMode((d) => !d); setDrawPoints([]); return; }
                  if (t.id === "text") { setDrawMode(false); openTextTool(); return; }
                  setDrawMode(false);
                  setTool(tool === t.id ? "" : (t.id as Tool));
                }}
                style={[st.toolBtn, on && st.toolBtnOn]}
              >
                <Icon name={t.icon} size={19} color={on ? LUX.obsidian : LUX.gold} />
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <KeyboardAwareScrollView style={{ flex: 1 }} bottomOffset={24} contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: spacing.lg }}>
        <TextInput testID="glimpse-text-input" value={text} onChangeText={setText} maxLength={300} multiline placeholder={media ? "Add a caption…" : "What's the vibe?"}
          placeholderTextColor={LUX.muted} style={st.input} />
        {!media && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            {Object.entries(GLIMPSE_BGS).map(([id, c]) => (
              <Pressable key={id} testID={`glimpse-bg-${id}`} accessibilityLabel={`${id} background`} accessibilityState={{ selected: bg === id }} onPress={() => setBg(id)}>
                <LinearGradient colors={c} style={[st.swatch, bg === id && { borderColor: LUX.gold, borderWidth: 2 }]} />
              </Pressable>
            ))}
          </ScrollView>
        )}
        <View style={st.sources}>
          <Pressable testID="glimpse-camera" style={st.source} onPress={fromCamera}><Icon name="camera-outline" color={LUX.gold} /><Text style={st.sourceText}>Camera</Text></Pressable>
          <Pressable testID="glimpse-gallery" style={st.source} onPress={() => fromGallery(false)}><Icon name="images-outline" color={LUX.gold} /><Text style={st.sourceText}>Gallery</Text></Pressable>
          <Pressable testID="glimpse-text-mode" style={st.source} onPress={clearMedia}><Icon name="text-outline" color={LUX.gold} /><Text style={st.sourceText}>Text</Text></Pressable>
        </View>
        {camBlocked && (
          <Pressable testID="glimpse-camera-settings" style={st.settingsBtn} onPress={() => Linking.openSettings()}>
            <Text style={st.sourceText}>Camera access is off · Open Settings</Text>
          </Pressable>
        )}
        <StickerTray stickers={stickers} onChange={(next) => { setStickers(next); setSelectedSticker(null); }} />
        <Text style={st.label}>WHO CAN SEE IT</Text>
        <View style={st.segment}>
          {([["all", "Everyone", "earth-outline"], ["close", "Close Friends", "star"]] as const).map(([k, l, ic]) => (
            <Pressable key={k} testID={`glimpse-audience-${k}`} accessibilityState={{ selected: audience === k }} onPress={() => setAudience(k)} style={[st.segBtn, audience === k && st.segOn]}>
              <Icon name={ic} size={16} color={audience === k ? LUX.gold : LUX.pearl} /><Text style={[st.sourceText, audience === k && { color: LUX.pearl }]}>{l}</Text>
            </Pressable>
          ))}
        </View>
        {audience === "close" && <Pressable testID="glimpse-edit-close-friends" onPress={() => setCfOpen(true)}><Text style={st.link}>Edit Close Friends list</Text></Pressable>}
        <Text style={st.hint}>Glimpses disappear after 24 hours. Only you can see who viewed them.</Text>
      </KeyboardAwareScrollView>

      <View style={[st.footer, { paddingBottom: insets.bottom + spacing.sm }]}>
        {!!busy && (
          <View testID="glimpse-upload-progress" style={st.progressWrap}>
            <View style={st.progressTrack}><View style={[st.progressFill, { width: `${busy === "post" ? 96 : Math.max(3, progress)}%` }]} /></View>
            <Text style={st.progressText}>{busy === "upload" ? `Uploading… ${Math.max(0, Math.min(100, progress))}%` : "Publishing…"}</Text>
          </View>
        )}
        {!!publishError && !busy && (
          <View testID="glimpse-publish-error" style={st.errorRow}>
            <Text style={st.errorText} numberOfLines={2}>{publishError}</Text>
            <Pressable testID="glimpse-retry-button" onPress={() => post(true)} style={st.retryBtn}><Text style={st.retryText}>Retry</Text></Pressable>
          </View>
        )}
        <View style={st.footerRow}>
          <Pressable testID="glimpse-preview-button" disabled={!!busy} onPress={() => { setTool(""); setDrawMode(false); setFullOpen(true); }} style={[st.previewBtn, !!busy && { opacity: 0.5 }]}>
            <Icon name="eye-outline" size={18} color={LUX.gold} /><Text style={st.previewText}>Preview</Text>
          </Pressable>
          <Pressable testID="glimpse-post-button" disabled={!!busy} onPress={() => post(false)} style={[st.post, busy && { opacity: 0.72 }]}>
            {busy ? <><ActivityIndicator color={LUX.obsidian} /><Text style={st.postText}>{busy === "upload" ? `Uploading… ${Math.max(0, Math.min(100, progress))}%` : "Sharing…"}</Text></> : <Text style={st.postText}>Share Glimpse</Text>}
          </Pressable>
        </View>
      </View>

      {/* Crop + transform sheet */}
      <LiquidGlassBottomSheet testID="glimpse-crop-sheet" visible={tool === "crop"} onClose={() => setTool("")} title="Crop, rotate & resize" maxHeight={0.56}>
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>CROP ASPECT</Text>
        <View style={st.wrapRow}>
          {GLIMPSE_CROPS.map((a) => {
            const on = edit.transform.cropAspect === a;
            return (
              <Pressable key={a} testID={`glimpse-crop-${a}`} onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, cropAspect: a, x: 0, y: 0 } }))} style={[st.chip, on && st.chipOn]}>
                <Text style={[st.chipText, on && { color: LUX.obsidian }]}>{a === "original" ? "Original" : a}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>ROTATE</Text>
        <View style={st.wrapRow}>
          <Pressable testID="glimpse-rotate-left" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, rotation: prev.transform.rotation - 90 } }))} style={st.chip}><Icon name="arrow-undo-outline" size={16} color={LUX.pearl} /><Text style={st.chipText}>Left 90°</Text></Pressable>
          <Pressable testID="glimpse-rotate-right" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, rotation: prev.transform.rotation + 90 } }))} style={st.chip}><Icon name="arrow-redo-outline" size={16} color={LUX.pearl} /><Text style={st.chipText}>Right 90°</Text></Pressable>
          <Pressable testID="glimpse-rotate-reset" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, rotation: 0 } }))} style={st.chip}><Text style={st.chipText}>0°</Text></Pressable>
        </View>
        <View style={st.wrapRow}>
          <Pressable testID="glimpse-flip-h" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, flipH: !prev.transform.flipH } }))} style={[st.chip, edit.transform.flipH && st.chipOn]}><Icon name="repeat-outline" size={16} color={edit.transform.flipH ? LUX.obsidian : LUX.pearl} /><Text style={[st.chipText, edit.transform.flipH && { color: LUX.obsidian }]}>Flip H</Text></Pressable>
          <Pressable testID="glimpse-flip-v" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, flipV: !prev.transform.flipV } }))} style={[st.chip, edit.transform.flipV && st.chipOn]}><Icon name="swap-vertical-outline" size={16} color={edit.transform.flipV ? LUX.obsidian : LUX.pearl} /><Text style={[st.chipText, edit.transform.flipV && { color: LUX.obsidian }]}>Flip V</Text></Pressable>
        </View>
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>RESIZE · {Math.round(edit.transform.scale * 100)}%</Text>
        <View style={st.slideRow}>
          <Pressable testID="glimpse-scale-minus" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, scale: clamp(round2(prev.transform.scale - 0.1), 0.2, 6) } }))} style={st.stepBtn}><Icon name="remove" size={16} color={LUX.pearl} /></Pressable>
          <Slider style={{ flex: 1 }} minimumValue={0.2} maximumValue={4} value={clamp(edit.transform.scale, 0.2, 4)} minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(245,245,245,0.24)" thumbTintColor={LUX.gold}
            onSlidingStart={pushHistory} onValueChange={(v) => change((prev) => ({ ...prev, transform: { ...prev.transform, scale: round2(v) } }))} />
          <Pressable testID="glimpse-scale-plus" onPress={() => commit((prev) => ({ ...prev, transform: { ...prev.transform, scale: clamp(round2(prev.transform.scale + 0.1), 0.2, 6) } }))} style={st.stepBtn}><Icon name="add" size={16} color={LUX.pearl} /></Pressable>
        </View>
        <Text style={[st.hint, { color: material.textMuted }]}>Pinch the preview with two fingers, or drag to reposition. Pick a crop aspect to frame the exact crop.</Text>
        <Pressable testID="glimpse-transform-reset" onPress={() => commit((prev) => ({ ...prev, transform: newGlimpseEdit().transform }))} style={st.secondaryBtn}><Text style={st.secondaryText}>Reset transform</Text></Pressable>
      </LiquidGlassBottomSheet>

      {/* Adjustments sheet */}
      <LiquidGlassBottomSheet testID="glimpse-adjust-sheet" visible={tool === "adjust"} onClose={() => setTool("")} title="Adjust photo & video" maxHeight={0.58}>
        {ADJUST_KEYS.map(({ key, label }) => (
          <View key={key} style={{ gap: 2 }}>
            <Text style={[st.sheetLabel, { color: material.textMuted }]}>{label.toUpperCase()} · {Math.round(edit.adjustments[key] * 100)}</Text>
            <Slider
              testID={`glimpse-adjust-${key}`}
              minimumValue={-1} maximumValue={1} value={edit.adjustments[key]}
              minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(245,245,245,0.24)" thumbTintColor={LUX.gold}
              onSlidingStart={pushHistory}
              onValueChange={(v) => change((prev) => ({ ...prev, adjustments: { ...prev.adjustments, [key]: round2(v) } }))}
            />
          </View>
        ))}
        <Pressable testID="glimpse-adjust-reset" onPress={() => commit((prev) => ({ ...prev, adjustments: newGlimpseEdit().adjustments }))} style={st.secondaryBtn}><Text style={st.secondaryText}>Reset adjustments</Text></Pressable>
      </LiquidGlassBottomSheet>

      {/* Filters sheet */}
      <LiquidGlassBottomSheet testID="glimpse-filters-sheet" visible={tool === "filters"} onClose={() => setTool("")} title="Filters & effects" maxHeight={0.56}>
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>VlBΞ CAMERA FILTERS</Text>
        <FilterPicker value={edit.filter} level={99} onChange={(id, locked, need) => {
          if (locked) return toast(`Unlocks at streamer level ${need}`);
          commit((prev) => ({ ...prev, filter: id }));
        }} />
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>VISUAL EFFECTS</Text>
        <View style={st.wrapRow}>
          {GLIMPSE_EFFECTS.map((e) => {
            const on = edit.effects.includes(e);
            return (
              <Pressable key={e} testID={`glimpse-effect-${e}`} onPress={() => commit((prev) => ({ ...prev, effects: prev.effects.includes(e) ? prev.effects.filter((x) => x !== e) : [...prev.effects, e] }))} style={[st.chip, on && st.chipOn]}>
                <Text style={[st.chipText, on && { color: LUX.obsidian }]}>{e[0].toUpperCase() + e.slice(1)}</Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable testID="glimpse-filter-reset" onPress={() => commit((prev) => ({ ...prev, filter: "none", effects: [] }))} style={st.secondaryBtn}><Text style={st.secondaryText}>Clear filters & effects</Text></Pressable>
      </LiquidGlassBottomSheet>

      {/* Effects-only sheet (same controls, quick access) */}
      <LiquidGlassBottomSheet testID="glimpse-effects-sheet" visible={tool === "effects"} onClose={() => setTool("")} title="Visual effects" maxHeight={0.5}>
        <View style={st.wrapRow}>
          {GLIMPSE_EFFECTS.map((e) => {
            const on = edit.effects.includes(e);
            return (
              <Pressable key={e} testID={`glimpse-effect-sheet-${e}`} onPress={() => commit((prev) => ({ ...prev, effects: prev.effects.includes(e) ? prev.effects.filter((x) => x !== e) : [...prev.effects, e] }))} style={[st.chip, on && st.chipOn]}>
                <Text style={[st.chipText, on && { color: LUX.obsidian }]}>{e[0].toUpperCase() + e.slice(1)}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[st.hint, { color: material.textMuted }]}>Effects are saved with your Glimpse and appear in the published viewer.</Text>
      </LiquidGlassBottomSheet>

      {/* Text sheet */}
      <LiquidGlassBottomSheet testID="glimpse-text-sheet" visible={tool === "text"} onClose={() => setTool("")} title="Add text" maxHeight={0.58}>
        <TextInput testID="glimpse-overlay-text-input" value={textDraft} onChangeText={setTextDraft} maxLength={200} multiline placeholder="Type text on your Glimpse…" placeholderTextColor={material.textMuted}
          style={[st.sheetInput, { color: material.text, borderColor: material.edge, backgroundColor: material.fillSolid }]} />
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>COLOR</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {TEXT_COLORS.map((c) => <Pressable key={c} accessibilityLabel={`Text color ${c}`} onPress={() => setTextColor(c)} style={[st.colorSwatch, { backgroundColor: c }, textColor === c && { borderColor: LUX.gold, borderWidth: 2 }]} />)}
        </ScrollView>
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>BACKGROUND</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {TEXT_BGS.map((c) => <Pressable key={c} accessibilityLabel={`Text background ${c}`} onPress={() => setTextBg(c)} style={[st.colorSwatch, { backgroundColor: c === "transparent" ? "rgba(255,255,255,0.08)" : c }, textBg === c && { borderColor: LUX.gold, borderWidth: 2 }]} />)}
        </ScrollView>
        <Text style={[st.sheetLabel, { color: material.textMuted }]}>SIZE · {textSize}px</Text>
        <View style={st.slideRow}>
          <Pressable onPress={() => setTextSize((s) => Math.max(10, s - 2))} style={st.stepBtn}><Icon name="remove" size={16} color={LUX.pearl} /></Pressable>
          <Slider style={{ flex: 1 }} minimumValue={10} maximumValue={72} step={1} value={textSize} onValueChange={(v) => setTextSize(Math.round(v))} minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(245,245,245,0.24)" thumbTintColor={LUX.gold} />
          <Pressable onPress={() => setTextSize((s) => Math.min(72, s + 2))} style={st.stepBtn}><Icon name="add" size={16} color={LUX.pearl} /></Pressable>
        </View>
        <View style={st.wrapRow}>
          <Pressable testID="glimpse-text-bold" onPress={() => setTextBold((b) => !b)} style={[st.chip, textBold && st.chipOn]}><Icon name="text" size={15} color={textBold ? LUX.obsidian : LUX.pearl} /><Text style={[st.chipText, textBold && { color: LUX.obsidian }]}>Bold</Text></Pressable>
          <Pressable testID="glimpse-text-italic" onPress={() => setTextItalic((i) => !i)} style={[st.chip, textItalic && st.chipOn]}><Text style={[st.chipText, { fontStyle: "italic" }, textItalic && { color: LUX.obsidian }]}>Italic</Text></Pressable>
        </View>
        <Pressable testID="glimpse-text-save" onPress={saveTextOverlay} style={st.primaryBtn}><Text style={st.primaryText}>{selected?.kind === "text" ? "Update text" : "Add text"}</Text></Pressable>
      </LiquidGlassBottomSheet>

      {/* Emoji sheet */}
      <LiquidGlassBottomSheet testID="glimpse-emoji-sheet" visible={tool === "emoji"} onClose={() => setTool("")} title="Emojis" maxHeight={0.56}>
        <View style={st.emojiGrid}>
          {EMOJIS.map((e) => <Pressable key={e} testID={`glimpse-emoji-${e}`} onPress={() => addEmoji(e)} style={st.emojiBtn}><Text style={{ fontSize: 28 }}>{e}</Text></Pressable>)}
        </View>
      </LiquidGlassBottomSheet>

      {/* Sticker sheet */}
      <LiquidGlassBottomSheet testID="glimpse-sticker-sheet" visible={tool === "sticker"} onClose={() => setTool("")} title="Stickers" maxHeight={0.56}>
        <View style={st.emojiGrid}>
          {STICKER_PRESETS.map((s) => <Pressable key={s} testID={`glimpse-sticker-${s}`} onPress={() => addSticker(s)} style={st.emojiBtn}><Text style={{ fontSize: 34 }}>{s}</Text></Pressable>)}
        </View>
      </LiquidGlassBottomSheet>

      {/* Layers sheet */}
      <LiquidGlassBottomSheet testID="glimpse-layers-sheet" visible={tool === "layers"} onClose={() => setTool("")} title="Layers & timing" maxHeight={0.62}>
        {!edit.overlays.length && !stickers.length && <Text style={[st.hint, { color: material.textMuted }]}>No text, emoji, GIF, sticker or drawing layers yet. Add one from the tool rail.</Text>}
        {edit.overlays.map((o, i) => (
          <View key={o.id} style={[st.layerRow, selectedOverlay === o.id && { borderColor: LUX.gold }]}>
            <Pressable testID={`glimpse-layer-${i}`} onPress={() => { setSelectedOverlay(o.id); setSelectedSticker(null); }} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name={o.kind === "drawing" ? "brush-outline" : o.kind === "gif" ? "film-outline" : o.kind === "text" ? "text-outline" : "happy-outline"} size={16} color={LUX.gold} />
              <Text numberOfLines={1} style={[st.layerText, { color: material.text }]}>{o.kind === "text" ? o.text : o.kind === "gif" ? "GIF" : o.kind === "drawing" ? "Drawing" : o.text} {o.start != null || o.end != null ? `· ${fmtDuration(o.start ?? 0)}–${o.end != null ? fmtDuration(o.end) : "end"}` : ""}</Text>
            </Pressable>
            <Pressable testID={`glimpse-layer-delete-${i}`} accessibilityLabel="Delete layer" onPress={() => removeOverlay(o.id)} style={st.layerDel}><Icon name="trash-outline" size={16} color={LUX.pearl} /></Pressable>
          </View>
        ))}
        {stickers.map((s, i) => (
          <View key={s.id ?? i} style={[st.layerRow, selectedSticker === i && { borderColor: LUX.gold }]}>
            <Pressable testID={`glimpse-sticker-layer-${i}`} onPress={() => { setSelectedSticker(i); setSelectedOverlay(null); }} style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name={s.type === "poll" ? "stats-chart-outline" : s.type === "question" ? "help-circle-outline" : s.type === "gif" ? "film-outline" : s.type === "music" ? "musical-notes-outline" : s.type === "countdown" ? "timer-outline" : "at"} size={16} color={LUX.gold} />
              <Text numberOfLines={1} style={[st.layerText, { color: material.text }]}>{stickerLabel(s)} {s.show_start != null || s.show_end != null ? `· ${fmtDuration(s.show_start ?? 0)}–${s.show_end != null ? fmtDuration(s.show_end) : "end"}` : ""}</Text>
            </Pressable>
            <Pressable testID={`glimpse-sticker-layer-delete-${i}`} accessibilityLabel="Delete sticker" onPress={() => { setStickers((prev) => prev.filter((_, j) => j !== i)); setSelectedSticker(null); }} style={st.layerDel}><Icon name="trash-outline" size={16} color={LUX.pearl} /></Pressable>
          </View>
        ))}
        {selectedSticker != null && stickers[selectedSticker] && media?.type === "video" && (
          <View style={{ gap: spacing.sm }}>
            <Text style={[st.sheetLabel, { color: material.textMuted }]}>STICKER TIMELINE SYNC · playhead {fmtDuration(videoTime)}</Text>
            <View style={st.wrapRow}>
              <Pressable testID="glimpse-sticker-start-playhead" onPress={() => updateStickerTiming(selectedSticker, { show_start: round2(videoTime) })} style={st.chip}><Text style={st.chipText}>Start here</Text></Pressable>
              <Pressable testID="glimpse-sticker-end-playhead" onPress={() => updateStickerTiming(selectedSticker, { show_end: round2(videoTime) })} style={st.chip}><Text style={st.chipText}>End here</Text></Pressable>
              <Pressable testID="glimpse-sticker-clear-timing" onPress={() => updateStickerTiming(selectedSticker, { show_start: null, show_end: null })} style={st.chip}><Text style={st.chipText}>Always show</Text></Pressable>
            </View>
            <Text style={[st.hint, { color: material.textMuted }]}>The sticker shows only in this part of the video. Music starts at its start time and stays on the video clock.</Text>
          </View>
        )}
        {!!selected && (
          <View style={{ gap: spacing.sm }}>
            {selected.kind !== "drawing" && (
              <>
                <Text style={[st.sheetLabel, { color: material.textMuted }]}>SELECTED LAYER SIZE · {Math.round(selected.scale * 100)}%</Text>
                <Slider minimumValue={0.3} maximumValue={3} value={clamp(selected.scale, 0.3, 3)} minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(245,245,245,0.24)" thumbTintColor={LUX.gold}
                  onSlidingStart={pushHistory} onValueChange={(v) => change((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === selected.id ? { ...o, scale: round2(v) } : o)) }))} />
                <Text style={[st.sheetLabel, { color: material.textMuted }]}>ROTATION · {Math.round(selected.rotation)}°</Text>
                <Slider minimumValue={-180} maximumValue={180} value={clamp(selected.rotation, -180, 180)} minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(245,245,245,0.24)" thumbTintColor={LUX.gold}
                  onSlidingStart={pushHistory} onValueChange={(v) => change((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === selected.id ? { ...o, rotation: Math.round(v) } : o)) }))} />
              </>
            )}
            {selected.kind === "text" && (
              <Pressable testID="glimpse-layer-edit-text" onPress={openTextTool} style={st.secondaryBtn}><Text style={st.secondaryText}>Edit text style & content</Text></Pressable>
            )}
            {media?.type === "video" && (
              <>
                <Text style={[st.sheetLabel, { color: material.textMuted }]}>TIMELINE SYNC · playhead {fmtDuration(videoTime)}</Text>
                <View style={st.wrapRow}>
                  <Pressable testID="glimpse-layer-start-playhead" onPress={() => commit((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === selected.id ? { ...o, start: round2(videoTime) } : o)) }))} style={st.chip}><Text style={st.chipText}>Start here</Text></Pressable>
                  <Pressable testID="glimpse-layer-end-playhead" onPress={() => commit((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === selected.id ? { ...o, end: round2(videoTime) } : o)) }))} style={st.chip}><Text style={st.chipText}>End here</Text></Pressable>
                  <Pressable testID="glimpse-layer-clear-timing" onPress={() => commit((prev) => ({ ...prev, overlays: prev.overlays.map((o) => (o.id === selected.id ? { ...o, start: null, end: null } : o)) }))} style={st.chip}><Text style={st.chipText}>Always show</Text></Pressable>
                </View>
              </>
            )}
          </View>
        )}
      </LiquidGlassBottomSheet>

      {/* Video editing sheet */}
      <LiquidGlassBottomSheet testID="glimpse-video-sheet" visible={tool === "video"} onClose={() => setTool("")} title="Edit video" maxHeight={0.62}>
        {!hasVideoMedia ? (
          <Text style={[st.hint, { color: material.textMuted }]}>Pick a video to trim, split, cut, rearrange, add transitions, filters, effects and music.</Text>
        ) : (
          <>
            <Text style={[st.sheetLabel, { color: material.textMuted }]}>TIMELINE · {fmtDuration(videoTime)} / {fmtDuration(totalVideoDur || videoDur)}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 2 }}>
              {videoClips.map((c, i) => {
                const on = i === activeClipIdx;
                return (
                  <Pressable key={c.id} testID={`glimpse-clip-${i}`} onPress={() => seekClipStart(videoClips, i)} style={[st.clipChip, on && { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.2)" }]}>
                    <Text style={[st.clipText, { color: on ? LUX.gold : LUX.pearl }]}>Clip {i + 1}</Text>
                    <Text style={st.clipMeta}>{fmtDuration(c.start)}–{fmtDuration(c.end)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            {!videoClips.length && <Text style={[st.hint, { color: material.textMuted }]}>Loading the video timeline…</Text>}
            <View style={st.wrapRow}>
              <Pressable testID="glimpse-video-split" onPress={splitVideo} style={st.chip}><Icon name="cut-outline" size={15} color={LUX.pearl} /><Text style={st.chipText}>Split</Text></Pressable>
              <Pressable testID="glimpse-video-trim-start" onPress={trimClipStart} style={st.chip}><Text style={st.chipText}>Trim start</Text></Pressable>
              <Pressable testID="glimpse-video-trim-end" onPress={trimClipEnd} style={st.chip}><Text style={st.chipText}>Trim end</Text></Pressable>
              <Pressable testID="glimpse-video-cut" onPress={cutClip} style={st.chip}><Icon name="trash-outline" size={15} color={LUX.pearl} /><Text style={st.chipText}>Cut clip</Text></Pressable>
            </View>
            <View style={st.wrapRow}>
              <Pressable testID="glimpse-clip-left" onPress={() => moveClip(-1)} style={st.chip}><Icon name="arrow-back" size={15} color={LUX.pearl} /><Text style={st.chipText}>Move earlier</Text></Pressable>
              <Pressable testID="glimpse-clip-right" onPress={() => moveClip(1)} style={st.chip}><Icon name="arrow-forward" size={15} color={LUX.pearl} /><Text style={st.chipText}>Move later</Text></Pressable>
              <Pressable testID="glimpse-clips-reset" onPress={resetClips} style={st.chip}><Icon name="refresh-outline" size={15} color={LUX.pearl} /><Text style={st.chipText}>Reset</Text></Pressable>
            </View>
            <Text style={[st.sheetLabel, { color: material.textMuted }]}>PLAYBACK SPEED · {speed}×</Text>
            <View style={st.wrapRow}>
              {SPEEDS.map((s) => <Pressable key={s} testID={`glimpse-speed-${s}`} onPress={() => setSpeed(s)} style={[st.chip, speed === s && st.chipOn]}><Text style={[st.chipText, speed === s && { color: LUX.obsidian }]}>{s}×</Text></Pressable>)}
            </View>
            <Text style={[st.sheetLabel, { color: material.textMuted }]}>ORIGINAL AUDIO VOLUME · {Math.round((musicSticker ? Number(musicSticker.original_volume ?? 1) : edit.video.originalVolume) * 100)}%</Text>
            <Slider
              testID="glimpse-video-volume"
              minimumValue={0} maximumValue={1}
              value={clamp(musicSticker ? Number(musicSticker.original_volume ?? 1) : edit.video.originalVolume, 0, 1)}
              minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(245,245,245,0.24)" thumbTintColor={LUX.gold}
              onSlidingStart={pushHistory}
              onValueChange={(v) => setOriginalVolume(v, false)}
            />
            <Text style={[st.sheetLabel, { color: material.textMuted }]}>TRANSITIONS</Text>
            <View style={st.wrapRow}>
              {GLIMPSE_TRANSITIONS.map((t) => <Pressable key={t} testID={`glimpse-transition-${t}`} onPress={() => commit((prev) => ({ ...prev, video: { ...prev.video, transition: t } }))} style={[st.chip, edit.video.transition === t && st.chipOn]}><Text style={[st.chipText, edit.video.transition === t && { color: LUX.obsidian }]}>{t[0].toUpperCase() + t.slice(1)}</Text></Pressable>)}
            </View>
            <Text style={[st.hint, { color: material.textMuted }]}>Move the playhead with the timeline under the preview, then split or trim at that exact frame. Filters and effects are in their own sheets.</Text>
          </>
        )}
      </LiquidGlassBottomSheet>

      {/* Music sheet */}
      <LiquidGlassBottomSheet testID="glimpse-music-sheet" visible={tool === "music"} onClose={() => setTool("")} title="Glimpse music" maxHeight={0.55}>
        {musicSticker ? (
          <View style={st.musicBox}>
            <Text style={st.musicTitle} numberOfLines={1}>♫ {musicSticker.title}</Text>
            <Text style={st.musicMeta} numberOfLines={1}>{musicSticker.artist || "VlBΞ library"} · clip {fmtDuration(Number(musicSticker.start_sec ?? 0))}–{fmtDuration(Number(musicSticker.end_sec ?? musicSticker.duration ?? 0))}</Text>
            <Text style={st.musicMeta}>Volume {Math.round(Number(musicSticker.volume ?? 0.7) * 100)}% · Video audio {Math.round(Number(musicSticker.original_volume ?? 1) * 100)}%{musicSticker.loop ? " · loops" : ""}{musicSticker.beat_sync ? ` · beat ${musicSticker.bpm ?? 120} BPM` : ""}</Text>
          </View>
        ) : <Text style={[st.hint, { color: material.textMuted }]}>No music yet. Choose a full song from the licensed libraries, preview it, and pick the exact section on the waveform.</Text>}
        <Pressable testID="glimpse-music-choose" onPress={() => { setTool(""); setLibOpen(true); }} style={st.primaryBtn}><Icon name="musical-notes-outline" size={18} color={LUX.obsidian} /><Text style={st.primaryText}>{musicSticker ? "Change / re-trim music" : "Choose music"}</Text></Pressable>
        {!!musicSticker && <Pressable testID="glimpse-music-remove" onPress={removeMusic} style={st.secondaryBtn}><Icon name="trash-outline" size={16} color={LUX.pearl} /><Text style={st.secondaryText}>Remove music</Text></Pressable>}
        <Text style={[st.hint, { color: material.textMuted }]}>Music, polls, questions, GIFs, text, stickers, drawings, filters and effects all stay synced with your video timeline. Use Layers to set start/end times for stickers and layers.</Text>
      </LiquidGlassBottomSheet>

      <GifPicker visible={gifOpen} onClose={() => setGifOpen(false)} onPick={(url) => addGif(url)} onPickLocal={pickLocalGif} />
      {gifBusy && <View style={st.overlayBusy} pointerEvents="none"><ActivityIndicator color={LUX.gold} /><Text style={st.previewText}>Uploading GIF…</Text></View>}

      <SongLibrary visible={libOpen} context="glimpse" initial={musicSticker} onClose={() => setLibOpen(false)} onPick={addMusic} />

      <Modal visible={fullOpen} animationType="fade" onRequestClose={() => setFullOpen(false)} supportedOrientations={["portrait", "landscape"]}>
        {fullOpen && (
          <FullScreenPreview
            onClose={() => setFullOpen(false)}
            media={media}
            bg={bg}
            edit={edit}
            text={text}
            stickers={stickers}
            music={musicForPlay}
            hasOriginalAudio={hasVideoMedia}
          />
        )}
      </Modal>

      {!!user && <CloseFriendsSheet visible={cfOpen} onClose={() => setCfOpen(false)} uid={user.user_id} />}
    </View>
  );
}

function CloseFriendsSheet({ visible, onClose, uid }: { visible: boolean; onClose: () => void; uid: string }) {
  const following = useQuery({ queryKey: ["follows", uid, "following"], queryFn: () => api<User[]>(`/users/${uid}/follows?kind=following`), enabled: visible });
  const cf = useQuery({ queryKey: ["close-friends"], queryFn: () => api<User[]>("/me/close-friends"), enabled: visible });
  const [sel, setSel] = useState<string[] | null>(null);
  const ids = sel ?? (cf.data ?? []).map((u) => u.user_id);
  const m = useMaterial();
  const { st, colors } = useGlimpseEditTheme();
  const save = async () => {
    try { await api("/me/close-friends", { method: "PUT", body: { user_ids: ids } }); toast("Close Friends saved"); cf.refetch(); onClose(); } catch (e: any) { toast(e.message); }
  };
  return (
    <LiquidGlassBottomSheet testID="close-friends-sheet" visible={visible} onClose={onClose} title="Close Friends">
      <ScrollView style={{ maxHeight: 380 }}>
        {(following.data ?? []).length === 0 && <Text style={[st.hint, { color: m.textMuted }]}>Follow people to add them to Close Friends.</Text>}
        {(following.data ?? []).map((u) => {
          const on = ids.includes(u.user_id);
          return (
            <Pressable key={u.user_id} testID={`cf-${u.user_id}`} accessibilityState={{ checked: on }} onPress={() => setSel(on ? ids.filter((x) => x !== u.user_id) : [...ids, u.user_id])} style={st.cfRow}>
              <Avatar uri={u.avatar} name={u.name} size={36} />
              <Text style={[st.cfName, { color: m.text }]} numberOfLines={1}>{u.name}</Text>
              <Icon name={on ? "checkmark-circle" : "ellipse-outline"} color={on ? colors.success : undefined} />
            </Pressable>
          );
        })}
      </ScrollView>
      <Pressable testID="close-friends-save" onPress={save} style={st.post}><Text style={st.postText}>Save</Text></Pressable>
    </LiquidGlassBottomSheet>
  );
}

const useStyles = makeStyles((th) => {
  const LUX = { obsidian: th.onAccent, gold: th.accent4, muted: th.muted, pearl: th.onSurface, line: th.border, lineSoft: th.border, glass: th.surfaceSecondary, glassStrong: th.surfaceSecondary, glassOn: th.surfaceTertiary };
  return {
  root: { flex: 1, backgroundColor: th.surface },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.sm },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 17 },
  previewArea: { gap: spacing.xs, paddingBottom: spacing.xs },
  canvas: { alignSelf: "center", borderRadius: 24, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: th.border, backgroundColor: th.surfaceSecondary },
  emptyHint: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  emptyText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13, textAlign: "center", opacity: 0.9 },
  textWrap: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: spacing.lg },
  stickerWrap: { position: "absolute", left: 0, right: 0, bottom: spacing.md, alignItems: "center", gap: 4 },
  canvasText: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 24, textAlign: "center" },
  canvasTextOver: { fontSize: 18, backgroundColor: th.surface, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: "hidden" },
  floatTop: { position: "absolute", left: 8, right: 8, top: 8, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  floatRow: { flexDirection: "row", gap: 6, flexWrap: "wrap", maxWidth: "58%", justifyContent: "flex-end" },
  fab: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.45)" },
  drawPalette: { paddingHorizontal: spacing.md, paddingVertical: 2 },
  drawSwatch: { width: 28, height: 28, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: th.borderStrong },
  drawSize: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  drawSizeText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12 },
  toolRail: { flexGrow: 0 },
  toolBtn: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.36)" },
  toolBtnOn: { backgroundColor: LUX.gold, borderColor: LUX.gold },
  sources: { flexDirection: "row", gap: spacing.sm },
  source: { flex: 1, minHeight: 56, borderRadius: 18, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  sourceText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13 },
  settingsBtn: { minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: LUX.gold },
  input: { minHeight: 52, maxHeight: 110, color: LUX.pearl, fontFamily: font, fontSize: 15, borderRadius: 16, padding: spacing.md, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  swatch: { width: 42, height: 42, borderRadius: 21 },
  label: { color: LUX.muted, fontFamily: font, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  segment: { flexDirection: "row", gap: spacing.sm },
  segBtn: { flex: 1, minHeight: 46, borderRadius: 16, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  segOn: { borderColor: LUX.gold, backgroundColor: LUX.glassOn },
  link: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 14, minHeight: 44, textAlignVertical: "center" },
  footer: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, gap: spacing.xs, backgroundColor: th.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(212,175,55,0.25)" },
  footerRow: { flexDirection: "row", gap: spacing.sm },
  previewBtn: { minHeight: 50, borderRadius: 25, paddingHorizontal: spacing.lg, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: 1, borderColor: "rgba(212,175,55,0.55)" },
  previewText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 15 },
  post: { flex: 1, minHeight: 50, borderRadius: 25, backgroundColor: LUX.gold, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  postText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 15 },
  progressWrap: { gap: 3 },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: "rgba(245,245,245,0.16)", overflow: "hidden" },
  progressFill: { height: 5, backgroundColor: LUX.gold },
  progressText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 11, textAlign: "center" },
  errorRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  errorText: { flex: 1, color: th.error, fontFamily: font, fontSize: 12 },
  retryBtn: { minHeight: 34, paddingHorizontal: spacing.md, borderRadius: 17, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  retryText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12 },
  hint: { color: LUX.muted, fontFamily: font, fontSize: 12, textAlign: "center" },
  cfRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52 },
  cfName: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 14 },
  sheetLabel: { fontFamily: font, fontWeight: "800", fontSize: 11, letterSpacing: 0.8 },
  sheetInput: { minHeight: 54, maxHeight: 110, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, fontFamily: font, fontSize: 15 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, alignItems: "center" },
  chip: { minHeight: 38, paddingHorizontal: 12, borderRadius: 19, flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  chipOn: { backgroundColor: LUX.gold, borderColor: LUX.gold },
  chipText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12 },
  slideRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  stepBtn: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  secondaryBtn: { minHeight: 44, borderRadius: 16, paddingHorizontal: spacing.md, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  secondaryText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 14 },
  primaryBtn: { minHeight: 48, borderRadius: 24, paddingHorizontal: spacing.lg, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", backgroundColor: LUX.gold },
  primaryText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 15 },
  colorSwatch: { width: 36, height: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: th.borderStrong },
  emojiGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, justifyContent: "flex-start" },
  emojiBtn: { width: 56, height: 56, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: th.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  layerRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.sm, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, backgroundColor: th.surfaceTertiary },
  layerText: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 13 },
  layerDel: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(229,72,77,0.18)" },
  clipChip: { minHeight: 46, minWidth: 82, paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, borderColor: th.border, backgroundColor: th.surfaceSecondary, alignItems: "center", justifyContent: "center" },
  clipText: { fontFamily: font, fontWeight: "800", fontSize: 12 },
  clipMeta: { color: LUX.muted, fontFamily: font, fontSize: 10 },
  musicBox: { gap: 3, padding: spacing.md, borderRadius: 14, backgroundColor: "rgba(212,175,55,0.1)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.4)" },
  musicTitle: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 14 },
  musicMeta: { color: LUX.muted, fontFamily: font, fontSize: 12 },
  overlayBusy: { position: "absolute", alignSelf: "center", top: "45%", flexDirection: "row", gap: spacing.sm, alignItems: "center", padding: spacing.md, borderRadius: 18, backgroundColor: th.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.gold },
  fsRoot: { flex: 1, backgroundColor: th.surface },
  fsTextWrap: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  fsText: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 28, textAlign: "center" },
  fsStickers: { position: "absolute", left: spacing.lg, right: spacing.lg, alignItems: "center", gap: spacing.sm },
  fsTop: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.md, gap: spacing.sm },
  fsTitle: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 15, flex: 1, textAlign: "center" },
  };
});
