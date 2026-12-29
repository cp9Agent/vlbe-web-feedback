import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSelectionPlayer } from "@/src/components/MusicPlayback";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, AppState, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming, runOnJS } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { GlimpseRender, normalizeGlimpseEdit } from "@/src/components/GlimpseRender";
import { StickerView, stickerVisibleAt } from "@/src/components/GlimpseStickers";
import { GiftSheet } from "@/src/components/gifts";
import { useAuth } from "@/src/auth";
import type { Gift } from "@/src/api";
import { useGlimpseFeed } from "@/src/components/GlimpsesRow";
import { ReportSheet, type ReportTarget } from "@/src/components/ReportSheet";
import { Avatar, Icon, timeAgo, toast } from "@/src/components/ui";
import { glassHaptic, LiquidGlassBottomSheet, useGlass } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { Glimpse, GLIMPSE_BGS, GLIMPSE_REACTIONS } from "@/src/glimpses";
import { LUX } from "@/src/liveUI";
import { useMediaSource } from "@/src/media/FeedPlayback";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

const PHOTO_MS = 6000;

function useGlimpseViewerTheme() {
  const st = useStyles();
  const { colors } = useTheme();
  return { st, colors, LUX: { obsidian: colors.onAccent, gold: colors.accent4, muted: colors.muted, pearl: colors.onSurface, glass: colors.surfaceSecondary, glassStrong: colors.surfaceSecondary, glassOn: colors.surfaceTertiary, line: colors.border, lineSoft: colors.border } };
}

