import { useQuery } from "@tanstack/react-query";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { font, spacing } from "@/src/theme";

export type LibrarySong = { ext_id: string; title: string; artist: string; preview_url?: string; cover?: string | null };

// Instagram-style song library: search songs or artists, tap to hear a 30-second preview, then pick it.
export function SongLibrary({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (s: LibrarySong) => void }) {
  const m = useMaterial();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [playing, setPlaying] = useState<LibrarySong | null>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 400); return () => clearTimeout(t); }, [q]);
  const res = useQuery({ queryKey: ["music", term], queryFn: () => api<{ items: LibrarySong[] }>(`/music/search?q=${encodeURIComponent(term)}`), enabled: visible, staleTime: 300000 });
  const player = useAudioPlayer(playing?.preview_url ? { uri: playing.preview_url } : null);
  const status = useAudioPlayerStatus(player);
  useEffect(() => { if (playing) { try { player.play(); } catch {} } }, [playing, player]);
  const close = () => { try { player.pause(); } catch {} setPlaying(null); onClose(); };
  const toggle = (s: LibrarySong) => {
    if (playing?.ext_id === s.ext_id) { if (status.playing) player.pause(); else { if (status.didJustFinish) player.seekTo(0); player.play(); } }
    else setPlaying(s);
  };
  return (
    <LiquidGlassBottomSheet testID="song-library" visible={visible} onClose={close} title="Song library" maxHeight={0.9}>
      <View style={[st.search, { backgroundColor: m.fillSolid, borderColor: m.edge }]}>
        <Icon name="search" size={18} color={m.textMuted} />
        <TextInput testID="song-search-input" value={q} onChangeText={setQ} placeholder="Search songs or artists" placeholderTextColor={m.textMuted}
          style={[st.input, { color: m.text }]} returnKeyType="search" autoCorrect={false} />
        {!!q && <Pressable testID="song-search-clear" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQ("")}><Icon name="close-circle" size={18} color={m.textMuted} /></Pressable>}
      </View>
      <Text style={[st.hint, { color: m.textMuted }]}>{term ? `Results for “${term}”` : "Trending now"} · 30-second previews</Text>
      {res.isLoading ? <ActivityIndicator color={m.accentInk} style={{ padding: spacing.xl }} /> : res.isError ? (
        <Text style={[st.hint, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>Couldn&apos;t load songs. Check your connection and try again.</Text>
      ) : (
        <FlatList data={res.data?.items ?? []} keyExtractor={(i) => i.ext_id} style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={[st.hint, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>No songs found. Try another word.</Text>}
          renderItem={({ item }) => {
            const on = playing?.ext_id === item.ext_id && status.playing;
            return (
              <View testID={`song-row-${item.ext_id}`} style={[st.row, { borderBottomColor: m.edge }]}>
                <Pressable testID={`song-play-${item.ext_id}`} accessibilityLabel={on ? `Pause ${item.title}` : `Play ${item.title}`} onPress={() => toggle(item)} style={st.coverWrap}>
                  {item.cover ? <Image source={{ uri: item.cover }} style={st.cover} contentFit="cover" /> : <View style={[st.cover, { backgroundColor: m.fillSolid }]} />}
                  <View style={st.playOver}><Icon name={on ? "pause" : "play"} size={18} color="#FFFFFF" /></View>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={[st.title, { color: m.text }]}>{item.title}</Text>
                  <Text numberOfLines={1} style={[st.artist, { color: m.textMuted }]}>{item.artist}</Text>
                </View>
                <Pressable testID={`song-use-${item.ext_id}`} onPress={() => { try { player.pause(); } catch {} setPlaying(null); onPick(item); }}
                  style={({ pressed }) => [st.use, { backgroundColor: m.accent, opacity: pressed ? 0.75 : 1 }]}>
                  <Text style={[st.useText, { color: m.accentText }]}>Use</Text>
                </Pressable>
              </View>
            );
          }} />
      )}
    </LiquidGlassBottomSheet>
  );
}

const st = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 46, borderRadius: 23, paddingHorizontal: spacing.md, borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, fontFamily: font, fontSize: 15, height: 46 },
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
