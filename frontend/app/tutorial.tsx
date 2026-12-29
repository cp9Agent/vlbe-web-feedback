import { BrandName } from "@/src/components/BrandName";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Text, View } from "react-native";
import Animated, { FadeInRight } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Pop } from "@/src/components/Pop";
import { Button, Icon } from "@/src/components/ui";
import { contrastInk, font, graffiti, makeStyles, spacing, useTheme } from "@/src/theme";

const STEPS = [
  { icon: "home", key: "accent1", title: "Your home", body: "Scroll posts, LOOPZ and saved lives from people you follow. The LOOPZ for you strip opens the full-screen loop feed; hold a live card for a 10-second preview." },
  { icon: "film", key: "accent2", title: "VlBΞ LOOPZ", body: "Open Create, then LOOPZ to Watch LOOPZ for the full-screen For You, Following, Friends, Trending and category feeds, or to create a LOOPZ, open the sound library and take the LOOPZ Academy course. Create Quick Loops, use LOOPZ Studio for nondestructive edits, remix or continue other creators, add licensed sounds, publish with permissions and earn gifts." },
  { icon: "diamond-outline", key: "accent3", title: "Creative Studio camera", body: "Open Create, then Creative Studio for one camera built for Posts, Glimpses and Loopz. Swipe the bottom pills or tap to switch format. The glass button on the right expands the vertical toolbar: flip camera, flash or light, lighting presets, zoom, focus marker and exposure, countdown timer, slow or fast motion, hands-free, mirror, capture mode and HD or 4K quality. Tap the shutter for a photo. In video mode, hold the shutter and release to stop, or turn on Hands-free to tap start and tap stop. Browse live filters in the carousel, record several clips in one session, or import multiple photos and videos from your device." },
  { icon: "cut-outline", key: "accent4", title: "Edit in the studio", body: "After you record or import, the editor loops your preview with play, pause, scrub and mute controls. Expand the right toolbar for Text with animated type, Stickers, GIFs and emojis, Music, Voiceover, SFX, Mixer, Captions, Draw, Filters and Glow, Effects, Trim and speed, Layout, VlBΞ tools and Publish. Drag text, stickers and GIFs right on the video; pinch to resize and twist to rotate. Draw with your finger. Trim, split, reorder, crop, add transitions, slow or fast motion, undo and redo. Open the multitrack timeline to see video, overlay and audio layers. Save a draft or download the original active clip. Publishing uses destination-specific output: Posts use the original first clip with caption, hashtags and music; Glimpses use the first clip with filters, effects, overlays, captions, playback speed and music; LOOPZ uses the first clip with filters, effects, overlays, captions, playback speed and music, plus cover and destination fields. Extra clips, trims, bounce, voiceover playback, Teleport, noise reduction and layouts are saved but not applied in current playback." },
  { icon: "musical-notes-outline", key: "accent5", title: "Music, audio & captions", body: "The Music tool opens the VlBΞ libraries with full-length songs and the interactive waveform to pick any permitted 30-second segment. Set volumes for music, original sound, voiceover (saved for later) and preview SFX. Add fades, the saved noise-reduction flag and Pulse beat sync (aligns the music clip to the beat grid). Record a voiceover to create auto captions; the recording is saved with LOOPZ metadata and feed playback is not available yet. Preview built-in SFX (preview-only, not saved), type timed caption lines, and add mentions and hashtags." },
  { icon: "sparkles-outline", key: "accent1", title: "VlBΞ studio tools", body: "VlBΞ tools add VibeShift looks, VibeCut trim-based edge and centered 15s cuts, VibeLayers, VibeMotion animated layer presets (no tracking), VibeSound mixing, VibePresets, VibeCollab shared drafts, Remix with creator permission, Sync side-by-side layout tag, DualView clip-by-clip layout tag and Live to Loopz clip import from a saved live. Split and picture-in-picture composition are not available in current playback." },
  { icon: "cloud-upload-outline", key: "accent2", title: "Publish everywhere", body: "Open Publish straight from the preview. Pick Posts, Glimpses and LOOPZ; one upload feeds every selected destination, and each destination uses only the fields labelled for it. Posts are always Public and use the original first clip, caption, hashtags and music. Glimpses support Public or Close friends and use the first clip with filters, effects, overlays, captions, playback speed, hashtags and music. LOOPZ supports Public, Followers, Close friends or Private and adds cover, mentions, location and partnership, AI or sensitive-content disclosures; its current playback shows the first clip. Retry skips destinations that already succeeded and reuses uploaded clips. Drafts recover after reload and keep media, caption, voiceover and cover (web drafts keep media in this browser)." },
  { icon: "radio", key: "accent3", title: "Going live & ScreenCast", body: "Tap Go Live, pick a title and category, then allow your camera and mic. In a live's More menu choose ScreenCast to share your device screen after explicit consent, pick a layout and approve guest requests. Everyone sees the ScreenCast indicator, and viewers can expand the shared screen locally." },
  { icon: "gift", key: "accent4", title: "Gifts & earnings", body: "Viewers send 3D gifts with coins. Every coin becomes a diamond for you. Cash out from your Wallet — VlBΞ keeps 10% when you cash out." },
  { icon: "chatbubbles", key: "accent5", title: "Chat & calls", body: "Message anyone (they accept your first message). Call people you follow — they allow your first call. Block anyone from Settings." },
  { icon: "color-palette", key: "accent2", title: "Make your page yours", body: "Pick a theme, banner, theme song and your Top 8. After a live ends you can post it to your page's Lives tab." },
  { icon: "shield-checkmark", key: "accent1", title: "Stay safe", body: "Lives are checked for safety. Nudity, hate, threats, and selling sex lead to warnings or bans. Kids on camera pause the live — you can resume right away." },
] as const;