// Full-screen Glimpse player: tap right/left to skip, hold to pause, auto-advances to the next person.
export default function GlimpseViewer() {
  const { uid } = useLocalSearchParams<{ uid: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { reduceMotion } = useGlass();
  const { st, colors, LUX } = useGlimpseViewerTheme();
  const feed = useGlimpseFeed();
  const order = useMemo(() => (feed.data ?? []).filter((r) => r.glimpses.length).map((r) => r.user.user_id), [feed.data]);
  const [who, setWho] = useState(uid);
  const group = (feed.data ?? []).find((r) => r.user.user_id === who);
  const list = useQuery({ queryKey: ["glimpses", who], queryFn: () => api<Glimpse[]>(`/glimpses/user/${who}`) });
  const items = list.data ?? [];
  const [idx, setIdx] = useState<number | null>(null);
  // lock the starting Glimpse once per person (first unseen), so refetches after a like/reaction never jump
  useEffect(() => { if (idx === null && list.data) setIdx(Math.max(0, list.data.findIndex((g) => !g.seen))); }, [idx, list.data]);
  const start = Math.min(idx ?? 0, Math.max(0, items.length - 1));
  const cur = idx === null ? undefined : items[start];
  const ownerQ = useQuery({ queryKey: ["user", who], queryFn: () => api<any>(`/users/${who}`), enabled: !!who && !group });
  const ownerUser = group?.user ?? ownerQ.data;
  const mine = !!group?.is_me;
  const m = useMaterial();
  const [paused, setPaused] = useState(false);
  const [playTime, setPlayTime] = useState(0);
  const [videoPlaying, setVideoPlaying] = useState(false);
  const [focused, setFocused] = useState(true);
  const [appActive, setAppActive] = useState(() => AppState.currentState === "active" || AppState.currentState === "unknown");
  useFocusEffect(useCallback(() => { setFocused(true); return () => setFocused(false); }, []));
  useEffect(() => { const sub = AppState.addEventListener("change", (s) => setAppActive(s === "active")); return () => sub.remove(); }, []);
  const [text, setText] = useState("");
  const [sheet, setSheet] = useState<"" | "viewers" | "more" | "gift">("");
  const catalog = useQuery({ queryKey: ["gift-catalog"], queryFn: () => api<{ gifts: Gift[] }>("/gifts/catalog"), staleTime: 300000 });
  const { user: me, refresh } = useAuth();
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api<{ coins: number }>("/wallet"), enabled: !group?.is_me });
  const sendGift = async (gf: Gift, note: string) => {
    if (!cur) return false;
    try {
      // one event id per tap: a retry after a dropped connection is never charged twice
      await api(`/glimpses/${cur.glimpse_id}/gift`, { method: "POST", body: { gift_id: gf.id, note: note.trim() || undefined, event_id: `${Date.now()}${Math.random().toString(36).slice(2, 10)}` } });
      glassHaptic(); refresh(); wallet.refetch(); setSheet("");
      setBurst("🎁"); pop.value = reduceMotion ? withSequence(withTiming(1, { duration: 1 }), withTiming(0, { duration: 700 })) : withSequence(withSpring(1, { damping: 8 }), withTiming(0, { duration: 600 }));
      toast(`${gf.name} sent!`);
      return true;
    } catch (e: any) { toast(e.message); return false; }
  };
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [burst, setBurst] = useState<string | null>(null);
  const [dur, setDur] = useState(PHOTO_MS);
  const prog = useSharedValue(0);
  const pop = useSharedValue(0);
  const seen = useRef(new Set<string>());
  const [answering, setAnswering] = useState(false);
  const hold = paused || !!sheet || !!report || text.length > 0 || answering;
  // Pause when another surface owns audio (comment panel, live, call) or the route/app is not active.
  const media = useMediaSource(`glimpse:${cur?.glimpse_id ?? who}`, focused && !!cur, 4_000_000);
  const muted = media.muted || media.autoplayBlocked;
  const visibleHold = hold || !focused || !appActive || !media.ownsAudio;
  const music = cur?.stickers?.find((s) => s.type === "music") as any;
  const curEdit = useMemo(() => normalizeGlimpseEdit(cur?.edit), [cur?.edit]);
  // Plays only the selected Glimpse clip, with beat-aligned start, volume, fades, loop and safe mixing with video.
  const hasVideoAudio = cur?.media_type === "video" && !!cur?.media_path;
  const musicSync = cur?.media_type === "video" ? { time: playTime, playing: videoPlaying, windowStart: music?.show_start ?? null, windowEnd: music?.show_end ?? null } : null;
  const { originalGain } = useSelectionPlayer(music ? { ...music, source: music.source ?? "deezer", artist: music.artist ?? "" } : null,
    { autoPlay: true, paused: visibleHold, muted, hasOriginalAudio: hasVideoAudio, sync: musicSync, gestureNonce: media.gestureNonce, onAutoplayBlocked: media.reportAutoplayBlocked });

  const close = () => { qc.invalidateQueries({ queryKey: ["glimpse-feed"] }); if (router.canGoBack()) router.back(); else router.replace("/"); };
  const nextUser = (dir: 1 | -1) => {
    const at = order.indexOf(who);
    const i = at + dir;
    if (at < 0 || i < 0 || i >= order.length) return close();
    setWho(order[i]); setIdx(null);
  };
  const next = () => (start + 1 < items.length ? setIdx(start + 1) : nextUser(1));
  const prev = () => (start > 0 ? setIdx(start - 1) : nextUser(-1));

  useEffect(() => {
    if (!cur || mine || seen.current.has(cur.glimpse_id)) return;
    seen.current.add(cur.glimpse_id);
    api(`/glimpses/${cur.glimpse_id}/view`, { method: "POST" }).catch(() => {});
  }, [cur, mine]);

  // progress bar; videos report their own length
  useEffect(() => { setDur(PHOTO_MS); prog.value = 0; setAnswering(false); setPlayTime(0); setVideoPlaying(false); }, [cur?.glimpse_id, prog]);
  useEffect(() => {
    if (!cur) return;
    if (cur.media_type === "video") return; // video progress follows the real looped video clock
    if (visibleHold) { cancelAnimation(prog); return; }
    const left = (1 - prog.value) * dur;
    prog.value = withTiming(1, { duration: left, easing: Easing.linear }, (done) => { if (done) runOnJS(next)(); });
    return () => cancelAnimation(prog);
  }, [cur?.glimpse_id, visibleHold, dur]); // eslint-disable-line react-hooks/exhaustive-deps
  const bar = useAnimatedStyle(() => ({ width: `${prog.value * 100}%` }));
  const burstSt = useAnimatedStyle(() => ({ opacity: pop.value, transform: [{ scale: 0.6 + pop.value * 0.9 }, { translateY: -pop.value * 40 }] }));

  const react = async (emoji: string) => {
    if (!cur) return;
    glassHaptic();
    setBurst(emoji);
    pop.value = reduceMotion ? withSequence(withTiming(1, { duration: 1 }), withTiming(0, { duration: 700 })) : withSequence(withSpring(1, { damping: 8 }), withTiming(0, { duration: 600 }));
    try { await api(`/glimpses/${cur.glimpse_id}/react`, { method: "POST", body: { emoji } }); list.refetch(); } catch (e: any) { toast(e.message); }
  };
  const like = async () => {
    if (!cur) return;
    glassHaptic();
    try { await api(`/glimpses/${cur.glimpse_id}/like`, { method: "POST" }); list.refetch(); } catch (e: any) { toast(e.message); }
  };
  const reply = async () => {
    if (!cur || !text.trim()) return;
    try { await api(`/glimpses/${cur.glimpse_id}/reply`, { method: "POST", body: { text } }); setText(""); toast("Reply sent to their messages"); } catch (e: any) { toast(e.message); }
  };
  const del = async () => {
    if (!cur) return;
    const go = async () => { try { await api(`/glimpses/${cur.glimpse_id}`, { method: "DELETE" }); setSheet(""); qc.invalidateQueries({ queryKey: ["glimpse-feed"] }); list.refetch(); toast("Glimpse deleted"); } catch (e: any) { toast(e.message); } };
    if (Platform.OS === "web") return go();
    Alert.alert("Delete this Glimpse?", "It disappears for everyone.", [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: go }]);
  };
  const mute = async () => {
    try { const r = await api<{ muted: boolean }>(`/glimpses/mute/${who}`, { method: "POST" }); toast(r.muted ? "Muted. Their Glimpses won't show in your row." : "Unmuted"); setSheet(""); if (r.muted) close(); } catch (e: any) { toast(e.message); }
  };
  const block = async () => {
    try { await api(`/blocks/${who}`, { method: "POST", body: { chat: true, call: true } }); toast("Blocked"); close(); } catch (e: any) { toast(e.message); }
  };

  if (list.isLoading || (idx === null && !!list.data?.length)) return <View style={st.root}><ActivityIndicator color={LUX.gold} style={{ flex: 1 }} /></View>;
  if (!cur) {
    return (
      <View style={[st.root, st.center, { paddingTop: insets.top }]}>
        <Text style={st.empty}>This Glimpse isn&apos;t available anymore.</Text>
        <Pressable testID="glimpse-viewer-close" onPress={close} style={st.pill}><Text style={st.pillText}>Close</Text></Pressable>
      </View>
    );
  }
  const owner = ownerUser;
  const shownStickers = (cur.stickers ?? []).filter((s) => stickerVisibleAt(s, playTime, cur.media_type === "video"));
  return (
    <View testID="glimpse-viewer" style={st.root}>
      <GlimpseRender
        key={cur.glimpse_id}
        testID="glimpse-render"
        uri={cur.media_path}
        mediaType={cur.media_type === "video" ? "video" : cur.media_type === "image" ? "image" : "text"}
        bg={cur.bg}
        edit={curEdit}
        paused={visibleHold}
        muted={muted}
        volume={music ? originalGain : curEdit.video.originalVolume}
        onAutoplayBlocked={media.reportAutoplayBlocked}
        loop
        onDuration={setDur}
        onEnd={next}
        onTime={(t) => {
          if (cur.media_type === "video") {
            setPlayTime(t);
            prog.value = dur > 0 ? Math.max(0, Math.min(1, t / (dur / 1000))) : 0;
          }
        }}
        onPlayingChange={setVideoPlaying}
        style={StyleSheet.absoluteFill}
      />
      {!!cur.text && <View pointerEvents="none" style={st.textWrap}><Text testID="glimpse-text" style={[st.text, cur.media_type !== "text" && st.textOver]}>{cur.text}</Text></View>}
      <LinearGradient pointerEvents="none" colors={[colors.surface + "CC", colors.surface + "00"]} style={[st.grad, { top: 0 }]} />
      <LinearGradient pointerEvents="none" colors={[colors.surface + "00", colors.surface + "D9"]} style={[st.grad, { bottom: 0 }]} />

      <View style={st.taps}>
        <Pressable testID="glimpse-prev" accessibilityLabel="Previous" style={{ flex: 1 }} onPress={prev} onLongPress={() => setPaused(true)} onPressOut={() => setPaused(false)} />
        <Pressable testID="glimpse-next" accessibilityLabel="Next" style={{ flex: 2 }} onPress={next} onLongPress={() => setPaused(true)} onPressOut={() => setPaused(false)} />
      </View>

      <View style={[st.top, { paddingTop: insets.top + spacing.xs }]} pointerEvents="box-none">
        <View style={st.bars}>
          {items.map((g, i) => (
            <View key={g.glimpse_id} style={st.barBg}>
              {i < start ? <View style={[st.barFill, { width: "100%" }]} /> : i === start ? <Animated.View style={[st.barFill, bar]} /> : null}
            </View>
          ))}
        </View>
        <View style={st.headRow}>
          <Pressable testID="glimpse-owner" style={st.owner} onPress={() => owner && router.push(`/user/${owner.user_id}` as any)}>
            <Avatar uri={owner?.avatar} name={owner?.name} size={34} />
            <Text style={st.ownerName} numberOfLines={1}>{group?.is_me ? "Your Glimpse" : owner?.username || owner?.name}</Text>
            <Text style={st.time}>{timeAgo(cur.created_at)}</Text>
            {cur.audience === "close" && <View style={st.cfTag}><Icon name="star" size={10} color={colors.onSuccess} /><Text style={st.cfText}>Close Friends</Text></View>}
          </Pressable>
          {(cur.media_type === "video" || !!music) && <Pressable testID="glimpse-sound-toggle" accessibilityLabel={muted ? "Sound on" : "Sound off"} onPress={() => media.toggleMuted()} style={st.iconBtn}><Icon name={muted ? "volume-mute" : "volume-high"} color={LUX.pearl} /></Pressable>}
          <Pressable testID="glimpse-pause-toggle" accessibilityLabel={paused ? "Play" : "Pause"} onPress={() => setPaused(!paused)} style={st.iconBtn}><Icon name={paused ? "play" : "pause"} color={LUX.pearl} /></Pressable>
          <Pressable testID="glimpse-more" accessibilityLabel="More options" onPress={() => setSheet(group?.is_me ? "viewers" : "more")} style={st.iconBtn}><Icon name="ellipsis-horizontal" color={LUX.pearl} /></Pressable>
          <Pressable testID="glimpse-viewer-close" accessibilityLabel="Close" onPress={close} style={st.iconBtn}><Icon name="close" color={LUX.pearl} /></Pressable>
        </View>
        {!!cur.revibe && (
          <Pressable testID="glimpse-revibe" onPress={() => router.push(`/post/${cur.revibe!.post_id}` as any)} style={st.revibe}>
            <Icon name="repeat" size={14} color={LUX.gold} /><Text style={st.pillText}>ReVibed {cur.revibe.kind === "rush" ? "Rush" : "Drop"} from @{cur.revibe.username} · Open</Text>
          </Pressable>
        )}
        {!!group?.live_stream_id && (
          <Pressable testID="glimpse-watch-live" onPress={() => router.replace(`/stream/${group.live_stream_id}` as any)} style={[st.revibe, { backgroundColor: colors.live, borderColor: colors.live }]}>
            <Icon name="radio" size={14} color={colors.onLive} /><Text style={[st.pillText, { color: colors.onLive }]}>LIVE now · Watch</Text>
          </Pressable>
        )}
      </View>

      {!!burst && <Animated.Text pointerEvents="none" style={[st.burst, burstSt]}>{burst}</Animated.Text>}
      {!!shownStickers.length && (
        <View testID="glimpse-stickers" style={[st.stickers, { bottom: insets.bottom + (group?.is_me ? 90 : 150) }]} pointerEvents="box-none">
          {shownStickers.map((s) => <StickerView key={s.id} s={s} gid={cur.glimpse_id} mine={!!group?.is_me} onChanged={() => list.refetch()} onFocusInput={setAnswering} />)}
        </View>
      )}

      <View style={[st.bottom, { paddingBottom: insets.bottom + spacing.sm }]}>
        {group?.is_me ? (
          <Pressable testID="glimpse-seen-by" onPress={() => setSheet("viewers")} style={st.pill}>
            <Icon name="eye-outline" size={16} color={LUX.pearl} />
            <Text style={st.pillText}>Seen by {cur.view_count ?? 0} · ❤️ {cur.like_count ?? 0}{cur.gift_count ? ` · 🎁 ${cur.gift_count}` : ""}</Text>
          </Pressable>
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {GLIMPSE_REACTIONS.map((e) => (
                <Pressable key={e} testID={`glimpse-react-${e}`} accessibilityLabel={`React ${e}`} onPress={() => react(e)} style={[st.react, cur.my_reaction === e && { borderColor: LUX.gold, backgroundColor: LUX.glassOn }]}>
                  <Text style={{ fontSize: 22 }}>{e}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={st.replyRow}>
              <TextInput testID="glimpse-reply-input" value={text} onChangeText={setText} placeholder={`Reply to ${owner?.username || "them"}…`} placeholderTextColor={LUX.muted}
                style={st.reply} onSubmitEditing={reply} returnKeyType="send" maxLength={500} />
              {text.trim() ? (
                <Pressable testID="glimpse-reply-send" accessibilityLabel="Send reply" onPress={reply} style={st.send}><Icon name="arrow-up" size={18} color={LUX.obsidian} /></Pressable>
              ) : (
                <>
                  {!me?.is_minor && <Pressable testID="glimpse-gift" accessibilityLabel="Send a gift" onPress={() => setSheet("gift")} style={st.iconBtn}><Icon name="gift" size={26} color={LUX.gold} /></Pressable>}
                  <Pressable testID="glimpse-like" accessibilityLabel={cur.liked ? "Unlike" : "Like"} onPress={like} style={st.iconBtn}><Icon name={cur.liked ? "heart" : "heart-outline"} size={28} color={cur.liked ? colors.error : LUX.pearl} /></Pressable>
                </>
              )}
            </View>
          </>
        )}
      </View>

      {group?.is_me && <ViewersSheet gid={sheet === "viewers" ? cur.glimpse_id : null} onClose={() => setSheet("")} onDelete={del} />}
      <LiquidGlassBottomSheet testID="glimpse-more-sheet" visible={sheet === "more"} onClose={() => setSheet("")} title="Glimpse options">
        <Pressable testID="glimpse-mute" style={st.opt} onPress={mute}><Icon name="eye-off-outline" color={m.text} /><Text style={[st.optText, { color: m.text }]}>Mute {owner?.username}&apos;s Glimpses</Text></Pressable>
        <Pressable testID="glimpse-report" style={st.opt} onPress={() => { setSheet(""); setReport({ kind: "glimpse", id: cur.glimpse_id, label: "this Glimpse" }); }}><Icon name="flag-outline" color={m.text} /><Text style={[st.optText, { color: m.text }]}>Report</Text></Pressable>
        <Pressable testID="glimpse-block" style={st.opt} onPress={block}><Icon name="ban-outline" color={colors.error} /><Text style={[st.optText, { color: colors.error }]}>Block {owner?.username}</Text></Pressable>
      </LiquidGlassBottomSheet>
      <ReportSheet target={report} onClose={() => setReport(null)} />
      {!group?.is_me && (
        <GiftSheet visible={sheet === "gift"} onClose={() => setSheet("")} gifts={catalog.data?.gifts ?? []} balance={wallet.data?.coins ?? 0}
          onSend={(gf, note) => sendGift(gf, note)} onGetCoins={() => { setSheet(""); router.push("/wallet"); }} />
      )}
    </View>
  );
}

type ViewerRow = { user: { user_id: string; name: string; username: string; avatar?: string | null }; at: string; liked: boolean; reaction?: string | null };
type GifterRow = { user: ViewerRow["user"]; coins: number; count: number; thanked: boolean };
function ViewersSheet({ gid, onClose, onDelete }: { gid: string | null; onClose: () => void; onDelete: () => void }) {
  const q = useQuery({ queryKey: ["glimpse-viewers", gid], queryFn: () => api<{ view_count: number; like_count: number; reply_count: number; reactions: Record<string, number>; viewers: ViewerRow[]; gifters?: GifterRow[] }>(`/glimpses/${gid}/viewers`), enabled: !!gid });
  const [thanking, setThanking] = useState(false);
  const thank = async () => {
    setThanking(true);
    try {
      const r = await api<{ thanked: number }>(`/glimpses/${gid}/thank`, { method: "POST", body: {} });
      toast(`Thank-you sent to ${r.thanked} gifter${r.thanked === 1 ? "" : "s"} 💖`);
      q.refetch();
    } catch (e: any) { toast(e.message); }
    setThanking(false);
  };
  const d = q.data;
  const answers = useQuery({ queryKey: ["glimpse-answers", gid], queryFn: () => api<{ answer_id: string; text: string; at: string; user: { name: string } }[]>(`/glimpses/${gid}/answers`), enabled: !!gid });
  const m = useMaterial();
  const { st, colors, LUX } = useGlimpseViewerTheme();
  const tx = { color: m.text };
  return (
    <LiquidGlassBottomSheet testID="glimpse-viewers-sheet" visible={!!gid} onClose={onClose} title="Viewers & stats">
      {q.isLoading ? <ActivityIndicator /> : d && (
        <>
          <View testID="glimpse-stats" style={st.stats}>
            <Text style={[st.stat, tx]}>👀 {d.view_count} views</Text><Text style={[st.stat, tx]}>❤️ {d.like_count}</Text><Text style={[st.stat, tx]}>💬 {d.reply_count}</Text>
            {Object.entries(d.reactions).filter(([, n]) => n > 0).map(([e, n]) => <Text key={e} style={[st.stat, tx]}>{e} {n}</Text>)}
          </View>
          {!!d.gifters?.length && (
            <View testID="glimpse-gifters" style={{ gap: 4 }}>
              <Text style={[st.optText, tx]}>🎁 Gifters</Text>
              {d.gifters.map((x) => (
                <View key={x.user.user_id} testID={`glimpse-gifter-${x.user.user_id}`} style={st.opt}>
                  <Avatar uri={x.user.avatar} name={x.user.name} size={30} />
                  <Text style={[st.optText, tx, { flex: 1 }]} numberOfLines={1}>{x.user.name}</Text>
                  <Text style={[st.stat, tx]}>🪙 {x.coins.toLocaleString("en-US")}{x.thanked ? " · 💖 thanked" : ""}</Text>
                </View>
              ))}
              {d.gifters.some((x) => !x.thanked) ? (
                <Pressable testID="glimpse-thank-gifters" disabled={thanking} onPress={thank} style={[st.pill, { backgroundColor: LUX.gold, borderColor: LUX.gold, opacity: thanking ? 0.6 : 1 }]}>
                  {thanking ? <ActivityIndicator color={LUX.obsidian} /> : <Text style={[st.pillText, { color: LUX.obsidian }]}>💖 Thank everyone who gifted</Text>}
                </Pressable>
              ) : <Text testID="glimpse-all-thanked" style={[st.stat, tx]}>Everyone has been thanked 💖</Text>}
            </View>
          )}
          {!!answers.data?.length && (
            <View testID="glimpse-answers" style={{ gap: 4 }}>
              <Text style={[st.optText, tx]}>Answers (only you see these)</Text>
              {answers.data.map((a) => <Text key={a.answer_id} style={[st.stat, tx]}>• {a.user.name}: {a.text}</Text>)}
            </View>
          )}
          <ScrollView style={{ maxHeight: 220 }}>
            {!d.viewers.length && <Text style={[st.stat, tx]}>No views yet.</Text>}
            {d.viewers.map((v) => (
              <View key={v.user.user_id} testID={`glimpse-viewer-${v.user.user_id}`} style={st.opt}>
                <Avatar uri={v.user.avatar} name={v.user.name} size={34} />
                <Text style={[st.optText, tx, { flex: 1 }]} numberOfLines={1}>{v.user.name}</Text>
                {v.liked && <Text>❤️</Text>}{!!v.reaction && <Text>{v.reaction}</Text>}
                <Text style={[st.stat, tx]}>{timeAgo(v.at)}</Text>
              </View>
            ))}
          </ScrollView>
        </>
      )}
      <Pressable testID="glimpse-delete" style={st.opt} onPress={onDelete}><Icon name="trash-outline" color={colors.error} /><Text style={[st.optText, { color: colors.error }]}>Delete Glimpse</Text></Pressable>
    </LiquidGlassBottomSheet>
  );
}

const useStyles = makeStyles((c) => {
  const LUX = { obsidian: c.onAccent, gold: c.accent4, muted: c.muted, pearl: c.onSurface, glass: c.surfaceSecondary, glassStrong: c.surfaceSecondary, glassOn: c.surfaceTertiary, line: c.border, lineSoft: c.border };
  return {
  root: { flex: 1, backgroundColor: c.surface },
  center: { alignItems: "center", justifyContent: "center", gap: spacing.lg },
  empty: { color: LUX.pearl, fontFamily: font, fontSize: 15 },
  textWrap: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  text: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 28, textAlign: "center" },
  textOver: { fontSize: 18, backgroundColor: c.surface, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, overflow: "hidden" },
  grad: { position: "absolute", left: 0, right: 0, height: 160 },
  taps: { ...StyleSheet.absoluteFill, flexDirection: "row" },
  top: { position: "absolute", top: 0, left: 0, right: 0, paddingHorizontal: spacing.sm, gap: spacing.sm },
  bars: { flexDirection: "row", gap: 4, paddingHorizontal: 4 },
  barBg: { flex: 1, height: 3, borderRadius: 2, backgroundColor: c.border, overflow: "hidden" },
  barFill: { height: 3, backgroundColor: LUX.gold },
  headRow: { flexDirection: "row", alignItems: "center" },
  owner: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44 },
  ownerName: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 14, flexShrink: 1 },
  time: { color: LUX.muted, fontFamily: font, fontSize: 12 },
  cfTag: { flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: c.success, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 },
  cfText: { color: c.onSuccess, fontFamily: font, fontWeight: "800", fontSize: 10 },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  revibe: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: LUX.glassStrong, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  burst: { position: "absolute", alignSelf: "center", top: "40%", fontSize: 96 },
  stickers: { position: "absolute", left: spacing.lg, right: spacing.lg, alignItems: "center", gap: spacing.sm },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.md, gap: spacing.sm },
  pill: { alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: LUX.glassStrong, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  pillText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13 },
  react: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  replyRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  reply: { flex: 1, height: 46, borderRadius: 23, paddingHorizontal: 16, color: LUX.pearl, fontFamily: font, fontSize: 14, backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  opt: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52 },
  optText: { fontFamily: font, fontWeight: "700", fontSize: 15 },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  stat: { fontFamily: font, fontSize: 13 },
  };
});
