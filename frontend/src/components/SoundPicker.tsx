import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import * as DocumentPicker from "expo-document-picker";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE } from "@/src/api";
import { MusicEditor, MusicSelection } from "@/src/components/MusicEditor";
import { Button, Icon, toast } from "@/src/components/ui";
import { playSound, SoundRef, stopSounds } from "@/src/giftSound";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";

type Hit = { ext_id: string; sound_id?: string; source: "freesound" | "deezer" | "saved_sound"; title: string; artist: string; album?: string; duration: number; preview_url?: string; url?: string; path?: string; cover?: string; contexts?: string[]; license?: string; max_clip_sec?: number; bpm?: number | null; lyrics_available?: boolean };
type Tab = "mine" | "builtin" | "sounds" | "songs";
const TABS: { id: Tab; label: string }[] = [{ id: "mine", label: "My sounds" }, { id: "builtin", label: "Built-in" }, { id: "sounds", label: "Sound effects" }, { id: "songs", label: "Songs" }];
const MAX_REC_MS = 30_000;

export function useMySounds() {
  return useQuery({ queryKey: ["my-sounds"], queryFn: () => api<{ sounds: SoundRef[]; builtins: SoundRef[]; sfx_ready?: boolean }>("/sounds/mine") });
}

// Instagram-style audio picker: search sound effects or songs, preview, then use. Upload or record your own too.
export function SoundPicker({ visible, title, onClose, onPick, canReset }: {
  visible: boolean; title: string; onClose: () => void; onPick: (soundId: string | null) => void; canReset?: string;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const mine = useMySounds();
  const [tab, setTab] = useState<Tab>("mine");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [clipHit, setClipHit] = useState<Hit | null>(null);
  const [liveBlocked, setLiveBlocked] = useState(false);

  useEffect(() => { if (!visible) { stopSounds(); setPlaying(null); setClipHit(null); } }, [visible]);
  useEffect(() => { setHits([]); setErr(""); setLiveBlocked(false); }, [tab]);

  const search = async () => {
    if (!q.trim() || (tab !== "sounds" && tab !== "songs")) return;
    setSearching(true); setErr(""); setLiveBlocked(false);
    try {
      const r = await api<{ results: Hit[]; live_songs_blocked?: boolean }>(`/sounds/search?kind=${tab}&q=${encodeURIComponent(q.trim())}&context=live`);
      setHits(r.results); setLiveBlocked(!!r.live_songs_blocked);
      if (!r.results.length) setErr(r.live_songs_blocked ? "Song previews aren't licensed for livestreams. Use your own uploaded sound or a free live-licensed sound effect." : "No sounds found. Try another word.");
    } catch (e: any) { setErr(e.message); setHits([]); }
    setSearching(false);
  };
  const preview = (key: string, ref: SoundRef) => {
    stopSounds();
    if (playing === key) return setPlaying(null);
    setPlaying(key);
    playSound(ref);
  };
  const choose = (id: string | null) => { stopSounds(); onPick(id); };
  const pickHit = async (h: Hit, sel?: MusicSelection | null) => {
    setBusy(h.ext_id);
    try {
      const snd = await api<SoundRef>("/sounds/pick", { method: "POST", body: sel ? { source: h.source, ext_id: h.ext_id, selection: sel } : { source: h.source, ext_id: h.ext_id } });
      qc.invalidateQueries({ queryKey: ["my-sounds"] });
      setClipHit(null);
      choose(snd.sound_id);
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  const openSavedClip = (item: SoundRef) => {
    stopSounds(); setPlaying(null);
    const isDeezer = item.source === "deezer";
    setClipHit({ ext_id: item.sound_id, sound_id: item.sound_id, source: "saved_sound", title: item.title, artist: item.artist ?? "", duration: item.duration ?? 30,
      url: item.url, path: item.path, preview_url: item.url, max_clip_sec: Math.min(30, item.duration ?? 30),
      contexts: isDeezer ? ["profile", "glimpse", "loopz", "post"] : ["profile", "glimpse", "loopz", "post", "live"],
      license: isDeezer ? "Deezer licensed 30-second preview (non-live use)" : "Live-licensed sound" });
  };
  const saveSavedClip = async (h: Hit, sel: MusicSelection) => {
    if (!h.sound_id) return;
    setBusy(h.sound_id);
    try {
      await api(`/sounds/${h.sound_id}/selection`, { method: "PATCH", body: { selection: sel } });
      qc.invalidateQueries({ queryKey: ["my-sounds"] }); qc.invalidateQueries({ queryKey: ["streamer-sounds"] });
      setClipHit(null);
      choose(h.sound_id);
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  const remove = async (id: string) => {
    try { await api(`/sounds/${id}`, { method: "DELETE" }); qc.invalidateQueries({ queryKey: ["my-sounds"] }); qc.invalidateQueries({ queryKey: ["streamer-sounds"] }); } catch (e: any) { toast(e.message); }
  };

  const row = (key: string, ref: SoundRef, onUse: () => void, extra?: React.ReactNode, cover?: string) => (
    <View key={key} testID={`sound-row-${key}`} style={s.row}>
      <Pressable testID={`sound-preview-${key}`} style={s.play} onPress={() => preview(key, ref)}>
        {cover ? <Image source={{ uri: cover }} style={s.cover} /> : null}
        <Icon name={playing === key ? "pause" : "play"} size={18} color={colors.onSurface} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={s.title}>{ref.title}</Text>
        {!!ref.artist && <Text numberOfLines={1} style={s.sub}>{ref.artist}{ref.duration ? ` · ${Math.round(ref.duration)}s` : ""}</Text>}
      </View>
      {extra}
      <Pressable testID={`sound-use-${key}`} disabled={!!busy} style={s.use} onPress={onUse}>
        {busy === key ? <ActivityIndicator size="small" color={colors.onBrandPrimary} /> : <Text style={s.useText}>Use</Text>}
      </Pressable>
    </View>
  );

  return (
    <>
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet">
      <View style={[s.root, { paddingTop: Platform.OS === "android" ? insets.top + spacing.sm : spacing.lg, paddingBottom: insets.bottom }]}>
        <View style={s.head}>
          <Text style={s.h}>{title}</Text>
          <Pressable testID="sound-picker-close" hitSlop={8} style={s.close} onPress={() => { stopSounds(); onClose(); }}><Icon name="close" size={22} color={colors.onSurface} /></Pressable>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={s.tabs}>
          {TABS.filter((t) => t.id !== "sounds" || mine.data?.sfx_ready).map((t) => (
            <Pressable key={t.id} testID={`sound-tab-${t.id}`} onPress={() => setTab(t.id)} style={[s.tab, tab === t.id && s.tabOn]}>
              <Text style={[s.tabText, tab === t.id && { color: colors.onBrandPrimary }]}>{t.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {!!busy && <Text testID="sound-checking" style={s.note}>Checking the sound for offensive words… this can take a few seconds.</Text>}
        {!!canReset && (
          <Pressable testID="sound-reset" style={s.reset} onPress={() => choose(null)}>
            <Icon name="refresh" size={16} color={colors.onSurface} /><Text style={s.title}>{canReset}</Text>
          </Pressable>
        )}
        {(tab === "sounds" || tab === "songs") && (
          <>
            <View style={s.searchRow}>
              <Icon name="search" size={18} color={colors.muted} />
              <TextInput testID="sound-search-input" style={s.input} value={q} onChangeText={setQ} onSubmitEditing={search} returnKeyType="search"
                placeholder={tab === "songs" ? "Search songs or artists" : "Search sound effects (e.g. applause)"} placeholderTextColor={colors.muted} />
              <Pressable testID="sound-search-button" style={s.go} onPress={search}><Text style={s.useText}>Search</Text></Pressable>
            </View>
            {tab === "songs" && <Text style={s.note}>Live broadcasts only allow live-licensed music. Pick your own uploaded sound or a free-licensed sound effect, then trim the exact clip in the editor.</Text>}
            {tab === "sounds" && <Text style={s.note}>Trim the exact part you want, set fades, loops and volume in the editor. Every sound is checked by AI for racism and hate speech before you can use it.</Text>}
            {searching ? <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.onSurface} /> : (
              <FlatList data={hits} keyExtractor={(h) => `${h.source}-${h.ext_id}`} contentContainerStyle={{ paddingBottom: spacing.xl }}
                ListEmptyComponent={<Text style={s.empty}>{err || "Search for a sound to preview it."}</Text>}
                renderItem={({ item }) => row(item.ext_id, { sound_id: item.ext_id, title: item.title, artist: item.artist, url: item.preview_url, duration: item.duration }, () => { stopSounds(); setPlaying(null); setClipHit(item); }, undefined, item.cover)} />
            )}
          </>
        )}
        {tab === "builtin" && (
          <FlatList data={mine.data?.builtins ?? []} keyExtractor={(b) => b.sound_id}
            renderItem={({ item }) => row(item.sound_id, item, () => choose(item.sound_id))} />
        )}
        {tab === "mine" && (
          <FlatList data={mine.data?.sounds ?? []} keyExtractor={(b) => b.sound_id} contentContainerStyle={{ paddingBottom: spacing.xl }}
            ListHeaderComponent={<AddOwnSound onAdded={(id) => { qc.invalidateQueries({ queryKey: ["my-sounds"] }); choose(id); }} />}
            ListEmptyComponent={mine.isLoading ? <ActivityIndicator color={colors.onSurface} /> : <Text style={s.empty}>No saved sounds yet. Search, upload or record one.</Text>}
            renderItem={({ item }) => row(item.sound_id, item, () => openSavedClip(item),
              <Pressable testID={`sound-delete-${item.sound_id}`} hitSlop={6} style={s.del} onPress={() => remove(item.sound_id)}><Icon name="trash-outline" size={18} color={colors.muted} /></Pressable>)} />
        )}
      </View>
    </Modal>
    <MusicEditor
      visible={!!clipHit}
      context="live"
      track={clipHit ? { source: clipHit.source, ext_id: clipHit.ext_id, sound_id: clipHit.sound_id ?? null, url: clipHit.preview_url ?? clipHit.url, preview_url: clipHit.preview_url ?? clipHit.url, path: clipHit.path, title: clipHit.title, artist: clipHit.artist, album: clipHit.album ?? "", cover: clipHit.cover, duration: clipHit.duration, start_sec: 0, end_sec: Math.min(clipHit.duration, clipHit.max_clip_sec ?? 30), max_clip_sec: clipHit.max_clip_sec ?? Math.min(30, clipHit.duration), volume: 0.7, original_volume: 1, fade_in: 0, fade_out: 0, loop: false, beat_sync: false, bpm: clipHit.bpm ?? null, contexts: clipHit.contexts, license: clipHit.license, lyrics_available: false } : null}
      onClose={() => setClipHit(null)}
      onConfirm={(sel) => { if (!clipHit) return; if (clipHit.source === "saved_sound") saveSavedClip(clipHit, sel); else pickHit(clipHit, sel); }}
    />
    </>
  );
}

// Upload an audio file or record up to 30 seconds. AI checks the words before it's saved.
function AddOwnSound({ onAdded }: { onAdded: (soundId: string) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const rec = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const st = useAudioRecorderState(rec, 250);
  const [name, setName] = useState("");
  const [phase, setPhase] = useState<"idle" | "recording" | "checking">("idle");
  const [ask, setAsk] = useState<null | "explain" | "blocked">(null);

  useEffect(() => { if (phase === "recording" && st.durationMillis >= MAX_REC_MS) stopRec(); }, [st.durationMillis]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (uri: string, fname: string, mime: string) => {
    setPhase("checking");
    try {
      const res = await uploadForm(`${BASE}/api/sounds/upload`, { headers: authHeader(), files: { file: { uri, name: fname, mimeType: mime } }, fields: { title: name.trim() || "My sound" } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || "Couldn't save that sound");
      toast("Sound saved");
      setName("");
      onAdded(body.sound_id);
    } catch (e: any) { toast(e.message); }
    setPhase("idle");
  };
  const upload = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    if ((a.size ?? 0) > 8 * 1024 * 1024) return toast("That file is too big (max 8MB)");
    send(a.uri, a.name || "sound.mp3", a.mimeType || "audio/mpeg");
  };
  const begin = async () => {
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await rec.prepareToRecordAsync();
      rec.record();
      setPhase("recording");
    } catch { toast("Couldn't start the microphone"); }
  };
  const stopRec = async () => {
    const ms = st.durationMillis;
    try { await rec.stop(); } catch {}
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    if (!rec.uri || ms < 500) { setPhase("idle"); return toast("That recording was too short"); }
    send(rec.uri, Platform.OS === "web" ? "sound.webm" : "sound.m4a", Platform.OS === "web" ? "audio/webm" : "audio/mp4");
  };
  const tapRec = async () => {
    if (phase === "recording") return stopRec();
    if (phase !== "idle") return;
    const p = await AudioModule.getRecordingPermissionsAsync();
    if (p.granted) return begin();
    setAsk(p.canAskAgain ? "explain" : "blocked");
  };
  const allow = async () => {
    const p = await AudioModule.requestRecordingPermissionsAsync();
    if (p.granted) { setAsk(null); return begin(); }
    setAsk(p.canAskAgain ? "explain" : "blocked");
  };

  return (
    <View style={s.addBox}>
      <TextInput testID="own-sound-name" style={s.nameInput} value={name} onChangeText={setName} maxLength={80} placeholder="Name your sound" placeholderTextColor={colors.muted} />
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Pressable testID="own-sound-upload" disabled={phase !== "idle"} style={s.addBtn} onPress={upload}>
          <Icon name="cloud-upload-outline" size={18} color={colors.onSurface} /><Text style={s.title}>Upload file</Text>
        </Pressable>
        <Pressable testID="own-sound-record" disabled={phase === "checking"} style={[s.addBtn, phase === "recording" && { backgroundColor: colors.live }]} onPress={tapRec}>
          <Icon name={phase === "recording" ? "stop" : "mic-outline"} size={18} color={phase === "recording" ? colors.onLive : colors.onSurface} />
          <Text style={[s.title, phase === "recording" && { color: colors.onLive }]}>{phase === "recording" ? `Stop · ${Math.floor(st.durationMillis / 1000)}s` : "Record"}</Text>
        </Pressable>
      </View>
      {phase === "checking" && <Text testID="own-sound-checking" style={s.note}>Checking your sound for offensive words…</Text>}
      {!!ask && (
        <View style={s.permBox}>
          <Text style={s.sub}>{ask === "blocked" ? "Microphone access is off. Turn it on in Settings to record sounds." : "VlBΞ uses your microphone only while you record a sound for your live."}</Text>
          {ask === "blocked" ? <Button testID="own-sound-open-settings" title="Open Settings" onPress={() => { setAsk(null); Linking.openSettings(); }} />
            : <Button testID="own-sound-allow-mic" title="Allow microphone" onPress={allow} />}
          <Button testID="own-sound-mic-not-now" title="Not now" variant="secondary" onPress={() => setAsk(null)} />
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, paddingHorizontal: spacing.lg },
  head: { flexDirection: "row", alignItems: "center", marginBottom: spacing.md },
  h: { flex: 1, fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  tabs: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.md },
  tab: { paddingHorizontal: spacing.md, minHeight: 44, justifyContent: "center", borderRadius: radius.pill, backgroundColor: c.surfaceTertiary },
  tabOn: { backgroundColor: c.brandPrimary },
  tabText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  reset: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44, marginBottom: spacing.sm },
  searchRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: c.surfaceTertiary, borderRadius: radius.md, paddingLeft: spacing.md },
  input: { flex: 1, minHeight: 44, fontFamily: font, fontSize: 15, color: c.onSurface },
  go: { backgroundColor: c.brandPrimary, minHeight: 44, paddingHorizontal: spacing.md, justifyContent: "center", borderTopRightRadius: radius.md, borderBottomRightRadius: radius.md },
  note: { fontFamily: font, fontSize: 12, color: c.muted, marginVertical: spacing.sm },
  empty: { fontFamily: font, color: c.muted, textAlign: "center", marginTop: spacing.xl },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: c.divider },
  play: { width: 44, height: 44, borderRadius: radius.sm, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  cover: { position: "absolute", width: 44, height: 44, opacity: 0.5 },
  title: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  use: { minWidth: 60, minHeight: 36, borderRadius: radius.pill, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  useText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onBrandPrimary },
  del: { width: 36, height: 44, alignItems: "center", justifyContent: "center" },
  addBox: { gap: spacing.sm, paddingBottom: spacing.md, marginBottom: spacing.sm, borderBottomWidth: 1, borderBottomColor: c.border },
  nameInput: { minHeight: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, color: c.onSurface },
  addBtn: { flex: 1, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border },
  permBox: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surfaceSecondary },
}));
