import { useLogoQuiet } from "@/src/brandMotion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE, frameUrl, Gift, GiftEvent, imgSrc, LiveState, Stream, StreamerInfo, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { FilterOverlay, FilterPicker } from "@/src/components/filters";
import { FamilyBadge, FamilyFramedAvatar, type FamilyBadgeData } from "@/src/components/FamilyEmblem";
import { SchemeGiftSheet } from "@/src/components/SchemeGiftSheet";
import { ReportSheet, ReportTarget } from "@/src/components/ReportSheet";
import { TierConfetti } from "@/src/components/TierConfetti";
import { translateText } from "@/src/components/Translatable";
import { UT } from "@/src/i18n/patch";
import { COIN, GiftLayer, GiftSheet, GoalBar, RankTrophy, TopGifters } from "@/src/components/gifts";
import { LiveLikes } from "@/src/components/LiveLikes";
import { LiveRoom } from "@/src/components/LiveRoom";
import { BattleOverlay, BattleSheet } from "@/src/components/LiveBattle";
import { MixerSheet } from "@/src/components/MixerSheet";
import { LivePoll, PollSheet } from "@/src/components/LivePoll";
import { StreamHealth, tap } from "@/src/components/StreamHealth";
import type { StreamStats } from "@/src/videoQuality";
import { SubscribeButton } from "@/src/components/Subscriptions";
import { Avatar, Icon, IconButton, Loading, pickImage, toast } from "@/src/components/ui";
import { nameTextStyle } from "@/src/components/NameText";
import { ChatUserSheet, GuestBoxes, GuestPanel } from "@/src/components/LiveCrew";
import { enqueueSpeak, stopSpeaking } from "@/src/speech";
import { SoundBoard, useSoundSetup } from "@/src/components/SoundBoard";
import { PAD_MAX_MS, playSound, setGiftSoundOverrides, SoundRef, stopSound } from "@/src/giftSound";
import { GoldRibbon } from "@/src/components/GoldRibbon";
import { ViewersSheet } from "@/src/components/ViewersSheet";
import { FollowersSheet } from "@/src/components/FollowersSheet";
import { MissedRecap } from "@/src/components/MissedRecap";
import { LiveRecapCard } from "@/src/components/LiveRecapCard";
import { LiveTutorial } from "@/src/components/LiveTutorial";
import { GameStreamSheet } from "@/src/components/GameStreamSheet";
import { ClipEditor } from "@/src/components/ClipEditor";
import { getLive, setLive } from "@/src/liveSession";
import { accentsFrom, font, makeStyles, radius, setTempPalette, spacing, useTheme } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";
import { LiveBadge } from "../(tabs)/live";

// Live chat bubble colors sit over video, so they stay the same in light and dark mode.
const CHAT_COLORS = ["#8DBB78", "#D77593", "#5FAAC2", "#E2B957", "#E08D5E", "#A98BC9", "#6FB79A"];
const WHITE = "#FFFFFF"; // overlay text on video stays white in both themes

