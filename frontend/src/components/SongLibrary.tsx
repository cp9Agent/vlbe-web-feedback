import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { fmtTime, MusicContext, MusicEditor, MusicSelection, selectionAudioSource } from "@/src/components/MusicEditor";
import { Icon, toast } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { font, readableAccent, spacing, useTheme } from "@/src/theme";

export type LibrarySong = MusicSelection & { ext_id: string; preview_url?: string | null; cover?: string | null };

type Hit = {
  ext_id: string; source: string; provider?: string; title: string; artist: string; album?: string; genre?: string; mood?: string;
  duration?: number; track_duration?: number; full_length?: boolean; commercial_ok?: boolean; popularity?: number;
  url?: string | null; preview_url?: string | null; cover?: string | null; license?: string; contexts?: string[];
  max_clip_sec?: number; lyrics_available?: boolean; bpm?: number | null; favorite?: boolean; path?: string | null; sound_id?: string | null;
};

type HomeData = {
  trending: Hit[]; recent: Hit[]; favorites: Hit[]; recommended: Hit[];
  providers?: { deezer?: boolean; jamendo?: boolean; freesound?: boolean };
};

type MusicTab = "trending" | "recommended" | "recent" | "favorites";
const TABS: { id: MusicTab; label: string; icon: string }[] = [
  { id: "trending", label: "Trending", icon: "flame-outline" },
  { id: "recommended", label: "For you", icon: "sparkles-outline" },
  { id: "recent", label: "Recent", icon: "time-outline" },
  { id: "favorites", label: "Favorites", icon: "heart-outline" },
];
const CONTEXT_LABEL: Record<MusicContext, string> = { profile: "Profile music", glimpse: "Glimpse music", loopz: "Loopz music", post: "Post music", live: "Livestream music" };

