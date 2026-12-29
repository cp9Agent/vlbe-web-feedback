import { useQueryClient, useQuery } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { ConnectionTest } from "@/src/components/ConnectionTest";
import { VideoQualityPicker } from "@/src/components/VideoQualityPicker";
import { AudioCheck } from "@/src/components/AudioCheck";
import { ScheduleLive } from "@/src/components/ScheduleLive";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, Stream, StreamerInfo, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { AIImageButton, AIWriteButton } from "@/src/components/AI";
import { FilterOverlay, FilterPicker } from "@/src/components/filters";
import { PermissionCard } from "@/src/components/PermissionCard";
import { VibeTitleModal } from "@/src/components/live/VibeTitleModal";
import { Button, Header, Icon, IconButton, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const CATS = ["Just Chatting", "Gaming", "Music", "IRL", "Art", "Sports", "Cooking"];

export default function GoLive() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [titleOpen, setTitleOpen] = useState(false);
  const [cat, setCat] = useState(CATS[0]);
  const [asset, setAsset] = useState<any>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cam, reqCam] = useCameraPermissions();
  const [mic, reqMic] = useMicrophonePermissions();
  const [facing, setFacing] = useState<"front" | "back">("front");
  const [goalTitle, setGoalTitle] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [startFilter, setStartFilter] = useState("none");
  const [aiCover, setAiCover] = useState<string | null>(null);
  const [manualCat, setManualCat] = useState(false);
  const [autoCat, setAutoCat] = useState(false);
  const picked = useRef("");
  // Jev picks the category from the title unless the streamer chose one themselves
  const autoPick = async (t: string) => {
    if (manualCat || !t.trim() || picked.current === t.trim()) return;
    picked.current = t.trim();
    try {
      const r = await api<{ category: string }>("/ai/category", { method: "POST", body: { title: t } });
      if (CATS.includes(r.category)) { setCat(r.category); setAutoCat(true); }
    } catch {}
  };
  const me = useQuery({ queryKey: ["streamer-me"], queryFn: () => api<StreamerInfo>("/streamer/me") });
  const { user } = useAuth();
  // first-time streamers take the quick tour first (they can skip it)
  useEffect(() => {
    if (user?.is_minor) { toast("Going live is for members 18 and over"); router.replace("/"); return; }
    if (user && !(user as any).tutorial) router.replace("/tutorial?next=stream" as any);
  }, [user, router]);

  const choose = async () => {
    const r = await pickImage([4, 5]);
    setBlocked(!!r.blocked);
    if (r.asset) setAsset(r.asset);
  };

  const start = async (rawTitle: string = title, category: string = cat) => {
    const clean = rawTitle.trim().replace(/\s+/g, " ").slice(0, 100);
    if (!clean) return toast("Give your stream a title");
    setBusy(true);
    try {
      const cover = asset ? await uploadImage(asset) : aiCover;
      const goal = goalTarget && goalTitle.trim() ? { goal_title: goalTitle.trim(), goal_target: parseInt(goalTarget, 10) } : {};
      const st = await api<Stream>("/streams", { method: "POST", body: { title: clean, category, cover, filter: startFilter, ...goal } });
      if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
      qc.invalidateQueries({ queryKey: ["streams"] });
      router.replace(`/stream/${st.stream_id}` as any);
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  return (
    <View style={s.root}>
      <Header title="Go Live" left={<IconButton testID="close-button" name="close" onPress={() => router.back()} />} />
      <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <View style={s.aiRow}>
          <Text style={s.label}>Name Your Vibe</Text>
          <AIWriteButton kind="title" current={title} onText={(t) => { setTitle(t.slice(0, 100)); autoPick(t); }} />
        </View>
        <TextInput testID="stream-title-input" style={s.input} placeholder="Give viewers a reason to join your live" placeholderTextColor={colors.muted} value={title} onChangeText={(t) => setTitle(t.slice(0, 100))}
          onBlur={() => autoPick(title)} maxLength={100} />
        <Text testID="stream-title-hint" style={s.subLabel}>Optional here: you'll confirm your title in the Name Your Vibe pop-up before going live. {title.length}/100</Text>
        <View style={s.aiRow}>
          <Text style={s.label}>Category</Text>
          {autoCat && <Text testID="category-auto-label" style={s.autoText}>✨ AUTO-PICKED</Text>}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ height: 56, marginHorizontal: -spacing.lg }} contentContainerStyle={s.chips}>
          {CATS.map((c) => (
            <Pressable key={c} testID={`category-chip-${c}`} onPress={() => { setCat(c); setManualCat(true); setAutoCat(false); }} style={[s.chip, cat === c && s.chipOn]}>
              <Text style={[s.chipText, cat === c && s.chipTextOn]}>{c}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <Text style={s.label}>Camera & mic</Text>
        {cam?.granted ? (
          <View testID="camera-preview" style={s.preview}>
            <CameraView style={{ flex: 1 }} facing={facing} />
            <FilterOverlay id={startFilter} />
            <Pressable testID="flip-camera-button" style={s.flip} onPress={() => setFacing(facing === "front" ? "back" : "front")}>
              <Icon name="camera-reverse-outline" size={22} color={colors.onSurface} />
            </Pressable>
          </View>
        ) : (
          <PermissionCard testID="camera-permission-card" icon="videocam-outline" title="Show your camera" perm={cam} request={reqCam}
            reason="VlBΞ uses your camera so viewers can see you while you're live." />
        )}
        {cam?.granted && (mic?.granted ? (
          <View testID="mic-ready" style={s.ready}><Icon name="mic" size={18} color={colors.success} /><Text style={s.readyText}>Camera and microphone ready</Text></View>
        ) : (
          <PermissionCard testID="mic-permission-card" icon="mic-outline" title="Let viewers hear you" perm={mic} request={reqMic}
            reason="VlBΞ uses your microphone so your voice comes through on stream." />
        ))}
        <ConnectionTest />
        <VideoQualityPicker />
        <AudioCheck />
        <Text style={s.label}>Filters · streamer level {me.data?.streamer_level ?? 1}</Text>
        <View style={s.filterBox}>
          <FilterPicker value={startFilter} level={me.data?.streamer_level ?? 1}
            onChange={(fid, locked, need) => (locked ? toast(`Reach streamer level ${need} to unlock`) : setStartFilter(fid))} />
        </View>
        <Text style={s.label}>Stream goal (optional)</Text>
        <TextInput testID="goal-title-input" style={s.input} placeholder="e.g. New mic fund" placeholderTextColor={colors.muted} value={goalTitle} onChangeText={setGoalTitle} maxLength={40} />
        <TextInput testID="goal-target-input" style={s.input} placeholder="Coin target, e.g. 5000" placeholderTextColor={colors.muted} value={goalTarget} onChangeText={(v) => setGoalTarget(v.replace(/[^0-9]/g, ""))} keyboardType="number-pad" />
        <View style={s.aiRow}>
          <Text style={s.label}>Cover image (optional)</Text>
          <AIImageButton purpose="cover" label="AI cover" onImage={(p) => { setAiCover(p); setAsset(null); }} />
        </View>
        <Pressable testID="stream-cover-picker" onPress={choose} style={s.cover}>
          {asset ? <Image source={{ uri: asset.uri }} style={{ width: "100%", height: "100%" }} contentFit="cover" />
            : aiCover ? <Image testID="stream-ai-cover" source={imgSrc(aiCover)} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : (
            <><Icon name="image-outline" size={28} color={colors.muted} /><Text style={s.coverText}>Add a cover</Text></>
          )}
        </Pressable>
        {blocked && <Button testID="open-settings-button" title="Enable photo access in Settings" variant="secondary" onPress={() => Linking.openSettings()} />}
        <Button testID="start-stream-button" title="Start streaming" icon="radio" loading={busy} onPress={() => { if (!busy) setTitleOpen(true); }} />
        <ScheduleLive title={title} category={cat} />
      </KeyboardAwareScrollView>
      <VibeTitleModal visible={titleOpen} initialTitle={title} initialCategory={cat} categories={CATS} mode="start" busy={busy}
        onCancel={() => setTitleOpen(false)}
        onSubmit={(t, c) => { setTitle(t); if (c) setCat(c); setTitleOpen(false); start(t, c ?? cat); }} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  label: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  input: { height: 52, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface },
  chips: { paddingHorizontal: spacing.lg, gap: spacing.sm, alignItems: "center" },
  chip: { height: 36, flexShrink: 0, borderRadius: radius.pill, paddingHorizontal: spacing.lg, justifyContent: "center", backgroundColor: c.surfaceTertiary, borderWidth: 1, borderColor: c.surfaceTertiary },
  chipOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  chipText: { fontFamily: font, fontWeight: "600", fontSize: 14, color: c.onSurfaceTertiary },
  chipTextOn: { color: c.onBrandPrimary },
  cover: { height: 180, borderRadius: radius.lg, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center", gap: spacing.sm, overflow: "hidden" },
  preview: { height: 260, borderRadius: radius.lg, overflow: "hidden", backgroundColor: c.surfaceInverse },
  flip: { position: "absolute", right: spacing.md, bottom: spacing.md, width: 44, height: 44, borderRadius: 22, backgroundColor: c.scrim, alignItems: "center", justifyContent: "center" },
  ready: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  filterBox: { backgroundColor: c.surfaceInverse, borderRadius: radius.lg, paddingVertical: spacing.md, marginHorizontal: -spacing.xs },
  readyText: { fontFamily: font, fontSize: 13, color: c.muted },
  coverText: { fontFamily: font, fontSize: 14, color: c.muted },
  aiRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  autoText: { fontFamily: font, fontWeight: "900", fontSize: 11, color: c.onSurfaceSecondary, marginBottom: -spacing.sm },
  subLabel: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: -spacing.sm, marginBottom: -spacing.xs },
}));
