import { useLogoQuiet } from "@/src/brandMotion";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE, frameUrl, Gift, GiftEvent, imgSrc, LiveState, Stream, StreamerInfo, uploadImage, type ScreenCastState } from "@/src/api";
import { useAuth } from "@/src/auth";
import { FilterOverlay, FilterPicker } from "@/src/components/filters";
import { SchemeGiftSheet } from "@/src/components/SchemeGiftSheet";
import { ReportSheet, ReportTarget } from "@/src/components/ReportSheet";
import { TierConfetti } from "@/src/components/TierConfetti";
import { translateText } from "@/src/components/Translatable";
import { GiftLayer, GiftSheet, GoalBar } from "@/src/components/gifts";
import { GifterBoard } from "@/src/components/GifterBoard";
import { LiveLikes } from "@/src/components/LiveLikes";
import { LiveRoom } from "@/src/components/LiveRoom";
import { BattleOverlay, BattleSheet } from "@/src/components/LiveBattle";
import { BattleChat } from "@/src/components/BattleChat";
import { MixerSheet } from "@/src/components/MixerSheet";
import { LivePoll, PollSheet } from "@/src/components/LivePoll";
import { StreamHealth, tap } from "@/src/components/StreamHealth";
import type { StreamStats } from "@/src/videoQuality";
import { SubscribeButton } from "@/src/components/Subscriptions";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { Icon, Loading, pickImage, toast } from "@/src/components/ui";
import { g, GlassButton, GlassSheet, type ToolItem } from "@/src/components/live/Glass";
import { VibeTitleModal } from "@/src/components/live/VibeTitleModal";
import { HostRail, type RailGroup } from "@/src/components/live/HostRail";
import { LiveChat } from "@/src/components/live/LiveChat";
import { LiveHeader } from "@/src/components/live/LiveHeader";
import { cycleMode, FLAGS, LiveMode, LUX, MODES, resetLiveUI, resolveMode, setLiveUI, useLiveUI } from "@/src/liveUI";
import { shareLink } from "@/src/share";
import { ChatUserSheet, GuestActions, GuestBoxes, GuestPanel } from "@/src/components/LiveCrew";
import { LiveGrid, type GridPerson } from "@/src/components/live/LiveGrid";
import { useTiles } from "@/src/liveTiles";
import { VisionStudio } from "@/src/components/vision/VisionStudio";
import { replaceVision, useVision, visionBurst } from "@/src/vision/store";
import { DEFAULT_VISION, isActive, type Vision } from "@/src/vision/types";
import { startLagWatch } from "@/src/perf/monitor";
import { clearCameraError, focusAt, getLiveCamera, previewZoomProp, resetLiveCamera, setMirrorPreview, setTorch, setZoom, toggleFacing, useLiveCamera } from "@/src/liveCamera";
import { CameraAssist, CameraPickerSheet } from "@/src/components/live/CameraAssist";
import { enqueueSpeak, stopSpeaking } from "@/src/speech";
import { SoundBoard, useSoundSetup } from "@/src/components/SoundBoard";
import { PAD_MAX_MS, playSound, setGiftSoundOverrides, SoundRef, stopSound, stopSounds } from "@/src/giftSound";
import { GoldRibbon } from "@/src/components/GoldRibbon";
import { ViewersSheet } from "@/src/components/ViewersSheet";
import { FollowersSheet } from "@/src/components/FollowersSheet";
import { MissedRecap } from "@/src/components/MissedRecap";
import { LiveRecapCard } from "@/src/components/LiveRecapCard";
import { LiveTutorial } from "@/src/components/LiveTutorial";
import { GameStreamSheet } from "@/src/components/GameStreamSheet";
import { ScreenCastIcon } from "@/src/components/ScreenCastIcon";
import { ScreenCastSheet } from "@/src/components/ScreenCastSheet";
import { ClipEditor } from "@/src/components/ClipEditor";
import { endStreamOfflineSafe, getLive, setLive } from "@/src/liveSession";
import { accentsFrom, font, makeStyles, radius, setTempPalette, spacing, useTheme } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";

