import Slider from "@react-native-community/slider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, AppState, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View,
} from "react-native";
import Animated, { FadeIn, FadeOut, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, shareUrl, type Gift } from "@/src/api";
import { useAuth } from "@/src/auth";
import { GlassSurface } from "@/src/glass";
import { useSelectionPlayer } from "@/src/components/MusicPlayback";
import { GlimpseRender, fmtDuration, type GlimpseEdit } from "@/src/components/GlimpseRender";
import { GiftSheet } from "@/src/components/gifts";
import { ReportSheet, type ReportTarget } from "@/src/components/ReportSheet";
import { Avatar, Icon, timeAgo, toast } from "@/src/components/ui";
import { LUX } from "@/src/liveUI";
import { useMediaSource } from "@/src/media/FeedPlayback";
import { mediaPlaybackManager } from "@/src/media/MediaPlaybackManager";
import { fmtTime, type LoopzPost } from "@/src/loopz";
import { floatingTabBarSpace } from "@/src/navigation";
import { shareLink } from "@/src/share";
import { contrastInk, font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";

const REACTIONS = ["❤️", "🔥", "😂", "😮", "👏", "💯"] as const;
const SPEEDS = [0.5, 1, 1.5, 2] as const;

const compact = (n?: number | null) => {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (v >= 10_000) return `${Math.round(v / 1000)}K`;
  if (v >= 1000) return `${(v / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(v);
};

const eventId = () => `lg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

function useLoopzTheme() {
  const s = useStyles();
  const { colors, scheme } = useTheme();
  return { s, colors, LUX: { obsidian: contrastInk(colors.accent4), gold: colors.accent4, goldInk: readableAccent(colors.accent4, scheme), muted: colors.muted, pearl: colors.onSurface } };
}

export type LoopzPlayerProps = {
  post: LoopzPost;
  active: boolean;
  topInset?: number;
  onRemove?: (pid: string) => void;
  onOpenUser?: (uid: string) => void;
};

// Full-screen vertical LOOPZ player. One instance exists per visible feed item; inactive items render a cheap placeholder in the feed.
export function LoopzPlayer({ post, active, topInset, onRemove }: LoopzPlayerProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { s, colors, LUX } = useLoopzTheme();
  const pid = post.post_id;
  const sourceId = `post:${pid}`;
  const author = post.author;
  const loopz = post.loopz;
  const studio = loopz?.studio ?? {};
  const perms = loopz?.permissions;
  const isVideo = post.media_type === "video";
  const isMine = !!user && user.user_id === author?.user_id;
  const safeTop = topInset ?? insets.top + 52;

  const toggleRef = useRef<(() => void) | null>(null);
  const seekRef = useRef<((t: number) => void) | null>(null);

  const [userPaused, setUserPaused] = useState(() => mediaPlaybackManager.isManualPaused(sourceId));
  const [userStarted, setUserStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const media = useMediaSource(sourceId, active, 2_000_000 + (active ? 1 : 0));
  const playbackActive = media.ownsAudio;
  const muted = media.muted || media.autoplayBlocked;
  const shouldRun = playbackActive && (media.autoplay || userStarted);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [liked, setLiked] = useState(!!post.liked);
  const [likeCount, setLikeCount] = useState(post.like_count ?? 0);
  const [saved, setSaved] = useState(!!post.saved);
  const [saveCount, setSaveCount] = useState(post.save_count ?? 0);
  const [followingOverride, setFollowingOverride] = useState<boolean | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  const [reactions, setReactions] = useState<Record<string, number>>(loopz?.reactions ?? {});
  const [myReaction, setMyReaction] = useState<string | null>(loopz?.my_reaction ?? null);
  const [reactionsOpen, setReactionsOpen] = useState(false);
  const [clean, setClean] = useState(false);
  const [autoLoop, setAutoLoop] = useState(true);
  const [autoplay, setAutoplay] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [showCaptions, setShowCaptions] = useState(loopz?.captions_enabled !== false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [giftOpen, setGiftOpen] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [burst, setBurst] = useState<string | null>(null);
  const [burstSeq, setBurstSeq] = useState(0);
  const [shareBusy, setShareBusy] = useState<string | null>(null);

  // Reset local interaction state when this cell is recycled for another loop.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- feed cells are recycled per post
    setLiked(!!post.liked); setLikeCount(post.like_count ?? 0);
    setSaved(!!post.saved); setSaveCount(post.save_count ?? 0);
    setReactions(loopz?.reactions ?? {}); setMyReaction(loopz?.my_reaction ?? null);
    setFollowingOverride(null);
    setUserPaused(mediaPlaybackManager.isManualPaused(`post:${post.post_id}`)); setUserStarted(false); setEnded(false); setTime(0); setClean(false); setReactionsOpen(false);
    setSpeed(1); setAutoLoop(true); setShowCaptions(loopz?.captions_enabled !== false);
    setBurst(null);
  }, [pid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const sub = AppState.addEventListener("change", (st) => setAppActive(st === "active"));
    return () => sub.remove();
  }, []);
  // Confirm the real follow state from the profile endpoint so we never accidentally unfollow someone.
  const authorFollow = useQuery<{ is_following?: boolean; requested?: boolean }>({
    queryKey: ["loopz-author-follow", author?.user_id],
    queryFn: () => api<{ is_following?: boolean; requested?: boolean }>(`/users/${author.user_id}`),
    enabled: active && !isMine && !!author?.user_id,
    staleTime: 60_000,
  });
  const following = followingOverride ?? authorFollow.data?.is_following ?? Boolean((author as any)?.is_following);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- close popovers when the cell scrolls off screen
  useEffect(() => { if (!active) { setReactionsOpen(false); setControlsOpen(false); setMoreOpen(false); setShareOpen(false); setClean(false); } }, [active]);

  // ---------- View tracking: watch time, completion and replays go to creator analytics ----------
  const viewStart = useRef(0);
  const durRef = useRef(0);
  useEffect(() => { durRef.current = duration; }, [duration]);
  const replaysRef = useRef(0);
  const completedRef = useRef(false);
  const prevTimeRef = useRef(0);
  const flushView = useCallback((postId: string, watchedMs: number) => {
    if (watchedMs < 250) return;
    api(`/loopz/${postId}/view`, {
      method: "POST",
      body: {
        watch_ms: Math.round(watchedMs), duration_ms: Math.round(durRef.current * 1000),
        completed: completedRef.current, replay: replaysRef.current > 0, source: "feed",
      },
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!active) return;
    viewStart.current = Date.now();
    prevTimeRef.current = 0;
    replaysRef.current = 0;
    completedRef.current = false;
    return () => {
      const watched = viewStart.current ? Date.now() - viewStart.current : 0;
      viewStart.current = 0;
      flushView(pid, watched);
    };
  }, [active, pid, flushView]);
  useEffect(() => () => {
    // unmount while active (e.g. changing tabs): count the last slice too
    if (viewStart.current) {
      const watched = Date.now() - viewStart.current;
      viewStart.current = 0;
      flushView(pid, watched);
    }
  }, [pid, flushView]);

  // Track loops / replays and completion from the playback clock.
  useEffect(() => {
    if (!active) return;
    const prev = prevTimeRef.current;
    if (duration > 1 && prev > duration * 0.65 && time < 0.75) {
      replaysRef.current += 1;
      completedRef.current = true;
    }
    if (duration > 0 && time >= duration - 0.35) completedRef.current = true;
    prevTimeRef.current = time;
  }, [time, duration, active]);

  // ---------- Playback clock for still-image loops (6s Quick Loop by default) ----------
  const imageDuration = Math.max(3, Math.min(600, Number((studio as any)?.image_duration_sec ?? (loopz?.quick_loop ? 6 : 6))));
  const [seekNonce, setSeekNonce] = useState(0);
  useEffect(() => {
    if (isVideo) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the still-image playback clock
    setDuration(imageDuration);
    if (!shouldRun || userPaused || ended || !appActive) { setPlaying(false); return; }
    setPlaying(true);
    const started = Date.now() - Math.min(time, imageDuration) * 1000;
    const iv = setInterval(() => {
      const raw = (Date.now() - started) / 1000;
      if (raw >= imageDuration) {
        if (autoLoop) {
          replaysRef.current += 1; completedRef.current = true;
          const t = raw % imageDuration;
          setTime(t);
        } else {
          setTime(imageDuration);
          setEnded(true);
          setPlaying(false);
        }
      } else setTime(raw);
    }, 100);
    return () => clearInterval(iv);
  }, [isVideo, shouldRun, userPaused, ended, imageDuration, autoLoop, appActive, seekNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Music sync with the video output clock ----------
  const hasOriginalAudio = isVideo && (studio.original_volume ?? 1) > 0;
  const effectiveMusic = useMemo(() => {
    if (!post.music) return null;
    return {
      ...post.music,
      volume: Math.max(0, Math.min(1, Number(post.music.volume ?? 0.7) * Number(studio.music_volume ?? 1))),
      original_volume: Math.max(0, Math.min(1, Number(post.music.original_volume ?? 1) * Number(studio.original_volume ?? 1))),
      loop: autoLoop,
    };
  }, [post.music, studio.music_volume, studio.original_volume, autoLoop]);
  const musicClock = post.music && isVideo
    ? { time, playing: shouldRun && playing && !userPaused && !ended, windowStart: 0, windowEnd: null }
    : null;
  const { originalGain } = useSelectionPlayer(effectiveMusic, {
    autoPlay: shouldRun && !userPaused && !ended && appActive, paused: !shouldRun || userPaused || ended || !appActive, muted,
    hasOriginalAudio, sync: musicClock, gestureNonce: media.gestureNonce, onAutoplayBlocked: media.reportAutoplayBlocked,
  });

  const effectivePaused = !shouldRun || userPaused || ended || !appActive;
  const renderEdit = useMemo<Partial<GlimpseEdit>>(() => {
    const base: Partial<GlimpseEdit> = studio.edit ?? {};
    const baseSpeed = Number(base.video?.speed ?? studio.speed ?? 1) || 1;
    const video: GlimpseEdit["video"] = {
      clips: base.video?.clips ?? [],
      transition: base.video?.transition ?? "none",
      speed: Math.max(0.25, Math.min(4, baseSpeed * speed)),
      originalVolume: studio.original_volume ?? base.video?.originalVolume ?? 1,
    };
    return { ...base, video };
  }, [studio.edit, studio.speed, studio.original_volume, speed]);
  const videoVolume = muted ? 0 : post.music ? originalGain : Math.max(0, Math.min(1, Number(studio.original_volume ?? 1)));
  const sourceKey = `${pid}:${post.image ?? ""}`;

  // ---------- Tap / double-tap / hold ----------
  const lastTap = useRef(0);
  const longPressRef = useRef(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const burstTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (tapTimer.current) clearTimeout(tapTimer.current); if (burstTimer.current) clearTimeout(burstTimer.current); }, []);

  const showBurst = useCallback((emoji: string) => {
    setBurst(emoji);
    setBurstSeq((n) => n + 1);
    if (burstTimer.current) clearTimeout(burstTimer.current);
    burstTimer.current = setTimeout(() => setBurst(null), 650);
  }, []);

  const toggleLike = useCallback(async () => {
    const next = !liked;
    setLiked(next); setLikeCount((c) => Math.max(0, c + (next ? 1 : -1)));
    showBurst("❤️");
    try {
      const r = await api<{ liked: boolean; like_count: number }>(`/posts/${pid}/like`, { method: "POST" });
      setLiked(!!r.liked); setLikeCount(r.like_count ?? (next ? likeCount + 1 : likeCount - 1));
      qc.invalidateQueries({ queryKey: ["user-posts"] });
    } catch (e: any) {
      setLiked(!next); setLikeCount((c) => Math.max(0, c + (next ? -1 : 1)));
      if (e?.message !== "Post not found") toast(e?.message || "Couldn't like this LOOPZ");
    }
  }, [liked, likeCount, pid, qc, showBurst]);

  const togglePlay = useCallback(() => {
    if (ended) {
      setEnded(false); setTime(0); seekRef.current?.(0); setUserPaused(false); setUserStarted(true);
      mediaPlaybackManager.clearManualPause(sourceId);
      return;
    }
    if (!shouldRun) {
      setUserStarted(true); setUserPaused(false);
      mediaPlaybackManager.clearManualPause(sourceId);
      return;
    }
    setUserPaused((p) => {
      const next = !p;
      if (next) mediaPlaybackManager.manualPause(sourceId);
      else mediaPlaybackManager.clearManualPause(sourceId);
      return next;
    });
  }, [ended, shouldRun, sourceId]);

  const onTap = useCallback(() => {
    if (clean) { setClean(false); return; }
    if (longPressRef.current) { longPressRef.current = false; return; }
    const now = Date.now();
    if (now - lastTap.current < 300) {
      if (tapTimer.current) { clearTimeout(tapTimer.current); tapTimer.current = null; }
      lastTap.current = 0;
      if (!liked) toggleLike(); else showBurst("❤️");
      return;
    }
    lastTap.current = now;
    tapTimer.current = setTimeout(() => { tapTimer.current = null; togglePlay(); }, 280);
  }, [clean, liked, toggleLike, togglePlay, showBurst]);

  const seekTo = useCallback((t: number) => {
    const dur = duration || 0;
    const clamped = Math.max(0, Math.min(dur > 0 ? dur : t, Number(t) || 0));
    setTime(clamped);
    setEnded(false);
    if (isVideo) seekRef.current?.(clamped);
    else setSeekNonce((n) => n + 1);
  }, [duration, isVideo]);

  const openControls = useCallback(() => {
    longPressRef.current = true;
    setTimeout(() => { longPressRef.current = false; }, 700);
    setControlsOpen(true);
  }, []);

  // ---------- Actions ----------
  const toggleFollow = async () => {
    if (isMine || followBusy) return;
    setFollowBusy(true);
    const next = !following;
    setFollowingOverride(next);
    try {
      const r = await api<{ is_following: boolean; requested?: boolean }>(`/users/${author.user_id}/follow`, { method: "POST" });
      setFollowingOverride(!!r.is_following);
      if (r.requested) toast("Follow request sent");
      qc.setQueryData(["loopz-author-follow", author.user_id], { is_following: !!r.is_following, requested: !!r.requested });
      qc.invalidateQueries({ queryKey: ["user", author.user_id] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
    } catch (e: any) {
      setFollowingOverride(!next);
      toast(e?.message || "Couldn't follow right now");
    } finally { setFollowBusy(false); }
  };

  const toggleSave = async () => {
    const next = !saved;
    setSaved(next); setSaveCount((c) => Math.max(0, c + (next ? 1 : -1)));
    try {
      const r = await api<{ saved: boolean; save_count?: number }>(`/loopz/${pid}/save`, { method: "POST" });
      setSaved(!!r.saved); if (r.save_count != null) setSaveCount(r.save_count);
      toast(r.saved ? "Saved to your LOOPZ" : "Removed from saved");
    } catch (e: any) {
      setSaved(!next); setSaveCount((c) => Math.max(0, c + (next ? -1 : 1)));
      toast(e?.message || "Couldn't save this LOOPZ");
    }
  };

  const react = async (emoji: string) => {
    setReactionsOpen(false);
    showBurst(emoji);
    const prev = myReaction;
    const optimistic = { ...reactions };
    if (prev) optimistic[prev] = Math.max(0, (optimistic[prev] ?? 1) - 1);
    const nextEmoji = prev === emoji ? null : emoji;
    if (nextEmoji) optimistic[nextEmoji] = (optimistic[nextEmoji] ?? 0) + 1;
    setMyReaction(nextEmoji); setReactions(optimistic);
    try {
      await api(`/loopz/${pid}/react`, { method: "POST", body: { emoji } });
    } catch (e: any) {
      setMyReaction(prev); setReactions(reactions);
      toast(e?.message || "Couldn't add your reaction");
    }
  };

  const notInterested = async () => {
    setMoreOpen(false);
    try {
      await api(`/loopz/${pid}/not-interested`, { method: "POST", body: {} });
      toast("Got it — fewer LOOPZ like this");
      onRemove?.(pid);
      qc.invalidateQueries({ queryKey: ["loopz-feed"] });
    } catch (e: any) { toast(e?.message || "Couldn't update your feed"); }
  };

  const hideCreator = async () => {
    setMoreOpen(false);
    try {
      await api("/loopz/hide-creator", { method: "POST", body: { user_id: author.user_id } });
      toast(`You won't see @${author.username || author.name} in LOOPZ`);
      onRemove?.(pid);
      qc.invalidateQueries({ queryKey: ["loopz-feed"] });
    } catch (e: any) { toast(e?.message || "Couldn't hide this creator"); }
  };

  // ---------- Gifts (existing coin → diamond economy) ----------
  const canGift = !!user && !user.is_minor && !isMine && perms?.gifts !== false;
  const catalog = useQuery({ queryKey: ["gift-catalog"], queryFn: () => api<{ gifts: Gift[] }>("/gifts/catalog"), staleTime: 300_000, enabled: giftOpen });
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api<{ coins: number }>("/wallet"), enabled: giftOpen });
  const sendGift = async (g: Gift, note: string): Promise<boolean> => {
    try {
      const r = await api<{ balance?: number; duplicate?: boolean }>(`/loopz/${pid}/gift`, {
        method: "POST", body: { gift_id: g.id, note: note || null, event_id: eventId() },
      });
      if (typeof r.balance === "number") qc.setQueryData(["wallet"], (w: any) => ({ ...(w ?? {}), coins: r.balance }));
      toast(r.duplicate ? "Gift already sent" : `Sent ${g.name} to @${author.username || author.name}`);
      qc.invalidateQueries({ queryKey: ["loopz-feed"] });
      return true;
    } catch (e: any) {
      toast(e?.message || "Couldn't send gift");
      if (e?.message === "Not enough coins") { setGiftOpen(false); router.push("/wallet" as any); }
      return false;
    }
  };

  // ---------- Sharing: external link, PULSΞ, Glimpses, private message ----------
  const link = shareUrl(pid);
  const shareText = `${author.name || author.username} on VlBΞ LOOPZ: ${post.caption || "Watch this loop"}`;
  const recordShare = (channel: string) => api(`/loopz/${pid}/share`, { method: "POST", body: { channel } }).catch(() => {});
  const copyLink = async () => {
    await Clipboard.setStringAsync(link);
    toast("Link copied");
    recordShare("copy");
  };
  const externalShare = async () => {
    setShareOpen(false);
    await shareLink(shareText, link);
    recordShare("external");
  };
  const shareToGlimpse = async () => {
    if (shareBusy) return;
    setShareBusy("glimpse");
    try {
      await api("/glimpses", { method: "POST", body: { text: `▶ Watch this LOOPZ on VlBΞ: ${link}`, bg: "obsidian", audience: "all" } });
      await recordShare("glimpse");
      toast("Shared to your Glimpse for 24 hours");
      setShareOpen(false);
    } catch (e: any) { toast(e?.message || "Couldn't share to Glimpses"); }
    finally { setShareBusy(null); }
  };
  const shareToPulse = async () => {
    if (shareBusy) return;
    setShareBusy("pulse");
    try {
      await api(`/loopz/${pid}/share`, { method: "POST", body: { channel: "pulse" } });
      await Clipboard.setStringAsync(link);
      toast("Shared to PULSΞ — link copied for your status");
      setShareOpen(false);
    } catch (e: any) { toast(e?.message || "Couldn't share to PULSΞ"); }
    finally { setShareBusy(null); }
  };
  const shareToMessage = async () => {
    setShareOpen(false);
    await Clipboard.setStringAsync(link);
    toast("Link copied — pick a friend to send it to");
    router.push(`/buddies?share=${encodeURIComponent(link)}` as any);
  };

  // ---------- Captions ----------
  const captionLines = useMemo(() => {
    const list = (loopz?.captions ?? studio.captions ?? []).filter((c) => c && String(c.text || "").trim());
    const fromOverlays = (studio.edit?.overlays ?? [])
      .filter((o) => o.kind === "text" && String(o.text || "").trim())
      .map((o) => ({ t: o.start ?? 0, text: String(o.text) }));
    return (list.length ? list : fromOverlays).slice().sort((a, b) => Number(a.t || 0) - Number(b.t || 0));
  }, [loopz?.captions, studio.captions, studio.edit?.overlays]);
  const activeCaption = useMemo(() => {
    if (!showCaptions || !captionLines.length) return "";
    let current = null as { t: number; text: string } | null;
    for (let i = 0; i < captionLines.length; i++) {
      const c = captionLines[i];
      const next = captionLines[i + 1];
      if (time + 0.15 >= Number(c.t || 0) && (!next || time + 0.15 < Number(next.t || 0) + 2.5)) current = c;
    }
    if (!current && time < Number(captionLines[0].t || 0) + 0.2) current = captionLines[0];
    return current?.text ?? "";
  }, [captionLines, time, showCaptions]);

  // ---------- Render helpers ----------
  const d = duration || 0;
  const pct = d > 0 ? Math.max(0, Math.min(1, time / d)) : 0;
  const soundTitle = loopz?.sound?.title || post.music?.title || "";
  const soundArtist = loopz?.sound?.artist || post.music?.artist || "";
  const soundKey = loopz?.sound_key || loopz?.sound?.sound_key || "";
  const clipCount = (studio.device_clips ?? studio.clips ?? (loopz as any)?.clips ?? []).length;
  const credits = loopz?.contributors ?? [];
  const remixOf = loopz?.remix_of;
  const continueOf = loopz?.continue_of;
  const replyTo = loopz?.reply_to;
  const chain = loopz?.chain;
  const together = loopz?.together;
  const live = loopz?.live_connect;
  const category = loopz?.category;
  const hashtags = loopz?.hashtags ?? [];
  const caption = post.caption || "";
  const bottomBase = floatingTabBarSpace(insets.bottom) + 8;

  const captionWords = useMemo(() => caption.split(/(\s+)/).filter(Boolean), [caption]);

  return (
    <View testID={`loopz-player-${pid}`} style={s.root}>
      {/* Media: reuse the non-destructive Glimpse renderer so filters, effects, overlays, trims and speed carry into LOOPZ */}
      <Pressable
        testID="loopz-media-tap" accessibilityLabel="Tap to pause or resume, double tap to like, hold for playback controls"
        style={StyleSheet.absoluteFill} onPress={onTap} onLongPress={clean ? undefined : openControls} delayLongPress={340}
      >
        {post.image ? (
          <GlimpseRender
            key={sourceKey}
            testID="loopz-render"
            uri={post.image}
            mediaType={isVideo ? "video" : "image"}
            edit={renderEdit}
            paused={effectivePaused}
            muted={muted}
            volume={videoVolume}
            loop={autoLoop && isVideo}
            showControls={false}
            onDuration={(ms) => { if (ms > 0) setDuration(ms / 1000); }}
            onSourceDuration={(sec) => { if ((!duration || duration <= 0) && sec > 0) setDuration(sec / (Number(studio.speed ?? 1) || 1)); }}
            onTime={(t) => { if (active) setTime(t); }}
            onPlayingChange={(p) => { if (active) setPlaying(p); }}
            onAutoplayBlocked={media.reportAutoplayBlocked}
            onEnd={() => { if (shouldRun && !autoLoop) { completedRef.current = true; setEnded(true); setUserPaused(true); } }}
            seekRef={seekRef}
            toggleRef={toggleRef}
            positionKey={sourceId}
            gestureNonce={media.gestureNonce}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={{ flex: 1, backgroundColor: colors.surfaceSecondary, alignItems: "center", justifyContent: "center" }}>
            <Icon name="play-circle-outline" size={54} color={LUX.goldInk} />
            <Text style={{ color: colors.onSurface, fontFamily: font, fontWeight: "700", marginTop: spacing.sm }}>This LOOPZ has no media yet</Text>
          </View>
        )}
      </Pressable>

      <LinearGradient pointerEvents="none" colors={[colors.surface + "D9", colors.surface + "00"]} style={[s.grad, { top: 0, height: "26%" }]} />
      <LinearGradient pointerEvents="none" colors={[colors.surface + "00", colors.surface + "66", colors.surface + "E6"]} style={[s.grad, { bottom: 0, height: "48%" }]} />

      {!!burst && (
        <Animated.Text key={`${burst}-${burstSeq}`} pointerEvents="none" entering={ZoomIn.springify().damping(10)} exiting={FadeOut.duration(240)}
          style={[s.burst, { top: insets.top + 180 }]}>
          {burst}
        </Animated.Text>
      )}

      {clean ? (
        <Pressable testID="loopz-clean-exit" accessibilityLabel="Exit clean viewing mode" style={StyleSheet.absoluteFill} onPress={() => setClean(false)} />
      ) : (
        <>
          {/* Top-left creator + follow */}
          <View pointerEvents="box-none" style={[s.topBar, { top: safeTop }]}>
            <Pressable testID="loopz-author" style={s.authorRow} onPress={() => router.push(`/user/${author.user_id}` as any)}>
              <View style={s.avatarRing}>
                <Avatar uri={author.avatar} name={author.name} size={38} />
              </View>
              <View style={{ maxWidth: 150 }}>
                <Text style={s.authorName} numberOfLines={1}>{author.username ? `@${author.username}` : author.name}</Text>
                <Text style={s.authorTime} numberOfLines={1}>{timeAgo(post.created_at)}{category ? ` · ${category}` : ""}</Text>
              </View>
            </Pressable>
            {!isMine && (
              <Pressable testID="loopz-follow" accessibilityRole="button" accessibilityLabel={following ? "Following" : "Follow creator"} disabled={followBusy}
                onPress={toggleFollow} style={[s.followBtn, following && s.followingBtn]}>
                <Text style={[s.followText, following && { color: colors.onSurface }]}>{following ? "Following" : "Follow"}</Text>
              </Pressable>
            )}
            {!isMine && <View style={{ flex: 1 }} />}
            <Pressable testID="loopz-mute" accessibilityLabel={muted ? "Unmute" : "Mute"} onPress={() => media.toggleMuted()} style={s.topIcon}>
              <Icon name={muted ? "volume-mute" : "volume-high"} size={19} color={colors.onSurface} />
            </Pressable>
            {loopz?.mode === "quick" || loopz?.quick_loop ? <View style={s.modePill}><Icon name="sync" size={11} color={LUX.obsidian} /><Text style={s.modePillText}>QUICK LOOP</Text></View> : null}
            {clipCount > 1 && <View style={[s.modePill, { backgroundColor: colors.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}><Icon name="layers-outline" size={11} color={colors.onSurface} /><Text style={[s.modePillText, { color: colors.onSurface }]}>{clipCount} CLIPS</Text></View>}
          </View>

          {/* Right-side liquid glass action rail */}
          <View pointerEvents="box-none" style={[s.rail, { bottom: bottomBase + 10 }]}>
            <Pressable testID="loopz-rail-avatar" onPress={() => router.push(`/user/${author.user_id}` as any)} style={s.railAvatarWrap}>
              <View style={s.avatarRing}><Avatar uri={author.avatar} name={author.name} size={44} /></View>
              {!isMine && (
                <Pressable testID="loopz-rail-follow" accessibilityLabel={following ? "Following" : "Follow"} onPress={toggleFollow} style={[s.railFollow, following && { backgroundColor: colors.surfaceSecondary }]}>
                  <Icon name={following ? "checkmark" : "add"} size={14} color={following ? LUX.goldInk : LUX.obsidian} />
                </Pressable>
              )}
            </Pressable>
            <RailItem icon="heart" label={liked ? "Unlike" : "Like"} onPress={() => { void toggleLike(); }} opts={{ active: liked, color: liked ? colors.live : colors.onSurface, count: likeCount, testID: "loopz-like" }} />
            <RailItem icon="happy-outline" label="Add reaction" onPress={() => setReactionsOpen((o) => !o)} opts={{ active: !!myReaction, count: myReaction || undefined, testID: "loopz-react" }} />
            <RailItem icon="chatbubble-ellipses-outline" label="Comments" onPress={() => router.push(`/post/${pid}` as any)} opts={{ count: post.comment_count ?? 0, testID: "loopz-comments" }} />
            <RailItem icon="bookmark" label={saved ? "Remove saved" : "Save"} onPress={() => { void toggleSave(); }} opts={{ active: saved, count: saveCount || undefined, testID: "loopz-save" }} />
            <RailItem icon="arrow-redo-outline" label="Share" onPress={() => setShareOpen(true)} opts={{ count: post.share_count || undefined, testID: "loopz-share" }} />
            {canGift && <RailItem icon="gift-outline" label="Send a gift" onPress={() => setGiftOpen(true)} opts={{ testID: "loopz-gift", color: LUX.goldInk }} />}
            {perms?.remix !== false && <RailItem icon="repeat-outline" label="Remix" onPress={() => { setReactionsOpen(false); router.push(`/loopz/create?mode=remix&source=${pid}&layout=side_by_side` as any); }} opts={{ testID: "loopz-remix" }} />}
            {perms?.continue !== false && <RailItem icon="play-skip-forward-outline" label="Continue this LOOPZ" onPress={() => router.push(`/loopz/create?mode=continue&source=${pid}` as any)} opts={{ testID: "loopz-continue" }} />}
            <RailItem icon="ellipsis-horizontal" label="More options" onPress={() => setMoreOpen(true)} opts={{ testID: "loopz-more" }} />
          </View>

          {reactionsOpen && (
            <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(120)} style={[s.reactionRow, { bottom: bottomBase + 300 }]}>
              {REACTIONS.map((e) => (
                <Pressable key={e} testID={`loopz-react-${e}`} accessibilityLabel={`React ${e}`} onPress={() => react(e)}
                  style={[s.reactionBtn, myReaction === e && { borderColor: colors.accent4, backgroundColor: colors.surfaceSecondary }]}>
                  <Text style={{ fontSize: 22 }}>{e}</Text>
                </Pressable>
              ))}
            </Animated.View>
          )}

          {/* Bottom-left caption, sound, live, credits, Vibe Back */}
          <View pointerEvents="box-none" style={[s.bottom, { bottom: bottomBase, paddingRight: 74 }]}>
            {!!live?.stream_id && (
              <Pressable testID="loopz-live-connect" onPress={() => router.push(`/stream/${live.stream_id}` as any)} style={s.livePill}>
                <View style={s.liveDot} />
                <Text style={s.liveText} numberOfLines={1}>{live.is_live ? "LIVE NOW" : "LIVE"} · {live.title || "Join the livestream"}</Text>
                <Icon name="chevron-forward" size={13} color={colors.onLive} />
              </Pressable>
            )}
            {(remixOf || continueOf || replyTo || chain || together) && (
              <View style={s.creditLine}>
                <Icon name={remixOf ? "repeat" : continueOf ? "play-skip-forward" : replyTo ? "chatbox-ellipses-outline" : chain ? "git-network-outline" : "people-outline"} size={13} color={LUX.goldInk} />
                <Text style={s.creditText} numberOfLines={1}>
                  {remixOf ? `Remix of @${remixOf.username || "creator"}${remixOf.layout ? ` · ${remixOf.layout.replace(/_/g, " ")}` : ""}`
                    : continueOf ? `Continued from @${continueOf.username || "creator"} (${fmtTime(continueOf.from_sec)}–${fmtTime(continueOf.to_sec)})`
                      : replyTo ? `Vibe Back to @${replyTo.username || "the community"}`
                        : chain ? `Loop Chain · ${chain.title || "collab"} · ${chain.contributors?.length ?? 1} creators`
                          : `Loop Together · ${together?.title || "collab"} · ${together?.clips?.length ?? 0} clips`}
                </Text>
              </View>
            )}
            <Pressable testID="loopz-open-author" onPress={() => router.push(`/user/${author.user_id}` as any)}>
              <Text style={s.username} numberOfLines={1}>@{author.username || author.name}</Text>
            </Pressable>
            {!!caption && (
              <Text testID="loopz-caption" style={s.caption} numberOfLines={3}>
                {captionWords.map((w, i) => {
                  const isTag = /^[#@][\w\d_-]+[.,!?:;]?$/.test(w);
                  return <Text key={i} style={isTag ? s.hashtag : undefined}>{w}</Text>;
                })}
                {hashtags.filter((h) => !caption.toLowerCase().includes(String(h).toLowerCase())).map((h) => (
                  <Text key={`h-${h}`} style={s.hashtag}>{` #${String(h).replace(/^#/, "")}`}</Text>
                ))}
              </Text>
            )}
            {!!loopz?.tagged_users?.length && (
              <Text style={s.tagged} numberOfLines={1}>With {loopz.tagged_users.slice(0, 3).map((u) => `@${u}`).join(", ")}{loopz.tagged_users.length > 3 ? ` +${loopz.tagged_users.length - 3}` : ""}</Text>
            )}
            {!!credits.length && (
              <Text style={s.tagged} numberOfLines={1}>Credits: {credits.slice(0, 4).map((c) => `@${c.username || c.name}`).join(" · ")}</Text>
            )}
            <Pressable testID="loopz-sound-row" onPress={() => router.push((soundKey ? `/loopz/sounds?key=${encodeURIComponent(soundKey)}` : "/loopz/sounds") as any)} style={s.soundRow}>
              <View style={s.disc}><Icon name="musical-notes" size={13} color={LUX.obsidian} /></View>
              <View style={{ flex: 1 }}>
                <Text style={s.soundTitle} numberOfLines={1}>{soundTitle ? `♫ ${soundTitle}` : "Original sound"}{soundArtist ? ` · ${soundArtist}` : ""}</Text>
                <Text style={s.soundSub} numberOfLines={1}>{soundKey ? "Sound Match · find videos with this sound" : "Tap to explore licensed sounds"}{loopz?.quick_loop ? " · seamless loop" : ""}</Text>
              </View>
            </Pressable>
            <View style={s.actionRow}>
              <Pressable testID="loopz-vibe-back" style={s.vibeBtn} onPress={() => router.push(`/loopz/create?mode=vibe_back&source=${pid}` as any)}>
                <Icon name="videocam-outline" size={14} color={LUX.obsidian} />
                <Text style={s.vibeText}>Vibe Back</Text>
              </Pressable>
              {!!chain?.chain_id && chain.owner_id === user?.user_id && (
                <Pressable style={s.softBtn} onPress={() => router.push(`/loopz/academy?chain=${chain.chain_id}` as any)}>
                  <Icon name="people-outline" size={13} color={LUX.pearl} /><Text style={s.softBtnText}>Manage Chain</Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* Caption overlay */}
          {!!activeCaption && (
            <View pointerEvents="none" style={[s.captionOverlayWrap, { bottom: bottomBase + 220 }]}>
              <View style={s.captionOverlay}><Text testID="loopz-active-caption" style={s.captionOverlayText}>{activeCaption}</Text></View>
            </View>
          )}

          {/* Progress bar + elapsed / total */}
          <View pointerEvents="none" style={[s.progressWrap, { bottom: bottomBase - 10 }]}>
            <View style={s.progressTrack}><View style={[s.progressFill, { width: `${pct * 100}%` }]} /></View>
          </View>
          {isMine && (
            <Pressable testID="loopz-stats-pill" onPress={() => router.push("/loopz/analytics" as any)} style={[s.statsPill, { bottom: bottomBase - 4 }]}>
              <Icon name="stats-chart" size={12} color={LUX.goldInk} />
              <Text style={s.statsText}>{compact(post.view_count ?? 0)} views · {compact(post.loopz_gift_coins ?? 0)} gifts</Text>
            </Pressable>
          )}
        </>
      )}

      {/* ---------- Playback controls (hold or long-press) ---------- */}
      <Modal visible={controlsOpen} transparent animationType="slide" onRequestClose={() => setControlsOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setControlsOpen(false)} />
        <View testID="loopz-controls-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.sheetHandle} />
          <Text style={s.sheetTitle}>Playback controls</Text>
          <Text style={s.sheetMeta}>{fmtDuration(time)} / {fmtDuration(duration)}{speed !== 1 ? ` · ${speed}×` : ""}{ended ? " · ended" : userPaused || !shouldRun ? " · paused" : ""}</Text>
          <Slider
            testID="loopz-seek-slider" style={{ height: 36, width: "100%" }}
            minimumValue={0} maximumValue={Math.max(0.1, duration)} value={Math.min(time, Math.max(0.1, duration))}
            minimumTrackTintColor={LUX.goldInk} maximumTrackTintColor={colors.border} thumbTintColor={LUX.goldInk}
            onSlidingComplete={(v) => seekTo(v)}
          />
          <View style={s.seekRow}>
            {[[-5, "5s back"], [-1, "1s back"], [1, "1s forward"], [5, "5s forward"]].map(([delta, label]) => (
              <Pressable key={label as string} testID={`loopz-seek-${delta}`} style={s.chip} onPress={() => seekTo(time + Number(delta))}>
                <Text style={s.chipText}>{Number(delta) > 0 ? `+${delta}s` : `${delta}s`}</Text>
              </Pressable>
            ))}
            <Pressable testID="loopz-play-toggle" style={[s.chip, { borderColor: LUX.gold }]} onPress={togglePlay}>
              <Icon name={ended || userPaused || !shouldRun ? "play" : "pause"} size={14} color={LUX.goldInk} />
              <Text style={[s.chipText, { color: colors.onSurface }]}>{ended || userPaused || !shouldRun ? "Play" : "Pause"}</Text>
            </Pressable>
          </View>
          <Text style={s.sectionLabel}>Playback speed</Text>
          <View style={s.seekRow}>
            {SPEEDS.map((sp) => (
              <Pressable key={sp} testID={`loopz-speed-${sp}`} style={[s.chip, speed === sp && s.chipOn]} onPress={() => setSpeed(sp)}>
                <Text style={[s.chipText, speed === sp && { color: LUX.obsidian }]}>{sp}×</Text>
              </Pressable>
            ))}
          </View>
          <View style={s.toggleRow}>
            <Text style={s.toggleLabel}>Captions</Text>
                          <Switch testID="loopz-captions-switch" value={showCaptions} onValueChange={setShowCaptions} trackColor={{ true: colors.accent4, false: colors.borderStrong }} thumbColor={colors.surface} />
          </View>
          <View style={s.toggleRow}>
            <Text style={s.toggleLabel}>Auto-loop</Text>
                          <Switch testID="loopz-autoloop-switch" value={autoLoop} onValueChange={(v) => { setAutoLoop(v); if (v) setEnded(false); }} trackColor={{ true: colors.accent4, false: colors.borderStrong }} thumbColor={colors.surface} />
          </View>
          <View style={s.toggleRow}>
            <Text style={s.toggleLabel}>Autoplay next LOOPZ</Text>
                          <Switch testID="loopz-autoplay-switch" value={autoplay} onValueChange={setAutoplay} trackColor={{ true: colors.accent4, false: colors.borderStrong }} thumbColor={colors.surface} />
          </View>
          <View style={s.sheetActions}>
            <Pressable testID="loopz-clean-mode" style={[s.primaryBtn, { flex: 1 }]} onPress={() => { setControlsOpen(false); setClean(true); toast("Clean mode · tap the screen to show controls"); }}>
              <Icon name="eye-off-outline" size={16} color={LUX.obsidian} /><Text style={s.primaryBtnText}>Clean viewing</Text>
            </Pressable>
            <Pressable style={[s.softBigBtn, { flex: 1 }]} onPress={() => setControlsOpen(false)}><Text style={s.softBigText}>Done</Text></Pressable>
          </View>
        </View>
      </Modal>

      {/* ---------- More sheet ---------- */}
      <Modal visible={moreOpen} transparent animationType="slide" onRequestClose={() => setMoreOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setMoreOpen(false)} />
        <View testID="loopz-more-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.sheetHandle} />
          <Text style={s.sheetTitle}>LOOPZ options</Text>
          <ScrollView style={{ maxHeight: 470 }} contentContainerStyle={{ gap: 2 }}>
            <MoreRow icon="share-social-outline" label="Share LOOPZ" hint="PULSΞ, Glimpses, messages or link" testID="loopz-more-share" onPress={() => { setMoreOpen(false); setShareOpen(true); }} />
            <MoreRow icon="eye-off-outline" label="Not interested" hint="Show fewer LOOPZ like this" testID="loopz-not-interested" onPress={notInterested} />
            <MoreRow icon="person-remove-outline" label="Hide creator" hint={`Stop seeing @${author.username || author.name}`} testID="loopz-hide-creator" onPress={hideCreator} />
            <MoreRow icon="repeat-outline" label="Remix this LOOPZ" hint="Side-by-side, top-bottom, green screen or PiP" testID="loopz-more-remix" onPress={() => { setMoreOpen(false); router.push(`/loopz/create?mode=remix&source=${pid}&layout=side_by_side` as any); }} />
            <MoreRow icon="play-skip-forward-outline" label="Continue this LOOPZ" hint="Pick an authorized portion and add your take" testID="loopz-more-continue" onPress={() => { setMoreOpen(false); router.push(`/loopz/create?mode=continue&source=${pid}` as any); }} />
            <MoreRow icon="videocam-outline" label="Vibe Back" hint="Reply with your own video" testID="loopz-more-vibe" onPress={() => { setMoreOpen(false); router.push(`/loopz/create?mode=vibe_back&source=${pid}` as any); }} />
            <MoreRow icon="musical-notes-outline" label="Sound Match" hint="Videos using the same sound" testID="loopz-more-sound" onPress={() => { setMoreOpen(false); router.push((soundKey ? `/loopz/sounds?key=${encodeURIComponent(soundKey)}` : "/loopz/sounds") as any); }} />
            <MoreRow icon="stats-chart-outline" label="Creator analytics" hint={isMine ? "Views, retention, gifts and more" : "See your LOOPZ performance"} testID="loopz-more-analytics" onPress={() => { setMoreOpen(false); router.push("/loopz/analytics" as any); }} />
            <MoreRow icon="calendar-outline" label="Saved drafts" hint="Pick up an unfinished LOOPZ" testID="loopz-more-drafts" onPress={() => { setMoreOpen(false); router.push("/loopz/create?drafts=1" as any); }} />
            <MoreRow icon="flag-outline" label="Report" hint="Report this LOOPZ to the VlBΞ team" danger testID="loopz-more-report" onPress={() => { setMoreOpen(false); setReport({ kind: "post", id: pid, label: "LOOPZ" }); }} />
            {isMine && (
              <MoreRow icon="create-outline" label="Edit caption & settings" hint="Edit published caption, audience or permissions" testID="loopz-more-edit" onPress={() => { setMoreOpen(false); router.push(`/loopz/edit?id=${pid}` as any); }} />
            )}
            {isMine && (
              <MoreRow icon="bar-chart-outline" label="Open analytics" hint="Compare this LOOPZ with your others" testID="loopz-more-open-analytics" onPress={() => { setMoreOpen(false); router.push("/loopz/analytics" as any); }} />
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* ---------- Share sheet ---------- */}
      <Modal visible={shareOpen} transparent animationType="slide" onRequestClose={() => setShareOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setShareOpen(false)} />
        <View testID="loopz-share-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.sheetHandle} />
          <Text style={s.sheetTitle}>Share this LOOPZ</Text>
          <View style={s.linkBox}>
            <Text numberOfLines={1} style={s.linkText}>{link}</Text>
            <Pressable testID="loopz-copy-link" style={s.copyBtn} onPress={copyLink}><Text style={s.copyBtnText}>Copy</Text></Pressable>
          </View>
          <View style={s.shareGrid}>
            <ShareOption icon="chatbubble-ellipses-outline" label="PULSΞ" busy={shareBusy === "pulse"} testID="loopz-share-pulse" onPress={shareToPulse} />
            <ShareOption icon="aperture-outline" label="Glimpses" busy={shareBusy === "glimpse"} testID="loopz-share-glimpse" onPress={shareToGlimpse} />
            <ShareOption icon="paper-plane-outline" label="Message" testID="loopz-share-message" onPress={shareToMessage} />
            <ShareOption icon="link-outline" label="Copy link" testID="loopz-share-copy" onPress={copyLink} />
            <ShareOption icon="share-outline" label="More apps" testID="loopz-share-native" onPress={externalShare} />
          </View>
          <Text style={s.shareHint}>Share links open the LOOPZ on VlBΞ. Only people allowed by the creator&apos;s privacy settings can watch.</Text>
        </View>
      </Modal>

      <GiftSheet
        visible={giftOpen} onClose={() => setGiftOpen(false)} gifts={catalog.data?.gifts ?? []}
        balance={user?.role === "admin" ? Infinity : wallet.data?.coins ?? 0}
        title={`Gift @${author.username || author.name}`} onSend={sendGift}
        onGetCoins={() => { setGiftOpen(false); router.push("/wallet" as any); }}
      />
      <ReportSheet target={report} onClose={() => setReport(null)} />
    </View>
  );
}

type RailOpts = { active?: boolean; color?: string; count?: number | string; testID?: string; badge?: string };

function RailItem({ icon, label, onPress, opts }: { icon: any; label: string; onPress: () => void; opts?: RailOpts }) {
  const { s, colors, LUX } = useLoopzTheme();
  return (
    <Pressable testID={opts?.testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.railItem, pressed && { opacity: 0.65 }]}>
      <GlassSurface radius={22} noBlur style={s.railGlass}>
        <View style={s.railIconWrap}>
          <Icon name={icon} size={23} color={opts?.color ?? (opts?.active ? LUX.goldInk : colors.onSurface)} />
          {!!opts?.badge && <View style={s.railBadge}><Text style={s.railBadgeText}>{opts.badge}</Text></View>}
        </View>
      </GlassSurface>
      {opts?.count !== undefined && <Text style={s.railCount}>{typeof opts.count === "number" ? compact(opts.count) : opts.count}</Text>}
    </Pressable>
  );
}

function MoreRow({ icon, label, hint, onPress, danger, testID }: { icon: any; label: string; hint?: string; onPress: () => void; danger?: boolean; testID?: string }) {
  const { s, colors, LUX } = useLoopzTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [s.moreRow, pressed && { backgroundColor: colors.surfaceSecondary }]}>
      <View style={[s.moreIcon, danger && { backgroundColor: colors.surfaceSecondary }]}><Icon name={icon} size={20} color={danger ? colors.error : LUX.goldInk} /></View>
      <View style={{ flex: 1 }}>
        <Text style={[s.moreLabel, danger && { color: colors.error }]}>{label}</Text>
        {!!hint && <Text style={s.moreHint} numberOfLines={1}>{hint}</Text>}
      </View>
      <Icon name="chevron-forward" size={17} color={colors.muted} />
    </Pressable>
  );
}

function ShareOption({ icon, label, onPress, busy, testID }: { icon: any; label: string; onPress: () => void; busy?: boolean; testID?: string }) {
  const { s, colors, LUX } = useLoopzTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`Share via ${label}`} disabled={busy} onPress={onPress} style={({ pressed }) => [s.shareOpt, pressed && { opacity: busy ? 0.45 : 0.65 }]}>
      <GlassSurface radius={24} noBlur style={s.shareOptGlass}>
        {busy ? <ActivityIndicator color={LUX.goldInk} size="small" /> : <Icon name={icon} size={22} color={LUX.goldInk} />}
      </GlassSurface>
      <Text style={s.shareOptLabel}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => {
  const LUX = { obsidian: contrastInk(c.accent4), gold: c.accent4, muted: c.muted, pearl: c.onSurface };
  return {
  root: { flex: 1, backgroundColor: "#000000", overflow: "hidden" },
  grad: { position: "absolute", left: 0, right: 0 },
  burst: { position: "absolute", alignSelf: "center", fontSize: 96, textShadowColor: "rgba(0,0,0,0.45)", textShadowRadius: 12 },
  topBar: { position: "absolute", left: spacing.md, right: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  authorRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, maxWidth: "64%" },
  avatarRing: { borderRadius: 28, padding: 2, borderWidth: 1.5, borderColor: "rgba(226,176,74,0.9)", backgroundColor: c.surfaceSecondary },
  authorName: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 14, textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4 },
  authorTime: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 10, marginTop: 1 },
  followBtn: { minHeight: 34, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.45)" },
  followingBtn: { backgroundColor: c.surfaceSecondary, borderColor: "rgba(255,255,255,0.35)" },
  followText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12 },
  topIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.22)" },
  modePill: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, minHeight: 24, borderRadius: radius.pill, backgroundColor: LUX.gold },
  modePillText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 9, letterSpacing: 0.5 },
  clipPill: { flexDirection: "row", alignItems: "center" },
  rail: { position: "absolute", right: spacing.sm, alignItems: "center", gap: 5 },
  railAvatarWrap: { alignItems: "center", marginBottom: 4 },
  railFollow: { position: "absolute", bottom: -8, width: 22, height: 22, borderRadius: 11, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "#000000" },
  railItem: { alignItems: "center", width: 54 },
  railGlass: { width: 46, height: 46, alignItems: "center", justifyContent: "center" },
  railIconWrap: { alignItems: "center", justifyContent: "center" },
  railBadge: { position: "absolute", right: -8, top: -8, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
  railBadgeText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 9 },
  railCount: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 11, marginTop: 2, textShadowColor: "rgba(0,0,0,0.7)", textShadowRadius: 4 },
  reactionRow: { position: "absolute", right: spacing.sm, flexDirection: "row", gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(226,176,74,0.45)" },
  reactionBtn: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "transparent" },
  bottom: { position: "absolute", left: spacing.md },
  livePill: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", backgroundColor: c.live, borderRadius: radius.pill, paddingHorizontal: 10, minHeight: 30, marginBottom: spacing.xs, maxWidth: 260 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#FFFFFF" },
  liveText: { color: c.onLive, fontFamily: font, fontWeight: "900", fontSize: 11, flexShrink: 1 },
  creditLine: { flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 4 },
  creditText: { color: c.muted, fontFamily: font, fontWeight: "700", fontSize: 11, flexShrink: 1 },
  username: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 16, marginBottom: 2, textShadowColor: "rgba(0,0,0,0.55)", textShadowRadius: 4 },
  caption: { color: c.onSurface, fontFamily: font, fontWeight: "500", fontSize: 13, lineHeight: 18, marginBottom: 5, textShadowColor: "rgba(0,0,0,0.55)", textShadowRadius: 4 },
  hashtag: { color: c.onSurface, fontWeight: "800" },
  tagged: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 11, marginBottom: 3 },
  soundRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, marginBottom: 8, maxWidth: 290 },
  disc: { width: 30, height: 30, borderRadius: 15, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.55)" },
  soundTitle: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  soundSub: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 10, marginTop: 1 },
  actionRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  vibeBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: LUX.gold },
  vibeText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12 },
  softBtn: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 34, paddingHorizontal: 11, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  softBtnText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 11 },
  captionOverlayWrap: { position: "absolute", left: 18, right: 18, alignItems: "center" },
  captionOverlay: { backgroundColor: c.surface, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(226,176,74,0.3)" },
  captionOverlayText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 16, textAlign: "center", lineHeight: 22 },
  progressWrap: { position: "absolute", left: spacing.md, right: spacing.md },
  progressTrack: { height: 3, borderRadius: 2, backgroundColor: c.border, overflow: "hidden" },
  progressFill: { height: 3, backgroundColor: LUX.gold, borderRadius: 2 },
  statsPill: { position: "absolute", right: spacing.md, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 9, minHeight: 24, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(226,176,74,0.32)" },
  statsText: { color: c.muted, fontFamily: font, fontWeight: "700", fontSize: 10 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderColor: "rgba(226,176,74,0.4)" },
  sheetHandle: { alignSelf: "center", width: 42, height: 4, borderRadius: 2, backgroundColor: c.border, marginBottom: 4 },
  sheetTitle: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 18 },
  sheetMeta: { color: c.muted, fontFamily: font, fontWeight: "700", fontSize: 12 },
  seekRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, paddingHorizontal: 11, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: LUX.gold, borderColor: LUX.gold },
  chipText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  sectionLabel: { color: c.muted, fontFamily: font, fontWeight: "800", fontSize: 11, textTransform: "uppercase", letterSpacing: 0.6, marginTop: 4 },
  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 40 },
  toggleLabel: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 13 },
  sheetActions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.xs },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 48, borderRadius: radius.pill, backgroundColor: LUX.gold },
  primaryBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 14 },
  softBigBtn: { alignItems: "center", justifyContent: "center", minHeight: 48, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  softBigText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 14 },
  moreRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: 4, borderRadius: radius.md },
  moreIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(226,176,74,0.14)", alignItems: "center", justifyContent: "center" },
  moreLabel: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 14 },
  moreHint: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 11, marginTop: 1 },
  linkBox: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: c.surfaceSecondary, borderRadius: radius.md, paddingLeft: spacing.md, paddingRight: 4, minHeight: 46, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  linkText: { flex: 1, color: c.onSurface, fontFamily: font, fontWeight: "600", fontSize: 11 },
  copyBtn: { minHeight: 36, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  copyBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 12 },
  shareGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", gap: spacing.sm, marginTop: spacing.xs },
  shareOpt: { width: "30%", alignItems: "center", gap: 6, paddingVertical: 4 },
  shareOptGlass: { width: 54, height: 54, alignItems: "center", justifyContent: "center" },
  shareOptLabel: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 11, textAlign: "center" },
  shareHint: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 11, lineHeight: 16, marginTop: spacing.xs },
  };
});
