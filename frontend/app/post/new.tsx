import { useQueryClient } from "@tanstack/react-query";
import { useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, uploadImage } from "@/src/api";
import { AIImageButton, AIWriteButton } from "@/src/components/AI";
import { MicButton } from "@/src/components/MicButton";
import { MusicEditor, MusicSelection } from "@/src/components/MusicEditor";
import { MusicClipChip } from "@/src/components/MusicPlayback";
import { PermissionCard } from "@/src/components/PermissionCard";
import { SongLibrary } from "@/src/components/SongLibrary";
import { Button, Header, Icon, IconButton, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const SOURCES = [
  { id: "", label: "VlBΞ", icon: "sparkles-outline" },
  { id: "instagram", label: "Instagram", icon: "logo-instagram" },
  { id: "facebook", label: "Facebook", icon: "logo-facebook" },
] as const;

const TYPES = [
  { id: "media", label: "Photo / video", icon: "images-outline" },
  { id: "poll", label: "Poll", icon: "stats-chart-outline" },
  { id: "this_or_that", label: "This or That", icon: "git-compare-outline" },
  { id: "hot_take", label: "Hot Take", icon: "flame-outline" },
  { id: "quiz", label: "Quiz", icon: "school-outline" },
  { id: "countdown", label: "Countdown", icon: "timer-outline" },
  { id: "versus", label: "Vibe Versus", icon: "flash-outline" },
  { id: "caption_this", label: "Caption This", icon: "chatbox-ellipses-outline" },
  { id: "wrong_answers", label: "Wrong Answers Only", icon: "happy-outline" },
  { id: "guess_song", label: "Guess the Song", icon: "musical-notes-outline" },
] as const;
const NO_OPTS = ["hot_take", "countdown", "versus", "caption_this", "wrong_answers", "guess_song"];
type PType = (typeof TYPES)[number]["id"];

export default function NewPost() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ source?: string }>();
  const [asset, setAsset] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [caption, setCaption] = useState("");
  const [source, setSource] = useState<string>(params.source === "instagram" || params.source === "facebook" ? params.source : "");
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cam, reqCam] = useCameraPermissions();
  const [askCam, setAskCam] = useState(false);
  const isVideo = asset?.type === "video";
  const [aiPath, setAiPath] = useState<string | null>(null);
  const [ptype, setPtype] = useState<PType>("media");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState<string[]>(["", ""]);
  const [answer, setAnswer] = useState<number | null>(null);
  const [days, setDays] = useState("0");
  const [hours, setHours] = useState("1");
  const inter = ptype !== "media";
  const [opponent, setOpponent] = useState("");
  const [secret, setSecret] = useState("");
  const [music, setMusic] = useState<MusicSelection | null>(null);
  const [libOpen, setLibOpen] = useState(false);
  const [musicEdit, setMusicEdit] = useState(false);
  const optCount = ptype === "this_or_that" ? 2 : NO_OPTS.includes(ptype) ? 0 : options.length;
  const interReady = !inter || (!!question.trim() && (optCount === 0 || options.slice(0, optCount).every((o) => o.trim())) && (ptype !== "quiz" || answer != null)
    && (ptype !== "countdown" || (Number(days) || 0) * 24 + (Number(hours) || 0) > 0)
    && (ptype !== "versus" || !!opponent.trim()) && (ptype !== "guess_song" || secret.trim().length >= 2));

  const snap = async () => {
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    if (!r.canceled) setAsset(r.assets[0]);
  };

  const choose = async () => {
    const r = await pickImage([1, 1], ["images", "videos"]);
    setBlocked(!!r.blocked);
    if (r.asset) { setAsset(r.asset); setAiPath(null); }
  };

  const share = async () => {
    if (!inter && !asset && !aiPath) return toast("Pick a photo or video first");
    if (!interReady) return toast("Fill in the question and options");
    setBusy(true);
    try {
      const path = !asset && !aiPath ? "" : aiPath && !asset ? aiPath : await uploadImage({ uri: asset!.uri, fileName: asset!.fileName ?? (isVideo ? "video.mp4" : "photo.jpg"), mimeType: asset!.mimeType ?? (isVideo ? "video/mp4" : "image/jpeg") });
      const interactive = inter ? {
        kind: ptype, question, options: options.slice(0, optCount), answer, opponent: ptype === "versus" ? opponent : null, secret: ptype === "guess_song" ? secret : null,
        ends_at: ptype === "countdown" ? new Date(Date.now() + ((Number(days) || 0) * 24 + (Number(hours) || 0)) * 3600000).toISOString() : null,
      } : null;
      await api("/posts", { method: "POST", body: { image: path, caption, media_type: isVideo ? "video" : "image", source: source || null, interactive, music } });
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
      qc.invalidateQueries({ queryKey: ["user"] });
      toast("Posted!");
      if (router.canGoBack()) router.back();
      else router.replace("/");
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  return (
    <View style={s.root}>
      <Header title="New post" left={<IconButton testID="close-button" name="close" onPress={() => router.back()} />} />
      <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {TYPES.map((t) => (
            <Pressable key={t.id} testID={`post-type-${t.id}`} onPress={() => { setPtype(t.id); setAnswer(null); if (t.id === "this_or_that") setOptions((o) => [o[0] ?? "", o[1] ?? ""]); }}
              style={[s.chip, ptype === t.id && s.chipOn]}>
              <Icon name={t.icon} size={16} color={ptype === t.id ? colors.onBrandPrimary : colors.onSurface} />
              <Text style={[s.chipText, ptype === t.id && { color: colors.onBrandPrimary }]}>{t.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
        {inter && (
          <View testID="interactive-builder" style={{ gap: spacing.sm }}>
            <TextInput testID="interactive-question" style={s.input} value={question} onChangeText={setQuestion} maxLength={200} placeholderTextColor={colors.muted}
              placeholder={ptype === "hot_take" ? "Your hot take…" : ptype === "countdown" ? "What are you counting down to?" : ptype === "versus" ? "What's the battle? (e.g. Best freestyle)" : ptype === "caption_this" ? "Caption this photo!" : ptype === "wrong_answers" ? "Ask something — wrong answers only" : ptype === "guess_song" ? "Hum it, lyric it or describe it…" : "Ask a question…"} />
            {ptype === "versus" && (
              <>
                <TextInput testID="versus-opponent" style={s.input} value={opponent} onChangeText={setOpponent} autoCapitalize="none" placeholderTextColor={colors.muted} placeholder="@username of the creator you challenge" />
                <Text style={s.label}>They must accept before voting opens. Voting then runs for 24 hours and the community picks the winner.</Text>
              </>
            )}
            {ptype === "guess_song" && (
              <>
                <TextInput testID="guess-song-secret" style={s.input} value={secret} onChangeText={setSecret} placeholderTextColor={colors.muted} placeholder="The song's name (kept secret)" />
                <Text style={s.label}>Add a photo or video clue. People who guess right unlock the answer.</Text>
              </>
            )}
            {optCount > 0 && options.slice(0, optCount).map((o, i) => (
              <View key={i} style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
                {ptype === "quiz" && (
                  <Pressable testID={`quiz-answer-${i}`} accessibilityLabel={`Mark option ${i + 1} as the right answer`} onPress={() => setAnswer(i)} hitSlop={6}
                    style={[s.radio, answer === i && { backgroundColor: colors.success, borderColor: colors.success }]} />
                )}
                <TextInput testID={`interactive-option-${i}`} style={[s.input, { flex: 1 }]} value={o} maxLength={80} placeholderTextColor={colors.muted}
                  placeholder={ptype === "this_or_that" ? (i ? "That…" : "This…") : `Option ${i + 1}`} onChangeText={(v) => setOptions((x) => x.map((y, j) => (j === i ? v : y)))} />
              </View>
            ))}
            {(ptype === "poll" || ptype === "quiz") && options.length < 4 && (
              <Button testID="interactive-add-option" title="Add option" variant="secondary" icon="add" onPress={() => setOptions((o) => [...o, ""])} />
            )}
            {ptype === "quiz" && <Text style={s.label}>Tap the circle next to the right answer — it&apos;s revealed after people answer.</Text>}
            {ptype === "hot_take" && <Text style={s.label}>People vote Agree or Disagree.</Text>}
            {ptype === "countdown" && (
              <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
                <TextInput testID="countdown-days" style={[s.input, { flex: 1 }]} value={days} onChangeText={(v) => setDays(v.replace(/[^0-9]/g, "").slice(0, 3))} keyboardType="number-pad" />
                <Text style={s.label}>days</Text>
                <TextInput testID="countdown-hours" style={[s.input, { flex: 1 }]} value={hours} onChangeText={(v) => setHours(v.replace(/[^0-9]/g, "").slice(0, 2))} keyboardType="number-pad" />
                <Text style={s.label}>hours</Text>
              </View>
            )}
            <Text style={s.label}>Adding a photo is optional.</Text>
          </View>
        )}
        <Pressable testID="pick-image-button" style={s.picker} onPress={choose}>
          {asset && !isVideo ? <Image source={{ uri: asset.uri }} style={s.preview} contentFit="cover" /> : aiPath && !asset ? <Image testID="ai-art-preview" source={imgSrc(aiPath)} style={s.preview} contentFit="cover" /> : asset ? (
            <View testID="video-selected" style={s.placeholder}>
              <Icon name="videocam" size={40} color={colors.onSurface} />
              <Text style={s.phText}>Video ready{asset.duration ? ` · ${Math.round(asset.duration / 1000)}s` : ""}</Text>
              <Text style={s.phSub}>Tap to choose something else</Text>
            </View>
          ) : (
            <View style={s.placeholder}>
              <Icon name="images-outline" size={40} color={colors.muted} />
              <Text style={s.phText}>Tap to choose a photo, video or reel</Text>
              <Text style={s.phSub}>We'll only access what you pick.</Text>
            </View>
          )}
        </Pressable>
        {blocked && (
          <View style={s.blocked}>
            <Text style={s.blockedText}>Photo access is off. Enable it in Settings to share photos and videos.</Text>
            <Button testID="open-settings-button" title="Open Settings" variant="secondary" onPress={() => Linking.openSettings()} />
          </View>
        )}
        <AIImageButton purpose="post" label="Make post art with AI" onImage={(p) => { setAiPath(p); setAsset(null); }} />
        <Button testID="take-photo-button" title="Take a photo" variant="secondary" icon="camera-outline" onPress={() => (cam?.granted ? snap() : setAskCam(true))} />
        {askCam && (
          <PermissionCard testID="camera-permission-card" icon="camera-outline" title="Use your camera" perm={cam}
            reason="VlBΞ uses your camera to snap photos you share with buddies."
            request={async () => { const r = await reqCam(); if (r.granted) { setAskCam(false); snap(); } return r; }} />
        )}
        <View style={{ gap: spacing.sm }}>
          <Text style={s.label}>Originally posted on</Text>
          <View style={s.chips}>
            {SOURCES.map((o) => (
              <Pressable key={o.id || "tapin"} testID={`source-${o.id || "tapin"}`} onPress={() => setSource(o.id)} style={[s.chip, source === o.id && s.chipOn]}>
                <Icon name={o.icon} size={16} color={source === o.id ? colors.onBrandPrimary : colors.onSurface} />
                <Text style={[s.chipText, source === o.id && { color: colors.onBrandPrimary }]}>{o.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={s.aiRow}>
          <AIWriteButton kind="caption" current={caption} onText={setCaption} />
          <MicButton testID="caption-mic" size={36} onText={(t) => setCaption((c) => (c ? `${c} ${t}` : t))} />
        </View>
        <View style={{ gap: spacing.sm }}>
          <Text style={s.label}>MUSIC (OPTIONAL)</Text>
          {music ? (
            <>
              <MusicClipChip selection={music} testID="post-new-music-chip" onEdit={() => setMusicEdit(true)} />
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                <Button testID="post-music-change" title="Change track" variant="secondary" icon="search" style={{ flex: 1 }} onPress={() => setLibOpen(true)} />
                <Button testID="post-music-remove" title="Remove" variant="secondary" icon="trash-outline" onPress={() => setMusic(null)} />
              </View>
            </>
          ) : (
            <Button testID="post-music-add" title="Add music to this post" variant="secondary" icon="musical-notes-outline" onPress={() => setLibOpen(true)} />
          )}
          <Text style={s.label}>Pick any licensed part of a song, set volumes, fades, loop and beat sync. Your clip is saved as a draft while you edit.</Text>
        </View>
        <SongLibrary visible={libOpen} context="post" initial={music} onClose={() => setLibOpen(false)} onPick={(sel) => { setLibOpen(false); setMusic(sel); toast(`“${sel.title}” added to your post`); }} />
        <MusicEditor visible={musicEdit} track={music} context="post" initial={music} onClose={() => setMusicEdit(false)} onConfirm={(sel) => { setMusicEdit(false); setMusic(sel); }} />
        <TextInput testID="post-caption-input" style={s.caption} placeholder="Write a caption…" placeholderTextColor={colors.muted} value={caption} onChangeText={setCaption} multiline maxLength={2200} />
        <Button testID="share-post-button" title="Share" icon="paper-plane" loading={busy} disabled={inter ? !interReady : !asset && !aiPath} onPress={share} />
      </KeyboardAwareScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  picker: { borderRadius: radius.lg, overflow: "hidden", backgroundColor: c.surfaceTertiary },
  preview: { width: "100%", aspectRatio: 1 },
  placeholder: { aspectRatio: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm, borderWidth: 1.5, borderStyle: "dashed", borderColor: c.borderStrong, borderRadius: radius.lg },
  phText: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  phSub: { fontFamily: font, fontSize: 13, color: c.muted },
  blocked: { gap: spacing.sm, padding: spacing.lg, borderRadius: radius.md, backgroundColor: c.brandTertiary },
  blockedText: { fontFamily: font, fontSize: 14, color: c.onBrandTertiary },
  label: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.muted },
  chips: { flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" },
  aiRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: -spacing.sm },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, height: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  input: { minHeight: 48, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 15, color: c.onSurface },
  radio: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: c.borderStrong },
  caption: { minHeight: 90, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, padding: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface, textAlignVertical: "top" },
}));