export default function StreamScreen() {
  useLogoQuiet(); // logo animations pause while a live/call is open
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, refresh: refreshUser } = useAuth();
  const qc = useQueryClient();
  const { width, height: winH } = useWindowDimensions();
  const camRef = useRef<CameraView>(null);
  const [text, setText] = useState("");
  const [cam, reqCam] = useCameraPermissions();
  const camLens = useLiveCamera(); // shared lens + preview-mirror state (hosts, co-hosts and guests)
  const facing = camLens.want;
  useEffect(() => { resetLiveCamera(); }, [id]);
  useEffect(() => { if (camLens.error) { toast(camLens.error); clearCameraError(); } }, [camLens.error]);
  const [camReady, setCamReady] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [schemeGiftOpen, setSchemeGiftOpen] = useState(false);
  const [titleOpen, setTitleOpen] = useState(false);
  const [titleSaving, setTitleSaving] = useState(false);
  const [keepPaused, setKeepPaused] = useState(false);
  const [ending, setEnding] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const [extra, setExtra] = useState<GiftEvent[]>([]);
  const [prevFrame, setPrevFrame] = useState<string | null>(null);
  const [quick, setQuick] = useState<{ g: Gift; n: number } | null>(null);
  const quickTimer = useRef<any>(null);
  const joined = useRef(false);

  const stream = useQuery({
    queryKey: ["stream", id],
    queryFn: () => { const j = !joined.current && getLive().watching?.id !== id; joined.current = true; return api<Stream>(`/streams/${id}${j ? "?join=true" : ""}`); },
    refetchInterval: 10000,
  });
  const live = useQuery({ queryKey: ["live", id], queryFn: () => api<LiveState>(`/streams/${id}/live`), refetchInterval: 1200, retry: false });
  const [chatUser, setChatUser] = useState<{ user_id: string; name: string; msg_id?: string; sid?: string; sec?: boolean } | null>(null);
  const [report, setReport] = useState<ReportTarget | null>(null);
  // Kicked by the streamer or their security team: leave the live.
  useEffect(() => {
    const m = (live.error as any)?.message ?? (stream.error as any)?.message;
    if (m && m.includes("removed from this live")) {
      toast(m);
      if (getLive().watching?.id === id) setLive({ watching: null });
      if (router.canGoBack()) router.back(); else router.replace("/");
    }
  }, [live.error, stream.error, router]);
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<{ gifts: Gift[] }>("/gifts/catalog"), staleTime: Infinity });
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api<{ coins: number }>("/wallet") });
  const me = useQuery({ queryKey: ["streamer-me"], queryFn: () => api<StreamerInfo>("/streamer/me") });

  const hosting = !!user && stream.data?.host.user_id === user.user_id && !!stream.data?.is_live;
  // The live keeps running while you browse the app (LiveDock keeps the heartbeat + shows a "back to live" pill).
  useEffect(() => {
    setLive({ onScreen: id });
    return () => { if (getLive().onScreen === id) setLive({ onScreen: null }); };
  }, [id]);
  useEffect(() => { if (hosting) setLive({ hosting: id }); }, [hosting, id]);
  useEffect(() => {
    const d = stream.data;
    if (!d || !user || d.host.user_id === user.user_id || !d.is_live) return;
    const prev = getLive().watching;
    if (prev?.id === id) return;
    if (prev) api(`/streams/${prev.id}/leave`, { method: "POST" }).catch(() => {});
    setLive({ watching: { id, host: d.host.name } });
  }, [stream.data, user, id]);

  const st = stream.data;
  const lv = live.data;
  const isHost = st?.host.user_id === user?.user_id;
  const isLive = lv?.is_live ?? st?.is_live;
  const topRank: Record<string, number> = Object.fromEntries((lv?.top_gifters ?? []).map((t, i) => [t.user_id, i + 1]));
  const activeFilter = filter ?? lv?.filter ?? "none";
  const [hostMedia, setHostMedia] = useState<"connecting" | "connected" | "unavailable">(Platform.OS === "web" ? "unavailable" : "connecting");
  const [viewerMedia, setViewerMedia] = useState<"connecting" | "connected" | "unavailable">("connecting");
  const [viewerTry, setViewerTry] = useState(0);
  const [health, setHealth] = useState<StreamStats | null>(null);
  const [viewerHealth, setViewerHealth] = useState<StreamStats | null>(null);
  const ui = useLiveUI();
  const tiles = useTiles();
  const vision = useVision();
  const visionOn = isActive(vision);
  const [visionOpen, setVisionOpen] = useState(false);
  const [camPickOpen, setCamPickOpen] = useState(false);
  // VlBΞ Signature: when you start broadcasting (streamer or guest), your saved camera look comes back automatically
  const onAir = !!stream.data && (stream.data.host.user_id === user?.user_id || (live.data?.guests ?? []).some((x) => x.user_id === user?.user_id));
  const sigDone = useRef(false);
  useEffect(() => () => replaceVision({ ...DEFAULT_VISION }), []);
  useEffect(() => startLagWatch(), []); // Smart Live Quality: watches this phone for streamers, guests and viewers
  useEffect(() => {
    if (!onAir || sigDone.current) return;
    sigDone.current = true;
    // Every-live preset first (a saved filter + beauty filter), else VlBΞ Signature (the last look)
    api<{ settings: Vision | null; signature: boolean; custom: { id: string; settings: Vision }[]; live_preset?: { custom_id: string | null; filter: string | null } | null }>("/me/vision").then((r) => {
      const pre = r.live_preset?.custom_id ? r.custom?.find((c) => c.id === r.live_preset?.custom_id) : null;
      if (pre) replaceVision({ ...DEFAULT_VISION, ...pre.settings, on: true });
      else if (r.signature && r.settings) replaceVision(r.settings);
      const fid = r.live_preset?.filter;
      if (fid && stream.data?.host.user_id === user?.user_id) {
        setFilter(fid);
        api(`/streams/${id}/filter`, { method: "POST", body: { filter_id: fid } }).catch(() => setFilter(null));
      }
    }).catch(() => {});
  }, [onAir]);
  // gift-triggered effect: a gift to you makes your camera effect flare up on the real outgoing video
  const lastGift = useRef<string | null>(null);
  useEffect(() => {
    const gl = live.data?.gifts ?? [];
    const top = gl[gl.length - 1] as any;
    if (!top || top.id === lastGift.current) return;
    const first = lastGift.current === null;
    lastGift.current = top.id;
    const mine = top.to_user ? top.to_user === user?.user_id : stream.data?.host.user_id === user?.user_id;
    if (!first && mine && onAir) visionBurst();
  }, [live.data?.gifts, onAir]); // eslint-disable-line react-hooks/exhaustive-deps
  const [giftTo, setGiftTo] = useState<GridPerson | null>(null); // split screen: gift one person on screen
  const [manage, setManage] = useState<NonNullable<LiveState["guests"]>[number] | null>(null);
  const mode = resolveMode(ui.pref, !!lv?.battle, (lv?.guests ?? []).length);
  const [railOpen, setRailOpen] = useState(false); // collapsible streamer toolbar
  const [fullView, setFullViewState] = useState(false); // full screen: everything hidden except chat (each person's own choice, remembered on this device)
  useEffect(() => { if (!user?.user_id) return; AsyncStorage.getItem(`vibe.live.full.${user.user_id}`).then((v) => { if (v === "1") setFullViewState(true); }).catch(() => {}); }, [user?.user_id]);
  const setFullView = (on: boolean) => { setFullViewState(on); if (user?.user_id) AsyncStorage.setItem(`vibe.live.full.${user.user_id}`, on ? "1" : "0").catch(() => {}); };
  const [sheet, setSheet] = useState<string | null>(null);
  const [headerH, setHeaderH] = useState(insets.top + 100);
  const [battleH, setBattleH] = useState(0);
  const [modeFlash, setModeFlash] = useState(0);
  // Switching modes only changes overlays: the LiveKit room and camera stay connected.
  const beforeClean = useRef<LiveMode | null>(null);
  const pickMode = useCallback((m: LiveMode | null) => {
    if (m === "clean" && ui.pref !== "clean") beforeClean.current = ui.pref; // so leaving Clean view returns to the same mode
    setLiveUI({ pref: m, chatCollapsed: null }); setModeFlash(Date.now());
  }, [ui.pref]);
  useEffect(() => { if (!modeFlash) return; const t = setTimeout(() => setModeFlash(0), 1300); return () => clearTimeout(t); }, [modeFlash]);
  useEffect(() => () => resetLiveUI(), []);
  const [mixerOpen, setMixerOpen] = useState(false);
  const myGuest = (lv?.guests ?? []).find((g) => g.user_id === user?.user_id);
  const [pollOpen, setPollOpen] = useState(false);
  const catchUp = () => { setViewerMedia("connecting"); setViewerHealth(null); setViewerTry((n) => n + 1); };
  const lkHost = !!(isHost && isLive && (st as any)?.media_ready && hostMedia !== "unavailable");
  // First live: tutorial then 3-2-1. Every live after that starts right away.
  const [started, setStarted] = useState(false);
  const ready = started || !!user?.live_tutorial_done;
  const broadcasting = isHost && isLive && cam?.granted && ready;
  const [gameOpen, setGameOpen] = useState(false);
  const [scOpen, setScOpen] = useState(false);
  const [expandedScreen, setExpandedScreen] = useState(false);
  const [battleOpen, setBattleOpen] = useState(false);
  const [battleTarget, setBattleTarget] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  // VlBΞ ScreenCast state (synced every live poll; permissions and layouts are enforced by the backend).
  const sc = (lv as (LiveState & { screencast?: ScreenCastState | null }) | undefined)?.screencast ?? null;
  const mySc = (sc?.shares ?? []).find((s) => s.user_id === user?.user_id && s.active);
  const scActiveShares = (sc?.shares ?? []).filter((s) => s.active);
  const scActive = scActiveShares.length > 0;
  const myScActive = !!mySc;
  const scRole: "host" | "guest" | "viewer" | "security" = isHost ? "host" : myGuest ? "guest" : lv?.my_role === "security" ? "security" : "viewer";
  const scLayout = expandedScreen && !myScActive ? "full" : (sc?.layout ?? sc?.settings?.layout ?? "smart");
  const scAudio = mySc?.audio ?? sc?.settings?.audio ?? true;
  const scKeepCamera = mySc?.keep_camera ?? sc?.settings?.keep_camera ?? true;
  useEffect(() => { if (myScActive) setSharing(true); else if (!scOpen && lv?.screencast) setSharing(false); }, [myScActive, scOpen, lv?.screencast]);
  useEffect(() => { if (!scActive) setExpandedScreen(false); }, [scActive]);
  const quickStopScreenCast = async () => {
    try { await api(`/streams/${id}/screencast/stop`, { method: "POST", body: {} }); setSharing(false); setExpandedScreen(false); toast("ScreenCast stopped"); live.refetch(); }
    catch (e: any) { toast(e.message); }
  };
  // Battle chat target: our own live unless a merged battle chat lets us send to the other side.
  useEffect(() => {
    if (!lv?.battle_chat || lv.battle_chat.sides.length < 2) setBattleTarget(null);
  }, [lv?.battle_chat]);
  const toggleMute = async () => {
    try { await api(`/streams/${id}/mute-self`, { method: "POST", body: { muted: !lv?.host_muted } }); live.refetch(); toast(lv?.host_muted ? "You're unmuted" : "You're muted"); } catch (e: any) { toast(e.message); }
  };
  const hostProfile = useQuery({ queryKey: ["user", st?.host.user_id], queryFn: () => api<any>(`/users/${st!.host.user_id}`), enabled: !!st && !isHost && !!lv?.subs_only_chat });

  // Host option: read new chat messages aloud (ElevenLabs voice)
  const [readAloud, setReadAloud] = useState(false);
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    const chat = lv?.chat ?? [];
    if (!readAloud) { heard.current = null; return; }
    if (!heard.current) { heard.current = new Set(chat.map((c) => c.id)); return; } // only messages after turning it on
    for (const c of chat) {
      if (heard.current.has(c.id)) continue;
      heard.current.add(c.id);
      if (c.name !== user?.username) enqueueSpeak(`${c.name} says ${c.text}`);
    }
  }, [lv?.chat, readAloud, user?.username]);
  useEffect(() => () => stopSpeaking(), []);

  // Sound board taps from the streamer + the streamer's custom gift sounds
  const [boardOpen, setBoardOpen] = useState(false);
  useSoundSetup(); // load the sound board pads with the live, so they're ready when the board opens
  const heardSfx = useRef<Set<string> | null>(null);
  const padSounds = useRef<Record<number, SoundRef>>({});
  // Gold "Security has entered" banner when a security member joins
  const [shoutout, setShoutout] = useState<string | null>(null);
  const seenJoins = useRef<Set<string> | null>(null);
  useEffect(() => {
    const joins = (lv?.chat ?? []).filter((c) => c.kind === "join" && c.sec);
    if (!seenJoins.current) { seenJoins.current = new Set(joins.map((j) => j.id)); return; }
    const fresh = joins.filter((j) => !seenJoins.current!.has(j.id));
    if (!fresh.length) return;
    fresh.forEach((j) => seenJoins.current!.add(j.id));
    setShoutout(fresh[fresh.length - 1].name);
    const t = setTimeout(() => setShoutout(null), 4000);
    return () => clearTimeout(t);
  }, [lv?.chat]);
  // Confetti when a subscriber reaches silver or gold (shown once per celebration, also right after joining)
  const [party, setParty] = useState<{ id: string; name: string; avatar?: string | null; tier: "silver" | "gold" } | null>(null);
  const seenTiers = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ups = (lv?.chat ?? []).filter((c) => c.kind === "tier_up");
    if (!seenTiers.current) seenTiers.current = new Set(ups.filter((u) => Date.now() - new Date(u.created_at).getTime() > 20000).map((u) => u.id));
    const fresh = ups.filter((u) => !seenTiers.current!.has(u.id));
    if (!fresh.length) return;
    fresh.forEach((u) => seenTiers.current!.add(u.id));
    const u = fresh[fresh.length - 1] as any;
    setParty({ id: u.id, name: u.name, avatar: u.fav, tier: u.tier === "gold" ? "gold" : "silver" });
  }, [lv?.chat]);
  useEffect(() => {
    if (!party) return;
    const t = setTimeout(() => setParty(null), 3500);
    return () => clearTimeout(t);
  }, [party]);
  const { colors } = useTheme();
  const [viewersOpen, setViewersOpen] = useState(false);
  // Live scheme match: borrow the streamer's shared colors while watching; always switch back on leaving
  const hostScheme = useQuery({ queryKey: ["user", st?.host.user_id, "scheme"], queryFn: () => api<any>(`/users/${st!.host.user_id}`), enabled: !!st && !isHost, staleTime: 60000 });
  const [matching, setMatching] = useState(false);
  useEffect(() => () => setTempPalette(null), []);
  const [followersOpen, setFollowersOpen] = useState(false);
  useEffect(() => {
    const evs = lv?.sounds;
    if (!evs) return;
    if (!heardSfx.current) { heardSfx.current = new Set(evs.map((e) => e.id)); return; } // don't replay old taps on join
    for (const e of evs) {
      if (heardSfx.current.has(e.id)) continue;
      heardSfx.current.add(e.id);
      if (e.stop) { const cur = padSounds.current[e.pad]; if (cur) stopSound(cur); continue; }
      if (e.sound) { padSounds.current[e.pad] = e.sound; playSound(e.sound, PAD_MAX_MS); }
    }
  }, [lv?.sounds]);
  const giftSoundsKey = JSON.stringify(lv?.gift_sounds ?? {});
  useEffect(() => { setGiftSoundOverrides(lv?.gift_sounds); }, [giftSoundsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { stopSounds(); setGiftSoundOverrides({}); }, []);

  // Host (no real-time video server): send small camera snapshots back-to-back (2-3 a second)
  // instead of on a fixed 1s timer, so viewers see the streamer with much less delay.
  useEffect(() => {
    if (!broadcasting || !camReady || lkHost) return;
    let alive = true;
    (async () => {
      while (alive) {
        const t0 = Date.now();
        try {
          if (camRef.current) {
            const pic = await camRef.current.takePictureAsync({ quality: 0.3, shutterSound: false, skipProcessing: true });
            let uri = pic.uri;
            try {
              uri = (await manipulateAsync(pic.uri, [{ resize: { width: 432 } }], { compress: 0.45, format: SaveFormat.JPEG })).uri;
            } catch {}
            if (!alive) break;
            await uploadForm(`${BASE}/api/streams/${id}/frame`, { headers: authHeader(), files: { file: { uri, name: "frame.jpg", mimeType: "image/jpeg" } } });
          }
        } catch {}
        await new Promise((r) => setTimeout(r, Math.max(150, 350 - (Date.now() - t0))));
      }
    })();
    return () => { alive = false; };
  }, [broadcasting, camReady, id, lkHost]);

  // Viewers: a tiny fast poll picks up each new frame as soon as it lands (the main live poll is slower).
  const fastSeq = useQuery({
    queryKey: ["frame-seq", id], queryFn: () => api<{ seq: number }>(`/streams/${id}/frame-seq`),
    enabled: !isHost && !!stream.data?.is_live && !(stream.data as any)?.media_ready, refetchInterval: 400, retry: false,
  });
  const frameSeq = Math.max(lv?.frame_seq ?? 0, fastSeq.data?.seq ?? 0);
  const currentFrame = frameSeq > 0 ? frameUrl(id, frameSeq) : null;
  useEffect(() => {
    if (!currentFrame) return;
    const t = setTimeout(() => setPrevFrame(currentFrame), 450);
    return () => clearTimeout(t);
  }, [currentFrame]);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    // Merged battle chat: eligible viewers can send to either host's community.
    const target = battleTarget && (lv?.battle_chat?.sides ?? []).some((sd) => sd.stream_id === battleTarget) ? battleTarget : id;
    try {
      await api(`/streams/${target}/chat`, { method: "POST", body: { text: t } });
      live.refetch();
    } catch (e: any) {
      setText(t);
      toast(e.message);
    }
  };

  const [chatTr, setChatTr] = useState<Record<string, string>>({});
  const giftMap = useMemo(() => Object.fromEntries((catalog.data?.gifts ?? []).map((x) => [x.id, x])), [catalog.data]);
  const onChatUser = useCallback((m: { user_id?: string; name: string; id: string; sec?: boolean }) => setChatUser({ user_id: m.user_id!, name: m.name, msg_id: m.id, sec: m.sec }), []);
  // Battle chat: keep the message's own stream id so each host's moderation limits and RΞF role apply to that side.
  const onBattleChatUser = useCallback((m: { user_id?: string; name: string; id: string; sec?: boolean }, msgSid: string) => setChatUser({ user_id: m.user_id!, name: m.name, msg_id: m.id, sid: msgSid, sec: m.sec }), []);
  const onChatLong = useCallback((m: { id: string; text: string }) => translateChat(m.id, m.text), [chatTr]); // eslint-disable-line react-hooks/exhaustive-deps
  const translateChat = async (cid: string, text: string) => {
    if (!text) return;
    if (chatTr[cid]) return setChatTr(({ [cid]: _x, ...rest }) => rest);
    try { const t = await translateText(text); setChatTr((m) => ({ ...m, [cid]: t })); } catch (e: any) { toast(e.message); }
  };
  const thankGifter = async (name: string, giftName: string) => {
    try {
      await api(`/streams/${id}/chat`, { method: "POST", body: { text: `💖 Thank you @${name} for the ${giftName}!` } });
      live.refetch();
      toast(`Thanked ${name} in chat`);
    } catch (e: any) {
      toast(e.message);
    }
  };

  const sendGift = async (g: Gift, note: string) => {
    // one id per tap: if the network drops and the request is retried, the server charges and animates it only once
    const eventId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    try {
      const ev = await api<GiftEvent & { balance: number }>(`/streams/${id}/gift`, { method: "POST", body: { gift_id: g.id, note: note || null, event_id: eventId, to_user: giftTo && !giftTo.host ? giftTo.user_id : null } });
      qc.setQueryData(["wallet"], (w: any) => ({ ...(w ?? {}), coins: ev.balance }));
      setExtra((x) => [...x, ev].slice(-10));
      setGiftOpen(false);
      setQuick({ g, n: ev.combo });
      clearTimeout(quickTimer.current);
      quickTimer.current = setTimeout(() => setQuick(null), 8000);
      return true;
    } catch (e: any) {
      toast(e.message);
      if (e.message === "Not enough coins") { setGiftOpen(false); router.push("/wallet"); }
      return false;
    }
  };

  const [wpBusy, setWpBusy] = useState(false);
  // Viewer clips have no timer: tap to start, tap again to stop, then pick what to post.
  const [clipping, setClipping] = useState(false);
  const [clipJob, setClipJob] = useState<string | null>(null);
  const [editJob, setEditJob] = useState<string | null>(null);
  // Live ended while clipping: open the editor so the clip isn't lost.
  useEffect(() => {
    if (clipping && isLive === false) { setClipping(false); setEditJob(clipJob); }
  }, [isLive]); // eslint-disable-line react-hooks/exhaustive-deps
  const clip = async () => {
    if (clipping) {
      setClipping(false);
      try {
        const r = await api<{ job_id?: string }>(`/streams/${id}/clip/stop`, { method: "POST" });
        setEditJob(r.job_id ?? clipJob);
      } catch (e: any) { toast(e.message); }
      return;
    }
    try {
      const r = await api<{ job_id: string }>(`/streams/${id}/clip`, { method: "POST" });
      setClipJob(r.job_id);
      setClipping(true);
      toast("Recording your clip. Tap the clip button again to stop.");
    } catch (e: any) { toast(e.message); }
  };
  const setWallpaper = async (path: string | null) => {
    setWpBusy(true);
    try { await api(`/streams/${id}/wallpaper`, { method: "PUT", body: { path } }); live.refetch(); toast(path ? "Wallpaper on" : "Wallpaper off"); } catch (e: any) { toast(e.message); }
    setWpBusy(false);
  };
  const pickWallpaper = async () => {
    if (wpBusy) return;
    const r = await pickImage([9, 16]);
    if (r.blocked) return toast("Photo access is off. Enable it in Settings.");
    if (!r.asset) return;
    setWpBusy(true);
    try { await setWallpaper(await uploadImage(r.asset)); } catch (e: any) { toast(e.message); setWpBusy(false); }
  };

  const pickFilter = async (fid: string, locked: boolean, need: number) => {
    if (locked) return toast(`Reach streamer level ${need} to unlock this filter`);
    setFilter(fid);
    try {
      await api(`/streams/${id}/filter`, { method: "POST", body: { filter_id: fid } });
    } catch (e: any) {
      setFilter(null);
      toast(e.message);
    }
  };

  const toggleSetting = async (key: "gift_sound" | "gift_anim" | "subs_only_chat") => {
    const next = key === "subs_only_chat" ? !lv?.subs_only_chat : lv?.[key] === false;
    try {
      await api(`/streams/${id}/settings`, { method: "POST", body: { [key]: next } });
      toast(key === "subs_only_chat" ? (next ? "Chat is now subscribers only" : "Chat is open to everyone")
        : key === "gift_sound" ? (next ? "Gift sounds on" : "Gift sounds muted for this live") : (next ? "Gift animations on" : "Gift animations off for this live"));
      live.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };

  const resume = async () => {
    try {
      await api(`/streams/${id}/resume`, { method: "POST" });
      live.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };

  // Safe session termination: release local resources and go home first; the server end call is
  // fired in the background and queued for retry if the network is down, so exiting never blocks.
  const end = () => {
    if (ending) return;
    setEnding(true);
    setSheet(null);
    tap();
    if (getLive().hosting === id) setLive({ hosting: null });
    if (getLive().watching?.id === id) setLive({ watching: null });
    if (getLive().onScreen === id) setLive({ onScreen: null });
    resetLiveCamera();
    qc.invalidateQueries({ queryKey: ["streams"] });
    qc.invalidateQueries({ queryKey: ["stream", id] });
    qc.invalidateQueries({ queryKey: ["live", id] });
    router.replace("/" as any); // unmounts camera, microphone and LiveKit room right away
    void endStreamOfflineSafe(id);
  };

  const saveTitle = async (t: string) => {
    if (titleSaving) return;
    setTitleSaving(true);
    try {
      await api(`/streams/${id}/title`, { method: "PATCH", body: { title: t } });
      setTitleOpen(false);
      toast("Title updated");
      live.refetch();
      qc.invalidateQueries({ queryKey: ["stream", id] });
      qc.invalidateQueries({ queryKey: ["streams"] });
    } catch (e: any) {
      toast(e.message);
    }
    setTitleSaving(false);
  };

  useEffect(() => { if (!lv?.paused) setKeepPaused(false); }, [lv?.paused]);

  // Viewer video reconnect: after a failed/dropped connection, retry every 20s (and right away once the server says video is healthy again).
  const mediaTrouble = !!(stream.data as any)?.media_trouble;
  useEffect(() => {
    if (viewerMedia !== "unavailable") return;
    const t = setTimeout(() => { setViewerMedia("connecting"); setViewerTry((n) => n + 1); }, mediaTrouble ? 20000 : 5000);
    return () => clearTimeout(t);
  }, [viewerMedia, mediaTrouble]);

  const zoomBase = useRef(1); // pinch zoom start level (hook must stay above the early return)
  if (stream.isLoading) return <View style={s.root}><Loading /></View>;

  const events = [...(lv?.gifts ?? []), ...extra.filter((e) => !(lv?.gifts ?? []).some((g) => g.id === e.id))];
  const guests = lv?.guests ?? [];
  const F = FLAGS[mode];
  const full = fullView && mode !== "clean" && isLive !== false;
  const showRail = isHost && !!isLive && F.rail !== "none" && !full;
  const railEssential = F.rail === "essential" || ui.giftFocus;
  const leftW = width - spacing.md * 2 - (showRail ? 64 : 0);
  const chatCollapsed = ui.chatCollapsed ?? F.chat === "collapsed";
  const canMod = lv?.my_role === "host" || lv?.my_role === "security";
  const battleShown = isLive && mode !== "clean" && !full && !!lv?.battle;
  const battleLive = !!lv?.battle && lv.battle.status === "live";
  // Keep the battle chat mounted through the ended result window so the victory/completion cards show.
  const battleChatOn = battleShown && !!lv?.battle_chat && lv.battle?.status !== "pending";
  // Live split screen: with real-time video and at least one guest, everyone on screen shares an edge-to-edge grid.
  const gridLayout = lv?.grid?.layout ?? "auto";
  const gridOn = !!isLive && tiles.connected && guests.length > 0 && gridLayout !== "classic" && !lv?.battle;
  // Tile mode (battle live or split screen): no full-screen background camera; every camera lives in its own box.
  const tileMode = gridOn || (battleShown && battleLive);
  const hostPerson: GridPerson | null = st ? { user_id: st.host.user_id, name: st.host.name, username: st.host.username || st.host.name, avatar: st.host.avatar, muted: !!lv?.host_muted, host: true } : null;
  const setGrid = (layout: string, spotlight?: string | null, done?: string) => {
    api(`/streams/${id}/grid`, { method: "POST", body: { layout, order: lv?.grid?.order ?? [], spotlight: spotlight ?? null } }).then(() => { if (done) toast(done); live.refetch(); }).catch((e) => toast(e.message));
  };
  const tapTile = (p: GridPerson) => {
    const g = guests.find((x) => x.user_id === p.user_id);
    if (p.user_id === user?.user_id) { if (g && !camLens.live) setManage(g); return; } // with a live camera, a tap on your box focuses (long-press manages)
    if (isHost) { if (g) setManage(g); return; }
    if (user?.is_minor) return;
    setGiftTo(p); setGiftOpen(true);
  };
  const longTile = (p: GridPerson) => {
    const g = guests.find((x) => x.user_id === p.user_id);
    if (g && (canMod || g.user_id === user?.user_id)) setManage(g);
    else setChatUser({ user_id: p.user_id, name: p.username });
  };
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  // In a merged battle chat, a host or RΞF only gets moderation controls on their own side's stream.
  const chatUserSid = chatUser?.sid ?? id;
  const chatUserSide = chatUser?.sid && lv?.battle_chat ? lv.battle_chat.sides.find((sd) => sd.stream_id === chatUser.sid) : null;
  // Platform admins moderate every live, matching the backend's admin role; they get moderator controls, not host-only powers.
  // An admin who hosts the selected side keeps host powers on that side.
  const chatUserIsMyHostSide = chatUser?.sid && chatUser.sid !== id
    ? chatUserSide?.host?.user_id === user?.user_id
    : st?.host.user_id === user?.user_id;
  const chatUserRole: "host" | "security" | "viewer" | "admin" | undefined = user?.role === "admin"
    ? (chatUserIsMyHostSide ? "host" : "admin")
    : chatUser?.sid && chatUser.sid !== id
      ? chatUserSide
        ? chatUserSide.host?.user_id === user?.user_id ? "host" : (chatUserSide.rifs ?? []).some((r) => r.user_id === user?.user_id) ? "security" : "viewer"
        : "viewer"
      : undefined;
  const sideHasUser = (sd: NonNullable<LiveState["battle_chat"]>["sides"][number] | undefined, uid?: string) =>
    !!sd && !!uid && (sd.host?.user_id === uid || (sd.team ?? []).some((x) => x.user_id === uid) || (sd.rifs ?? []).some((x) => x.user_id === uid));
  const chatUserIsSecurity = !!chatUser && (!!chatUser.sec || (chatUserSide?.rifs ?? []).some((r) => r.user_id === chatUser.user_id));
  const chatUserIsOpposing = !!chatUser && !!lv?.battle_chat && lv.battle_chat.sides.some((sd) => sd.stream_id !== chatUserSid && sideHasUser(sd, chatUser.user_id));
  const shareLive = () => shareLink(`${st?.host.name} is live on VlBΞ: ${st?.title ?? ""}`, `${BASE}/api/s/${id}`);
  const openSheet = (k: string) => { tap(); if (k === "vision") { setVisionOpen(true); return; } setSheet(k); };
  const run = (f: () => void) => () => { setSheet(null); f(); };

  const groups: RailGroup[] = [
    { id: "vision", label: "VlBΞ Vision", icon: "aperture-outline", on: visionOn },
    { id: "camera", label: "Camera", icon: "videocam-outline", on: sharing },
    { id: "audio", label: "Audio", icon: "musical-note-outline", on: readAloud },
    { id: "guests", label: "Guests", icon: "people-outline" },
    { id: "battles", label: "Battles", icon: "flash-outline", on: !!lv?.battle },
    { id: "beauty", label: "Beauty Studio", icon: "color-wand-outline", on: activeFilter !== "none" },
    { id: "effects", label: "Effects Studio", icon: "sparkles-outline", on: !!lv?.wallpaper },
    { id: "fun", label: "Entertainment", icon: "game-controller-outline", on: boardOpen },
    { id: "more", label: "More", icon: "ellipsis-horizontal" },
  ];
  const hostItems: Record<string, ToolItem[]> = {
    camera: [
      { testID: "tool-flip-camera", label: facing === "front" ? "Switch to back camera" : "Switch to front camera", icon: "camera-reverse-outline", onPress: run(toggleFacing), hidden: !cam?.granted },
      { testID: "tool-camera-picker", label: "Choose camera", icon: "videocam-outline", hint: "Webcams and capture cards", onPress: run(() => setCamPickOpen(true)), hidden: Platform.OS !== "web" || !cam?.granted || !camLens.live },
      { testID: "tool-torch", label: camLens.torch ? "Light on" : "Phone light", icon: camLens.torch ? "flashlight" : "flashlight-outline", on: camLens.torch, hint: camLens.torchOk ? "Back camera" : "Back camera only", onPress: () => setTorch(!camLens.torch), hidden: !cam?.granted },
      { testID: "tool-zoom-reset", label: camLens.zoom > 1.01 ? `Zoom ${camLens.zoom.toFixed(1)}× (reset)` : "Pinch the video to zoom", icon: "search-outline", hint: "Tap to focus", onPress: () => setZoom(1), hidden: !cam?.granted },
      { testID: "tool-mirror-preview", label: camLens.mirrorPreview ? "Mirror my preview: on" : "Mirror my preview: off", icon: "swap-horizontal-outline", on: camLens.mirrorPreview, hint: "Viewers see unmirrored", onPress: () => setMirrorPreview(!camLens.mirrorPreview) },
      { testID: "tool-screen-share", label: myScActive ? "ScreenCast controls" : "ScreenCast", icon: "tv-outline", on: myScActive, onPress: run(() => setScOpen(true)) },
      { testID: "clean-view-button", label: "Clean view", icon: "eye-off-outline", onPress: run(() => pickMode("clean")) },
    ],
    audio: [
      { testID: "tool-mute", label: lv?.host_muted ? "Unmute mic" : "Mute mic", icon: lv?.host_muted ? "mic-off" : "mic", on: !!lv?.host_muted, onPress: run(toggleMute) },
      { testID: "host-mixer-button", label: "Sound mixer", icon: "options-outline", onPress: run(() => setMixerOpen(true)) },
      { testID: "host-gift-sound-toggle", label: lv?.gift_sound === false ? "Gift sounds off" : "Gift sounds on", icon: lv?.gift_sound === false ? "volume-mute" : "volume-high", on: lv?.gift_sound !== false, onPress: () => toggleSetting("gift_sound") },
      { testID: "host-read-chat-toggle", label: "Read chat aloud", icon: "chatbubble-ellipses-outline", on: readAloud, onPress: () => { if (readAloud) stopSpeaking(); setReadAloud(!readAloud); toast(readAloud ? "Stopped reading chat aloud" : "Reading new chat messages aloud"); } },
    ],
    guests: [
      { testID: "host-followers-button", label: "Invite followers", icon: "person-add-outline", onPress: run(() => setFollowersOpen(true)) },
      { testID: "tool-viewers", label: "Viewers & guests", icon: "people-outline", hint: `${guests.length}/8 in boxes`, onPress: run(() => setViewersOpen(true)) },
      ...([["auto", "Split screen grid", "grid-outline"], ["split_v", "Side by side (2 people)", "pause-outline"], ["split_h", "Top and bottom (2 people)", "reorder-two-outline"],
        ["spotlight", "Spotlight one person", "expand-outline"], ["classic", "Floating guest boxes", "albums-outline"]] as const).map(([k, label, icon]) => (
        { testID: `grid-layout-${k}`, label, icon, on: gridLayout === k, hint: k === "spotlight" ? "Or double-tap anyone on screen" : undefined,
          onPress: run(() => setGrid(k, k === "spotlight" ? lv?.grid?.spotlight ?? guests[0]?.user_id : null, `Layout: ${label}`)) })),
    ],
    battles: [
      { testID: "host-battle-button", label: lv?.battle ? "In a battle" : "Start a battle", icon: "flash-outline", on: !!lv?.battle, onPress: run(() => (lv?.battle ? toast("You're already in a battle") : setBattleOpen(true))) },
    ],
    effects: [
      { testID: "host-gift-anim-toggle", label: lv?.gift_anim === false ? "Gift effects off" : "Gift effects on", icon: "sparkles", on: lv?.gift_anim !== false, onPress: () => toggleSetting("gift_anim") },
      { testID: "host-wallpaper-pick", label: wpBusy ? "Checking photo…" : lv?.wallpaper ? "Change green screen" : "Green screen", icon: "image-outline", on: !!lv?.wallpaper, onPress: pickWallpaper },
      { testID: "host-wallpaper-remove", label: "Remove green screen", icon: "trash-outline", onPress: () => setWallpaper(null), hidden: !lv?.wallpaper },
    ],
    fun: [
      { testID: "host-poll-button", label: "Start a poll", icon: "stats-chart", onPress: run(() => setPollOpen(true)) },
      { testID: "host-game-stream-button", label: "Games", icon: "game-controller-outline", on: sharing, onPress: run(() => setGameOpen(true)) },
      { testID: "host-soundboard-button", label: boardOpen ? "Hide sound board" : "Sound board", icon: "musical-notes-outline", on: boardOpen, onPress: run(() => setBoardOpen(!boardOpen)) },
    ],
    more: [
      { testID: "host-gifter-board", label: "Gifter board", icon: "trophy-outline", onPress: run(() => setSheet("leaders")) },
      { testID: "host-subs-only-toggle", label: "Subscribers-only chat", icon: lv?.subs_only_chat ? "star" : "star-outline", on: !!lv?.subs_only_chat, onPress: () => toggleSetting("subs_only_chat") },
      { testID: "host-edit-title", label: "Edit title", icon: "create-outline", onPress: run(() => setTitleOpen(true)) },
      { testID: "host-screencast-button", label: myScActive || scActive ? "ScreenCast controls" : "ScreenCast", icon: "tv-outline", on: myScActive, onPress: run(() => setScOpen(true)) },
      { testID: "stream-share-live", label: "Share live", icon: "share-outline", onPress: run(shareLive) },
    ],
  };
  const viewerItems: ToolItem[] = [
    { testID: "viewer-gifter-board", label: "Gifter board", icon: "trophy-outline", onPress: run(() => setSheet("leaders")) },
    { testID: "viewer-screencast-button", label: myGuest ? (myScActive ? "ScreenCast controls" : "ScreenCast") : "ScreenCast", icon: "tv-outline", on: myScActive, onPress: run(() => setScOpen(true)), hidden: !isLive },
    { testID: "viewer-full-screen", label: "Full screen", icon: "expand-outline", onPress: run(() => setFullView(true)), hidden: !isLive },
    { testID: clipping ? "clip-stop-button" : "clip-live-button", label: clipping ? "Stop clip" : "Clip this live", icon: clipping ? "radio-button-on" : "film-outline", on: clipping, onPress: run(clip), hidden: !isLive },
    { testID: "open-scheme-gift", label: "Gift a color scheme", icon: "brush-outline", onPress: run(() => setSchemeGiftOpen(true)), hidden: !isLive },
    { testID: "viewer-mixer-button", label: "Sound mixer", icon: "options-outline", onPress: run(() => setMixerOpen(true)) },
    { testID: "stream-scheme-match", label: matching ? "Stop color match" : "Match streamer colors", icon: "color-palette-outline", on: matching, hidden: !hostScheme.data?.shared_scheme,
      onPress: () => { const on = !matching; setMatching(on); setTempPalette(on ? accentsFrom(hostScheme.data.shared_scheme.colors) : null); } },
    { testID: "tool-viewers", label: "Viewers & moderation", icon: "shield-checkmark-outline", onPress: run(() => setViewersOpen(true)), hidden: !canMod },
    { testID: "guest-leave-quick", label: "Leave guest box", icon: "exit-outline", onPress: run(() => { api(`/streams/${id}/guests/leave`, { method: "POST", body: {} }).then(() => live.refetch()).catch((e) => toast(e.message)); }), hidden: !myGuest },
    { testID: "stream-share-live", label: "Share live", icon: "share-outline", onPress: run(shareLive) },
    { testID: "stream-report-live", label: "Report live", icon: "flag-outline", onPress: run(() => setReport({ kind: "stream", id, label: "this live" })) },
  ];
  const sheetTitle: Record<string, string> = { camera: "Camera", audio: "Audio", guests: "Guests", battles: "Battles", beauty: "Beauty Studio", effects: "Effects Studio", fun: "Entertainment", more: "More" };
  const modePicker = (
    <View style={{ gap: spacing.sm }}>
      <Text style={g.label}>Interface mode · swipe left or right on the video to switch</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {[{ id: null, label: "Auto", icon: "sparkles-outline" }, ...MODES].map((m) => {
          const on = ui.pref === m.id;
          return (
            <Pressable key={m.id ?? "auto"} testID={`mode-${m.id ?? "auto"}`} accessibilityState={{ selected: on }} onPress={() => { setSheet(null); pickMode(m.id as LiveMode | null); }}
              style={[s.modeChip, on && s.modeChipOn]}>
              <Icon name={m.icon as any} size={14} color={on ? colors.onGold : colors.onSurface} />
              <Text style={[s.modeText, on && { color: colors.onGold }]}>{m.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={g.muted}>{ui.pref ? MODES.find((m) => m.id === ui.pref)?.hint : "Auto picks Battle Mode in a battle and Guest Mode when guests join."}</Text>
    </View>
  );
  const swipe = Gesture.Pan().activeOffsetX([-28, 28]).failOffsetY([-18, 18]).runOnJS(true)
    .onEnd((e) => { if (Math.abs(e.translationX) > 60) pickMode(cycleMode(mode, e.translationX < 0 ? 1 : -1)); });
  // Streamer camera: pinch to zoom, tap to focus + set brightness on that spot (full-screen camera only; tiles keep their own taps)
  // Hosts on their full-screen camera, and guests (and a host in a split-screen tile) inside their own box
  const myRect = user?.user_id ? tiles.rects[user.user_id] : undefined;
  const hostRect = st?.host.user_id ? tiles.rects[st.host.user_id] : undefined; // the stream host's box (viewer or host fallback camera)
  const guestCam = !!myGuest && !myGuest.audio_only && camLens.live;
  const camTouch = (!!broadcasting && !sharing) || guestCam;
  const pinch = Gesture.Pinch().enabled(camTouch).runOnJS(true)
    .onBegin(() => { zoomBase.current = getLiveCamera().zoom; })
    .onUpdate((e) => setZoom(zoomBase.current * e.scale));
  const focusTap = Gesture.Tap().enabled(camTouch && (!!myRect || !gridOn)).maxDuration(250).maxDistance(10).runOnJS(true)
    .onEnd((e, ok) => {
      if (!ok) return;
      const r = myRect;
      if (r) { // my own box: focus on the spot inside it
        if (e.absoluteX < r.x || e.absoluteX > r.x + r.w || e.absoluteY < r.y || e.absoluteY > r.y + r.h) return;
        focusAt((e.absoluteX - r.x) / r.w, (e.absoluteY - r.y) / r.h, e.absoluteX, e.absoluteY);
      } else focusAt(e.x / width, e.y / winH, e.x, e.y);
    });
  const camGestures = Gesture.Simultaneous(swipe, pinch, focusTap);
  const pauseReason = lv?.paused_reason ?? "";
  const pausedIsNudity = pauseReason === "nudity_warning";
  const pausedIsMinor = pauseReason === "minor_detected";
  const pausedIsAway = pauseReason === "background" || pauseReason === "away";

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      {!!lv?.wallpaper && <Image testID="stream-wallpaper" source={imgSrc(lv.wallpaper)} style={StyleSheet.absoluteFill} contentFit="cover" />}
      {/* Battle / split screen: premium black and holographic gold backdrop instead of a full-screen camera feed */}
      {tileMode && (
        <LinearGradient testID="tile-background" pointerEvents="none" colors={["#050505", "#1B1508", "#0A0A0A", "#1F1709", "#050505"]}
          locations={[0, 0.25, 0.5, 0.75, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      )}
      {tileMode && <View testID="tile-glass-sheen" pointerEvents="none" style={[StyleSheet.absoluteFill, s.glassSheen]} />}
      {/* Green screen: with a wallpaper on, the server cuts the streamer out of each frame and places them over it */}
      <View style={StyleSheet.absoluteFill}>
      {broadcasting && lkHost ? (
        <LiveRoom roomType="stream" id={id} video noMain={tileMode} cameraOff={!!lv?.paused} muted={!!lv?.host_muted} screenShare={sharing} hostId={user?.user_id}
          screenShareAudio={scAudio} screenLayout={scLayout} screenSpotlight={sc?.spotlight ?? null} keepCamera={scKeepCamera} style={s.video} onStatus={setHostMedia} onStats={setHealth} />
      ) : broadcasting ? (
        // In a battle or split screen the fallback camera moves into the host's box instead of covering the screen.
        <View testID="host-camera-view" style={!tileMode ? s.video : hostRect ? [s.tileCamera, { left: hostRect.x, top: hostRect.y, width: hostRect.w, height: hostRect.h, borderRadius: hostRect.r ?? 12 }] : [s.video, { opacity: 0 }]}>
          {/* the camera preview mirrors the front lens by itself; undo that when Mirror my preview is off */}
          <View style={{ flex: 1, transform: [{ scaleX: facing === "front" && !camLens.mirrorPreview ? -1 : 1 }] }}>
            <CameraView ref={camRef} style={{ flex: 1 }} facing={facing} zoom={previewZoomProp(camLens.zoom)} onCameraReady={() => setCamReady(true)} animateShutter={false} />
          </View>
        </View>
      ) : currentFrame && isLive ? (
        <Image testID="stream-video-frame" source={{ uri: currentFrame }} placeholder={prevFrame ? { uri: prevFrame } : undefined}
          placeholderContentFit="cover" style={!tileMode ? s.video : hostRect ? [s.tileCamera, { left: hostRect.x, top: hostRect.y, width: hostRect.w, height: hostRect.h, borderRadius: hostRect.r ?? 12 }] : [s.video, { opacity: 0 }]}
          contentFit="cover" transition={0} cachePolicy="none" />
      ) : st?.cover && !tileMode ? <Image source={imgSrc(st.cover)} style={s.video} contentFit="cover" /> : <View style={s.video} />}
      {isLive && !isHost && (st as any)?.media_ready && !lv?.paused && (
        // Becoming a guest/speaker reconnects only this person with a publish-enabled token (others aren't interrupted).
        <LiveRoom key={`viewer-${viewerTry}-${myGuest ? (myGuest.audio_only ? "speak" : "guest") : "watch"}`} roomType="stream" id={id} video noMain={tileMode} style={s.video} hostId={st?.host.user_id}
          screenShare={myGuest && (sc?.approved ?? []).includes(user?.user_id ?? "") ? sharing : undefined}
          screenShareAudio={scAudio} screenLayout={scLayout} screenSpotlight={sc?.spotlight ?? null} keepCamera={scKeepCamera}
          onStatus={setViewerMedia} onStats={setViewerHealth} muted={!!myGuest?.muted} cameraOff={!!myGuest?.audio_only} />
      )}
      {broadcasting && !lkHost && !!lv?.wallpaper && currentFrame && (
        // Small "what viewers see" box: the streamer keeps a live, delay-free camera view full-screen.
        <View testID="host-green-screen-preview" style={[s.gsPreview, { top: headerH + spacing.sm, left: spacing.md }]} pointerEvents="none">
          <Image source={{ uri: currentFrame }} placeholder={prevFrame ? { uri: prevFrame } : undefined}
            placeholderContentFit="cover" style={{ flex: 1 }} contentFit="cover" transition={0} cachePolicy="none" />
          <Text style={s.gsLabel}>Viewers see</Text>
        </View>
      )}
      </View>
      {isLive && <FilterOverlay id={activeFilter} />}
      {mode !== "clean" && (
        <>
          <LinearGradient pointerEvents="none" colors={["rgba(10,10,10,0.6)", "transparent"]} style={[s.grad, { top: 0, height: headerH + 40 }]} />
          <LinearGradient pointerEvents="none" colors={["transparent", mode === "cinematic" ? "rgba(10,10,10,0.25)" : "rgba(10,10,10,0.7)"]} style={[s.grad, { bottom: 0, height: "38%" }]} />
        </>
      )}
      {/* Visible ScreenCast indicator: stays on screen throughout the broadcast; viewers can expand locally. */}
      {scActive && mode !== "clean" && (
        <View testID="screencast-indicator" style={[s.scPill, { top: full ? insets.top + 64 : headerH + spacing.xs }]}>
          <ScreenCastIcon size={20} color={colors.onSurface} />
          <Text testID="screencast-indicator-text" numberOfLines={1} style={s.scPillText}>
            ScreenCast{scActiveShares.length > 1 ? ` · ${scActiveShares.length}` : (scActiveShares[0]?.user_id !== st?.host.user_id ? ` · @${scActiveShares[0]?.username || scActiveShares[0]?.name || "guest"}` : "")}{expandedScreen ? " · Expanded" : ""}
          </Text>
          {!myScActive && (
            <Pressable testID="screencast-expand-button" accessibilityRole="button" accessibilityLabel={expandedScreen ? "Exit full-screen ScreenCast" : "Expand ScreenCast to full screen"} onPress={() => setExpandedScreen((v) => !v)} style={s.scPillBtn}>
              <Icon name={expandedScreen ? "contract-outline" : "expand-outline"} size={14} color={colors.onGold} />
              <Text style={s.scPillBtnText}>{expandedScreen ? "Exit" : "Expand"}</Text>
            </Pressable>
          )}
          {myScActive && (
            <Pressable testID="screencast-quick-stop" accessibilityRole="button" accessibilityLabel="Stop ScreenCast" onPress={quickStopScreenCast} style={[s.scPillBtn, { backgroundColor: colors.error }]}>
              <Icon name="stop-circle-outline" size={14} color={colors.onError} />
              <Text style={[s.scPillBtnText, { color: colors.onError }]}>Stop</Text>
            </Pressable>
          )}
        </View>
      )}
      {expandedScreen && scActive && mode !== "clean" && (
        <Pressable testID="screencast-exit-local-full" accessibilityRole="button" accessibilityLabel="Exit expanded ScreenCast" onPress={() => setExpandedScreen(false)} hitSlop={12} style={[s.scExitFull, { bottom: insets.bottom + 86 }]}>
          <Icon name="contract-outline" size={16} color={colors.onSurface} />
          <Text style={s.scExitFullText}>Exit expanded view</Text>
        </Pressable>
      )}
      {/* Swipe left/right anywhere on the video to change the interface mode (media keeps running) */}
      <GestureDetector gesture={camGestures}>
        <View testID="mode-swipe-area" style={StyleSheet.absoluteFill}>
          {gridOn && hostPerson && (
            <LiveGrid lv={lv} host={hostPerson} myId={user?.user_id} isHost={isHost} showLabels={mode !== "clean"}
              top={mode === "clean" || full ? insets.top : headerH} bottom={insets.bottom + 64}
              onTap={tapTile} onLongPress={longTile} onHostSpotlight={(uid) => setGrid(uid ? "spotlight" : "auto", uid)} />
          )}
        </View>
      </GestureDetector>

      {mode === "clean" ? (
        <Pressable testID="exit-clean-view" accessibilityLabel="Show controls" style={StyleSheet.absoluteFill} onPress={() => pickMode(beforeClean.current)} />
      ) : full ? (
        <View testID="full-screen-controls" style={[s.fullCtl, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
          <GlassButton testID="full-screen-exit" icon="contract-outline" label="Exit full screen" caption="Exit full" on onPress={() => setFullView(false)} />
          {isHost && isLive && <GlassButton testID="full-screen-end" icon="power" label="End live" caption="End live" tint={LUX.live} onPress={() => openSheet("end")} style={{ borderColor: "rgba(229,72,77,0.55)" }} />}
        </View>
      ) : (
        <View onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)} pointerEvents="box-none">
          <LiveHeader host={st?.host} title={st?.title} category={st?.category} isLive={!!isLive} viewers={lv?.viewers ?? st?.viewers} giftTotal={lv?.gift_total}
            compact={F.header === "compact"} top={insets.top + spacing.xs} canViewers={canMod} hasLeaders={!!lv?.top_gifters?.length}
            onHost={() => st && router.push(`/user/${st.host.user_id}` as any)} onViewers={() => setViewersOpen(true)} onLeaderboard={() => openSheet("leaders")}
            onMore={() => openSheet(isHost ? "more" : "viewer-more")} onClose={close}
            health={isLive && isHost && hostMedia === "connected" ? <StreamHealth role="host" stats={health} startedAt={(lv as any)?.started_at} viewers={lv?.viewers ?? (st as any)?.viewers} />
              : isLive && !isHost && viewerMedia === "connected" ? <StreamHealth role="viewer" stats={viewerHealth} onCatchUp={catchUp} /> : undefined}
            ended={<View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
              <Text testID="stream-ended" style={s.ended}>Stream ended</Text>
              {isHost && (
                <Pressable testID="stream-save-to-page" style={[s.ended, { backgroundColor: colors.accent4 }]} onPress={async () => {
                  try { await api(`/streams/${id}/save`, { method: "POST", body: {} }); toast("Your live is on your page"); qc.invalidateQueries({ queryKey: ["user-posts"] }); } catch (e: any) { toast(e.message); }
                }}><Text style={{ color: colors.onGold, fontFamily: font, fontWeight: "800" }}>Post to my page</Text></Pressable>
              )}
            </View>} />
        </View>
      )}

      {mode !== "clean" && (
        <View style={[s.middle, battleShown && { paddingTop: battleH + spacing.md }, full && { paddingTop: insets.top + 64 }]} pointerEvents="box-none">
          <View style={s.left} pointerEvents="box-none">
            <View pointerEvents="box-none" style={{ gap: spacing.sm }}>
              {!battleShown && !full && !gridOn && <GuestBoxes sid={id} lv={lv} myId={user?.user_id} camGranted={!!cam?.granted} askCam={reqCam} width={leftW} big={F.bigGuests} />}
              {F.extras && !ui.giftFocus && !full && <GoalBar goal={lv?.goal ?? null} />}
              {F.chat !== "none" && !ui.giftFocus && !full && !!(lv as any)?.poll && <LivePoll sid={id} poll={(lv as any).poll} isHost={isHost} onChange={() => live.refetch()} />}
            </View>
            <View pointerEvents="box-none" style={{ gap: spacing.sm }}>
              {(F.extras || isHost) && !ui.giftFocus && !full && <GuestPanel sid={id} lv={lv} isMinor={user?.is_minor} />}
              {(F.chat !== "none" || full) && (battleChatOn && !full && lv?.battle && lv.battle_chat ? (
                <BattleChat battle={lv.battle} chat={lv.battle_chat} me={user?.user_id} tr={chatTr} topRank={topRank}
                  onUser={onBattleChatUser} onLong={onChatLong} onChange={() => live.refetch()} targetSid={battleTarget} onTarget={setBattleTarget}
                  width={leftW} />
              ) : (
                <LiveChat chat={lv?.chat ?? []} gifts={events} catalog={giftMap} me={user?.user_id} topRank={topRank} tr={chatTr}
                  palette={matching ? [colors.accent1, colors.accent2, colors.accent3, colors.accent4, colors.accent5] : undefined}
                  onUser={onChatUser} onLong={onChatLong} collapsed={full ? false : chatCollapsed} size={ui.chatSize} hidden={full ? false : ui.chatHidden} locked={full} dim={ui.giftFocus}
                  maxWidth={showRail ? leftW : Math.min(leftW, width * 0.8)} />
              ))}
            </View>
          </View>
          {showRail && (
            <HostRail muted={!!lv?.host_muted} onMute={toggleMute} camGranted={!!cam?.granted} onFlip={toggleFacing} onEnableCam={reqCam}
              groups={groups} open={railOpen} onToggle={() => { tap(); setRailOpen(!railOpen); }} onGroup={openSheet} onEnd={() => openSheet("end")}
              essential={railEssential} guestBadge={(lv?.guest_requests ?? []).length} onFull={() => { tap(); setRailOpen(false); setFullView(true); }} />
          )}
        </View>
      )}

      <GiftLayer events={events} gifts={catalog.data?.gifts ?? []} ready={!!lv && !!catalog.data} sound={lv?.gift_sound !== false} animate={lv?.gift_anim !== false} topRank={topRank} onThank={isHost && isLive ? thankGifter : undefined} />
      {party && <TierConfetti key={party.id} name={party.name} avatar={party.avatar} tier={party.tier} />}
      <ChatUserSheet sid={chatUserSid} target={chatUser} lv={lv} hostId={chatUserSide?.host?.user_id ?? st?.host.user_id} myRole={chatUserRole} targetIsSecurity={chatUserIsSecurity} targetIsOpposing={chatUserIsOpposing} onClose={() => setChatUser(null)} onReport={(t) => { setChatUser(null); setReport(t); }} />
      <ReportSheet target={report} onClose={() => setReport(null)} />
      <ClipEditor sid={id} job={editJob} onClose={() => setEditJob(null)} />
      <GameStreamSheet sid={id} visible={gameOpen} onClose={() => setGameOpen(false)} sharing={sharing} mediaReady={lkHost}
        onToggleShare={() => { if (sharing) quickStopScreenCast(); else { setGameOpen(false); setScOpen(true); } }} />
      <ScreenCastSheet sid={id} visible={scOpen} onClose={() => setScOpen(false)} lv={lv ?? null} isHost={isHost} role={scRole} myId={user?.user_id}
        guest={myGuest ?? null}
        onToggleMute={isHost ? toggleMute : myGuest ? () => { api(`/streams/${id}/guests/me/mute`, { method: "POST", body: { muted: !myGuest.muted } }).then(() => live.refetch()).catch((e) => toast(e.message)); } : undefined}
        onRefresh={() => live.refetch()} onOwnShareChange={(on) => setSharing(on)} />
      {isHost && isLive && cam?.granted && !ready && (
        <LiveTutorial showTutorial={!user?.live_tutorial_done} onDone={() => { setStarted(true); api("/me/live-tutorial-done", { method: "POST" }).then(() => refreshUser()).catch(() => {}); }} />
      )}
      {!!shoutout && (
        <View testID="security-shoutout" pointerEvents="none" style={[s.shout, { top: headerH + spacing.sm }]}>
          <GoldRibbon size={20} /><Text style={s.shoutText}>Security has entered · {shoutout}</Text>
        </View>
      )}
      {battleShown && (
        <BattleOverlay battle={lv!.battle!} top={headerH + spacing.xs} isHost={isHost} mediaReady={!!(st as any)?.media_ready} streamHostId={st?.host.user_id} onChange={() => live.refetch()} onHeight={setBattleH} />
      )}
      {isHost && <BattleSheet sid={id} visible={battleOpen} onClose={() => setBattleOpen(false)} onSent={() => live.refetch()} />}
      {isHost && <FollowersSheet sid={id} visible={followersOpen} onClose={() => setFollowersOpen(false)} />}
      {!!lv?.offstream_call && (
        <View testID="offstream-call-banner" style={[s.shout, { top: headerH + 56 }]}>
          <Icon name="call" size={18} color={colors.onSurface} />
          <Text style={s.shoutText}>{isHost ? "On an off-stream call · viewers only hear you" : "Streamer is on a private call · you only hear the streamer"}</Text>
          {isHost && !!lv.host_call_id && (
            <Pressable testID="host-end-call" hitSlop={12} style={{ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" }} onPress={() => api(`/calls/${lv.host_call_id}/end`, { method: "POST" }).then(() => lv && toast("Call ended")).catch((e) => toast(e.message))}>
              <Text style={[s.shoutText, { textDecorationLine: "underline" }]}>End</Text>
            </Pressable>
          )}
        </View>
      )}
      <ViewersSheet sid={id} visible={viewersOpen} onClose={() => setViewersOpen(false)} onPick={(u) => { setViewersOpen(false); setChatUser({ user_id: u.user_id, name: u.username || u.name }); }} />

      {isHost && isLive && boardOpen && mode !== "clean" && !full && <SoundBoard sid={id} onPlayed={(eid) => heardSfx.current?.add(eid)} />}
      {lv?.subs_only_chat && !isHost && hostProfile.data && !hostProfile.data.is_subscribed && F.bar && (
        <View testID="subs-only-prompt" style={{ paddingHorizontal: spacing.md, paddingBottom: spacing.sm }}>
          {hostProfile.data.sub_enabled && !user?.is_minor ? <SubscribeButton info={hostProfile.data} uid={st!.host.user_id} name={st!.host.name} />
            : <Text style={s.hint}>★ Chat is for subscribers only right now.</Text>}
        </View>
      )}
      {mode === "clean" ? null : full ? (isLive ? (
        <View testID="full-screen-chat-bar" style={[s.bar, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={s.inputWrap}>
            <LiquidGoldBorder radius={22} />
            <TextInput testID="stream-chat-input" style={s.input} placeholder={lv?.subs_only_chat && !isHost ? "★ Subscribers-only chat" : "Say something…"} placeholderTextColor={colors.muted}
              value={text} onChangeText={setText} onSubmitEditing={send} editable={!!isLive} returnKeyType="send" />
            {!!text.trim() && (
              <Pressable testID="stream-chat-send" accessibilityLabel="Send message" onPress={send} hitSlop={6} style={s.sendIn}><Icon name="arrow-up" size={16} color={colors.onGold} /></Pressable>
            )}
          </View>
        </View>
      ) : null) : isLive === false ? (
        <View testID="stream-ended-bar" style={[s.bar, { paddingBottom: insets.bottom + spacing.sm, justifyContent: "center" }]}>
          <Text style={s.hint}>This live has ended</Text>
        </View>
      ) : F.bar ? (
        <View testID="live-bottom-bar" style={[s.bar, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={s.inputWrap}>
            <LiquidGoldBorder radius={22} />
            <TextInput testID="stream-chat-input" style={s.input} placeholder={lv?.subs_only_chat && !isHost ? "★ Subscribers-only chat" : "Say something…"} placeholderTextColor={colors.muted}
              value={text} onChangeText={setText} onSubmitEditing={send} editable={!!isLive} returnKeyType="send" />
            {!!text.trim() && (
              <Pressable testID="stream-chat-send" accessibilityLabel="Send message" onPress={send} hitSlop={6} style={s.sendIn}><Icon name="arrow-up" size={16} color={colors.onGold} /></Pressable>
            )}
          </View>
          {!!myGuest && !myGuest.audio_only && (
            <GlassButton testID="guest-flip-camera" icon="camera-reverse-outline" label={facing === "front" ? "Switch to back camera" : "Switch to front camera"} size={44} onPress={toggleFacing} />
          )}
          {!!myGuest && (
            <GlassButton testID="guest-vision" icon="aperture-outline" label="VlBΞ Vision camera effects" on={visionOn} size={44} onPress={() => setVisionOpen(true)} />
          )}
          {!!myGuest && (
            <GlassButton testID="guest-quick-mute" icon={myGuest.muted ? "mic-off" : "mic"} label={myGuest.muted ? "Unmute myself" : "Mute myself"} on={!!myGuest.muted} size={44}
              onPress={() => api(`/streams/${id}/guests/me/mute`, { method: "POST", body: { muted: !myGuest.muted } }).then(() => live.refetch()).catch((e) => toast(e.message))} />
          )}
          {!isHost && isLive && quick && (
            <Pressable testID="quick-combo-button" accessibilityLabel={`Send ${quick.g.name} again`} onPress={() => sendGift(quick.g, "")} style={s.quick}>
              <Icon name={quick.g.icon as any} size={14} color={colors.onGold} />
              <Text style={s.quickText}>x{quick.n + 1}</Text>
            </Pressable>
          )}
          {isLive && mode !== "cinematic" && <LiveLikes sid={id} likes={lv?.likes ?? 0} canLike={!isHost} inline />}
          {!isHost && isLive && !user?.is_minor && (
            <GlassButton testID="open-gift-sheet" icon="gift" label="Send a gift" size={44} tint={colors.onGold} onPress={() => { setGiftTo(null); setGiftOpen(true); }} style={{ backgroundColor: colors.accent4, borderColor: colors.accent4 }} />
          )}
          {isLive && !isHost && <GlassButton testID="viewer-full-screen-button" icon="expand-outline" label="Full screen: hide everything except chat" size={44} onPress={() => setFullView(true)} />}
          <GlassButton testID="stream-share-button" icon="share-outline" label="Share live" size={44} onPress={shareLive} />
        </View>
      ) : mode === "cinematic" && isLive && !isHost ? (
        // Cinematic Mode keeps gifting and likes one tap away; chat stays hidden.
        <View testID="cinematic-bar" style={[s.bar, { paddingBottom: insets.bottom + spacing.sm, justifyContent: "flex-end" }]}>
          <LiveLikes sid={id} likes={lv?.likes ?? 0} canLike inline />
          {!user?.is_minor && <GlassButton testID="open-gift-sheet" icon="gift" label="Send a gift" size={44} tint={colors.onGold} onPress={() => { setGiftTo(null); setGiftOpen(true); }} style={{ backgroundColor: colors.accent4, borderColor: colors.accent4 }} />}
        </View>
      ) : null}

      {/* Mode switch label */}
      {!!modeFlash && (
        <Animated.View key={modeFlash} entering={FadeIn.duration(150)} exiting={FadeOut.duration(250)} pointerEvents="none" style={[s.modeFlash, { top: insets.top + 96 }]}>
          <Text testID="live-mode-label" style={s.modeFlashText}>{MODES.find((m) => m.id === mode)?.label} Mode</Text>
        </Animated.View>
      )}

      {isHost && <PollSheet sid={id} visible={pollOpen} onClose={() => setPollOpen(false)} onStarted={() => live.refetch()} />}
      <MixerSheet visible={mixerOpen} onClose={() => setMixerOpen(false)} role={isHost ? "host" : "viewer"} />
      {isLive && !isHost && !lv?.paused && ((lv as any)?.host_reconnecting ?? (st as any)?.host_reconnecting) && (
        <View testID="host-reconnecting-banner" style={[s.video, s.notice]} pointerEvents="none">
          <View style={s.noticeCard}>
            <ActivityIndicator color={LUX.pearl} size="large" />
            <Text style={s.noticeTitle}>Reconnecting…</Text>
            <Text style={s.noticeSub}>The streamer&apos;s connection dropped for a moment. Hang tight, the live will pick up right where it left off.</Text>
          </View>
        </View>
      )}
      {isLive && !isHost && !lv?.paused && !currentFrame && ((st as any)?.media_trouble || ((st as any)?.media_ready && viewerMedia === "unavailable")) && (
        <View testID="live-trouble-banner" style={[s.video, s.notice]} pointerEvents="none">
          <View style={s.noticeCard}>
            <Icon name="videocam-off" size={48} color={LUX.pearl} />
            <Text style={s.noticeTitle}>Live video is having trouble</Text>
            <Text style={s.noticeSub}>We&apos;re working on it. Chat and gifts still work, and the video will come back on its own.</Text>
          </View>
        </View>
      )}
      {isLive && lv?.paused && !isHost && (
        <View testID="stream-paused-overlay" style={[s.video, s.paused]}>
          <View style={{ position: "absolute", top: insets.top + spacing.sm, left: spacing.md }}>
            <GlassButton testID="stream-paused-close" icon="close" label="Close" size={44} onPress={close} />
          </View>
          <Icon name={lv.paused_reason === "background" || lv.paused_reason === "away" ? "pause-circle" : "shield-checkmark"} size={56} color={colors.onSurface} />
          <Text style={s.pausedTitle}>{lv.paused_reason === "background" || lv.paused_reason === "away" ? "Stream paused" : "Paused for safety"}</Text>
          <Text style={s.pausedSub}>{lv.paused_reason === "background" || lv.paused_reason === "away" ? `${st?.host.name} stepped away. Hang tight, they will be right back.` : "This live is paused for a moment."}</Text>
        </View>
      )}
      {isLive && isHost && lv?.paused && !keepPaused && (
        <View testID={pausedIsMinor ? "minor-pause-overlay" : pausedIsNudity ? "nudity-warning-overlay" : "host-paused-overlay"}
          accessibilityLabel="Livestream paused controls" style={[s.video, s.paused, { paddingTop: insets.top + 72, paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={[s.pausedTop, { top: insets.top + spacing.sm }]}>
            <GlassButton testID="host-paused-close" icon="close" label="Minimize livestream" size={44} onPress={close} />
            <Pressable testID="host-paused-end-top" accessibilityRole="button" accessibilityLabel="End Live" onPress={() => openSheet("end")}
              style={({ pressed }) => [s.endLivePill, pressed && { opacity: 0.75 }]}>
              <Icon name="power" size={16} color={colors.onLive} />
              <Text style={s.endLivePillText}>End Live</Text>
            </Pressable>
          </View>
          <Icon name={pausedIsNudity ? "warning" : pausedIsMinor ? "shield-checkmark" : "pause-circle"} size={56} color={colors.onSurface} />
          <Text style={s.pausedTitle}>{pausedIsNudity ? "Warning: nudity detected" : pausedIsMinor ? "Live paused for child safety" : "Stream paused"}</Text>
          <Text style={s.pausedSub}>
            {pausedIsNudity ? "Nudity is not allowed on VlBΞ. Your live is paused and your account will be banned for 24 hours. A second strike means a permanent ban."
              : pausedIsMinor ? "A child appeared on camera for more than 30 seconds, so viewers cannot see your video right now. Resume when you are ready."
                : pausedIsAway ? "You stepped away. Resume when you are ready, or keep the stream paused."
                  : "Your livestream is paused. Resume when you are ready."}
          </Text>
          {pausedIsNudity && <Text testID="paused-resume-note" style={s.pausedNote}>Resume Live is unavailable during a nudity pause.</Text>}
          <View style={s.pausedActions}>
            <Pressable testID={pausedIsMinor ? "resume-live-button" : "paused-resume-live"} accessibilityRole="button" accessibilityLabel="Resume Live"
              onPress={() => (pausedIsNudity ? toast("This live is paused for a nudity violation and can't be resumed") : resume())}
              style={({ pressed }) => [s.pausedPrimary, pausedIsNudity && { opacity: 0.45 }, pressed && { opacity: 0.8 }]}>
              <Text style={s.pausedPrimaryText}>Resume Live</Text>
            </Pressable>
            <Pressable testID="paused-exit-live" accessibilityRole="button" accessibilityLabel="Exit Live" onPress={() => openSheet("end")}
              style={({ pressed }) => [s.pausedEnd, pressed && { opacity: 0.8 }]}>
              <Text style={s.pausedEndText}>Exit Live</Text>
            </Pressable>
            <Pressable testID="paused-keep-live" accessibilityRole="button" accessibilityLabel="Keep Paused" onPress={() => setKeepPaused(true)}
              style={({ pressed }) => [s.keepBtn, pressed && { opacity: 0.8 }]}>
              <Text style={s.keepText}>Keep Paused</Text>
            </Pressable>
          </View>
        </View>
      )}
      {isLive && isHost && lv?.paused && keepPaused && !full && mode !== "clean" && (
        <Pressable testID="host-paused-reopen" accessibilityRole="button" accessibilityLabel="Paused. Open pause options" onPress={() => setKeepPaused(false)}
          style={[s.pausedPill, { top: headerH + spacing.sm }]}>
          <Icon name="pause-circle" size={16} color={colors.onSurface} />
          <Text style={s.pausedPillText}>Paused · Resume options</Text>
        </Pressable>
      )}
      {isHost && isLive === false && (
        <View style={{ position: "absolute", left: spacing.lg, right: spacing.lg, bottom: insets.bottom + spacing.xl, zIndex: 50, elevation: 50 }}>
          <LiveRecapCard sid={id} />
          <View style={{ height: spacing.sm }} />
          <MissedRecap sid={id} testID="stream-missed-recap" />
        </View>
      )}

      {/* Grouped tool sheets */}
      <GlassSheet testID={sheet ? `live-sheet-${sheet}` : undefined} visible={!!sheet && !!(hostItems[sheet] || sheet === "beauty")} title={sheetTitle[sheet ?? ""] ?? ""}
        onClose={() => setSheet(null)} items={sheet ? hostItems[sheet] : undefined}>
        {sheet === "beauty" && (
          <View testID="filter-picker" style={{ gap: spacing.sm }}>
            <Text style={g.muted}>Streamer level {me.data?.streamer_level ?? 1} · {(me.data?.streamer_level ?? 1) >= 12 ? "all filters unlocked" : "level up to unlock rare filters"}</Text>
            <FilterPicker value={activeFilter} level={me.data?.streamer_level ?? 1} onChange={pickFilter} />
          </View>
        )}
        {sheet === "more" && modePicker}
      </GlassSheet>
      <GlassSheet testID="live-sheet-viewer-more" visible={sheet === "viewer-more"} title="More" onClose={() => setSheet(null)} items={viewerItems}>{modePicker}</GlassSheet>
      <GlassSheet testID="live-sheet-leaders" visible={sheet === "leaders"} title="Gifter board" onClose={() => setSheet(null)}>
        {!!st && <GifterBoard uid={st.host.user_id} streamId={id} dark onOpenUser={() => setSheet(null)} />}
        <GoalBar goal={lv?.goal ?? null} />
      </GlassSheet>
      <GlassSheet testID="live-sheet-end" visible={sheet === "end"} title="Are you sure you want to end your livestream?" onClose={() => setSheet(null)}>
        <Text style={g.muted}>Viewers and guests will be disconnected. Your gifts, coins and livestream stats are saved.</Text>
        <Pressable testID="end-stream-confirm" accessibilityRole="button" accessibilityLabel="End Live" style={s.endConfirm} onPress={end}><Text style={s.endConfirmText}>End Live</Text></Pressable>
        <Pressable testID="end-stream-cancel" accessibilityRole="button" accessibilityLabel="Continue Live" style={s.keepBtn} onPress={() => setSheet(null)}><Text style={s.keepText}>Continue Live</Text></Pressable>
      </GlassSheet>
      {isHost && <VibeTitleModal visible={titleOpen} initialTitle={st?.title ?? ""} mode="edit" busy={titleSaving}
        onCancel={() => setTitleOpen(false)} onSubmit={(t) => saveTitle(t)} />}

      {!!st && <SchemeGiftSheet visible={schemeGiftOpen} onClose={() => setSchemeGiftOpen(false)} streamId={st.stream_id} hostName={`@${st.host.username || st.host.name}`} />}
      <GiftSheet visible={giftOpen} onClose={() => { setGiftOpen(false); setGiftTo(null); }} gifts={catalog.data?.gifts ?? []} balance={user?.role === "admin" ? Infinity : wallet.data?.coins ?? 0}
        title={giftTo ? `Gift @${giftTo.username}` : undefined}
        onSend={sendGift} onGetCoins={() => { setGiftOpen(false); router.push("/wallet"); }} />
      <GuestActions sid={id} pick={manage} myId={user?.user_id} onClose={() => setManage(null)} />
      {camTouch && <CameraAssist width={width} height={winH} top={headerH + spacing.md} />}
      <CameraPickerSheet visible={camPickOpen} onClose={() => setCamPickOpen(false)} />
      <VisionStudio visible={visionOpen} onClose={() => setVisionOpen(false)} sid={id} isHost={isHost} sync={lv?.vision_sync ?? null} beautyFilter={activeFilter} />
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  video: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  tileCamera: { position: "absolute", overflow: "hidden", backgroundColor: c.surface },
  glassSheen: { backgroundColor: "rgba(212,175,55,0.05)" },
  grad: { position: "absolute", left: 0, right: 0 },
  middle: { flex: 1, flexDirection: "row", paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.sm },
  left: { flex: 1, minWidth: 0, justifyContent: "space-between", paddingBottom: spacing.xs },
  paused: { backgroundColor: c.surface, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.xl },
  notice: { alignItems: "center", justifyContent: "center", padding: spacing.xl },
  noticeCard: { maxWidth: 420, alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.xl, paddingVertical: spacing.lg, borderRadius: radius.lg, backgroundColor: LUX.glassStrong, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  noticeTitle: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 20, textAlign: "center" },
  noticeSub: { color: LUX.muted, fontFamily: font, fontSize: 14, textAlign: "center" },
  pausedTitle: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 20 },
  pausedSub: { color: c.muted, fontFamily: font, fontSize: 14, textAlign: "center" },
  resumeBtn: { marginTop: spacing.md, backgroundColor: c.accent4, borderRadius: radius.pill, paddingHorizontal: spacing.xl, height: 48, justifyContent: "center" },
  resumeText: { color: c.onGold, fontFamily: font, fontWeight: "800", fontSize: 15 },
  pausedTop: { position: "absolute", left: spacing.md, right: spacing.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  endLivePill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: c.live, borderWidth: 1, borderColor: c.live },
  endLivePillText: { color: c.onLive, fontFamily: font, fontWeight: "800", fontSize: 14 },
  pausedNote: { color: c.onSurface, fontFamily: font, fontSize: 12, fontWeight: "700", textAlign: "center" },
  pausedActions: { width: "100%", maxWidth: 340, gap: spacing.sm, marginTop: spacing.md },
  pausedPrimary: { minHeight: 50, borderRadius: 25, backgroundColor: c.accent4, alignItems: "center", justifyContent: "center" },
  pausedPrimaryText: { color: c.onGold, fontFamily: font, fontWeight: "900", fontSize: 15 },
  pausedEnd: { minHeight: 50, borderRadius: 25, backgroundColor: c.live, alignItems: "center", justifyContent: "center" },
  pausedEndText: { color: c.onLive, fontFamily: font, fontWeight: "800", fontSize: 15 },
  pausedPill: { position: "absolute", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.accent4, zIndex: 25 },
  pausedPillText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  scPill: { position: "absolute", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, maxWidth: "88%", paddingLeft: 10, paddingRight: 6, borderRadius: 18, backgroundColor: c.surface, borderWidth: 1, borderColor: c.accent4, zIndex: 35 },
  scPillText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12, flexShrink: 1 },
  scPillBtn: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: c.accent4 },
  scPillBtnText: { color: c.onGold, fontFamily: font, fontWeight: "900", fontSize: 11 },
  scExitFull: { position: "absolute", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: c.surface, borderWidth: 1, borderColor: c.accent4, zIndex: 36 },
  scExitFullText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  quick: { flexDirection: "row", alignItems: "center", gap: 3, height: 44, paddingHorizontal: spacing.sm, borderRadius: 22, backgroundColor: c.accent4 },
  quickText: { color: c.onGold, fontFamily: font, fontWeight: "900", fontSize: 13 },
  ended: { color: c.onSurface, fontFamily: font, fontWeight: "700", backgroundColor: c.surface, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.sm, overflow: "hidden" },
  gsPreview: { position: "absolute", width: 90, height: 140, borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: c.accent4 },
  gsLabel: { position: "absolute", bottom: 0, left: 0, right: 0, textAlign: "center", color: c.onSurface, fontSize: 10, fontWeight: "800", backgroundColor: c.surface, paddingVertical: 2 },
  shout: { position: "absolute", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, minHeight: 40, borderRadius: 20,
    backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.accent4, zIndex: 40 },
  shoutText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13 },
  hint: { color: c.onSurface, fontFamily: font, fontSize: 14, textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4 },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  fullCtl: { position: "absolute", right: spacing.md, alignItems: "center", gap: spacing.md, zIndex: 20 },
  inputWrap: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", height: 44, borderRadius: 22, backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, paddingRight: 4 },
  input: { flex: 1, minWidth: 0, height: 44, paddingHorizontal: spacing.md, color: c.onSurface, fontFamily: font, fontSize: 14 },
  sendIn: { width: 34, height: 34, borderRadius: 17, backgroundColor: c.accent4, alignItems: "center", justifyContent: "center" },
  modeChip: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44, paddingHorizontal: 12, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.surfaceTertiary },
  modeChipOn: { borderColor: c.accent4, backgroundColor: c.accent4 },
  modeText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 12 },
  modeFlash: { position: "absolute", alignSelf: "center", paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16, backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.accent4 },
  modeFlashText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13, letterSpacing: 0.4 },
  endConfirm: { height: 48, borderRadius: 24, backgroundColor: c.live, alignItems: "center", justifyContent: "center" },
  endConfirmText: { color: c.onLive, fontFamily: font, fontWeight: "800", fontSize: 15 },
  keepBtn: { height: 48, borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center" },
  keepText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 15 },
}));