// Universal song library: trending, recent, favorites and personalized recommendations; search by
// title, artist, album, genre or mood; preview any licensed track; trim it in the shared MusicEditor.
export function SongLibrary({ visible, onClose, onPick, context = "profile", initial }: {
  visible: boolean; onClose: () => void; onPick: (s: LibrarySong) => void;
  context?: MusicContext; initial?: Partial<MusicSelection> | null;
}) {
  const m = useMaterial();
  const { scheme } = useTheme();
  const goldInk = readableAccent(m.accent, scheme);
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [artist, setArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [genre, setGenre] = useState("");
  const [mood, setMood] = useState("");
  const [sort, setSort] = useState<"popularity" | "title" | "duration">("popularity");
  const [showFilters, setShowFilters] = useState(false);
  const [tab, setTab] = useState<MusicTab>("trending");
  const [debounced, setDebounced] = useState({ q: "", artist: "", album: "", genre: "", mood: "" });
  const [playing, setPlaying] = useState<Hit | null>(null);
  const [editing, setEditing] = useState<Hit | null>(null);
  const [busyKey, setBusyKey] = useState("");
  const [reported, setReported] = useState<Set<string>>(new Set());

  useEffect(() => {
    const t = setTimeout(() => setDebounced({ q: q.trim(), artist: artist.trim(), album: album.trim(), genre: genre.trim(), mood: mood.trim() }), 400);
    return () => clearTimeout(t);
  }, [q, artist, album, genre, mood]);

  const searching = !!(debounced.q || debounced.artist || debounced.album || debounced.genre || debounced.mood);
  const params = new URLSearchParams();
  if (debounced.q) params.set("q", debounced.q);
  if (debounced.artist) params.set("artist", debounced.artist);
  if (debounced.album) params.set("album", debounced.album);
  if (debounced.genre) params.set("genre", debounced.genre);
  if (debounced.mood) params.set("mood", debounced.mood);
  if (context) params.set("context", context);
  params.set("sort", sort);
  const qs = params.toString();
  const homeQ = useQuery({ queryKey: ["music-home", context], queryFn: () => api<HomeData>(`/music/home?context=${context}`), enabled: visible, staleTime: 120000 });
  const res = useQuery({ queryKey: ["music-search", qs], queryFn: () => api<{ items: Hit[]; providers?: HomeData["providers"] }>(`/music/search?${qs}`), enabled: visible && searching, staleTime: 120000 });
  const home = homeQ.data;
  const providers = res.data?.providers ?? home?.providers;
  const items = searching ? (res.data?.items ?? []) : (home?.[tab] ?? []);
  const loading = searching ? res.isLoading : homeQ.isLoading;

  // When the sheet closes, stop preview audio and reset the editor state.
  useEffect(() => {
    if (!visible) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the modal when the parent hides it
      setEditing(null); setPlaying(null); setBusyKey("");
    }
  }, [visible]);

  const playingSrc = useMemo(() => (playing ? selectionAudioSource(playing as Partial<MusicSelection>) : null), [playing]);
  const playingKey = playingSrc ? `${playing?.source}:${playing?.ext_id ?? playing?.sound_id ?? playing?.path ?? ""}:${playing?.url ?? playing?.preview_url ?? playing?.path ?? ""}` : "";
  const player = useAudioPlayer(playingSrc);
  const status = useAudioPlayerStatus(player);
  useEffect(() => { if (playingKey) { try { player.play(); } catch {} } }, [playingKey, player]);
  const stopPreview = () => { try { player.pause(); } catch {} setPlaying(null); };
  const close = () => { stopPreview(); setEditing(null); onClose(); };
  const toggle = (s: Hit) => {
    if (!selectionAudioSource(s as Partial<MusicSelection>)) { toast("Preview is not ready for this track"); return; }
    if (playing?.ext_id === s.ext_id && playing?.source === s.source) {
      if (status.playing) player.pause(); else { if (status.didJustFinish) player.seekTo(0); player.play(); }
    } else {
      stopPreview();
      setPlaying(s);
    }
  };
  const openEditor = (s: Hit) => { stopPreview(); setEditing(s); };
  const refreshLibrary = () => {
    qc.invalidateQueries({ queryKey: ["music-home"] });
    qc.invalidateQueries({ queryKey: ["music-search"] });
  };
  const toggleFavorite = async (item: Hit) => {
    if (!["deezer", "jamendo"].includes(item.source) || busyKey) return;
    setBusyKey(`fav:${item.ext_id}`);
    try {
      const r = await api<{ favorited: boolean }>("/music/favorites", { method: "POST", body: item });
      toast(r.favorited ? "Saved to favorites" : "Removed from favorites");
      refreshLibrary();
    } catch (e: any) { toast(e?.message || "Couldn't update favorites"); }
    setBusyKey("");
  };
  const reportTrack = async (item: Hit) => {
    const k = `${item.source}:${item.ext_id}`;
    if (reported.has(k) || busyKey) return;
    setBusyKey(`rep:${item.ext_id}`);
    try {
      await api("/music/report", { method: "POST", body: { source: item.source, ext_id: item.ext_id, title: item.title, artist: item.artist, reason: "copyright" } });
      setReported((prev) => new Set(prev).add(k));
      toast("Reported for copyright review");
    } catch (e: any) { toast(e?.message || "Couldn't send the report"); }
    setBusyKey("");
  };
  const filtered = searching;

  return (
    <>
      <LiquidGlassBottomSheet testID="song-library" visible={visible} onClose={close} title={CONTEXT_LABEL[context] ?? "Song library"} maxHeight={0.94}>
        <View style={[st.search, { backgroundColor: m.fillSolid, borderColor: m.edge }]}>
          <Icon name="search" size={18} color={m.textMuted} />
          <TextInput testID="song-search-input" value={q} onChangeText={setQ} placeholder="Search title, artist, album, genre or mood" placeholderTextColor={m.textMuted}
            style={[st.input, { color: m.text }]} returnKeyType="search" autoCorrect={false} />
          {!!q && <Pressable testID="song-search-clear" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQ("")}><Icon name="close-circle" size={18} color={m.textMuted} /></Pressable>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tabsRow}>
          {TABS.map((t) => {
            const on = !searching && tab === t.id;
            return (
              <Pressable key={t.id} testID={`song-tab-${t.id}`} accessibilityState={{ selected: on }} onPress={() => { setQ(""); setArtist(""); setAlbum(""); setGenre(""); setMood(""); setTab(t.id); }}
                style={[st.tabChip, { borderColor: m.edge, backgroundColor: m.fillSolid }, on && { backgroundColor: m.accent, borderColor: m.accent }]}>
                <Icon name={t.icon as any} size={14} color={on ? m.accentText : m.textMuted} />
                <Text style={[st.tabText, { color: on ? m.accentText : m.text }]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Pressable testID="song-filters-toggle" onPress={() => setShowFilters((v) => !v)} style={[st.filterToggle, { borderColor: m.edge }]}>
          <Icon name="options-outline" size={15} color={goldInk} />
          <Text style={[st.filterToggleText, { color: m.text }]}>Search by artist, album, genre or mood</Text>
          <Icon name={showFilters ? "chevron-up" : "chevron-down"} size={16} color={m.textMuted} />
        </Pressable>
        {showFilters && (
          <View testID="song-filters" style={st.filtersBox}>
            <View style={st.filterRow}>
              <TextInput testID="song-filter-artist" value={artist} onChangeText={setArtist} placeholder="Artist" placeholderTextColor={m.textMuted} style={[st.filterInput, { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid }]} />
              <TextInput testID="song-filter-album" value={album} onChangeText={setAlbum} placeholder="Album" placeholderTextColor={m.textMuted} style={[st.filterInput, { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid }]} />
            </View>
            <View style={st.filterRow}>
              <TextInput testID="song-filter-genre" value={genre} onChangeText={setGenre} placeholder="Genre" placeholderTextColor={m.textMuted} style={[st.filterInput, { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid }]} />
              <TextInput testID="song-filter-mood" value={mood} onChangeText={setMood} placeholder="Mood" placeholderTextColor={m.textMuted} style={[st.filterInput, { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid }]} />
            </View>
            <View style={st.sortRow}>
              <Text style={[st.hint, { color: m.textMuted, flex: 1 }]}>Sort results</Text>
              {([["popularity", "Popular"], ["title", "Title"], ["duration", "Duration"]] as const).map(([id, label]) => (
                <Pressable key={id} testID={`song-sort-${id}`} accessibilityState={{ selected: sort === id }} onPress={() => setSort(id)}
                  style={[st.sortChip, { borderColor: m.edge }, sort === id && { borderColor: m.accent }]}>
                  <Text style={[st.sortText, { color: sort === id ? m.text : m.textMuted }]}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        <Text style={[st.hint, { color: m.textMuted }]}>
          {filtered ? "Search results" : TABS.find((t) => t.id === tab)?.label ?? "Trending"} · {items.length} track{items.length === 1 ? "" : "s"} · Trim any part in the editor (max 30s)
          {context === "live" ? " · Live-licensed songs only" : ""}
        </Text>
        {providers && providers.jamendo === false && context !== "live" && (
          <Text testID="song-provider-note" style={[st.hint, { color: m.textMuted }]}>Deezer songs are licensed 30-second previews. Full-length songs appear when the Jamendo provider is connected.</Text>
        )}
        {loading ? <ActivityIndicator color={m.accentInk} style={{ padding: spacing.xl }} /> : (searching ? res.isError : homeQ.isError) ? (
          <Text style={[st.hint, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>Couldn&apos;t load songs. Check your connection and try again.</Text>
        ) : (
          <FlatList data={items} keyExtractor={(i) => `${i.source}-${i.ext_id}`} style={{ maxHeight: 470 }} keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={[st.hint, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>
              {searching ? `No songs found. Try another word${context === "live" ? " — livestreams only allow live-licensed music." : "."}` :
                tab === "favorites" ? "No favorites yet. Tap the heart on a song to save it here." :
                  tab === "recent" ? "No recent songs yet. Pick a song and it will appear here." :
                    tab === "recommended" ? "Pick or favorite a song to get personal recommendations." : "No songs available right now."}
            </Text>}
            renderItem={({ item }) => {
              const on = playing?.ext_id === item.ext_id && playing?.source === item.source && status.playing;
              const full = Boolean(item.full_length) || item.source === "jamendo" || item.source === "upload";
              const displayDur = Number(item.track_duration ?? item.duration ?? 0);
              const canFav = item.source === "deezer" || item.source === "jamendo";
              const rep = reported.has(`${item.source}:${item.ext_id}`);
              return (
                <View testID={`song-row-${item.ext_id}`} style={[st.row, { borderBottomColor: m.edge }]}>
                  <Pressable testID={`song-play-${item.ext_id}`} accessibilityLabel={on ? `Pause ${item.title}` : `Play ${item.title}`} onPress={() => toggle(item)} style={st.coverWrap}>
                    {item.cover ? <Image source={{ uri: item.cover }} style={st.cover} contentFit="cover" /> : <View style={[st.cover, { backgroundColor: m.fillSolid }]} />}
                    <View style={st.playOver}><Icon name={on ? "pause" : "play"} size={18} color="#FFFFFF" /></View>
                  </Pressable>
                  <Pressable style={{ flex: 1 }} onPress={() => openEditor(item)}>
                    <Text numberOfLines={1} style={[st.title, { color: m.text }]}>{item.title}</Text>
                    <Text numberOfLines={1} style={[st.artist, { color: m.textMuted }]}>{item.artist}{item.album ? ` · ${item.album}` : ""}</Text>
                    <Text numberOfLines={1} style={[st.meta, { color: m.textMuted }]}>
                      {fmtTime(displayDur)} · {full ? "Full song" : "30s preview"}{item.genre ? ` · ${item.genre}` : ""}{item.mood ? ` · ${item.mood}` : ""}
                    </Text>
                  </Pressable>
                  <View style={st.rowActions}>
                    <View style={st.iconRow}>
                      {canFav && (
                        <Pressable testID={`song-fav-${item.ext_id}`} accessibilityLabel={item.favorite ? "Remove from favorites" : "Save to favorites"} hitSlop={5} disabled={busyKey === `fav:${item.ext_id}`} onPress={() => toggleFavorite(item)} style={st.iconBtn}>
                          {busyKey === `fav:${item.ext_id}` ? <ActivityIndicator size="small" color={goldInk} /> : <Icon name={item.favorite ? "heart" : "heart-outline"} size={18} color={item.favorite ? goldInk : m.textMuted} />}
                        </Pressable>
                      )}
                      <Pressable testID={`song-report-${item.ext_id}`} accessibilityLabel={rep ? "Copyright report sent" : "Report copyright issue"} hitSlop={5} disabled={rep || busyKey === `rep:${item.ext_id}`} onPress={() => reportTrack(item)} style={st.iconBtn}>
                        <Icon name={rep ? "flag" : "flag-outline"} size={17} color={rep ? goldInk : m.textMuted} />
                      </Pressable>
                    </View>
                    <Pressable testID={`song-use-${item.ext_id}`} onPress={() => openEditor(item)}
                      style={({ pressed }) => [st.use, { backgroundColor: m.accent, opacity: pressed ? 0.75 : 1 }]}>
                      <Text style={[st.useText, { color: m.accentText }]}>Edit</Text>
                    </Pressable>
                  </View>
                </View>
              );
            }} />
        )}
      </LiquidGlassBottomSheet>
      <MusicEditor
        visible={!!editing}
        track={editing ? ({ ...editing, duration: editing.duration ?? 30, artist: editing.artist ?? "", start_sec: 0, end_sec: Math.min(editing.duration ?? 30, editing.max_clip_sec ?? 30), max_clip_sec: editing.max_clip_sec ?? Math.min(30, editing.duration ?? 30), volume: 0.7, original_volume: 1, fade_in: 0, fade_out: 0, loop: false, beat_sync: false } as Partial<MusicSelection>) : null}
        context={context}
        initial={editing && initial && (initial.ext_id === editing.ext_id) ? initial : null}
        onClose={() => setEditing(null)}
        onConfirm={(sel) => {
          const hit = editing;
          setEditing(null);
          stopPreview();
          onPick({ ...(hit ?? {}), ...sel, artist: sel.artist ?? hit?.artist ?? "", ext_id: hit?.ext_id ?? sel.ext_id ?? "" } as LibrarySong);
        }}
      />
    </>
  );
}

const st = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 46, borderRadius: 23, paddingHorizontal: spacing.md, borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, fontFamily: font, fontSize: 15, height: 46 },
  tabsRow: { gap: spacing.xs, paddingVertical: 2 },
  tabChip: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 36, paddingHorizontal: spacing.md, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,245,245,0.18)", backgroundColor: "rgba(245,245,245,0.06)" },
  tabChipOn: {},
  tabText: { fontFamily: font, fontWeight: "800", fontSize: 12 },
  filterToggle: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 40, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, backgroundColor: "rgba(212,175,55,0.08)" },
  filterToggleText: { flex: 1, fontFamily: font, fontSize: 12, fontWeight: "700" },
  filtersBox: { gap: spacing.sm },
  filterRow: { flexDirection: "row", gap: spacing.sm },
  filterInput: { flex: 1, height: 40, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.sm, fontFamily: font, fontSize: 13 },
  sortRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexWrap: "wrap" },
  sortChip: { minHeight: 32, paddingHorizontal: spacing.sm, borderRadius: 16, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(245,245,245,0.16)" },
  sortChipOn: {},
  sortText: { fontFamily: font, fontWeight: "700", fontSize: 11 },
  hint: { fontFamily: font, fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  coverWrap: { width: 52, height: 52, borderRadius: 10, overflow: "hidden" },
  cover: { width: 52, height: 52 },
  playOver: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.3)" },
  title: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  artist: { fontFamily: font, fontSize: 12 },
  meta: { fontFamily: font, fontSize: 10, marginTop: 2 },
  rowActions: { alignItems: "flex-end", gap: 4 },
  iconRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  iconBtn: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  use: { minWidth: 54, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  useText: { fontFamily: font, fontWeight: "800", fontSize: 12 },
});
