import { useQuery } from "@tanstack/react-query";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { MusicContext, MusicEditor, MusicSelection } from "@/src/components/MusicEditor";
import { Icon } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { LUX } from "@/src/liveUI";
import { font, spacing } from "@/src/theme";

export type LibrarySong = MusicSelection & { ext_id: string; preview_url?: string | null; cover?: string | null };

type Hit = {
  ext_id: string; source: string; title: string; artist: string; album?: string; genre?: string; mood?: string;
  duration?: number; url?: string | null; preview_url?: string | null; cover?: string | null; license?: string; contexts?: string[];
  max_clip_sec?: number; lyrics_available?: boolean; bpm?: number | null; lyrics?: { t: number; text: string }[];
};

const CONTEXT_LABEL: Record<MusicContext, string> = { profile: "Profile music", glimpse: "Glimpse music", loopz: "Loopz music", post: "Post music", live: "Livestream music" };

// Universal song library: search title, artist, album, genre or mood; pick a song; trim it in the
// shared liquid-glass MusicEditor; get back a full selection ready for any surface.
export function SongLibrary({ visible, onClose, onPick, context = "profile", initial }: {
  visible: boolean; onClose: () => void; onPick: (s: LibrarySong) => void;
  context?: MusicContext; initial?: Partial<MusicSelection> | null;
}) {
  const m = useMaterial();
  const [q, setQ] = useState("");
  const [artist, setArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [genre, setGenre] = useState("");
  const [mood, setMood] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [debounced, setDebounced] = useState({ q: "", artist: "", album: "", genre: "", mood: "" });
  const [playing, setPlaying] = useState<Hit | null>(null);
  const [editing, setEditing] = useState<Hit | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced({ q: q.trim(), artist: artist.trim(), album: album.trim(), genre: genre.trim(), mood: mood.trim() }), 400);
    return () => clearTimeout(t);
  }, [q, artist, album, genre, mood]);

  const params = new URLSearchParams();
  if (debounced.q) params.set("q", debounced.q);
  if (debounced.artist) params.set("artist", debounced.artist);
  if (debounced.album) params.set("album", debounced.album);
  if (debounced.genre) params.set("genre", debounced.genre);
  if (debounced.mood) params.set("mood", debounced.mood);
  if (context) params.set("context", context);
  const qs = params.toString();
  const res = useQuery({ queryKey: ["music", qs], queryFn: () => api<{ items: Hit[] }>(`/music/search${qs ? `?${qs}` : ""}`), enabled: visible, staleTime: 300000 });

  // When reopening an existing selection, restore the same song and timestamps in the editor.
  useEffect(() => {
    if (!visible) { setEditing(null); setPlaying(null); }
  }, [visible]);

  const playingUri = playing?.url || playing?.preview_url || null;
  const player = useAudioPlayer(playingUri ? { uri: playingUri } : null);
  const status = useAudioPlayerStatus(player);
  useEffect(() => { if (playingUri) { try { player.play(); } catch {} } }, [playingUri, player]);
  const close = () => { try { player.pause(); } catch {} setPlaying(null); setEditing(null); onClose(); };
  const toggle = (s: Hit) => {
    if (!(s.url || s.preview_url)) return;
    if (playing?.ext_id === s.ext_id) { if (status.playing) player.pause(); else { if (status.didJustFinish) player.seekTo(0); player.play(); } }
    else setPlaying(s);
  };
  const openEditor = (s: Hit) => {
    try { player.pause(); } catch {}
    setPlaying(null);
    setEditing(s);
  };
  const filtered = debounced.q || debounced.artist || debounced.album || debounced.genre || debounced.mood;

  return (
    <>
      <LiquidGlassBottomSheet testID="song-library" visible={visible} onClose={close} title={CONTEXT_LABEL[context] ?? "Song library"} maxHeight={0.92}>
        <View style={[st.search, { backgroundColor: m.fillSolid, borderColor: m.edge }]}>
          <Icon name="search" size={18} color={m.textMuted} />
          <TextInput testID="song-search-input" value={q} onChangeText={setQ} placeholder="Search title, artist, album, genre or mood" placeholderTextColor={m.textMuted}
            style={[st.input, { color: m.text }]} returnKeyType="search" autoCorrect={false} />
          {!!q && <Pressable testID="song-search-clear" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQ("")}><Icon name="close-circle" size={18} color={m.textMuted} /></Pressable>}
        </View>
        <Pressable testID="song-filters-toggle" onPress={() => setShowFilters((v) => !v)} style={[st.filterToggle, { borderColor: m.edge }]}>
          <Icon name="options-outline" size={15} color={LUX.gold} />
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
          </View>
        )}
        <Text style={[st.hint, { color: m.textMuted }]}>{filtered ? "Filtered songs" : "Trending now"} · Trim any part of the song in the editor{context === "live" ? " · Live-licensed songs only" : ""}</Text>
        {res.isLoading ? <ActivityIndicator color={m.accentInk} style={{ padding: spacing.xl }} /> : res.isError ? (
          <Text style={[st.hint, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>Couldn&apos;t load songs. Check your connection and try again.</Text>
        ) : (
          <FlatList data={res.data?.items ?? []} keyExtractor={(i) => i.ext_id} style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled"
            ListEmptyComponent={<Text style={[st.hint, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>No songs found. Try another word{context === "live" ? " — livestreams only allow live-licensed music." : "."}</Text>}
            renderItem={({ item }) => {
              const on = playing?.ext_id === item.ext_id && status.playing;
              return (
                <View testID={`song-row-${item.ext_id}`} style={[st.row, { borderBottomColor: m.edge }]}>
                  <Pressable testID={`song-play-${item.ext_id}`} accessibilityLabel={on ? `Pause ${item.title}` : `Play ${item.title}`} onPress={() => toggle(item)} style={st.coverWrap}>
                    {item.cover ? <Image source={{ uri: item.cover }} style={st.cover} contentFit="cover" /> : <View style={[st.cover, { backgroundColor: m.fillSolid }]} />}
                    <View style={st.playOver}><Icon name={on ? "pause" : "play"} size={18} color="#FFFFFF" /></View>
                  </Pressable>
                  <Pressable style={{ flex: 1 }} onPress={() => openEditor(item)}>
                    <Text numberOfLines={1} style={[st.title, { color: m.text }]}>{item.title}</Text>
                    <Text numberOfLines={1} style={[st.artist, { color: m.textMuted }]}>{item.artist}{item.album ? ` · ${item.album}` : ""} · up to {Math.round(item.max_clip_sec ?? 30)}s</Text>
                  </Pressable>
                  <Pressable testID={`song-use-${item.ext_id}`} onPress={() => openEditor(item)}
                    style={({ pressed }) => [st.use, { backgroundColor: LUX.gold, opacity: pressed ? 0.75 : 1 }]}>
                    <Text style={[st.useText, { color: LUX.obsidian }]}>Edit</Text>
                  </Pressable>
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
          try { player.pause(); } catch {}
          setPlaying(null);
          onPick({ ...(hit ?? {}), ...sel, artist: sel.artist ?? hit?.artist ?? "", ext_id: hit?.ext_id ?? sel.ext_id ?? "" } as LibrarySong);
        }}
      />
    </>
  );
}

const st = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 46, borderRadius: 23, paddingHorizontal: spacing.md, borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, fontFamily: font, fontSize: 15, height: 46 },
  filterToggle: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 40, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, backgroundColor: "rgba(212,175,55,0.08)" },
  filterToggleText: { flex: 1, fontFamily: font, fontSize: 12, fontWeight: "700" },
  filtersBox: { gap: spacing.sm },
  filterRow: { flexDirection: "row", gap: spacing.sm },
  filterInput: { flex: 1, height: 40, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.sm, fontFamily: font, fontSize: 13 },
  hint: { fontFamily: font, fontSize: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  coverWrap: { width: 52, height: 52, borderRadius: 10, overflow: "hidden" },
  cover: { width: 52, height: 52 },
  playOver: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.3)" },
  title: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  artist: { fontFamily: font, fontSize: 12 },
  use: { minWidth: 60, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  useText: { fontFamily: font, fontWeight: "800", fontSize: 13 },
});
