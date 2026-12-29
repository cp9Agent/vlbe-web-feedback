import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc } from "@/src/api";
import { fmtTime, LoopzPost, LoopzSound, uploadLoopzAsset } from "@/src/loopz";
import { LoopzBottomNav } from "@/src/components/LoopzBottomNav";
import { RealWaveform } from "@/src/components/loopz/RealWaveform";
import { Icon, toast } from "@/src/components/ui";
import { VoiceRecorder } from "@/src/components/VoiceNote";
import { floatingTabBarSpace } from "@/src/navigation";
import { contrastInk, font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";

const GENRES = ["Pop", "Hip-Hop", "Electronic", "Lo-Fi", "Cinematic", "Comedy", "Gaming", "Sports", "Ambient"];
const MOODS = ["Chill", "Happy", "Hype", "Sad", "Romantic", "Epic"];
const REPORT_REASONS = [["copyright", "Copyright / not licensed"], ["spam", "Spam or misleading"], ["explicit", "Explicit or offensive"], ["other", "Something else"]] as const;

export default function LoopzSounds() {
  const s = useStyles();
  const { colors, scheme } = useTheme();
  const BRAND = { gold: colors.accent4, goldInk: readableAccent(colors.accent4, scheme), pearl: colors.onSurface, obsidian: contrastInk(colors.accent4) };
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ q?: string; tab?: string; key?: string }>();
  const [query, setQuery] = useState(params.q ?? "");
  const [debounced, setDebounced] = useState(params.q ?? "");
  const [genre, setGenre] = useState("");
  const [mood, setMood] = useState("");
  const [favOnly, setFavOnly] = useState(params.tab === "favorites");
  const [playing, setPlaying] = useState<LoopzSound | null>(null);
  const [openSound, setOpenSound] = useState<LoopzSound | null>(null);
  const [reportSound, setReportSound] = useState<LoopzSound | null>(null);
  const [reportReason, setReportReason] = useState<string>("copyright");
  const [reportNote, setReportNote] = useState("");
  const [recordOpen, setRecordOpen] = useState(false);
  const [recTitle, setRecTitle] = useState("");
  const [recGenre, setRecGenre] = useState("Original");
  const [recMood, setRecMood] = useState("Chill");
  const [recBusy, setRecBusy] = useState(false);
  const [pendingRec, setPendingRec] = useState<{ uri: string; ms: number; fileName: string; mimeType: string } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  // Sound Match deep link: /loopz/sounds?key=... opens the videos using that sound.
  useEffect(() => {
    const k = params.key;
    if (!k) return;
    api<{ sound: LoopzSound; items: LoopzPost[] }>(`/loopz/sounds/${encodeURIComponent(k)}/videos`)
      .then((r) => { if (r?.sound) setOpenSound(r.sound); })
      .catch(() => {});
  }, [params.key]);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (debounced) p.set("q", debounced);
    if (genre) p.set("genre", genre);
    if (mood) p.set("mood", mood);
    return p.toString();
  }, [debounced, genre, mood]);

  const soundsQ = useQuery({
    queryKey: ["loopz-sounds", qs],
    queryFn: () => api<{ sounds: LoopzSound[] }>(`/loopz/sounds${qs ? `?${qs}` : ""}`),
  });
  const sounds = soundsQ.data?.sounds ?? [];
  const shown = favOnly ? sounds.filter((x) => x.favorited) : sounds;

  const soundVideosQ = useQuery({
    queryKey: ["loopz-sound-videos", openSound?.sound_key],
    queryFn: () => api<{ sound: LoopzSound; items: LoopzPost[] }>(`/loopz/sounds/${encodeURIComponent(openSound!.sound_key)}/videos`),
    enabled: !!openSound,
  });

  const player = useAudioPlayer(playing?.url ? { uri: playing.url } : playing?.path ? imgSrc(playing.path) ?? null : null);
  const status = useAudioPlayerStatus(player);
  const playKey = playing?.sound_key ?? null;
  useEffect(() => {
    if (!playKey) return;
    try { player.play(); } catch {}
    return () => { try { player.pause(); } catch {} };
  }, [playKey, player]);

  const togglePlay = (x: LoopzSound) => {
    if (!(x.url || x.path)) return toast("This sound has no preview");
    if (playing?.sound_key === x.sound_key) {
      if (status.playing) player.pause();
      else { if (status.didJustFinish) player.seekTo(0); player.play(); }
    } else setPlaying(x);
  };

  const toggleFav = async (x: LoopzSound) => {
    try {
      const r = await api<{ favorited: boolean }>(`/loopz/sounds/${encodeURIComponent(x.sound_key)}/favorite`, { method: "POST" });
      qc.setQueryData<{ sounds: LoopzSound[] }>(["loopz-sounds", qs], (old) => old ? { sounds: old.sounds.map((y) => y.sound_key === x.sound_key ? { ...y, favorited: r.favorited } : y) } : old);
      qc.invalidateQueries({ queryKey: ["loopz-sounds"] });
      toast(r.favorited ? "Saved to favorite sounds" : "Removed from favorite sounds");
    } catch (e: any) { toast(e.message); }
  };

  const openInLoopz = (x: LoopzSound) => {
    const p = new URLSearchParams();
    p.set("sound", x.sound_key);
    p.set("sound_title", x.title || "");
    if (x.artist) p.set("sound_artist", x.artist);
    if (x.url) p.set("sound_url", x.url);
    if (x.path) p.set("sound_path", x.path);
    if (x.duration) p.set("sound_duration", String(x.duration));
    router.push(`/loopz/create?${p.toString()}` as any);
  };

  const pickOriginalFile = async () => {
    // Lazy require so the screen still loads if an old build lacks the picker.
    try {
      const DocumentPicker = await import("expo-document-picker");
      const res = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true });
      if (!res.canceled && res.assets?.[0]) {
        const a = res.assets[0];
        setPendingRec({ uri: a.uri, ms: 0, fileName: a.name || "sound.m4a", mimeType: a.mimeType || "audio/mpeg" });
      }
    } catch { toast("Audio file picking is not available here — record a sound instead"); }
  };

  const saveOriginal = async () => {
    if (!pendingRec) return toast("Record or choose a sound first");
    if (!recTitle.trim()) return toast("Give your sound a title");
    setRecBusy(true);
    try {
      const path = await uploadLoopzAsset(pendingRec);
      const r = await api<{ sound: LoopzSound }>("/loopz/sounds/original", {
        method: "POST",
        body: { path, title: recTitle.trim(), artist: "", genre: recGenre, mood: recMood, duration: pendingRec.ms ? pendingRec.ms / 1000 : 0, allow_reuse: true },
      });
      toast("Original sound published to the library");
      setPendingRec(null); setRecTitle(""); setRecordOpen(false);
      qc.invalidateQueries({ queryKey: ["loopz-sounds"] });
      if (r.sound) setPlaying(r.sound);
    } catch (e: any) { toast(e.message); }
    setRecBusy(false);
  };

  const sendReport = async () => {
    if (!reportSound) return;
    try {
      await api(`/loopz/sounds/${encodeURIComponent(reportSound.sound_key)}/report`, { method: "POST", body: { reason: reportReason, note: reportNote.trim() } });
      toast("Report sent — our team will review the sound's licensing");
      setReportSound(null); setReportNote("");
    } catch (e: any) { toast(e.message); }
  };

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable testID="sounds-back" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/create" as any))} style={s.iconBtn}><Icon name="chevron-back" size={24} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Sound Library</Text>
          <Text style={s.subtitle}>Licensed music, original sounds and effects</Text>
        </View>
        <Pressable testID="sounds-record-original" accessibilityLabel="Record an original sound" onPress={() => setRecordOpen(true)} style={s.goldBtn}>
          <Icon name="mic" size={16} color={BRAND.obsidian} /><Text style={s.goldBtnText}>Record</Text>
        </Pressable>
      </View>

      <View style={s.searchRow}>
        <Icon name="search" size={18} color={BRAND.goldInk} />
        <TextInput testID="loopz-sound-search" value={query} onChangeText={setQuery} placeholder="Search songs, artists, genres or moods"
          placeholderTextColor={colors.muted} style={s.searchInput} returnKeyType="search" autoCorrect={false} />
        {!!query && <Pressable testID="loopz-sound-clear" onPress={() => setQuery("")} hitSlop={10}><Icon name="close-circle" size={18} color={colors.muted} /></Pressable>}
      </View>

      <View style={{ height: 40 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          <Pressable testID="sounds-filter-favorites" onPress={() => setFavOnly((v) => !v)} style={[s.chip, favOnly && s.chipOn]}>
            <Icon name={favOnly ? "heart" : "heart-outline"} size={14} color={favOnly ? BRAND.obsidian : BRAND.goldInk} /><Text style={[s.chipText, favOnly && s.chipTextOn]}>Favorites</Text>
          </Pressable>
          {GENRES.map((g) => {
            const on = genre === g;
            return <Pressable key={g} testID={`sound-genre-${g}`} onPress={() => setGenre(on ? "" : g)} style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && s.chipTextOn]}>{g}</Text></Pressable>;
          })}
        </ScrollView>
      </View>
      <View style={{ height: 40 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {MOODS.map((m) => {
            const on = mood === m;
            return <Pressable key={m} testID={`sound-mood-${m}`} onPress={() => setMood(on ? "" : m)} style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && s.chipTextOn]}>{m}</Text></Pressable>;
          })}
        </ScrollView>
      </View>

      {soundsQ.isLoading ? (
        <View style={s.center}><ActivityIndicator color={BRAND.goldInk} /></View>
      ) : soundsQ.isError ? (
        <View style={s.center}><Text style={s.emptyTitle}>Couldn&apos;t load sounds</Text><Text style={s.emptySub}>{(soundsQ.error as any)?.message}</Text></View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(x) => x.sound_key}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: floatingTabBarSpace(insets.bottom) + spacing.lg }}
          ListEmptyComponent={<View style={s.center}><Icon name="musical-notes-outline" size={44} color={BRAND.goldInk} /><Text style={s.emptyTitle}>{favOnly ? "No favorite sounds yet" : "No sounds match that search"}</Text><Text style={s.emptySub}>{favOnly ? "Tap the heart on a sound to save it here." : "Try another title, artist, genre or mood — or record an original sound."}</Text></View>}
          renderItem={({ item }) => {
            const active = playing?.sound_key === item.sound_key;
            const cover = imgSrc(item.cover);
            return (
              <View testID={`sound-card-${item.sound_key}`} style={[s.card, active && { borderColor: BRAND.gold }]}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
                  <Pressable onPress={() => togglePlay(item)} style={s.art} accessibilityLabel={active && status.playing ? "Pause preview" : "Play preview"}>
                    {cover ? <Image source={cover} style={StyleSheet.absoluteFill} contentFit="cover" /> : <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}><Icon name="musical-notes" size={22} color={BRAND.goldInk} /></View>}
                    <View style={s.artOverlay}><Icon name={active && status.playing ? "pause" : "play"} size={20} color="#fff" /></View>
                  </Pressable>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={s.soundTitle}>{item.title}</Text>
                    <Text numberOfLines={1} style={s.soundArtist}>{item.artist || "VlBΞ creator"}{item.duration ? ` · ${fmtTime(item.duration)}` : ""}{item.genre ? ` · ${item.genre}` : ""}</Text>
                    <View style={{ flexDirection: "row", gap: 6, marginTop: 5, flexWrap: "wrap" }}>
                      {item.original && <Text style={s.badgeGold}>ORIGINAL</Text>}
                      <Text style={s.badge}>{item.license || "Licensed"}</Text>
                      {!item.reuse_allowed && <Text style={s.badgeWarn}>Reuse off</Text>}
                      <Text style={s.badge}>{item.usage_count ?? 0} loops</Text>
                    </View>
                  </View>
                  <Pressable testID={`sound-fav-${item.sound_key}`} onPress={() => toggleFav(item)} hitSlop={8} style={s.heartBtn} accessibilityLabel={item.favorited ? "Remove from favorites" : "Save to favorites"}>
                    <Icon name={item.favorited ? "heart" : "heart-outline"} size={22} color={item.favorited ? colors.live : colors.muted} />
                  </Pressable>
                </View>
                {(active || item.original) && (item.url || item.path) && (
                  <View style={{ marginTop: spacing.xs }}>
                    <RealWaveform testID={`sound-waveform-${item.sound_key}`} src={item.url} path={item.path} bars={56} height={40} color={BRAND.goldInk} progress={active ? (status.duration > 0 ? Math.min(1, status.currentTime / status.duration) : 0) : 1} compact showLabel={active} />
                  </View>
                )}
                <View style={s.cardActions}>
                  <Pressable testID={`sound-use-${item.sound_key}`} onPress={() => openInLoopz(item)} style={s.useBtn}><Icon name="videocam" size={15} color={BRAND.obsidian} /><Text style={s.useBtnText}>Use in LOOPZ</Text></Pressable>
                  <Pressable testID={`sound-videos-${item.sound_key}`} onPress={() => setOpenSound(item)} style={s.ghostBtn}><Icon name="albums-outline" size={15} color={BRAND.pearl} /><Text style={s.ghostBtnText}>Videos</Text></Pressable>
                  <Pressable testID={`sound-report-${item.sound_key}`} onPress={() => { setReportSound(item); setReportReason("copyright"); setReportNote(""); }} style={s.iconBtn} accessibilityLabel="Report copyright or licensing issue"><Icon name="flag-outline" size={16} color={colors.muted} /></Pressable>
                </View>
              </View>
            );
          }}
        />
      )}

      {/* Videos using this sound */}
      <Modal visible={!!openSound} transparent animationType="slide" onRequestClose={() => setOpenSound(null)}>
        <Pressable style={s.backdrop} onPress={() => setOpenSound(null)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Icon name="musical-notes" size={20} color={BRAND.goldInk} />
            <Text style={[s.sheetTitle, { flex: 1 }]} numberOfLines={1}>{openSound?.title ?? "Sound"}</Text>
            <Pressable onPress={() => setOpenSound(null)} hitSlop={10}><Icon name="close" size={22} color={BRAND.pearl} /></Pressable>
          </View>
          <Text style={s.sheetSub}>LOOPZ using this sound</Text>
          {soundVideosQ.isLoading ? <ActivityIndicator color={BRAND.goldInk} style={{ marginTop: spacing.xl }} /> : (
            <FlatList
              data={soundVideosQ.data?.items ?? []}
              keyExtractor={(x) => x.post_id}
              style={{ marginTop: spacing.md, maxHeight: 420 }}
              contentContainerStyle={{ gap: spacing.sm }}
              ListEmptyComponent={<Text style={s.emptySub}>No LOOPZ have used this sound yet. Be the first!</Text>}
              renderItem={({ item }) => {
                const thumb = imgSrc(item.image);
                return (
                  <Pressable testID={`sound-video-${item.post_id}`} onPress={() => { setOpenSound(null); router.push(`/loopz?start=${item.post_id}` as any); }} style={s.videoRow}>
                    <View style={s.thumb}>{thumb && <Image source={thumb} style={StyleSheet.absoluteFill} contentFit="cover" />}<Icon name="play" size={18} color="#fff" /></View>
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={2} style={s.soundTitle}>{item.caption || "Untitled LOOPZ"}</Text>
                      <Text style={s.soundArtist}>@{item.author?.username || item.author?.name || "creator"} · {item.like_count ?? 0} likes</Text>
                    </View>
                    <Icon name="chevron-forward" size={18} color={colors.muted} />
                  </Pressable>
                );
              }}
            />
          )}
        </View>
      </Modal>

      {/* Copyright / licensing report */}
      <Modal visible={!!reportSound} transparent animationType="slide" onRequestClose={() => setReportSound(null)}>
        <Pressable style={s.backdrop} onPress={() => setReportSound(null)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Text style={s.sheetTitle}>Report a sound</Text>
          <Text style={s.sheetSub}>{reportSound?.title} — reports are private. Copyright reports go to the VlBΞ licensing team.</Text>
          <ScrollView style={{ maxHeight: 260, marginTop: spacing.md }} contentContainerStyle={{ gap: spacing.sm }}>
            {REPORT_REASONS.map(([id, label]) => (
              <Pressable key={id} onPress={() => setReportReason(id)} style={[s.reportRow, reportReason === id && { borderColor: BRAND.gold, backgroundColor: "rgba(212,175,55,0.15)" }]}>
                <Text style={s.reportText}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <TextInput value={reportNote} onChangeText={setReportNote} placeholder="Details (song owner, original link, etc.)" placeholderTextColor={colors.muted} style={s.noteInput} multiline maxLength={300} />
          <Pressable testID="sound-report-submit" onPress={sendReport} style={s.useBtn}><Text style={s.useBtnText}>Send report</Text></Pressable>
        </View>
      </Modal>

      {/* Original sound recorder */}
      <Modal visible={recordOpen} transparent animationType="slide" onRequestClose={() => setRecordOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setRecordOpen(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[s.sheetTitle, { flex: 1 }]}>Record an original sound</Text>
            <Pressable onPress={() => setRecordOpen(false)} hitSlop={10}><Icon name="close" size={22} color={BRAND.pearl} /></Pressable>
          </View>
          <Text style={s.sheetSub}>Record a voice note, beat, laugh or effect. You keep credit, and you choose whether others may reuse it. Don&apos;t record copyrighted music you don&apos;t own.</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, marginTop: spacing.md }}>
            <VoiceRecorder onDone={(r) => { setPendingRec(r); if (!recTitle) setRecTitle(`Original sound by me`); toast("Sound recorded — add a title and save"); }} />
            <Text style={{ color: BRAND.pearl, fontFamily: font, fontSize: 13, flex: 1 }}>{pendingRec ? `Ready: ${pendingRec.fileName}${pendingRec.ms ? ` · ${fmtTime(pendingRec.ms / 1000)}` : ""}` : "Tap the mic to start and stop recording (up to 60s)."}</Text>
          </View>
          <Pressable testID="sound-pick-file" onPress={pickOriginalFile} style={[s.ghostBtn, { marginTop: spacing.sm, alignSelf: "flex-start" }]}><Icon name="document-attach-outline" size={15} color={BRAND.pearl} /><Text style={s.ghostBtnText}>Or upload an audio file</Text></Pressable>
          <TextInput testID="sound-original-title" value={recTitle} onChangeText={setRecTitle} placeholder="Sound title" placeholderTextColor={colors.muted} style={[s.noteInput, { minHeight: 46 }]} maxLength={80} />
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <TextInput value={recGenre} onChangeText={setRecGenre} placeholder="Genre" placeholderTextColor={colors.muted} style={[s.noteInput, { flex: 1, minHeight: 46 }]} maxLength={30} />
            <TextInput value={recMood} onChangeText={setRecMood} placeholder="Mood" placeholderTextColor={colors.muted} style={[s.noteInput, { flex: 1, minHeight: 46 }]} maxLength={30} />
          </View>
          <Pressable testID="sound-original-save" disabled={recBusy || !pendingRec} onPress={saveOriginal} style={[s.useBtn, (recBusy || !pendingRec) && { opacity: 0.5 }]}>
            {recBusy ? <ActivityIndicator color={BRAND.obsidian} /> : <><Icon name="cloud-upload-outline" size={16} color={BRAND.obsidian} /><Text style={s.useBtnText}>Publish original sound</Text></>}
          </Pressable>
        </View>
      </Modal>
      <LoopzBottomNav />
    </View>
  );
}

const useStyles = makeStyles((c) => {
  const BRAND = { gold: c.accent4, pearl: c.onSurface, obsidian: contrastInk(c.accent4) };
  return {
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary },
  title: { fontFamily: font, fontWeight: "900", fontSize: 24, color: BRAND.pearl },
  subtitle: { fontFamily: font, fontSize: 12, color: c.muted },
  goldBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: BRAND.gold, paddingHorizontal: 12, height: 38, borderRadius: radius.pill },
  goldBtnText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: BRAND.obsidian },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginHorizontal: spacing.lg, paddingHorizontal: spacing.md, height: 46, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  searchInput: { flex: 1, color: BRAND.pearl, fontFamily: font, fontSize: 14 },
  chips: { paddingHorizontal: spacing.lg, gap: spacing.sm, alignItems: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, height: 32, paddingHorizontal: 12, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  chipOn: { backgroundColor: BRAND.gold, borderColor: BRAND.gold },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.onSurface },
  chipTextOn: { color: BRAND.obsidian },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xxl, gap: spacing.sm },
  emptyTitle: { fontFamily: font, fontWeight: "800", fontSize: 16, color: BRAND.pearl, textAlign: "center", marginTop: spacing.sm },
  emptySub: { fontFamily: font, fontSize: 13, color: c.muted, textAlign: "center", lineHeight: 19 },
  card: { borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, padding: spacing.md, gap: spacing.md },
  art: { width: 58, height: 58, borderRadius: 14, overflow: "hidden", backgroundColor: "rgba(212,175,55,0.14)", alignItems: "center", justifyContent: "center" },
  artOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.55)" },
  soundTitle: { fontFamily: font, fontWeight: "800", fontSize: 15, color: BRAND.pearl },
  soundArtist: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: 2 },
  badgeGold: { fontFamily: font, fontWeight: "800", fontSize: 9, letterSpacing: 0.5, color: BRAND.obsidian, backgroundColor: BRAND.gold, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  badge: { fontFamily: font, fontWeight: "600", fontSize: 9, color: c.onSurface, backgroundColor: c.surfaceTertiary, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  badgeWarn: { fontFamily: font, fontWeight: "700", fontSize: 9, color: c.error, backgroundColor: c.surfaceTertiary, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" },
  heartBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  cardActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  useBtn: { flex: 1, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", height: 42, borderRadius: radius.pill, backgroundColor: BRAND.gold, paddingHorizontal: spacing.md },
  useBtnText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: BRAND.obsidian },
  ghostBtn: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", height: 42, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  ghostBtnText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: BRAND.pearl },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.62)" },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.sm, borderTopWidth: 1, borderColor: c.border },
  sheetTitle: { fontFamily: font, fontWeight: "900", fontSize: 18, color: BRAND.pearl },
  sheetSub: { fontFamily: font, fontSize: 13, color: c.muted, lineHeight: 19 },
  videoRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.sm, borderRadius: radius.md, backgroundColor: c.surfaceSecondary },
  thumb: { width: 52, height: 68, borderRadius: 10, overflow: "hidden", backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  reportRow: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.border },
  reportText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: BRAND.pearl },
  noteInput: { minHeight: 72, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, padding: spacing.md, color: BRAND.pearl, fontFamily: font, fontSize: 13, marginTop: spacing.sm, textAlignVertical: "top" },
  };
});
