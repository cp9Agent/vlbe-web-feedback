import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { ActivityIndicator, Linking, Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";

import { api, imgSrc, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { glassHaptic, LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { font, spacing, useTheme } from "@/src/theme";

const MAX_PX = 1024; // sharp on every screen, small to download

// Square-crop (centre), rotate and compress before upload, so every avatar is a perfect circle and loads fast.
async function prepare(uri: string, w: number, h: number, rotate: number) {
  const ctx = ImageManipulator.manipulate(uri);
  if (rotate) ctx.rotate(rotate);
  const [rw, rh] = rotate % 180 ? [h, w] : [w, h];
  const side = Math.min(rw, rh);
  if (rw !== rh && side > 0) ctx.crop({ originX: (rw - side) / 2, originY: (rh - side) / 2, width: side, height: side });
  if (side > MAX_PX) ctx.resize({ width: MAX_PX, height: MAX_PX });
  const img = await ctx.renderAsync();
  return img.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
}

type Draft = { uri: string; width: number; height: number };

// The profile picture on a profile. Your own: tap (or the glass camera) to view, change or remove it. Others: tap to view large.
export function ProfileAvatar({ uri, name, status, online, mine }: { uri?: string | null; name?: string; status?: string; online?: boolean; mine: boolean }) {
  const m = useMaterial();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const [menu, setMenu] = useState(false);
  const [view, setView] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [rot, setRot] = useState(0);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState<"" | "camera" | "photos">("");

  const pick = async (camera: boolean) => {
    setMenu(false);
    const get = camera ? ImagePicker.getCameraPermissionsAsync : ImagePicker.getMediaLibraryPermissionsAsync;
    const ask = camera ? ImagePicker.requestCameraPermissionsAsync : ImagePicker.requestMediaLibraryPermissionsAsync;
    let p = await get();
    if (!p.granted && p.canAskAgain) p = await ask();
    if (!p.granted) { if (!p.canAskAgain) setBlocked(camera ? "camera" : "photos"); else toast(camera ? "Camera access lets you take a profile photo" : "Photo access lets you choose a profile photo"); return; }
    try {
      // the system editor lets you crop, zoom and move the photo inside a square
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 1 };
      const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (r.canceled) return;
      const a = r.assets[0];
      if (a.mimeType && !/^image\/(jpe?g|png|webp|heic|heif)$/i.test(a.mimeType)) return toast("Use a JPG, PNG, WebP or HEIC photo");
      setRot(0);
      setDraft({ uri: a.uri, width: a.width, height: a.height });
    } catch { toast("Couldn't open that photo. Try another one."); }
  };

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const out = await prepare(draft.uri, draft.width, draft.height, rot);
      const path = await uploadImage({ uri: out.uri, fileName: "avatar.jpg", mimeType: "image/jpeg" });
      await api("/me", { method: "PATCH", body: { avatar: path } });
      await refresh();
      qc.invalidateQueries(); // new picture shows everywhere (new file path, so old cached copies aren't reused)
      glassHaptic();
      setDraft(null);
      toast("Profile picture updated");
    } catch (e: any) {
      toast(e?.message?.includes("Network") ? "Upload interrupted. Check your connection and tap Save again." : e?.message || "Couldn't upload. Tap Save to try again.");
    }
    setBusy(false);
  };

  const remove = async () => {
    setMenu(false);
    try { await api("/me", { method: "PATCH", body: { avatar: "" } }); await refresh(); qc.invalidateQueries(); glassHaptic(); toast("Profile picture removed"); } catch (e: any) { toast(e.message); }
  };

  return (
    <View>
      <Pressable testID="profile-avatar-button" accessibilityRole="button" accessibilityLabel={mine ? "Profile picture. Tap to view, change or remove" : `View ${name ?? ""}'s profile picture`}
        disabled={!mine && !uri} onPress={() => { glassHaptic(); if (mine) setMenu(true); else setView(true); }}>
        <Avatar testID="profile-avatar" uri={uri} name={name} size={84} online={online} status={status} />
      </Pressable>
      {mine && (
        <Pressable testID="profile-avatar-camera" accessibilityLabel="Change profile picture" hitSlop={10} onPress={() => setMenu(true)}
          style={[st.cam, { backgroundColor: m.fillSolid, borderColor: m.edgeHi }]}>
          <Icon name="camera" size={14} color={m.accentInk} />
        </Pressable>
      )}

      <LiquidGlassBottomSheet testID="avatar-menu" visible={menu} onClose={() => setMenu(false)} title="Profile picture">
        {!!uri && <Opt id="avatar-view" icon="expand-outline" label="View photo" onPress={() => { setMenu(false); setView(true); }} />}
        <Opt id="avatar-gallery" icon="images-outline" label={uri ? "Choose a new photo" : "Choose from gallery"} onPress={() => pick(false)} />
        {Platform.OS !== "web" && <Opt id="avatar-camera" icon="camera-outline" label="Take a photo" onPress={() => pick(true)} />}
        {!!uri && <Opt id="avatar-remove" icon="trash-outline" label="Remove photo" danger onPress={remove} />}
      </LiquidGlassBottomSheet>

      <Modal visible={!!blocked} transparent animationType="fade" onRequestClose={() => setBlocked("")}>
        <View style={[st.scrim, { backgroundColor: colors.scrim }]}>
          <View style={[st.dialog, { backgroundColor: m.fillSolid, borderColor: m.edge }]}>
            <Text style={[st.title, { color: m.text }]}>{blocked === "camera" ? "Camera access is off" : "Photo access is off"}</Text>
            <Text style={[st.body, { color: m.textMuted }]}>Turn it on in Settings to {blocked === "camera" ? "take" : "choose"} a profile photo.</Text>
            <Pressable testID="avatar-open-settings" style={[st.btn, { backgroundColor: m.accent }]} onPress={() => { setBlocked(""); Linking.openSettings(); }}><Text style={[st.btnText, { color: m.accentText }]}>Open Settings</Text></Pressable>
            <Pressable style={st.btn} onPress={() => setBlocked("")}><Text style={[st.btnText, { color: m.text }]}>Not now</Text></Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={!!draft} transparent animationType="fade" onRequestClose={() => { if (!busy) setDraft(null); }}>
        <View testID="avatar-editor" style={[st.editor, { backgroundColor: colors.surface }]}>
          <Text style={[st.edTitle, { color: colors.onSurface }]}>Preview</Text>
          {!!draft && (
            <Animated.View entering={ZoomIn.duration(220)} style={[st.circle, { borderColor: m.accent }]}>
              <Image source={{ uri: draft.uri }} style={[StyleSheet.absoluteFill, { transform: [{ rotate: `${rot}deg` }] }]} contentFit="cover" />
            </Animated.View>
          )}
          <View style={st.tools}>
            <Pressable testID="avatar-rotate-left" accessibilityLabel="Rotate left" onPress={() => setRot((r) => (r + 270) % 360)} style={st.tool}><View style={{ transform: [{ scaleX: -1 }] }}><Icon name="refresh-outline" color={colors.onSurface} /></View><Text style={[st.toolText, { color: colors.onSurface }]}>Rotate</Text></Pressable>
            <Pressable testID="avatar-rotate-right" accessibilityLabel="Rotate right" onPress={() => setRot((r) => (r + 90) % 360)} style={st.tool}><Icon name="refresh-outline" color={colors.onSurface} /><Text style={[st.toolText, { color: colors.onSurface }]}>Rotate</Text></Pressable>
            <Pressable testID="avatar-repick" accessibilityLabel="Crop again or pick another" onPress={() => { setDraft(null); pick(false); }} style={st.tool}><Icon name="crop-outline" color={colors.onSurface} /><Text style={[st.toolText, { color: colors.onSurface }]}>Re-crop</Text></Pressable>
          </View>
          <View style={st.row}>
            <Pressable testID="avatar-cancel" disabled={busy} onPress={() => setDraft(null)} style={[st.btn, st.ghost, { borderColor: colors.border }]}><Text style={[st.btnText, { color: colors.onSurface }]}>Cancel</Text></Pressable>
            <Pressable testID="avatar-save" disabled={busy} onPress={save} style={[st.btn, { flex: 1, backgroundColor: colors.brandPrimary }]}>
              {busy ? <ActivityIndicator color={colors.onBrandPrimary} /> : <Text style={[st.btnText, { color: colors.onBrandPrimary }]}>Save</Text>}
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={view} transparent animationType="fade" onRequestClose={() => setView(false)}>
        <Pressable testID="avatar-viewer" accessibilityLabel="Close photo" style={[st.editor, { backgroundColor: colors.surface }]} onPress={() => setView(false)}>
          {!!uri && <Animated.View entering={FadeIn.duration(200)} style={[st.big, { borderColor: m.edge }]}><Image source={imgSrc(uri)} style={StyleSheet.absoluteFill} contentFit="cover" /></Animated.View>}
          <Text style={[st.toolText, { color: colors.onSurface }]}>Tap anywhere to close</Text>
        </Pressable>
      </Modal>
    </View>
  );
}