export default function StreamScreen() {
  useLogoQuiet(); // logo animations pause while a live/call is open
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, refresh: refreshUser } = useAuth();
  const qc = useQueryClient();
  const list = useRef<FlatList>(null);
  const camRef = useRef<CameraView>(null);
  const [text, setText] = useState("");
  const [cam, reqCam] = useCameraPermissions();
  const [facing, setFacing] = useState<"front" | "back">("front");
  const [camReady, setCamReady] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [schemeGiftOpen, setSchemeGiftOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const [chatUser, setChatUser] = useState<{ user_id: string; name: string; msg_id?: string } | null>(null);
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
  const [clean, setClean] = useState(false); // one-tap clean view: just the video
  const [toolsOpen, setToolsOpen] = useState(false); // collapsible streamer toolbar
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
  const [battleOpen, setBattleOpen] = useState(false);
  const [ctrlBottom, setCtrlBottom] = useState(0); // where the host controls end, so the battle overlay never covers End
  const [sharing, setSharing] = useState(false);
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
  useEffect(() => () => setGiftSoundOverrides({}), []);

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
    try {
      await api(`/streams/${id}/chat`, { method: "POST", body: { text: t } });
      live.refetch();
    } catch (e: any) {
      setText(t);
      toast(e.message);
    }
  };

  const [chatTr, setChatTr] = useState<Record<string, string>>({});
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
      const ev = await api<GiftEvent & { balance: number }>(`/streams/${id}/gift`, { method: "POST", body: { gift_id: g.id, note: note || null, event_id: eventId } });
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

  const end = async () => {
    await api(`/streams/${id}/end`, { method: "POST" }).catch(() => {});
    setLive({ hosting: null });
    qc.invalidateQueries({ queryKey: ["streams"] });
    const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));
    const save = async () => {
      try {
        await api(`/streams/${id}/save`, { method: "POST", body: {} });
        toast("Your live is on your page");
        qc.invalidateQueries({ queryKey: ["user-posts"] });
        qc.invalidateQueries({ queryKey: ["feed"] });
      } catch (e: any) {
        toast(e.message);
      }
      leave();
    };
    if (Platform.OS === "web") {
      if (window.confirm("Stream ended. Post this live to your page?")) return save();
      return leave();
    }
    Alert.alert("Stream ended", "Post this live to your page so followers can see it?", [
      { text: "Not now", style: "cancel", onPress: leave }, { text: "Post it", onPress: save }]);
  };

  // Viewer video reconnect: after a failed/dropped connection, retry every 20s (and right away once the server says video is healthy again).
  const mediaTrouble = !!(stream.data as any)?.media_trouble;
  useEffect(() => {
    if (viewerMedia !== "unavailable") return;
    const t = setTimeout(() => { setViewerMedia("connecting"); setViewerTry((n) => n + 1); }, mediaTrouble ? 20000 : 5000);
    return () => clearTimeout(t);
  }, [viewerMedia, mediaTrouble]);

  if (stream.isLoading) return <View style={s.root}><Loading /></View>;

  const events = [...(lv?.gifts ?? []), ...extra.filter((e) => !(lv?.gifts ?? []).some((g) => g.id === e.id))];

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      {!!lv?.wallpaper && <Image testID="stream-wallpaper" source={imgSrc(lv.wallpaper)} style={StyleSheet.absoluteFill} contentFit="cover" />}
      {/* Green screen: with a wallpaper on, the server cuts the streamer out of each frame and places them over it */}
      <View style={StyleSheet.absoluteFill}>
      {broadcasting && lkHost ? (
        <LiveRoom roomType="stream" id={id} video cameraOff={!!lv?.paused} muted={!!lv?.host_muted} screenShare={sharing} hostId={user?.user_id} front={facing === "front"} style={s.video} onStatus={setHostMedia} onStats={setHealth} />
      ) : broadcasting ? (
        <View testID="host-camera-view" style={s.video}>
          <CameraView ref={camRef} style={{ flex: 1 }} facing={facing} onCameraReady={() => setCamReady(true)} animateShutter={false} />
        </View>
      ) : currentFrame && isLive ? (
        <Image testID="stream-video-frame" source={{ uri: currentFrame }} placeholder={prevFrame ? { uri: prevFrame } : undefined}
          placeholderContentFit="cover" style={s.video} contentFit="cover" transition={0} cachePolicy="none" />
      ) : st?.cover ? <Image source={imgSrc(st.cover)} style={s.video} contentFit="cover" /> : <View style={s.video} />}
      {isLive && !isHost && (st as any)?.media_ready && !lv?.paused && (
        // Becoming a guest/speaker reconnects only this person with a publish-enabled token (others aren't interrupted).
        <LiveRoom key={`viewer-${viewerTry}-${myGuest ? (myGuest.audio_only ? "speak" : "guest") : "watch"}`} roomType="stream" id={id} video style={s.video} hostId={st?.host.user_id}
          onStatus={setViewerMedia} onStats={setViewerHealth} muted={!!myGuest?.muted} cameraOff={!!myGuest?.audio_only} />
      )}
      {broadcasting && !lkHost && !!lv?.wallpaper && currentFrame && (
        // Small "what viewers see" box: the streamer keeps a live, delay-free camera view full-screen.
        <View testID="host-green-screen-preview" style={s.gsPreview} pointerEvents="none">
          <Image source={{ uri: currentFrame }} placeholder={prevFrame ? { uri: prevFrame } : undefined}
            placeholderContentFit="cover" style={{ flex: 1 }} contentFit="cover" transition={0} cachePolicy="none" />
          <Text style={s.gsLabel}>Viewers see</Text>
        </View>
      )}
      </View>
      {isLive && <FilterOverlay id={activeFilter} />}
      <LinearGradient pointerEvents="none" colors={["rgba(0,0,0,0.55)", "transparent", "transparent", "rgba(0,0,0,0.85)"]} locations={[0, 0.25, 0.45, 1]} style={s.video} />

      {clean && (
        <Pressable testID="exit-clean-view" accessibilityLabel="Show controls" style={StyleSheet.absoluteFill} onPress={() => { tap(); setClean(false); }} />
      )}
      {!clean && <>
      <View style={[s.top, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="stream-host" style={s.host} onPress={() => st && router.push(`/user/${st.host.user_id}` as any)}>
          <Avatar uri={st?.host.avatar} name={st?.host.name} size={36} />
          <View style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={s.hostName}>{st?.host.name}</Text>
            <Text numberOfLines={1} style={s.title}>{st?.title}</Text>
          </View>
        </Pressable>
        {!isHost && !!hostScheme.data?.shared_scheme && (
          <IconButton testID="stream-scheme-match" name={matching ? "color-palette" : "color-palette-outline"} color={WHITE}
            onPress={() => { const on = !matching; setMatching(on); setTempPalette(on ? accentsFrom(hostScheme.data.shared_scheme.colors) : null); }} />
        )}
        <IconButton testID="stream-close-button" name="close" color={WHITE} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      </View>
      <View style={s.badges}>
        {isLive ? (
          <Pressable testID="open-viewers-list" disabled={!(lv?.my_role === "host" || lv?.my_role === "security")} onPress={() => setViewersOpen(true)} hitSlop={8} style={{ minHeight: 44, justifyContent: "center" }}>
            <LiveBadge viewers={lv?.viewers ?? st?.viewers} />
          </Pressable>
        ) : <Text testID="stream-ended" style={s.ended}>Stream ended</Text>}
        {!isLive && isHost && (
          <Pressable testID="stream-save-to-page" style={[s.ended, { backgroundColor: COIN }]} onPress={async () => {
            try {
              await api(`/streams/${id}/save`, { method: "POST", body: {} });
              toast("Your live is on your page");
              qc.invalidateQueries({ queryKey: ["user-posts"] });
            } catch (e: any) {
              toast(e.message);
            }
          }}>
            <Text style={{ color: "#000000", fontFamily: font, fontWeight: "800" }}>Post to my page</Text>
          </Pressable>
        )}
        {isLive && isHost && hostMedia === "connected" && (
          <StreamHealth role="host" stats={health} startedAt={(lv as any)?.started_at} viewers={lv?.viewers ?? (st as any)?.viewers} />
        )}
        {isLive && !isHost && viewerMedia === "connected" && <StreamHealth role="viewer" stats={viewerHealth} onCatchUp={catchUp} />}
        <View style={s.cat}><Text numberOfLines={1} style={s.catText}>{st?.category}</Text></View>
        {!!lv?.gift_total && <View style={s.cat}><Text testID="stream-gift-total" style={[s.catText, { color: COIN }]}>{lv.gift_total.toLocaleString("en-US")} coin{lv.gift_total === 1 ? "" : "s"}</Text></View>}
        {isLive && !isHost && (
          <View style={s.viewerTools}>
            <Pressable testID="viewer-mixer-button" accessibilityLabel="Sound mixer" style={s.tool} hitSlop={6} onPress={() => { tap(); setMixerOpen(true); }}><Icon name="options-outline" size={16} color={WHITE} /></Pressable>
            <Pressable testID="clean-view-button" accessibilityLabel="Clean view" style={s.tool} hitSlop={6} onPress={() => { tap(); setClean(true); }}><Icon name="eye-off-outline" size={16} color={WHITE} /></Pressable>
          </View>
        )}
      </View>
      {isHost && isLive && (
        <View style={s.hostCtrls} onLayout={(e) => setCtrlBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
          <View style={s.toolRow}>
              {cam?.granted ? (
                <Pressable testID="host-flip-camera" style={s.ctrl} onPress={() => setFacing(facing === "front" ? "back" : "front")}>
                  <Icon name="camera-reverse-outline" size={20} color={WHITE} />
                </Pressable>
              ) : (
                <Pressable testID="host-enable-camera" accessibilityLabel="Turn on camera" style={[s.ctrl, { backgroundColor: COIN }]} onPress={reqCam}>
                  <Icon name="videocam" size={18} color="#000000" />
                </Pressable>
              )}
              <Pressable testID="host-mute-toggle" style={[s.ctrl, lv?.host_muted && s.ctrlOn]} onPress={toggleMute}>
                <Icon name={lv?.host_muted ? "mic-off" : "mic"} size={20} color={lv?.host_muted ? COIN : WHITE} />
              </Pressable>
              <Pressable testID="host-battle-button" style={[s.ctrl, !!lv?.battle && s.ctrlOn]} onPress={() => (lv?.battle ? toast("You're already in a battle") : setBattleOpen(true))}>
                <Text style={{ fontSize: 18 }}>⚔️</Text>
              </Pressable>
            <Pressable testID="clean-view-button" accessibilityLabel="Clean view" style={s.ctrl} onPress={() => { tap(); setClean(true); }}>
              <Icon name="eye-off-outline" size={18} color={WHITE} />
            </Pressable>
            <Pressable testID="host-more-tools" accessibilityLabel={toolsOpen ? "Fewer tools" : "More tools"} style={[s.ctrl, toolsOpen && s.ctrlOn]} onPress={() => { tap(); setToolsOpen(!toolsOpen); }}>
              <Icon name={toolsOpen ? "chevron-up" : "ellipsis-horizontal"} size={18} color={WHITE} />
            </Pressable>
              <Pressable testID="end-stream-button" style={s.endBtn} onPress={() => { tap(); end(); }}><Text style={s.endText}>End</Text></Pressable>
          </View>
          {toolsOpen && (
            <ScrollView testID="host-tools-row" horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.toolScroll}>
              <Pressable testID="host-poll-button" accessibilityLabel="Start a poll" style={s.ctrl} onPress={() => { tap(); setPollOpen(true); }}>
                <Icon name="stats-chart" size={18} color={WHITE} />
              </Pressable>
              <Pressable testID="host-mixer-button" accessibilityLabel="Sound mixer" style={s.ctrl} onPress={() => { tap(); setMixerOpen(true); }}>
                <Icon name="options-outline" size={18} color={WHITE} />
              </Pressable>
            <Pressable testID="host-followers-button" style={s.ctrl} onPress={() => setFollowersOpen(true)}>
              <Icon name="person-add" size={20} color={WHITE} />
            </Pressable>
            <Pressable testID="host-game-stream-button" style={[s.ctrl, sharing && s.ctrlOn]} onPress={() => setGameOpen(true)}>
              <Icon name="game-controller" size={20} color={sharing ? COIN : WHITE} />
            </Pressable>
            <Pressable testID="host-gift-sound-toggle" style={s.ctrl} onPress={() => toggleSetting("gift_sound")}>
              <Icon name={lv?.gift_sound === false ? "volume-mute" : "volume-high"} size={20} color={WHITE} />
            </Pressable>
            <Pressable testID="host-gift-anim-toggle" style={[s.ctrl, lv?.gift_anim === false && { opacity: 0.5 }]} onPress={() => toggleSetting("gift_anim")}>
              <Icon name={lv?.gift_anim === false ? "sparkles-outline" : "sparkles"} size={20} color={WHITE} />
            </Pressable>
            <Pressable testID="host-subs-only-toggle" style={[s.ctrl, lv?.subs_only_chat && s.ctrlOn]} onPress={() => toggleSetting("subs_only_chat")}>
              <Icon name={lv?.subs_only_chat ? "star" : "star-outline"} size={20} color={lv?.subs_only_chat ? COIN : WHITE} />
            </Pressable>
            <Pressable testID="host-read-chat-toggle" style={[s.ctrl, readAloud && s.ctrlOn]} onPress={() => { if (readAloud) stopSpeaking(); setReadAloud(!readAloud); toast(readAloud ? "Stopped reading chat aloud" : "Reading new chat messages aloud"); }}>
              <Icon name={readAloud ? "chatbubble-ellipses" : "chatbubble-ellipses-outline"} size={20} color={readAloud ? COIN : WHITE} />
            </Pressable>
            <Pressable testID="host-soundboard-button" style={[s.ctrl, boardOpen && s.ctrlOn]} onPress={() => setBoardOpen(!boardOpen)}>
              <Icon name="musical-notes" size={20} color={boardOpen ? COIN : WHITE} />
            </Pressable>
            <Pressable testID="host-filters-button" style={[s.ctrl, filtersOpen && s.ctrlOn]} onPress={() => setFiltersOpen(!filtersOpen)}>
              <Icon name="color-wand-outline" size={20} color={WHITE} />
            </Pressable>
            </ScrollView>
          )}
        </View>
      )}
      </>}
      {!clean && <TopGifters list={lv?.top_gifters ?? []} />}
      {!clean && <GoalBar goal={lv?.goal ?? null} />}
      {!clean && !!(lv as any)?.poll && <LivePoll sid={id} poll={(lv as any).poll} isHost={isHost} onChange={() => live.refetch()} />}
      <GuestBoxes sid={id} lv={lv} myId={user?.user_id} camGranted={!!cam?.granted} askCam={reqCam} />

      <View style={{ flex: 1 }} pointerEvents="none" />
      <GiftLayer events={events} gifts={catalog.data?.gifts ?? []} ready={!!lv && !!catalog.data} sound={lv?.gift_sound !== false} animate={lv?.gift_anim !== false} topRank={topRank} onThank={isHost && isLive ? thankGifter : undefined} />
      {party && <TierConfetti key={party.id} name={party.name} avatar={party.avatar} tier={party.tier} />}
      {isLive && !clean && <LiveLikes sid={id} likes={lv?.likes ?? 0} canLike={!isHost} />}
      {!clean && <GuestPanel sid={id} lv={lv} isMinor={user?.is_minor} />}
      <ChatUserSheet sid={id} target={chatUser} lv={lv} hostId={st?.host.user_id} onClose={() => setChatUser(null)} onReport={(t) => { setChatUser(null); setReport(t); }} />
      <ReportSheet target={report} onClose={() => setReport(null)} />
      <ClipEditor sid={id} job={editJob} onClose={() => setEditJob(null)} />
      <GameStreamSheet sid={id} visible={gameOpen} onClose={() => setGameOpen(false)} sharing={sharing} mediaReady={lkHost}
        onToggleShare={() => { setSharing(!sharing); toast(sharing ? "Stopped sharing your screen" : "Sharing your screen"); }} />
      {isHost && isLive && cam?.granted && !ready && (
        <LiveTutorial showTutorial={!user?.live_tutorial_done} onDone={() => { setStarted(true); api("/me/live-tutorial-done", { method: "POST" }).then(() => refreshUser()).catch(() => {}); }} />
      )}
      {!!shoutout && (
        <View testID="security-shoutout" pointerEvents="none" style={[s.shout, { top: insets.top + 110 }]}>
          <GoldRibbon size={20} /><Text style={s.shoutText}>Security has entered · {shoutout}</Text>
        </View>
      )}
      {isLive && !clean && !!lv?.battle && (
        <BattleOverlay battle={lv.battle} top={isHost && ctrlBottom ? ctrlBottom + spacing.sm : insets.top + (isHost ? 230 : 100)} isHost={isHost} mediaReady={!!(st as any)?.media_ready} onChange={() => live.refetch()} />
      )}
      {isHost && <BattleSheet sid={id} visible={battleOpen} onClose={() => setBattleOpen(false)} onSent={() => live.refetch()} />}
      {isHost && <FollowersSheet sid={id} visible={followersOpen} onClose={() => setFollowersOpen(false)} />}
      {!!lv?.offstream_call && (
        <View testID="offstream-call-banner" style={[s.shout, { top: insets.top + 160 }]}>
          <Icon name="call" size={18} color={WHITE} />
          <Text style={s.shoutText}>{isHost ? "On an off-stream call · viewers only hear you" : "Streamer is on a private call · you only hear the streamer"}</Text>
          {isHost && !!lv.host_call_id && (
            <Pressable testID="host-end-call" hitSlop={12} style={{ minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" }} onPress={() => api(`/calls/${lv.host_call_id}/end`, { method: "POST" }).then(() => lv && toast("Call ended")).catch((e) => toast(e.message))}>
              <Text style={[s.shoutText, { textDecorationLine: "underline" }]}>End</Text>
            </Pressable>
          )}
        </View>
      )}
      <ViewersSheet sid={id} visible={viewersOpen} onClose={() => setViewersOpen(false)} onPick={(u) => { setViewersOpen(false); setChatUser({ user_id: u.user_id, name: u.username || u.name }); }} />

      <FlatList
        ref={list}
        testID="stream-chat-list"
        style={[s.chat, clean && { opacity: 0, height: 0 }]}
        pointerEvents={clean ? "none" : "auto"}
        data={lv?.chat ?? []}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.xs }}
        ListEmptyComponent={<Text style={s.chatText}>Welcome to the chat! Say hello.</Text>}
        renderItem={({ item }) => {
          const fb = (item as any).fb as FamilyBadgeData & { chat_color?: string; sub?: boolean } | null;
          const perk = !!fb?.sub;
          const pal = matching ? [colors.accent1, colors.accent2, colors.accent3, colors.accent4, colors.accent5] : CHAT_COLORS;
          const c = (perk && fb?.chat_color) || pal[[...item.name].reduce((h, ch) => h + ch.charCodeAt(0), 0) % pal.length];
          return (
            <Pressable testID={`stream-chat-msg-${item.id}`} disabled={!item.user_id || item.user_id === user?.user_id}
              onPress={() => setChatUser({ user_id: item.user_id!, name: item.name, msg_id: item.id })} onLongPress={() => translateChat(item.id, item.text)} style={[s.chatBubble, { backgroundColor: c }]}>
              <View style={s.chatLine}>
                {perk && item.kind !== "join" && <FamilyFramedAvatar testID={`chat-family-avatar-${item.id}`} uri={(item as any).fav} name={item.name} fb={fb!} />}
                {item.sec && <GoldRibbon testID={`chat-security-ribbon-${item.id}`} size={15} />}
                {!!item.user_id && topRank[item.user_id] && <RankTrophy rank={topRank[item.user_id]} testID={`chat-trophy-${item.id}`} />}
                {!!fb && !(perk && item.kind !== "join") && <FamilyBadge testID={`chat-family-badge-${item.id}`} fb={(item as any).fb} size={15} />}
                <Text style={[s.chatBubbleText, { flexShrink: 1 }]}>{item.sub && <Text testID="chat-sub-badge">★ </Text>}<Text style={[{ fontWeight: "900" }, nameTextStyle(item.ns)]}>{item.name}</Text>{!!item.fam && <Text testID={`chat-family-${item.id}`} style={s.famTag}> 👪{item.fam}</Text>}{item.kind === "thank_gift" || item.kind === "scheme_gift" ? <Text testID={`chat-${item.kind === "thank_gift" ? "thank-gift" : "scheme-gift"}-${item.id}`} style={{ fontWeight: "900" }}> {item.text}</Text> : item.kind === "tier_up" ? <Text testID={`chat-tier-up-${item.id}`} style={{ fontWeight: "900" }}> {item.text}</Text> : item.kind === "join" ? <Text testID={`chat-join-${item.id}`} style={{ fontStyle: "italic" }}> {item.sec ? "(security) " : ""}{item.text}</Text> : <><Text style={{ fontWeight: "900" }}>: </Text><UT>{chatTr[item.id] ?? item.text}</UT>{!!chatTr[item.id] && <Text testID={`chat-translated-${item.id}`}> 🌐</Text>}</>}</Text>
              </View>
            </Pressable>
          );
        }}
      />
      {isHost && isLive && boardOpen && <SoundBoard sid={id} onPlayed={(eid) => heardSfx.current?.add(eid)} />}
      {isHost && filtersOpen && (
        <View testID="filter-picker" style={s.filters}>
          <Text style={s.filterHint}>Streamer level {me.data?.streamer_level ?? 1} · {(me.data?.streamer_level ?? 1) >= 12 ? "all filters unlocked" : "level up to unlock rare filters"}</Text>
          <FilterPicker value={activeFilter} level={me.data?.streamer_level ?? 1} onChange={pickFilter} />
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Pressable testID="host-wallpaper-pick" style={s.wpBtn} onPress={pickWallpaper}>
              <Icon name="image" size={16} color={WHITE} /><Text style={s.wpText}>{wpBusy ? "Checking photo…" : lv?.wallpaper ? "Change green screen" : "Green screen from gallery"}</Text>
            </Pressable>
            {!!lv?.wallpaper && (
              <Pressable testID="host-wallpaper-remove" style={s.wpBtn} onPress={() => setWallpaper(null)}><Text style={s.wpText}>Remove</Text></Pressable>
            )}
          </View>
        </View>
      )}
      {lv?.subs_only_chat && !isHost && hostProfile.data && !hostProfile.data.is_subscribed && (
        <View testID="subs-only-prompt" style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm }}>
          {hostProfile.data.sub_enabled && !user?.is_minor ? <SubscribeButton info={hostProfile.data} uid={st!.host.user_id} name={st!.host.name} />
            : <Text style={s.chatText}>★ Chat is for subscribers only right now.</Text>}
        </View>
      )}
      {clean ? null : isLive === false ? (
        <View testID="stream-ended-bar" style={[s.bar, { paddingBottom: insets.bottom + spacing.sm, justifyContent: "center" }]}>
          <Text style={s.chatText}>This live has ended</Text>
        </View>
      ) : (
      <View style={[s.bar, { paddingBottom: insets.bottom + spacing.sm }]}>
        <TextInput testID="stream-chat-input" style={s.input} placeholder={lv?.subs_only_chat && !isHost ? "★ Subscribers-only chat" : "Send a message"} placeholderTextColor="rgba(255,255,255,0.6)" value={text} onChangeText={setText} onSubmitEditing={send} editable={!!isLive} />
        {!isHost && isLive && quick && (
          <Pressable testID="quick-combo-button" onPress={() => sendGift(quick.g, "")} style={s.quick}>
            <Icon name={quick.g.icon as any} size={16} color="#000000" />
            <Text style={s.quickText}>x{quick.n + 1}</Text>
          </Pressable>
        )}
        {!isHost && isLive && (
          <Pressable testID={clipping ? "clip-stop-button" : "clip-live-button"} onPress={clip} style={[s.send, { backgroundColor: clipping ? "#EF4444" : "rgba(0,0,0,0.5)", borderColor: WHITE }]}>
            <Icon name={clipping ? "radio-button-on" : "film-outline"} size={20} color={WHITE} />
          </Pressable>
        )}
        {!isHost && isLive && (
          <Pressable testID="open-scheme-gift" onPress={() => setSchemeGiftOpen(true)} style={[s.send, { backgroundColor: "rgba(0,0,0,0.5)", borderColor: WHITE }]}>
            <Icon name="brush" size={20} color={WHITE} />
          </Pressable>
        )}
        {!isHost && isLive && !user?.is_minor && (
          <Pressable testID="open-gift-sheet" onPress={() => setGiftOpen(true)} style={[s.send, { backgroundColor: COIN, borderWidth: 0 }]}>
            <Icon name="gift" size={20} color="#000000" />
          </Pressable>
        )}
        <Pressable testID="stream-chat-send" onPress={send} style={s.send}><Icon name="send" size={18} color={WHITE} /></Pressable>
      </View>
      )}
      {isHost && <PollSheet sid={id} visible={pollOpen} onClose={() => setPollOpen(false)} onStarted={() => live.refetch()} />}
      <MixerSheet visible={mixerOpen} onClose={() => setMixerOpen(false)} role={isHost ? "host" : "viewer"} />
      {isLive && !isHost && !lv?.paused && ((lv as any)?.host_reconnecting ?? (st as any)?.host_reconnecting) && (
        <View testID="host-reconnecting-banner" style={[s.video, s.paused]} pointerEvents="none">
          <ActivityIndicator color={WHITE} size="large" />
          <Text style={s.pausedTitle}>Reconnecting…</Text>
          <Text style={s.pausedSub}>The streamer&apos;s connection dropped for a moment. Hang tight, the live will pick up right where it left off.</Text>
        </View>
      )}
      {isLive && !isHost && !lv?.paused && !currentFrame && ((st as any)?.media_trouble || ((st as any)?.media_ready && viewerMedia === "unavailable")) && (
        <View testID="live-trouble-banner" style={[s.video, s.paused]} pointerEvents="none">
          <Icon name="videocam-off" size={48} color={WHITE} />
          <Text style={s.pausedTitle}>Live video is having trouble</Text>
          <Text style={s.pausedSub}>We&apos;re working on it. Chat and gifts still work, and the video will come back on its own.</Text>
        </View>
      )}
      {isLive && lv?.paused && !isHost && (
        <View testID="stream-paused-overlay" style={[s.video, s.paused]}>
          <Icon name={lv.paused_reason === "background" || lv.paused_reason === "away" ? "pause-circle" : "shield-checkmark"} size={56} color={WHITE} />
          <Text style={s.pausedTitle}>{lv.paused_reason === "background" || lv.paused_reason === "away" ? "Stream paused" : "Paused for safety"}</Text>
          <Text style={s.pausedSub}>{lv.paused_reason === "background" || lv.paused_reason === "away" ? `${st?.host.name} stepped away. Hang tight, they will be right back.` : "This live is paused for a moment."}</Text>
        </View>
      )}
      {isLive && isHost && lv?.paused_reason === "minor_detected" && (
        <View testID="minor-pause-overlay" style={[s.video, s.paused]}>
          <Icon name="shield-checkmark" size={56} color={WHITE} />
          <Text style={s.pausedTitle}>Live paused for child safety</Text>
          <Text style={s.pausedSub}>A child appeared on camera for more than 30 seconds, so viewers cannot see your video right now. Resume when you are ready.</Text>
          <Pressable testID="resume-live-button" style={s.resumeBtn} onPress={resume}><Text style={s.resumeText}>Resume live</Text></Pressable>
        </View>
      )}
      {isLive && isHost && lv?.paused_reason === "nudity_warning" && (
        <View testID="nudity-warning-overlay" style={[s.video, s.paused]}>
          <Icon name="warning" size={56} color={COIN} />
          <Text style={s.pausedTitle}>Warning: nudity detected</Text>
          <Text style={s.pausedSub}>Nudity is not allowed on VlBΞ. Your live is paused and your account will be banned for 24 hours. A second strike means a permanent ban.</Text>
        </View>
      )}
      {isHost && isLive === false && (
        <View style={{ position: "absolute", left: spacing.lg, right: spacing.lg, bottom: insets.bottom + spacing.xl, zIndex: 50, elevation: 50 }}>
          <LiveRecapCard sid={id} />
          <View style={{ height: spacing.sm }} />
          <MissedRecap sid={id} testID="stream-missed-recap" />
        </View>
      )}
      {!!st && <SchemeGiftSheet visible={schemeGiftOpen} onClose={() => setSchemeGiftOpen(false)} streamId={st.stream_id} hostName={`@${st.host.username || st.host.name}`} />}
      <GiftSheet visible={giftOpen} onClose={() => setGiftOpen(false)} gifts={catalog.data?.gifts ?? []} balance={user?.role === "admin" ? Infinity : wallet.data?.coins ?? 0}
        onSend={sendGift} onGetCoins={() => { setGiftOpen(false); router.push("/wallet"); }} />
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: "#000000" },
  video: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  paused: { backgroundColor: "rgba(0,0,0,0.7)", alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.xl },
  pausedTitle: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 20 },
  pausedSub: { color: "rgba(255,255,255,0.8)", fontFamily: font, fontSize: 14, textAlign: "center" },
  resumeBtn: { marginTop: spacing.md, backgroundColor: WHITE, borderRadius: radius.pill, paddingHorizontal: spacing.xl, height: 48, justifyContent: "center" },
  resumeText: { color: "#000000", fontFamily: font, fontWeight: "800", fontSize: 15 },
  quick: { flexDirection: "row", alignItems: "center", gap: 4, height: 44, paddingHorizontal: spacing.md, borderRadius: 22, backgroundColor: COIN },
  quickText: { color: "#000000", fontFamily: font, fontWeight: "900", fontSize: 15 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg },
  host: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexShrink: 1 },
  hostName: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 15 },
  title: { color: "rgba(255,255,255,0.85)", fontFamily: font, fontSize: 12 },
  badges: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.sm },
  ended: { color: WHITE, fontFamily: font, fontWeight: "700", backgroundColor: c.scrim, paddingHorizontal: spacing.sm, borderRadius: radius.sm },
  cat: { backgroundColor: "rgba(255,255,255,0.18)", borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2, maxWidth: 160 },
  catText: { color: WHITE, fontFamily: font, fontSize: 11, fontWeight: "600" },
  hostCtrls: { paddingHorizontal: spacing.md, marginTop: spacing.xs, gap: spacing.xs },
  toolRow: { flexDirection: "row", alignItems: "center", gap: 2, padding: 4, borderRadius: radius.pill, backgroundColor: "rgba(12,10,6,0.45)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,194,74,0.5)" },
  toolScroll: { gap: 6, padding: 4, paddingRight: spacing.lg },
  viewerTools: { flexDirection: "row", gap: 6, marginLeft: "auto" },
  tool: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(12,10,6,0.55)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,194,74,0.55)" },
  ctrl: { minWidth: 40, height: 40, margin: 2, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.14)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,194,74,0.45)", alignItems: "center", justifyContent: "center" },
  ctrlWide: { flexDirection: "row", gap: spacing.xs, paddingHorizontal: spacing.md },
  ctrlOn: { backgroundColor: "rgba(255,255,255,0.4)" },
  ctrlText: { color: WHITE, fontFamily: font, fontWeight: "700", fontSize: 12 },
  endBtn: { marginLeft: "auto", backgroundColor: c.live, borderRadius: radius.pill, paddingHorizontal: spacing.lg, height: 40, justifyContent: "center" },
  endText: { color: c.onLive, fontFamily: font, fontWeight: "800" },
  chat: { maxHeight: 200, flexGrow: 0 },
  chatBubble: { alignSelf: "flex-start", maxWidth: "92%", borderRadius: 14, borderWidth: 2, borderColor: "#000000", paddingHorizontal: 10, paddingVertical: 4, marginBottom: 4 },
  chatBubbleText: { color: "#000000", fontFamily: font, fontSize: 14, lineHeight: 19, fontWeight: "600" },
  wpBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: 22, borderWidth: 2, borderColor: WHITE, backgroundColor: "rgba(0,0,0,0.5)" },
  wpText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: WHITE },
  gsPreview: { position: "absolute", top: 220, right: 16, width: 96, height: 150, borderRadius: 14, overflow: "hidden", borderWidth: 2, borderColor: WHITE },
  gsLabel: { position: "absolute", bottom: 0, left: 0, right: 0, textAlign: "center", color: WHITE, fontSize: 10, fontWeight: "800", backgroundColor: "rgba(0,0,0,0.5)", paddingVertical: 2 },
  shout: { position: "absolute", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, minHeight: 44, borderRadius: 22,
    backgroundColor: "#3A2A08", borderWidth: 2, borderColor: "#E2B04A", zIndex: 40 },
  shoutText: { color: "#FFE9A8", fontFamily: font, fontWeight: "900", fontSize: 14 },
  chatLine: { flexDirection: "row", alignItems: "center", gap: 4 },
  famTag: { fontWeight: "900", fontSize: 11, color: "#FFFFFF", backgroundColor: "#3B2A4A", borderRadius: 6, overflow: "hidden" },
  chatText: { color: WHITE, fontFamily: font, fontSize: 14, lineHeight: 20, textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4 },
  chatName: { color: WHITE, fontWeight: "800" },
  filters: { paddingTop: spacing.md, gap: spacing.sm },
  filterHint: { color: "rgba(255,255,255,0.75)", fontFamily: font, fontSize: 11, paddingHorizontal: spacing.lg },
  bar: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  input: { flex: 1, minWidth: 0, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.16)", paddingHorizontal: spacing.lg, color: WHITE, fontFamily: font, fontSize: 15 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brand, borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", alignItems: "center", justifyContent: "center" },
}));
