import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect } from "react";
import { ImageBackground, Pressable, Text, View } from "react-native";

import { imgSrc, PageStyle, User } from "@/src/api";
import { MusicSelection } from "@/src/components/MusicEditor";
import { useSelectionPlayer } from "@/src/components/MusicPlayback";
import { Avatar, Icon } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

// Profile page themes are user-chosen artwork: identical in light and dark modes.
export const PROFILE_THEMES: Record<string, { name: string; colors: [string, string, string]; ink: string; box: string }> = {
  midnight: { name: "Midnight", colors: ["#0B0B1A", "#1E1B4B", "#0B0B1A"], ink: "#FFFFFF", box: "#C6FF00" },
  bubblegum: { name: "Bubblegum", colors: ["#FF8AD8", "#FFC2E8", "#FF5FB8"], ink: "#1A0010", box: "#FFFFFF" },
  toxic: { name: "Toxic", colors: ["#0A1A00", "#2F5D00", "#C6FF00"], ink: "#FFFFFF", box: "#FF2E93" },
  sunset: { name: "Sunset", colors: ["#FF6A00", "#FF2E93", "#7A00FF"], ink: "#FFFFFF", box: "#FFE600" },
  ocean: { name: "Ocean", colors: ["#002B5C", "#0077B6", "#00E5FF"], ink: "#FFFFFF", box: "#FFE600" },
  glitter: { name: "Glitter", colors: ["#2B0033", "#8E2DE2", "#FFD6F5"], ink: "#FFFFFF", box: "#00E5FF" },
};

export type MySpaceProfile = User & {
  headline?: string; mood?: string; about_me?: string; want_to_meet?: string; profile_theme?: string; profile_views?: number;
  song?: (Partial<MusicSelection> & { path?: string; url?: string; source?: string; ext_id?: string; cover?: string | null; title: string; artist?: string }) | null; top_friends?: User[]; is_me?: boolean; page_style?: PageStyle;
};

// Black or white, whichever reads better on a user-picked color.
export function contrastInk(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#000000" : "#FFFFFF";
}

// Ink (text color) on the user's page background.
export const pageInk = (theme?: string, ps?: PageStyle) => ps?.text_color || (PROFILE_THEMES[theme ?? "midnight"] ?? PROFILE_THEMES.midnight).ink;

