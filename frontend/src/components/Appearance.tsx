import { Image } from "expo-image";
import { useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { api, imgSrc, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, pickImage, toast } from "@/src/components/ui";
import { font, getPalette, makeStyles, PALETTES, setPalette, spacing, subscribePalette, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";

export const PALETTE_KEY = "palette_pref";

export async function loadPalette() {
  setPalette(String(await storage.getItem(PALETTE_KEY, "jewel")));
}

// Settings: pick a colour scheme.
export function PalettePicker() {
  const s = useStyles();
  const { colors } = useTheme();
  const cur = useSyncExternalStore(subscribePalette, getPalette, getPalette);
  const choose = async (id: string) => {
    setPalette(id);
    await storage.setItem(PALETTE_KEY, id);
  };
  return (
    <View style={s.wrap}>
      {PALETTES.map((p) => (
        <Pressable key={p.id} testID={`palette-${p.id}`} onPress={() => choose(p.id)} style={[s.pal, cur === p.id && { borderColor: colors.onSurface, borderWidth: 3 }]}>
          <View style={s.dots}>
            {[p.colors.accent1, p.colors.accent2, p.colors.accent3, p.colors.accent4, p.colors.accent5].map((c) => <View key={c} style={[s.dot, { backgroundColor: c }]} />)}
          </View>
          <Text style={s.palText}>{p.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// Settings: a photo behind the main tabs (checked for nudity, violence and racism).
export function WallpaperPicker() {
  const s = useStyles();
  const { user, refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  const wp = (user as any)?.wallpaper as string | null | undefined;
  const save = async (path: string | null) => {
    setBusy(true);
    try {
      await api("/me/wallpaper", { method: "PUT", body: { path } });
      await refresh();
      toast(path ? "Wallpaper set" : "Wallpaper removed");
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  const choose = async () => {
    const r = await pickImage([9, 16]);
    if (r.blocked) return toast("Photo access is off. Enable it in Settings.");
    if (!r.asset) return;
    setBusy(true);
    try { await save(await uploadImage(r.asset)); } catch (e: any) { toast(e.message); setBusy(false); }
  };
  return (
    <View style={{ gap: spacing.sm }}>
      {!!wp && <Image testID="wallpaper-preview" source={imgSrc(wp)} style={s.preview} contentFit="cover" />}
      <Text style={s.hint}>Shown behind Home, Live, Interactions and Profile. Pictures with nudity, violence or racism are rejected.</Text>
      <Button testID="wallpaper-pick" title={wp ? "Change wallpaper" : "Choose a wallpaper"} icon="image-outline" variant="secondary" loading={busy} onPress={choose} />
      {!!wp && <Button testID="wallpaper-remove" title="Remove wallpaper" variant="ghost" onPress={() => save(null)} />}
    </View>
  );
}

// Drawn as the first child of a tab screen so content sits on top.
export function AppWallpaper() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const wp = (user as any)?.wallpaper as string | null | undefined;
  if (!wp) return null;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} testID="app-wallpaper">
      <Image source={imgSrc(wp)} style={StyleSheet.absoluteFill} contentFit="cover" />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface, opacity: 0.55 }]} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pal: { width: "48%", minHeight: 64, padding: spacing.sm, borderWidth: 2, borderColor: c.border, borderRadius: 12, gap: 6, backgroundColor: c.surface },
  dots: { flexDirection: "row", gap: 4 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 1, borderColor: c.onSurface },
  palText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  preview: { width: 120, height: 200, borderRadius: 12, borderWidth: 2, borderColor: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, color: c.muted },
}));
