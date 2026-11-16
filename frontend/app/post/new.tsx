import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, uploadImage } from "@/src/api";
import { Button, Header, Icon, IconButton, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export default function NewPost() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [asset, setAsset] = useState<any>(null);
  const [caption, setCaption] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);

  const choose = async () => {
    const r = await pickImage([1, 1]);
    setBlocked(!!r.blocked);
    if (r.asset) setAsset(r.asset);
  };

  const share = async () => {
    if (!asset) return toast("Pick a photo first");
    setBusy(true);
    try {
      const path = await uploadImage(asset);
      await api("/posts", { method: "POST", body: { image: path, caption } });
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
      qc.invalidateQueries({ queryKey: ["user"] });
      toast("Posted!");
      router.back();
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
          {asset ? <Image source={{ uri: asset.uri }} style={s.preview} contentFit="cover" /> : (
            <View style={s.placeholder}>
              <Icon name="images-outline" size={40} color={colors.muted} />
              <Text style={s.phText}>Tap to choose a photo</Text>
              <Text style={s.phSub}>We'll only access the photo you pick.</Text>
            </View>
          )}
        </Pressable>
        {blocked && (
          <View style={s.blocked}>
            <Text style={s.blockedText}>Photo access is off. Enable it in Settings to share photos.</Text>
            <Button testID="open-settings-button" title="Open Settings" variant="secondary" onPress={() => Linking.openSettings()} />
          </View>
        )}
        <TextInput testID="post-caption-input" style={s.caption} placeholder="Write a caption…" placeholderTextColor={colors.muted} value={caption} onChangeText={setCaption} multiline maxLength={500} />
        <Button testID="share-post-button" title="Share" icon="paper-plane" loading={busy} disabled={!asset} onPress={share} />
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
  caption: { minHeight: 90, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, padding: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface, textAlignVertical: "top" },
}));
