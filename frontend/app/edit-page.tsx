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
  const [song, setSong] = useState<{ path?: string; uri?: string; title: string; artist: string; asset?: any; deezer_id?: string; url?: string; cover?: string | null } | null>(null);
  const [libOpen, setLibOpen] = useState(false);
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
    setSong(p.song ? { path: p.song.path, title: p.song.title, artist: p.song.artist ?? "", deezer_id: p.song.source === "deezer" ? p.song.ext_id : undefined, url: p.song.url, cover: p.song.cover } : null);
    setSt(p.page_style ?? {});
    setLoaded(true);
  }, [prof.data, loaded]);

  const pickSong = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: "audio/*", copyToCacheDirectory: true });
    if (r.canceled) return;
    const a = r.assets[0];
    if ((a.size ?? 0) > 20 * 1024 * 1024) return toast("Pick a song under 20MB");
    setSong({ asset: a, uri: a.uri, title: (a.name ?? "My theme song").replace(/\.[^.]+$/, ""), artist: "" });
  };

  const save = async () => {
    setBusy(true);
    try {
      let songBody: any = {};
      if (song?.deezer_id) {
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
            {song.deezer_id ? (song.url ? <ThemeSong key={song.deezer_id} song={{ url: song.url, title: song.title, artist: song.artist }} autoPlay={false} /> : (
              <View style={s.songNew}><Icon name="musical-notes" size={18} color={colors.onSurface} /><Text style={s.mono}>♫ {song.title} · {song.artist}</Text></View>
            )) : song.path && !song.asset ? <ThemeSong song={{ path: song.path, title: song.title, artist: song.artist }} autoPlay={false} /> : (
              <View style={s.songNew}><Icon name="musical-notes" size={18} color={colors.onSurface} /><Text style={s.mono}>NEW SONG READY — SAVE TO UPLOAD</Text></View>
            )}
            {!song.deezer_id && <>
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
        <Text style={s.hint}>Pick a song from the library (plays a 30-second preview) or upload music you own or have the rights to share. Visitors hear it when they open your page.</Text>
        <SongLibrary visible={libOpen} onClose={() => setLibOpen(false)} onPick={(x) => {
          setLibOpen(false);
          setSong({ deezer_id: x.ext_id, title: x.title, artist: x.artist, url: x.preview_url, cover: x.cover });
          toast(`“${x.title}” picked. Save to use it.`);
        }} />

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
