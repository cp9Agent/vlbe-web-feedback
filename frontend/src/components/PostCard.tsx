import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Platform, Pressable, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";

import { api, imgSrc, Post, shareUrl } from "@/src/api";
import { shareLink } from "@/src/share";
import { useAuth } from "@/src/auth";
import { InteractiveBlock, VibeCheck } from "@/src/components/Interactive";
import { PostVideo, SourceBadge } from "@/src/components/Media";
import { MusicEditor, MusicSelection } from "@/src/components/MusicEditor";
import { MusicClipChip } from "@/src/components/MusicPlayback";
import { SongLibrary } from "@/src/components/SongLibrary";
import { Pop } from "@/src/components/Pop";
import { Avatar, Icon, timeAgo, toast } from "@/src/components/ui";
import { StyledHandle, StyledName } from "@/src/components/NameText";
import { ReportSheet, ReportTarget } from "@/src/components/ReportSheet";
import { speak } from "@/src/speech";
import { TranslatableText } from "@/src/components/Translatable";
import { contrastInk, font, makeStyles, readableAccent, spacing, useTheme } from "@/src/theme";
import { useGlassCard } from "@/src/glass/Surface";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { useMediaSource } from "@/src/media/FeedPlayback";
import { mediaPlaybackManager } from "@/src/media/MediaPlaybackManager";

const etaText = (h?: number | null) => (!h ? "a day" : h < 2 ? "an hour" : h < 24 ? `${h} hours` : h < 48 ? "a day" : `${Math.round(h / 24)} days`);


