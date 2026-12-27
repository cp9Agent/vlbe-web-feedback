import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Image } from "expo-image";

import { api, imgSrc, PageStyle, uploadImage, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { AIImageButton } from "@/src/components/AI";
import { MusicEditor, MusicSelection, probeAudioDuration } from "@/src/components/MusicEditor";
import { MySpaceProfile, PROFILE_THEMES, ThemeSong } from "@/src/components/MySpace";
import { SongLibrary } from "@/src/components/SongLibrary";
import { StyleEditor } from "@/src/components/StyleEditor";
import { Avatar, Button, Header, Icon, IconButton, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

export default function EditPage() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user, refresh } = useAuth();
  const uid = user?.user_id ?? "";
  const prof = useQuery({ queryKey: ["user", uid], queryFn: () => api<MySpaceProfile>(`/users/${uid}`), enabled: !!uid });
  const following = useQuery({ queryKey: ["follows", uid, "following"], queryFn: () => api<User[]>(`/users/${uid}/follows?kind=following`), enabled: !!uid });
  const [f, setF] = useState({ headline: "", mood: "", about_me: "", want_to_meet: "", profile_theme: "midnight" });
  const [top, setTop] = useState<string[]>([]);
  type SongState = Partial<MusicSelection> & { title: string; artist: string; uri?: string; asset?: any; deezer_id?: string };
  const [song, setSong] = useState<SongState | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [banner, setBanner] = useState<{ path?: string | null; asset?: any }>({});
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [st, setSt] = useState<PageStyle>({});

  useEffect(() => {
    const p = prof.data;
    if (!p || loaded) return;
    setF({ headline: p.headline ?? "", mood: p.mood ?? "", about_me: p.about_me ?? "", want_to_meet: p.want_to_meet ?? "", profile_theme: p.profile_theme ?? "midnight" });
    setTop((p.top_friends ?? []).map((u) => u.user_id));
    setBanner({ path: (p as any).banner ?? null });
    setSong(p.song ? { ...(p.song as Partial<MusicSelection>), title: p.song.title, artist: p.song.artist ?? "", deezer_id: p.song.ext_id ?? (p.song as any).deezer_id, source: p.song.source ?? (p.song.path ? "upload" : "deezer") } : null);
    setSt(p.page_style ?? {});
    setLoaded(true);
  }, [prof.data, loaded]);

  const pickSong = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true });
    if (r.canceled) return;
    const a = r.assets[0];
    if ((a.size ?? 0) > 20 * 1024 * 1024) return toast("Pick a song under 20MB");
    const title = (a.name ?? "My theme song").replace(/\.[^.]+$/, "");
    try {
      toast("Uploading your audio…");
      const path = await uploadImage({ uri: a.uri, fileName: a.name ?? "song.mp3", mimeType: a.mimeType ?? "audio/mpeg" });
      const duration = await probeAudioDuration(a.uri, 120);
      const maxClip = Math.min(duration, 30);
      setSong({ source: "upload", path, title, artist: "", duration, start_sec: 0, end_sec: maxClip, max_clip_sec: maxClip, volume: 0.7, original_volume: 1, fade_in: 0, fade_out: 0, loop: false, beat_sync: false, contexts: ["profile", "glimpse", "loopz", "post", "live"] });
      setEditorOpen(true);
    } catch (e: any) { toast(e.message || "Couldn't upload that audio"); }
  };

  const save = async () => {
    setBusy(true);
    try {
      let songBody: any = {};
      if (song && song.start_sec != null) {
        // Universal selection: send the exact clip range, fades, volumes, loop and beat sync.
        const { asset: _asset, uri: _uri, deezer_id: dz, ...rest } = song as any;
        songBody = { ...rest, source: song.source ?? (dz ? "deezer" : song.path ? "upload" : "deezer"), ext_id: song.ext_id ?? dz ?? null, context: "profile" };
      } else if (song?.deezer_id) {
        songBody = { deezer_id: song.deezer_id, cover: song.cover ?? "" };
      } else if (song) {
        const path = song.asset ? await uploadImage({ uri: song.asset.uri, fileName: song.asset.name ?? "song.mp3", mimeType: song.asset.mimeType ?? "audio/mpeg" }) : song.path;
        songBody = { path, title: song.title, artist: song.artist };
      }
      const bannerPath = banner.asset ? await uploadImage(banner.asset) : banner.path ?? "";
      if (st.bg_type === "photo" && !st.bg_image) throw new Error("Choose a background photo or pick another background");
      if ((st.bg_type === "solid" || st.bg_type === "gradient") && !st.bg_color) throw new Error("Pick a background color first");
      await api("/me", { method: "PATCH", body: { ...f, top_friends: top, song: songBody, banner: bannerPath, style: st } });
      qc.invalidateQueries({ queryKey: ["user", uid] });
      qc.invalidateQueries({ queryKey: ["feed"] });
      refresh();
      toast("Your page is updated!");
      router.back();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  const field = (k: keyof typeof f, label: string, ph: string, max: number, multi = false) => (
    <View style={{ gap: 6 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput testID={`page-${k}-input`} style={[s.input, multi && { height: 110, paddingTop: spacing.md, textAlignVertical: "top" }]} value={f[k]} maxLength={max}
        multiline={multi} placeholder={ph} placeholderTextColor={colors.muted} onChangeText={(v) => setF((o) => ({ ...o, [k]: v }))} />
    </View>
  );

  return (
    <View style={s.root}>
      <Header title="Customize my page" left={<IconButton testID="close-button" name="close" onPress={() => router.back()} />} />
      <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={s.label}>BANNER PHOTO</Text>
        <Pressable testID="page-banner-pick" style={s.banner} onPress={async () => {
          const r = await pickImage([3, 1]);
          if (r.blocked) return toast("Photo access is off. Enable it in Settings.");
          if (r.asset) setBanner({ asset: r.asset });
        }}>
          {banner.asset || banner.path ? <Image source={banner.asset ? { uri: banner.asset.uri } : imgSrc(banner.path!)} style={{ flex: 1 }} contentFit="cover" />
            : <View style={s.bannerEmpty}><Icon name="image-outline" size={26} color={colors.onSurface} /><Text style={s.mono}>TAP TO ADD A BANNER</Text></View>}
        </Pressable>
        {!!(banner.asset || banner.path) && <Button testID="page-banner-remove" title="Remove banner" variant="secondary" icon="trash-outline" onPress={() => setBanner({ path: null })} />}
        <AIImageButton purpose="banner" label="Make a banner with AI" onImage={(p) => setBanner({ path: p })} />
        <StyleEditor st={st} set={setSt} name={user?.name ?? ""} username={user?.username ?? ""} />
        <Text style={s.label}>PAGE THEME {st.bg_type && st.bg_type !== "theme" ? "(used for colors only)" : ""}</Text>
        <View style={s.themes}>
          {Object.entries(PROFILE_THEMES).map(([id, t]) => (
            <Pressable key={id} testID={`page-theme-${id}`} onPress={() => setF((o) => ({ ...o, profile_theme: id }))} style={[s.themeTile, f.profile_theme === id && s.themeOn]}>
              <LinearGradient colors={t.colors} style={s.swatch} />
              <Text style={s.themeName}>{t.name}</Text>
            </Pressable>
          ))}
        </View>
        {field("headline", "HEADLINE", "Living my best life ✌", 80)}
        {field("mood", "MOOD", "chillin'", 40)}
        {field("about_me", "ABOUT ME", "Tell everyone who you are…", 1500, true)}
        {field("want_to_meet", "WHO I'D LIKE TO MEET", "Fellow gamers, music lovers…", 600, true)}

        <Text style={s.label}>THEME SONG</Text>
        {song ? (
          <View style={{ gap: spacing.sm }}>
            {song.url || song.path ? <ThemeSong key={`${song.ext_id ?? song.path}-${song.start_sec ?? 0}-${song.end_sec ?? 0}`} song={{ ...(song as any), url: song.url ?? song.preview_url, title: song.title, artist: song.artist }} autoPlay={false} /> : (
              <View style={s.songNew}><Icon name="musical-notes" size={18} color={colors.onSurface} /><Text style={s.mono}>NEW SONG READY — SAVE TO UPLOAD</Text></View>
            )}
            {song.start_sec != null && <Button testID="page-song-edit-clip" title="Edit clip & audio" variant="secondary" icon="options-outline" onPress={() => setEditorOpen(true)} />}
            {!song.deezer_id && !song.ext_id && <>
              <TextInput testID="page-song-title" style={s.input} value={song.title} maxLength={80} placeholder="Song title" placeholderTextColor={colors.muted} onChangeText={(v) => setSong((o) => o && { ...o, title: v })} />
              <TextInput testID="page-song-artist" style={s.input} value={song.artist} maxLength={60} placeholder="Artist" placeholderTextColor={colors.muted} onChangeText={(v) => setSong((o) => o && { ...o, artist: v })} />
            </>}
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button testID="page-song-library" title="Library" variant="secondary" icon="search" style={{ flex: 1 }} onPress={() => setLibOpen(true)} />
              <Button testID="page-song-change" title="Upload" variant="secondary" icon="cloud-upload-outline" style={{ flex: 1 }} onPress={pickSong} />
              <Button testID="page-song-remove" title="" variant="secondary" icon="trash-outline" onPress={() => setSong(null)} />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Button testID="page-song-library" title="Search song library" icon="search" style={{ flex: 1 }} onPress={() => setLibOpen(true)} />
            <Button testID="page-song-pick" title="Upload" variant="secondary" icon="cloud-upload-outline" onPress={pickSong} />
          </View>
        )}
        <Text style={s.hint}>Pick a song from the library, trim the exact part you want, set fades, loops and volumes in the editor, or upload music you own or have the rights to share. Visitors hear only your selected clip.</Text>
        <SongLibrary visible={libOpen} context="profile" initial={song?.start_sec != null ? song as Partial<MusicSelection> : null} onClose={() => setLibOpen(false)} onPick={(x) => {
          setLibOpen(false);
          setSong({ ...x, artist: x.artist ?? "" });
          toast(`“${x.title}” clip ready. Save to use it.`);
        }} />
        <MusicEditor visible={editorOpen} track={song} context="profile" initial={song?.start_sec != null ? song as Partial<MusicSelection> : null}
          onClose={() => setEditorOpen(false)} onConfirm={(sel) => { setEditorOpen(false); setSong({ ...(song ?? { title: sel.title, artist: sel.artist ?? "" }), ...sel, title: sel.title, artist: sel.artist ?? "" }); toast(`“${sel.title}” clip ready. Save to use it.`); }} />

        <Text style={s.label}>TOP {top.length}/8 FRIENDS</Text>
        {(following.data ?? []).length === 0 ? <Text style={s.hint}>Follow people to add them to your Top 8.</Text> : (
          <View style={s.friends}>
            {(following.data ?? []).map((u) => {
              const on = top.includes(u.user_id);
              return (
                <Pressable key={u.user_id} testID={`page-top-${u.user_id}`} style={[s.friend, on && s.friendOn]}
                  onPress={() => setTop((t) => (on ? t.filter((x) => x !== u.user_id) : t.length >= 8 ? (toast("Top 8 is full"), t) : [...t, u.user_id]))}>
                  <Avatar uri={u.avatar} name={u.name} size={40} />
                  <Text numberOfLines={1} style={s.mono}>{on ? `#${top.indexOf(u.user_id) + 1} ` : ""}{u.username}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        <Button testID="page-save-button" title="Save my page" loading={busy} onPress={save} />
      </KeyboardAwareScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  label: { fontFamily: mono, fontWeight: "900", fontSize: 12, color: c.onSurface, letterSpacing: 1 },
  input: { minHeight: 48, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 15, color: c.onSurface, backgroundColor: c.surface },
  banner: { height: 120, borderWidth: 3, borderColor: c.onSurface, borderRadius: 18, overflow: "hidden", backgroundColor: c.surfaceTertiary },
  bannerEmpty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 6 },
  themes: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  themeTile: { width: "31%", borderWidth: 2, borderColor: c.border, padding: 4, gap: 4 },
  themeOn: { borderColor: c.onSurface, backgroundColor: c.accent1 },
  swatch: { height: 48 },
  themeName: { fontFamily: mono, fontSize: 11, fontWeight: "700", color: c.onSurface, textAlign: "center" },
  songNew: { flexDirection: "row", alignItems: "center", gap: spacing.sm, borderWidth: 2, borderColor: c.onSurface, padding: spacing.md, backgroundColor: c.accent4 },
  mono: { fontFamily: mono, fontSize: 11, color: c.onSurface, flexShrink: 1 },
  hint: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: -spacing.sm },
  friends: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  friend: { width: "31%", alignItems: "center", gap: 4, borderWidth: 2, borderColor: c.border, padding: spacing.sm },
  friendOn: { borderColor: c.onSurface, backgroundColor: c.accent5 },
}));