function Opt({ id, icon, label, onPress, danger }: { id: string; icon: string; label: string; onPress: () => void; danger?: boolean }) {
  const m = useMaterial();
  const { colors } = useTheme();
  const fg = danger ? colors.error : m.text;
  return (
    <Pressable testID={id} onPress={onPress} style={st.opt}>
      <Icon name={icon as any} color={fg} />
      <Text style={[st.optText, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  cam: { position: "absolute", left: -2, bottom: -2, width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  opt: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52 },
  optText: { fontFamily: font, fontWeight: "700", fontSize: 15 },
  editor: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.xl, padding: spacing.xl },
  edTitle: { fontFamily: font, fontWeight: "800", fontSize: 18 },
  circle: { width: 260, height: 260, borderRadius: 130, overflow: "hidden", borderWidth: 2 },
  big: { width: 320, height: 320, borderRadius: 160, overflow: "hidden", borderWidth: 1 },
  tools: { flexDirection: "row", gap: spacing.lg },
  tool: { alignItems: "center", gap: 4, minWidth: 64, minHeight: 56, justifyContent: "center" },
  toolText: { fontFamily: font, fontSize: 12 },
  row: { flexDirection: "row", gap: spacing.sm, alignSelf: "stretch" },
  btn: { minHeight: 50, paddingHorizontal: spacing.lg, borderRadius: 25, alignItems: "center", justifyContent: "center" },
  ghost: { borderWidth: 1 },
  btnText: { fontFamily: font, fontWeight: "900", fontSize: 15 },
  scrim: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  dialog: { alignSelf: "stretch", borderRadius: 24, padding: spacing.lg, gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth },
  title: { fontFamily: font, fontWeight: "800", fontSize: 17 },
  body: { fontFamily: font, fontSize: 14 },
});