export function PostCard({ post, onDeleted, active = true, preload = true, priority = 1, detail = false, mediaRef }: {
  post: Post; onDeleted?: () => void; active?: boolean; preload?: boolean; priority?: number; detail?: boolean; mediaRef?: (node: any) => void;
}) {
  const s = useStyles();
  const gc = useGlassCard(24);
  const { colors, scheme } = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [liked, setLiked] = useState(post.liked);
  const [count, setCount] = useState(post.like_count);
  const lastTap = useRef(0);
  const playTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heart = useSharedValue(0);
  const heartStyle = useAnimatedStyle(() => ({ opacity: heart.value, transform: [{ scale: 0.6 + heart.value * 0.6 }] }));
  const [reposted, setReposted] = useState(!!post.reposted);
  const [reposts, setReposts] = useState(post.repost_count ?? 0);
  const [music, setMusic] = useState<any>(post.music ?? null);
  const [videoGain, setVideoGain] = useState<number>(() => Math.max(0, Math.min(1, Number(post.music?.original_volume ?? 1))));
  const [musicEdit, setMusicEdit] = useState(false);
  const [musicLib, setMusicLib] = useState(false);
  const mediaId = `post:${post.post_id}`;
  const wasActiveRef = useRef(active);
  const [userPaused, setUserPaused] = useState(() => mediaPlaybackManager.isManualPaused(mediaId));
  const [userStarted, setUserStarted] = useState(false);
  const [videoTime, setVideoTime] = useState(0);
  const [videoActualPlaying, setVideoActualPlaying] = useState(false);
  // A manual Play tap works even when the post is below the 60% auto-play threshold;
  // any card that meets the threshold has higher priority and takes over.
  const sourceActive = active || (userStarted && !userPaused);
  const feedMedia = useMediaSource(mediaId, sourceActive, detail ? 5_000_000 : active ? priority : Math.max(0, priority - 0.5));
  const mediaMuted = feedMedia.muted || feedMedia.autoplayBlocked;
  const isPlaying = sourceActive && feedMedia.ownsAudio && (feedMedia.autoplay || userStarted) && !userPaused;
  const playMusic = useMemo(() => (music ? { ...music, loop: true } : null), [music]);
  const togglePlayback = () => {
    if (isPlaying) {
      setUserPaused(true);
      mediaPlaybackManager.manualPause(mediaId);
    } else {
      setUserPaused(false);
      setUserStarted(true);
      mediaPlaybackManager.clearManualPause(mediaId);
    }
  };
  const toggleMute = () => feedMedia.toggleMuted();
  // Respect a manual pause made on the detail/comments card when returning to the feed (and vice versa).
  // Leaving an active card (opening comments, switching tabs) always stops its own playback so only
  // the detail card continues the same media without duplicate audio.
  useEffect(() => {
    if (active) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sync with the shared manual-pause state when this post becomes active
      setUserPaused(mediaPlaybackManager.isManualPaused(mediaId));
      setUserStarted(false);
    } else if (wasActiveRef.current) {
      setUserStarted(false);
    }
    wasActiveRef.current = active;
  }, [active, mediaId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- drop manual start once the card leaves the preload window
  useEffect(() => { if (!preload) setUserStarted(false); }, [preload]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset sync clock when attached music is removed
  useEffect(() => { if (!music) { setVideoTime(0); setVideoActualPlaying(false); } }, [music]);
  useEffect(() => () => { if (playTimer.current) clearTimeout(playTimer.current); }, []);

  const toggle = async (forceLike = false) => {
    if (forceLike && liked) return;
    const next = !liked;
    setLiked(next);
    setCount((c) => c + (next ? 1 : -1));
    try {
      const r = await api(`/posts/${post.post_id}/like`, { method: "POST" });
      setLiked(r.liked);
      setCount(r.like_count);
    } catch {
      setLiked(!next);
      setCount((c) => c + (next ? -1 : 1));
    }
  };

  const replayable = post.kind === "live" && !!post.live?.frames?.length;
  const onImagePress = () => {
    const now = Date.now();
    if (replayable && now - lastTap.current >= 300) { // single tap opens the replay for everyone; double tap still likes
      const at = now;
      lastTap.current = now;
      setTimeout(() => { if (lastTap.current === at) router.push(`/replay/${post.post_id}` as any); }, 320);
      return;
    }
    if (now - lastTap.current < 300) {
      if (playTimer.current) { clearTimeout(playTimer.current); playTimer.current = null; }
      lastTap.current = 0;
      // eslint-disable-next-line react-hooks/immutability -- Reanimated shared values are mutable animation stores
      heart.value = withSequence(withSpring(1), withTiming(0, { duration: 500 }));
      if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      toggle(true);
      return;
    }
    lastTap.current = now;
    // A photo post with attached music: single tap pauses/resumes, double tap still likes.
    if (music) {
      playTimer.current = setTimeout(() => { playTimer.current = null; togglePlayback(); }, 280);
    }
  };

  const link = shareUrl(post.post_id);
  const share = async () => {
    try {
      await shareLink(`${post.author.name} on VlBΞ: ${post.caption || "Check out this post"}`, link);
    } catch {}
  };
  const minePost = post.author?.user_id === user?.user_id;
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the video mix when the post's music is removed
  useEffect(() => { if (!music) setVideoGain(1); }, [music]);
  const replaceMusic = async (sel: MusicSelection | null) => {
    try {
      await api(`/posts/${post.post_id}/music`, { method: "PATCH", body: { music: sel } });
      setMusic(sel);
      setMusicEdit(false);
      toast(sel ? "Post music updated" : "Music removed");
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
    } catch (e: any) { toast(e.message); }
  };
  const doRepost = async () => {
    try {
      await api(`/posts/${post.post_id}/repost`, { method: "POST", body: {} });
      setReposted(true);
      setReposts((n) => n + 1);
      toast("Reposted to your page");
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
    } catch (e: any) {
      toast(e.message);
    }
  };
  const del = () => {
    const go = async () => {
      try {
        await api(`/posts/${post.post_id}`, { method: "DELETE" });
        toast("Post deleted");
        qc.invalidateQueries({ queryKey: ["feed"] });
        qc.invalidateQueries({ queryKey: ["user-posts"] });
        if (onDeleted) onDeleted();
      } catch (e: any) {
        toast(e.message);
      }
    };
    if (Platform.OS === "web") return window.confirm("Delete this post? This can't be undone.") && go();
    Alert.alert("Delete this post?", "This can't be undone.", [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: go }]);
  };

  const a = post.author;
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [asked, setAsked] = useState(false);
  const [eta, setEta] = useState<number | null>(null);
  const askReview = async () => {
    try {
      const r = await api<{ eta_hours: number }>(`/posts/${post.post_id}/review-request`, { method: "POST" });
      setAsked(true);
      setEta(r.eta_hours);
      toast("Thanks — we'll take a second look");
    } catch (e: any) {
      toast(e.message);
    }
  };
  const video = post.media_type === "video";
  const showMute = !!post.image && (video || !!music);
  const mine = a.user_id === user?.user_id || user?.role === "admin";
  return (
    <View testID={`post-card-${post.post_id}`} style={s.outer}>
      <View style={[s.card, gc]}>
        <LiquidGoldBorder radius={24} />
        {!!post.repost_of && (
          <Text testID={`post-repost-label-${post.post_id}`} style={s.repostLabel}>🔁 Reposted from @{post.repost_of.author?.username ?? "someone"}</Text>
        )}
        <Pressable testID={`post-author-${post.post_id}`} style={s.head} onPress={() => router.push(`/user/${a.user_id}` as any)}>
          <Avatar uri={a.avatar} name={a.name} size={40} online={a.online} status={a.status} />
          <View style={{ flex: 1 }}>
            <StyledName st={a.style} numberOfLines={1} style={s.name}>{a.name}</StyledName>
            <StyledHandle st={a.style} style={s.handle}>@{a.username}</StyledHandle>
          </View>
          <View style={[s.timeChip, s.timeGlass]}><Text style={[s.time, { color: colors.onSurface }]}>{timeAgo(post.created_at)}</Text></View>
        </Pressable>
        {!!post.image && <View ref={mediaRef} collapsable={false} style={s.frame}>
          {video ? (preload ? (
            <Pressable testID={`post-media-tap-${post.post_id}`} accessibilityRole="button" accessibilityLabel={isPlaying ? "Pause video" : "Play video"} onPress={togglePlayback} style={s.mediaTap}>
              <PostVideo testID={`post-video-${post.post_id}`} path={post.image} style={s.image} volume={music ? videoGain : 1} muted={mediaMuted} active={isPlaying} dataSaver={feedMedia.dataSaver} positionKey={mediaId} onPlayingChange={setVideoActualPlaying} onTime={music ? setVideoTime : undefined} />
              {!isPlaying && <View pointerEvents="none" style={s.playBadge}><View style={[s.playCircle, { backgroundColor: colors.surface + "E6", borderColor: colors.brandPrimary }]}><Icon name="play" size={26} color={colors.onSurface} /></View></View>}
            </Pressable>
          ) : (
            <View testID={`post-video-placeholder-${post.post_id}`} style={[s.image, s.mediaPlaceholder]} />
          )) : (
            <Pressable testID={`post-image-${post.post_id}`} onPress={onImagePress}>
              {post.live?.frames?.length ? <ClipFrames frames={post.live.frames} style={s.image} testID={`post-clip-${post.post_id}`} playing={isPlaying} />
                : <Image source={imgSrc(post.image)} style={s.image} contentFit="cover" transition={200} />}
              {!isPlaying && !!music && <View pointerEvents="none" style={s.playBadge}><View style={[s.playCircle, { backgroundColor: colors.surface + "E6", borderColor: colors.brandPrimary }]}><Icon name="play" size={26} color={colors.onSurface} /></View></View>}
              <Animated.View pointerEvents="none" style={[s.bigHeart, heartStyle]}>
                <Icon name="heart" size={96} color={colors.accent3} />
              </Animated.View>
            </Pressable>
          )}
          {showMute && (
            <Pressable testID={`post-mute-${post.post_id}`} accessibilityRole="button" accessibilityLabel={mediaMuted ? "Unmute media" : "Mute media"} hitSlop={8}
              onPress={(e) => { (e as any)?.stopPropagation?.(); toggleMute(); }} style={[s.muteBtn, { backgroundColor: colors.surface + "E6", borderColor: colors.brandPrimary }]}>
              <Icon name={mediaMuted ? "volume-mute" : "volume-high"} size={16} color={colors.onSurface} />
            </Pressable>
          )}
          {!!post.source && <View style={s.srcTag}><SourceBadge source={post.source} testID={`post-source-${post.post_id}`} /></View>}
        </View>}
        {!!post.interactive && <InteractiveBlock post={post} />}
        {post.live?.clip ? (
          <Pressable testID={`post-clipped-by-${post.post_id}`} style={[s.liveStrip, { backgroundColor: colors.accent5 }]}
            onPress={() => (post.live?.clipped_by?.auto || !post.live?.clipped_by ? router.push(`/replay/${post.post_id}` as any) : router.push(`/user/${post.live.clipped_by.user_id}` as any))}>
            <Text style={[s.liveStripText, { color: contrastInk(colors.accent5) }]}>{post.live.clipped_by?.auto ? `⚡ AUTO-CLIP · ${post.live.clipped_by.reason ?? "big moment"} · clipped by: VlBΞ` : `🎬 CLIP · clipped by: @${post.live.clipped_by?.username ?? "a viewer"}`}</Text>
          </Pressable>
        ) : post.kind === "live" && post.live && (
          <Pressable testID={`post-live-replay-${post.post_id}`} style={[s.liveStrip, { backgroundColor: colors.live }]} onPress={() => router.push(`/replay/${post.post_id}` as any)}>
            <Text style={[s.liveStripText, { color: colors.onLive }]}>▶ LIVE RECAP · {post.live.minutes} min · 👀 {post.live.peak_viewers} · ❤ {post.live.likes} · 🪙 {post.live.gift_total}</Text>
          </Pressable>
        )}
        {!!(post as any).auto_hidden && (
          <View testID={`post-hidden-notice-${post.post_id}`} style={[s.liveStrip, { backgroundColor: colors.surfaceSecondary, gap: 6 }]}>
            <Text style={[s.caption, { fontWeight: "800" }]}>🙈 Hidden from feeds while we review reports. Only you can see it.</Text>
            {(post as any).review_requested || asked ? (
              <Text testID={`post-review-requested-${post.post_id}`} style={s.caption}>📨 Second look requested — usually takes about {etaText(eta ?? (post as any).review_eta_hours)}. We&apos;ll message you.</Text>
            ) : (
              <>
                <Text testID={`post-review-eta-${post.post_id}`} style={s.caption}>A second look usually takes about {etaText((post as any).review_eta_hours)}.</Text>
                <Pressable testID={`post-review-request-${post.post_id}`} onPress={askReview} style={{ minHeight: 44, justifyContent: "center" }}>
                  <Text style={[s.caption, { fontWeight: "900", textDecorationLine: "underline" }]}>Ask for a second look</Text>
                </Pressable>
              </>
            )}
          </View>
        )}
        {!!playMusic && <MusicClipChip selection={playMusic} autoPlay paused={!isPlaying} muted={mediaMuted} mounted={preload} testID={`post-music-${post.post_id}`} onEdit={minePost ? () => setMusicEdit(true) : undefined} hasOriginalAudio={video} onOriginalGain={setVideoGain} sync={video ? { time: videoTime, playing: videoActualPlaying && isPlaying } : null} positionKey={video ? undefined : `music:${post.post_id}`} />}
        {minePost && !music && (
          <Pressable testID={`post-add-music-${post.post_id}`} onPress={() => setMusicLib(true)} style={{ minHeight: 40, justifyContent: "center", flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="musical-notes-outline" size={15} color={readableAccent(colors.accent1, scheme)} />
            <Text style={[s.caption, { fontWeight: "800" }]}>Add music to this post</Text>
          </Pressable>
        )}
        {musicEdit && <MusicEditor visible track={music} context="post" initial={music} onClose={() => setMusicEdit(false)} onConfirm={(sel) => { replaceMusic(sel); }} />}
        {musicLib && <SongLibrary visible context="post" onClose={() => setMusicLib(false)} onPick={(sel) => { setMusicLib(false); replaceMusic(sel); }} />}
        {!!post.caption && <TranslatableText testID={`post-caption-${post.post_id}`} text={post.caption} style={s.caption} />}
        <VibeCheck post={post} />
        {!!post.topic && <View testID={`post-topic-${post.post_id}`} style={s.topic}><Text style={s.topicText}>#{post.topic}</Text></View>}
        <View style={s.panel}>
          <Block id={`post-like-${post.post_id}`} icon={liked ? "heart" : "heart-outline"} label={`${count}`} on={liked} bg={colors.accent3} onPress={() => toggle()} />
          <Block id={`post-comment-${post.post_id}`} icon="chatbubble" label={`${post.comment_count}`} bg={colors.accent5} onPress={() => router.push((post.kind === "loopz" ? `/loopz?start=${post.post_id}` : `/post/${post.post_id}`) as any)} />
          {!!post.caption && <Block id={`post-speak-${post.post_id}`} icon="volume-high" label="" onPress={() => speak(`${a.name} says: ${post.caption}`)} />}
          {a.user_id !== user?.user_id && <Block id={`post-message-${post.post_id}`} icon="paper-plane" label="" bg={colors.accent4} onPress={() => router.push(`/chat/${a.user_id}` as any)} />}
          <Block id={`post-share-${post.post_id}`} icon="share-social" label="" bg={colors.accent1} onPress={share} />
          <Block id={`post-revibe-${post.post_id}`} icon="aperture" label="" bg={colors.accent3} onPress={async () => {
            try { await api("/glimpses", { method: "POST", body: { revibe_post_id: post.post_id, bg: "obsidian", audience: "all" } }); toast("ReVibed to your Glimpse for 24 hours"); } catch (e: any) { toast(e.message); }
          }} />
          {(post.repost_of?.author?.user_id ?? a.user_id) !== user?.user_id && (
            <Block id={`post-repost-${post.post_id}`} icon="repeat" label={`${reposts}`} on={reposted} bg={colors.accent2} onPress={() => (reposted ? toast("Already on your page") : doRepost())} />
          )}
          <View style={{ flex: 1 }} />
          {mine && <Block id={`post-delete-${post.post_id}`} icon="trash-outline" label="" onPress={del} />}
          {a.user_id !== user?.user_id && <Block id={`post-report-${post.post_id}`} icon="flag-outline" label="" onPress={() => setReport({ kind: "post", id: post.post_id, label: "this post" })} />}
        </View>
        <ReportSheet target={report} onClose={() => setReport(null)} />
        <Text testID={`post-likes-${post.post_id}`} style={s.stats}>{count} {count === 1 ? "like" : "likes"} · {post.comment_count} {post.comment_count === 1 ? "comment" : "comments"}</Text>
      </View>
    </View>
  );
}


function Block({ id, label, onPress, on, icon, bg }: { id: string; label: string; onPress: () => void; on?: boolean; icon: any; bg?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const fill = on ? colors.accent3 : bg;
  const fg = fill ? contrastInk(fill) : colors.onSurface;
  return (
    <Pop testID={id} onPress={onPress} radius={14} depth={3} style={[s.block, { backgroundColor: fill ?? colors.surface }]}>
      <Icon name={icon} size={18} color={fg} />
      {!!label && <Text style={[s.blockText, { color: fg }]}>{label}</Text>}
    </Pop>
  );
}

// Plays a clip's saved frames like a short video (about 1 frame per second).
export function ClipFrames({ frames, style, testID, playing = true, onIndex }: { frames: string[]; style: any; testID: string; playing?: boolean; onIndex?: (i: number) => void }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setI((x) => (x + 1) % frames.length), 900);
    return () => clearInterval(t);
  }, [frames.length, playing]);
  useEffect(() => { onIndex?.(i); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Image testID={testID} source={imgSrc(frames[i])} style={style} contentFit="cover" transition={250} />;
}

const useStyles = makeStyles((c) => ({
  outer: { marginHorizontal: spacing.lg, marginBottom: spacing.lg },
  card: { backgroundColor: c.surface, borderRadius: 24, borderWidth: 3, borderColor: c.onSurface, padding: spacing.md, gap: spacing.md },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  name: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface },
  handle: { fontFamily: font, fontSize: 12, color: c.muted },
  timeGlass: { backgroundColor: "transparent", borderWidth: 1, borderColor: "rgba(212,175,55,0.5)" },
  timeChip: { borderRadius: 12, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: 8, paddingVertical: 2 },
  time: { fontFamily: font, fontWeight: "800", fontSize: 11 },
  frame: { borderRadius: 18, borderWidth: 3, borderColor: c.onSurface, overflow: "hidden", backgroundColor: c.surfaceTertiary },
  image: { width: "100%", aspectRatio: 1 },
  mediaTap: { width: "100%" },
  mediaPlaceholder: { backgroundColor: c.surfaceTertiary },
  mediaPlaceholderVideo: { backgroundColor: c.surfaceTertiary },
  playBadge: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  playCircle: { width: 54, height: 54, borderRadius: 27, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  muteBtn: { position: "absolute", top: spacing.sm, right: spacing.sm, width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", borderWidth: 1 },
  srcTag: { position: "absolute", top: spacing.sm, left: spacing.sm },
  bigHeart: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  caption: { fontFamily: font, fontSize: 15, color: c.onSurface, lineHeight: 21 },
  panel: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
  block: { minWidth: 44, height: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 8 },
  blockText: { fontFamily: font, fontWeight: "900", fontSize: 13 },
  repostLabel: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurfaceSecondary, marginBottom: -4 },
  liveStrip: { borderRadius: 12, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: 10, paddingVertical: 6 },
  liveStripText: { fontFamily: font, fontWeight: "900", fontSize: 12 },
  stats: { fontFamily: font, fontSize: 12, fontWeight: "600", color: c.muted },
  topic: { alignSelf: "flex-start", borderWidth: 2, borderColor: c.onSurface, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, backgroundColor: c.surfaceSecondary, marginTop: -4 },
  topicText: { fontFamily: font, fontWeight: "800", fontSize: 11, color: c.onSurface },
}));
