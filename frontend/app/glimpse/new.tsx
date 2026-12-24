import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import { useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, uploadImage, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar, Icon, pickImage, toast } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { GLIMPSE_BGS, type Sticker } from "@/src/glimpses";
import { StickerTray, StickerView } from "@/src/components/GlimpseStickers";
import { LUX } from "@/src/liveUI";
import { font, spacing } from "@/src/theme";

type Media = { uri: string; type: "image" | "video"; fileName?: string | null; mimeType?: string | null };

function VideoPreview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => { p.loop = true; p.muted = true; p.play(); });
  return <VideoView player={player} nativeControls={false} contentFit="cover" style={StyleSheet.absoluteFill} />;
}

// Create a Glimpse: camera, gallery photo/video, or a text card; choose Everyone or Close Friends. Lasts 24 hours.
export default function NewGlimpse() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const [media, setMedia] = useState<Media | null>(null);
  const [text, setText] = useState("");
  const [bg, setBg] = useState("obsidian");
  const [audience, setAudience] = useState<"all" | "close">("all");
  const [busy, setBusy] = useState<"" | "upload" | "post">("");
  const [cfOpen, setCfOpen] = useState(false);
  const [camBlocked, setCamBlocked] = useState(false);
  const [stickers, setStickers] = useState<Sticker[]>([]);

  const fromGallery = async () => {
    const r = await pickImage(undefined, ["images", "videos"], false);
    if (r.blocked) return toast("Photo access is off. Enable it in Settings.");
    if (r.asset) setMedia({ uri: r.asset.uri, type: r.asset.type === "video" ? "video" : "image", fileName: r.asset.fileName, mimeType: r.asset.mimeType });
  };
  const fromCamera = async () => {
    let p = await ImagePicker.getCameraPermissionsAsync();
    if (!p.granted && p.canAskAgain) p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) { setCamBlocked(!p.canAskAgain); if (p.canAskAgain) toast("Camera access is needed to take a Glimpse"); return; }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ["images", "videos"], quality: 0.7, videoMaxDuration: 60 });
    if (!r.canceled) { const a = r.assets[0]; setMedia({ uri: a.uri, type: a.type === "video" ? "video" : "image", fileName: a.fileName, mimeType: a.mimeType }); }
  };

  const post = async () => {
    if (!media && !text.trim() && !stickers.length) return toast("Add a photo, video, text or a sticker");
    try {
      let path: string | undefined;
      if (media) {
        setBusy("upload");
        path = await uploadImage({ uri: media.uri, fileName: media.fileName ?? (media.type === "video" ? "glimpse.mp4" : "glimpse.jpg"), mimeType: media.mimeType ?? (media.type === "video" ? "video/mp4" : "image/jpeg") });
      }
      setBusy("post");
      await api("/glimpses", { method: "POST", body: { media_path: path, text: text.trim(), bg, audience, stickers: stickers.map((s: any) => { if (s.type !== "music") return s; const { url: _u, ...r } = s; return r; }) } });
      qc.invalidateQueries({ queryKey: ["glimpse-feed"] });
      toast(audience === "close" ? "Shared with your Close Friends for 24 hours" : "Your Glimpse is up for 24 hours");
      router.back();
    } catch (e: any) {
      toast(e.message || "Couldn't post. Check your connection and try again.");
    }
    setBusy("");
  };

  return (
    <View style={[st.root, { paddingTop: insets.top }]}>
      <View style={st.head}>
        <Pressable testID="glimpse-new-close" accessibilityLabel="Close" onPress={() => router.back()} style={st.iconBtn}><Icon name="close" color={LUX.pearl} /></Pressable>
        <Text style={st.title}>New Glimpse</Text>
        <View style={st.iconBtn} />
      </View>
      <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <View testID="glimpse-canvas" style={st.canvas}>
          {media?.type === "image" ? <Image source={{ uri: media.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
            : media?.type === "video" ? <VideoPreview uri={media.uri} />
            : <LinearGradient colors={GLIMPSE_BGS[bg]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
          {!!text.trim() && <View style={st.textWrap} pointerEvents="none"><Text style={[st.canvasText, media && st.canvasTextOver]}>{text}</Text></View>}
          {!!stickers.length && <View style={st.stickerWrap} pointerEvents="none">{stickers.map((s, i) => <View key={i} style={{ transform: [{ scale: 0.8 }] }}><StickerView s={s} /></View>)}</View>}
          {!!media && <Pressable testID="glimpse-media-remove" accessibilityLabel="Remove photo or video" onPress={() => setMedia(null)} style={st.remove}><Icon name="trash-outline" size={18} color={LUX.pearl} /></Pressable>}
        </View>
        <View style={st.sources}>
          <Pressable testID="glimpse-camera" style={st.source} onPress={fromCamera}><Icon name="camera-outline" color={LUX.gold} /><Text style={st.sourceText}>Camera</Text></Pressable>
          <Pressable testID="glimpse-gallery" style={st.source} onPress={fromGallery}><Icon name="images-outline" color={LUX.gold} /><Text style={st.sourceText}>Gallery</Text></Pressable>
          <Pressable testID="glimpse-text-mode" style={st.source} onPress={() => setMedia(null)}><Icon name="text-outline" color={LUX.gold} /><Text style={st.sourceText}>Text</Text></Pressable>
        </View>
        {camBlocked && (
          <Pressable testID="glimpse-camera-settings" style={st.settingsBtn} onPress={() => Linking.openSettings()}>
            <Text style={st.sourceText}>Camera access is off · Open Settings</Text>
          </Pressable>
        )}
        <TextInput testID="glimpse-text-input" value={text} onChangeText={setText} maxLength={300} multiline placeholder={media ? "Add a caption…" : "What's the vibe?"}
          placeholderTextColor={LUX.muted} style={st.input} />
        {!media && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            {Object.entries(GLIMPSE_BGS).map(([id, c]) => (
              <Pressable key={id} testID={`glimpse-bg-${id}`} accessibilityLabel={`${id} background`} accessibilityState={{ selected: bg === id }} onPress={() => setBg(id)}>
                <LinearGradient colors={c} style={[st.swatch, bg === id && { borderColor: LUX.gold, borderWidth: 2 }]} />
              </Pressable>
            ))}
          </ScrollView>
        )}
        <StickerTray stickers={stickers} onChange={setStickers} />
        <Text style={st.label}>WHO CAN SEE IT</Text>
        <View style={st.segment}>
          {([["all", "Everyone", "earth-outline"], ["close", "Close Friends", "star"]] as const).map(([k, l, ic]) => (
            <Pressable key={k} testID={`glimpse-audience-${k}`} accessibilityState={{ selected: audience === k }} onPress={() => setAudience(k)} style={[st.segBtn, audience === k && st.segOn]}>
              <Icon name={ic} size={16} color={audience === k ? LUX.gold : LUX.pearl} /><Text style={[st.sourceText, audience === k && { color: LUX.gold }]}>{l}</Text>
            </Pressable>
          ))}
        </View>
        {audience === "close" && <Pressable testID="glimpse-edit-close-friends" onPress={() => setCfOpen(true)}><Text style={st.link}>Edit Close Friends list</Text></Pressable>}
        <Pressable testID="glimpse-post-button" disabled={!!busy} onPress={post} style={[st.post, busy && { opacity: 0.7 }]}>
          {busy ? <><ActivityIndicator color={LUX.obsidian} /><Text style={st.postText}>{busy === "upload" ? "Uploading…" : "Sharing…"}</Text></> : <Text style={st.postText}>Share Glimpse</Text>}
        </Pressable>
        <Text style={st.hint}>Glimpses disappear after 24 hours. Only you can see who viewed them.</Text>
      </KeyboardAwareScrollView>
      {!!user && <CloseFriendsSheet visible={cfOpen} onClose={() => setCfOpen(false)} uid={user.user_id} />}
    </View>
  );
}

function CloseFriendsSheet({ visible, onClose, uid }: { visible: boolean; onClose: () => void; uid: string }) {
  const following = useQuery({ queryKey: ["follows", uid, "following"], queryFn: () => api<User[]>(`/users/${uid}/follows?kind=following`), enabled: visible });
  const cf = useQuery({ queryKey: ["close-friends"], queryFn: () => api<User[]>("/me/close-friends"), enabled: visible });
  const [sel, setSel] = useState<string[] | null>(null);
  const ids = sel ?? (cf.data ?? []).map((u) => u.user_id);
  const m = useMaterial();
  const save = async () => {
    try { await api("/me/close-friends", { method: "PUT", body: { user_ids: ids } }); toast("Close Friends saved"); cf.refetch(); onClose(); } catch (e: any) { toast(e.message); }
  };
  return (
    <LiquidGlassBottomSheet testID="close-friends-sheet" visible={visible} onClose={onClose} title="Close Friends">
      <ScrollView style={{ maxHeight: 380 }}>
        {(following.data ?? []).length === 0 && <Text style={[st.hint, { color: m.textMuted }]}>Follow people to add them to Close Friends.</Text>}
        {(following.data ?? []).map((u) => {
          const on = ids.includes(u.user_id);
          return (
            <Pressable key={u.user_id} testID={`cf-${u.user_id}`} accessibilityState={{ checked: on }} onPress={() => setSel(on ? ids.filter((x) => x !== u.user_id) : [...ids, u.user_id])} style={st.cfRow}>
              <Avatar uri={u.avatar} name={u.name} size={36} />
              <Text style={[st.cfName, { color: m.text }]} numberOfLines={1}>{u.name}</Text>
              <Icon name={on ? "checkmark-circle" : "ellipse-outline"} color={on ? "#22C55E" : undefined} />
            </Pressable>
          );
        })}
      </ScrollView>
      <Pressable testID="close-friends-save" onPress={save} style={st.post}><Text style={st.postText}>Save</Text></Pressable>
    </LiquidGlassBottomSheet>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: LUX.obsidian },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.sm },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 17 },
  canvas: { aspectRatio: 9 / 16, maxHeight: 460, alignSelf: "center", width: "100%", maxWidth: 300, borderRadius: 24, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, backgroundColor: "#111" },
  textWrap: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: spacing.lg },
  stickerWrap: { position: "absolute", left: 0, right: 0, bottom: spacing.md, alignItems: "center", gap: 4 },
  canvasText: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 24, textAlign: "center" },
  canvasTextOver: { fontSize: 18, backgroundColor: "rgba(0,0,0,0.45)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: "hidden" },
  remove: { position: "absolute", top: 10, right: 10, width: 40, height: 40, borderRadius: 20, backgroundColor: LUX.glass, alignItems: "center", justifyContent: "center" },
  sources: { flexDirection: "row", gap: spacing.sm },
  source: { flex: 1, minHeight: 64, borderRadius: 18, alignItems: "center", justifyContent: "center", gap: 4, backgroundColor: "rgba(245,245,245,0.06)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  sourceText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13 },
  settingsBtn: { minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: LUX.gold },
  input: { minHeight: 56, maxHeight: 120, color: LUX.pearl, fontFamily: font, fontSize: 15, borderRadius: 16, padding: spacing.md, backgroundColor: "rgba(245,245,245,0.06)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  swatch: { width: 44, height: 44, borderRadius: 22 },
  label: { color: LUX.muted, fontFamily: font, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  segment: { flexDirection: "row", gap: spacing.sm },
  segBtn: { flex: 1, minHeight: 48, borderRadius: 16, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.lineSoft },
  segOn: { borderColor: LUX.gold, backgroundColor: LUX.glassOn },
  link: { color: LUX.gold, fontFamily: font, fontWeight: "700", fontSize: 14, minHeight: 44, textAlignVertical: "center" },
  post: { minHeight: 52, borderRadius: 26, backgroundColor: LUX.gold, flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center" },
  postText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 16 },
  hint: { color: LUX.muted, fontFamily: font, fontSize: 12, textAlign: "center" },
  cfRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52 },
  cfName: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 14 },
});