export default function Tutorial() {
  const s = useStyles();
  const { colors, scheme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { refresh } = useAuth();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const [i, setI] = useState(0);
  const step = STEPS[i];
  const accent = colors[step.key];
  const darkCard = scheme === "dark";
  const cardInk = darkCard ? colors.onSurface : contrastInk(accent);

  const finish = async (state: "done" | "skipped") => {
    await api("/me", { method: "PATCH", body: { tutorial: state } }).catch(() => {});
    await refresh();
    if (next === "stream") router.replace("/stream/new" as any);
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  return (
    <View testID="tutorial-screen" style={[s.root, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}>
      <View style={s.topRow}>
        <BrandName style={s.brand} />
        <Text testID="tutorial-skip" onPress={() => finish("skipped")} style={s.skip}>Skip for now</Text>
      </View>
      <View style={s.dots}>
        {STEPS.map((_, k) => <View key={k} style={[s.dot, k <= i && { backgroundColor: colors.onSurface, width: 22 }]} />)}
      </View>
      <Animated.View key={i} entering={FadeInRight.duration(250)} style={{ flex: 1, justifyContent: "center" }}>
        <Pop radius={28} depth={7} style={[s.card, { backgroundColor: darkCard ? colors.surfaceSecondary : accent, borderColor: accent, borderWidth: darkCard ? 1 : 0 }]}>
          <View style={s.iconWrap}><Icon name={step.icon} size={44} color={colors.onSurface} /></View>
          <Text testID="tutorial-step-title" style={[s.title, { color: cardInk }]}>{step.title}</Text>
          <Text style={[s.body, { color: cardInk }]}>{step.body}</Text>
          <Text style={[s.count, { color: cardInk }]}>{i + 1} / {STEPS.length}</Text>
        </Pop>
      </Animated.View>
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        {i > 0 && <Button testID="tutorial-back" title="Back" variant="secondary" style={{ flex: 1 }} onPress={() => setI(i - 1)} />}
        {i < STEPS.length - 1
          ? <Button testID="tutorial-next" title="Next" icon="arrow-forward" style={{ flex: 2 }} onPress={() => setI(i + 1)} />
          : <Button testID="tutorial-finish" title={next === "stream" ? "Finish & go live" : "Finish tour"} icon="checkmark-circle" style={{ flex: 2 }} onPress={() => finish("done")} />}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, paddingHorizontal: spacing.lg, gap: spacing.lg },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  brand: { fontFamily: graffiti, fontSize: 32, color: c.logo, textShadowColor: c.onSurface, textShadowOffset: { width: 3, height: 3 }, textShadowRadius: 1 },
  skip: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface, paddingHorizontal: spacing.md, paddingVertical: 13 },
  dots: { flexDirection: "row", gap: 6 },
  dot: { height: 8, width: 8, borderRadius: 4, backgroundColor: c.borderStrong },
  card: { padding: spacing.xl, gap: spacing.md, minHeight: 360, justifyContent: "center" },
  iconWrap: { width: 84, height: 84, borderRadius: 24, borderWidth: 3, borderColor: c.onSurface, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font, fontWeight: "900", fontSize: 28, color: c.onSurface },
  body: { fontFamily: font, fontSize: 16, lineHeight: 23, fontWeight: "600", color: c.onSurface },
  count: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
}));
