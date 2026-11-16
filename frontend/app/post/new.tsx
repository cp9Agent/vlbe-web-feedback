import { useQueryClient } from "@tanstack/react-query";
import { useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, uploadImage } from "@/src/api";
import { AIImageButton, AIWriteButton } from "@/src/components/AI";
import { MicButton } from "@/src/components/MicButton";
import { PermissionCard } from "@/src/components/PermissionCard";
import { Button, Header, Icon, IconButton, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const SOURCES = [
  { id: "", label: "TapIn", icon: "sparkles-outline" },
  { id: "instagram", label: "Instagram", icon: "logo-instagram" },
  { id: "facebook", label: "Facebook", icon: "logo-facebook" },
] as const;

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
    if (!asset && !aiPath) return toast("Pick a photo or video first");
    setBusy(true);
    try {
      const path = aiPath && !asset ? aiPath : await uploadImage({ uri: asset!.uri, fileName: asset!.fileName ?? (isVideo ? "video.mp4" : "photo.jpg"), mimeType: asset!.mimeType ?? (isVideo ? "video/mp4" : "image/jpeg") });
      await api("/posts", { method: "POST", body: { image: path, caption, media_type: isVideo ? "video" : "image", source: source || null } });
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
            reason="TapIn uses your camera to snap photos you share with buddies."
            request={async () => { const r = await reqCam(); if (r.granted) { setAskCam(false); snap(); } return r; }} />
        )}
        <View style={{ gap: spacing.sm }}>
          <Text style={s.label}>Originally posted on</Text>
          <View style={s.chips}>
            {SOURCES.map((o) => (
              <Pressable key={o.id || "tapin"} testID={`source-${o.id || "tapin"}`} onPress={() => setSource(o.id)} style={[s.chip, source === o.id && s.chipOn]}>
                <Icon name={o.icon} size={16} color={source === o.id ? colors.surface : colors.onSurface} />
                <Text style={[s.chipText, source === o.id && { color: colors.surface }]}>{o.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={s.aiRow}>
          <AIWriteButton kind="caption" current={caption} onText={setCaption} />
          <MicButton testID="caption-mic" size={36} onText={(t) => setCaption((c) => (c ? `${c} ${t}` : t))} />
        </View>
        <TextInput testID="post-caption-input" style={s.caption} placeholder="Write a caption…" placeholderTextColor={colors.muted} value={caption} onChangeText={setCaption} multiline maxLength={2200} />
        <Button testID="share-post-button" title="Share" icon="paper-plane" loading={busy} disabled={!asset && !aiPath} onPress={share} />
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
  chip: { flexDirection: "row", alignItems: "center", gap: 6, height: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: c.onSurface, borderColor: c.onSurface },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  caption: { minHeight: 90, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, padding: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface, textAlignVertical: "top" },
}));