export function ThemeBackdrop({ theme, ps, children }: { theme?: string; ps?: PageStyle; children: React.ReactNode }) {
  const t = PROFILE_THEMES[theme ?? "midnight"] ?? PROFILE_THEMES.midnight;
  if (ps?.bg_type === "solid" && ps.bg_color) return <View testID="profile-bg-solid" style={{ backgroundColor: ps.bg_color }}>{children}</View>;
  if (ps?.bg_type === "gradient" && ps.bg_color)
    return <LinearGradient testID="profile-bg-gradient" colors={[ps.bg_color, ps.bg_color2 || ps.bg_color]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>{children}</LinearGradient>;
  if (ps?.bg_type === "photo" && ps.bg_image)
    return <ImageBackground testID="profile-bg-photo" source={imgSrc(ps.bg_image)} resizeMode="cover">{children}</ImageBackground>;
  return (
    <LinearGradient testID={`profile-theme-${theme ?? "midnight"}`} colors={t.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>
      {children}
    </LinearGradient>
  );
}

// MySpace-style theme song: tries to start playing when the profile opens (browsers may need a tap).
export function ThemeSong({ song, autoPlay = true }: { song: NonNullable<MySpaceProfile["song"]>; autoPlay?: boolean }) {
  const s = useStyles();
  const { colors } = useTheme();
  // Same selection player as posts and Glimpses: plays only the chosen range, with fades, loop and volume.
  const { player, status: st, playing, toggle, start, end } = useSelectionPlayer(song, { autoPlay });
  // stop the song when leaving this profile (screen blurs but stays mounted in the stack)
  useFocusEffect(useCallback(() => () => { try { player.pause(); } catch {} }, [player]));
  useEffect(() => () => { try { player.pause(); } catch {} }, [player]);
  const clipped = song.start_sec != null || song.end_sec != null;
  const rangeLen = Number.isFinite(end) ? Math.max(0.05, end - start) : 0;
  const len = clipped ? rangeLen : Number(st.duration || 0);
  const pct = len > 0 ? Math.max(0, Math.min(1, (st.currentTime - (clipped ? start : 0)) / len)) : 0;
  return (
    <View testID="profile-song-player" style={s.player}>
      <Pressable testID="profile-song-toggle" style={s.playBtn} onPress={toggle}>
        <Icon name={playing ? "pause" : "play"} size={22} color={colors.onAccent} />
      </Pressable>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={s.songTitle}>♫ {song.title}</Text>
        {!!song.artist && <Text numberOfLines={1} style={s.songArtist}>{song.artist}{clipped ? ` · clip ${Math.round(len)}s${song.loop ? " · loop" : ""}` : ""}</Text>}
        <View style={s.track}><View style={[s.fill, { width: `${pct * 100}%` }]} /></View>
      </View>
    </View>
  );
}

function Box({ title, color, children, testID, ps }: { title: string; color: string; children: React.ReactNode; testID?: string; ps?: PageStyle }) {
  const s = useStyles();
  const bc = ps?.border_color ? { borderColor: ps.border_color } : null;
  return (
    <View testID={testID} style={s.boxWrap}>
      <View style={[s.box, bc, ps?.card_color ? { backgroundColor: ps.card_color } : null]}>
        <View style={[s.boxHead, { backgroundColor: ps?.button_color || color }, bc]}><Text style={s.boxTitle}>{title}</Text></View>
        <View style={{ padding: spacing.md, gap: spacing.sm }}>{children}</View>
      </View>
    </View>
  );
}

export const SECTION_LABELS: Record<string, string> = { song: "Theme song", status: "Status & mood", about: "About me", meet: "Who I'd like to meet", top8: "Top 8 friends", badges: "Streamer badges" };
export const DEFAULT_SECTIONS = ["song", "status", "about", "meet", "top8", "badges"];

export function MySpaceSections({ p, badges }: { p: MySpaceProfile; badges?: React.ReactNode }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const ps = p.page_style;
  const first = p.name.split(" ")[0];
  const friends = p.top_friends ?? [];
  const tx = ps?.card_color ? { color: ps.text_color || contrastInk(ps.card_color) } : null;
  const order = ps?.sections_order?.length ? ps.sections_order : DEFAULT_SECTIONS;
  const hidden = new Set(ps?.hidden_sections ?? []);
  const parts: Record<string, React.ReactNode> = {
    song: !!(p.song?.path || p.song?.url) && <ThemeSong song={p.song!} autoPlay={!p.is_me} />,
    status: (!!p.headline || !!p.mood) && (
      <Box ps={ps} testID="profile-headline-box" title={`${first.toUpperCase()}'S STATUS`} color={colors.accent4}>
        {!!p.headline && <Text style={[s.headline, tx]}>"{p.headline}"</Text>}
        {!!p.mood && <Text style={[s.mono, tx]}>MOOD: {p.mood}</Text>}
        <Text style={[s.mono, tx]}>PROFILE VIEWS: {(p.profile_views ?? 0).toLocaleString("en-US")}</Text>
      </Box>
    ),
    about: !!p.about_me && <Box ps={ps} testID="profile-about-box" title={`ABOUT ${first.toUpperCase()}`} color={colors.accent3}><Text style={[s.body, tx]}>{p.about_me}</Text></Box>,
    meet: !!p.want_to_meet && <Box ps={ps} testID="profile-meet-box" title="WHO I'D LIKE TO MEET" color={colors.accent5}><Text style={[s.body, tx]}>{p.want_to_meet}</Text></Box>,
    top8: friends.length > 0 && (
      <Box ps={ps} testID="profile-top-friends" title={`${first.toUpperCase()}'S TOP ${friends.length}`} color={colors.accent1}>
        <View style={s.grid}>
          {friends.map((f) => (
            <Pressable key={f.user_id} testID={`top-friend-${f.user_id}`} style={s.friend} onPress={() => router.push(`/user/${f.user_id}` as any)}>
              <Avatar uri={f.avatar} name={f.name} size={56} online={f.online} status={f.status} />
              <Text numberOfLines={1} style={[s.friendName, tx]}>{f.name.split(" ")[0]}</Text>
            </Pressable>
          ))}
        </View>
      </Box>
    ),
    badges,
  };
  return (
    <View testID="profile-sections" style={{ gap: spacing.lg, marginTop: spacing.md }}>
      {order.filter((k) => !hidden.has(k) && parts[k]).map((k) => <View key={k} testID={`profile-section-${k}`}>{parts[k]}</View>)}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  player: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface, padding: spacing.sm },
  playBtn: { width: 48, height: 48, alignItems: "center", justifyContent: "center", backgroundColor: c.accent1, borderWidth: 2, borderColor: c.onSurface },
  songTitle: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  songArtist: { fontFamily: mono, fontSize: 11, color: c.muted },
  track: { height: 4, backgroundColor: c.border, marginTop: 6 },
  fill: { height: 4, backgroundColor: c.accent3 },
  boxWrap: {},
  box: { borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  boxHead: { paddingHorizontal: spacing.md, paddingVertical: 6, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  boxTitle: { fontFamily: mono, fontWeight: "900", fontSize: 12, color: c.onAccent, letterSpacing: 1 },
  headline: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  mono: { fontFamily: mono, fontSize: 12, color: c.onSurfaceSecondary },
  body: { fontFamily: font, fontSize: 14, lineHeight: 21, color: c.onSurface },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: spacing.md },
  friend: { width: "23%", alignItems: "center", gap: 4 },
  friendName: { fontFamily: mono, fontSize: 11, color: c.onSurface },
}));
