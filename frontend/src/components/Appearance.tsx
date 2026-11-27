import { Image } from "expo-image";
import { useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";

import { api, imgSrc, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, pickImage, toast } from "@/src/components/ui";
import { CUSTOM_KEY, CUSTOM_LABEL_KEY, CustomSchemeEditor, loadCustomPalette, SchemePreviewModal } from "@/src/components/SchemePreview";
import { daysUntil, fiveOf, font, SEASONAL, seasonActive, seasonDate, getCustomLabel, getCustomPalette, getPalette, makeStyles, paletteColors, PALETTES, setCustomPalette, setPalette, spacing, subscribePalette, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";

export const PALETTE_KEY = "palette_pref";

export async function loadPalette() {
  setCustomPalette(await loadCustomPalette(), String(await storage.getItem(CUSTOM_LABEL_KEY, "")));
  setPalette(String(await storage.getItem(PALETTE_KEY, "jewel")));
}

export async function applyPalette(id: string, five?: string[], label?: string) {
  if (five) {
    setCustomPalette(five, label);
    await storage.setItem(CUSTOM_KEY, JSON.stringify(five));
    if (label?.trim()) await storage.setItem(CUSTOM_LABEL_KEY, label.trim());
  }
  setPalette(id);
  await storage.setItem(PALETTE_KEY, id);
}

// Settings: pick a colour scheme (tap to preview first), build your own, and share it on your profile.
export function PalettePicker() {
  const s = useStyles();
  const { colors } = useTheme();
  const { user, refresh } = useAuth();
  const cur = useSyncExternalStore(subscribePalette, getPalette, getPalette);
  const custom = useSyncExternalStore(subscribePalette, getCustomPalette, getCustomPalette);
  const [preview, setPreview] = useState<{ id: string; label: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const shared = (user as any)?.shared_scheme as { label: string; colors: string[] } | null | undefined;
  const all = [...PALETTES, ...(custom ? [{ id: "custom", label: getCustomLabel(), colors: custom }] : [])];
  const gifts = ((user as any)?.gifted_schemes ?? []) as { id: string; from_name: string }[];
  // Season countdown: tease the next seasonal scheme that unlocks within 30 days
  const next = SEASONAL.filter((p) => !seasonActive(p) && !gifts.some((g) => g.id === p.id))
    .map((p) => ({ p, days: daysUntil(seasonDate(p, "from")) })).filter((x) => x.days <= 30).sort((a, b) => a.days - b.days)[0];
  const share = async (on: boolean) => {
    try {
      const pc = paletteColors(cur);
      const label = cur === "custom" ? getCustomLabel() : [...PALETTES, ...SEASONAL].find((p) => p.id === cur)?.label ?? "My scheme";
      await api("/me/scheme", { method: "PUT", body: on ? { label, colors: fiveOf(pc ?? PALETTES[0].colors) } : { clear: true } });
      await refresh();
      toast(on ? "Your scheme is on your profile — fans can apply it in one tap" : "Scheme removed from your profile");
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <View style={{ gap: spacing.md }}>
      <View style={s.wrap}>
        {all.map((p) => (
          <Pressable key={p.id} testID={`palette-${p.id}`} onPress={() => setPreview({ id: p.id, label: p.label })} style={[s.pal, cur === p.id && { borderColor: colors.onSurface, borderWidth: 3 }]}>
            <View style={s.dots}>
              {[p.colors.accent1, p.colors.accent2, p.colors.accent3, p.colors.accent4, p.colors.accent5].map((c, i) => <View key={i} style={[s.dot, { backgroundColor: c }]} />)}
            </View>
            <Text style={s.palText}>{p.label}{cur === p.id ? " ✓" : ""}</Text>
          </Pressable>
        ))}
        <Pressable testID="palette-create-custom" onPress={() => setEditing(true)} style={[s.pal, { borderStyle: "dashed", alignItems: "center", justifyContent: "center" }]}>
          <Text style={s.palText}>🎨 {custom ? "Edit my custom" : "Build my own"}</Text>
        </Pressable>
      </View>
      <Text style={s.palText}>🎉 Seasonal (limited time)</Text>
      {!!next && (
        <View testID="season-countdown" style={[s.teaser, { borderColor: next.p.colors.accent1 }]}>
          <View style={s.dots}>
            {[next.p.colors.accent1, next.p.colors.accent2, next.p.colors.accent3, next.p.colors.accent4, next.p.colors.accent5].map((c, i) => <View key={i} style={[s.dot, { backgroundColor: c }]} />)}
          </View>
          <Text style={[s.palText, { flex: 1 }]}>⏳ {next.p.label} unlocks {next.days <= 1 ? "tomorrow" : `in ${next.days} days`}</Text>
        </View>
      )}
      <View style={s.wrap}>
        {SEASONAL.map((p) => {
          const live = seasonActive(p);
          const gift = gifts.find((g) => g.id === p.id);
          const on = live || !!gift;
          const dt = seasonDate(p, live ? "to" : "from");
          const when = dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
          const days = daysUntil(dt);
          return (
            <Pressable key={p.id} testID={`palette-${p.id}`} disabled={!on} onPress={() => setPreview({ id: p.id, label: p.label })}
              style={[s.pal, !on && { opacity: 0.45 }, cur === p.id && { borderColor: colors.onSurface, borderWidth: 3 }]}>
              <View style={s.dots}>
                {[p.colors.accent1, p.colors.accent2, p.colors.accent3, p.colors.accent4, p.colors.accent5].map((c, i) => <View key={i} style={[s.dot, { backgroundColor: c }]} />)}
              </View>
              <Text style={s.palText}>{on ? "" : "🔒 "}{p.label}{cur === p.id ? " ✓" : ""}</Text>
              <Text testID={`palette-${p.id}-window`} style={s.hint}>
                {gift ? `🎁 Gifted by @${gift.from_name} · yours all year` : live ? `Limited · ends ${when}` : `Unlocks ${when}${days <= 30 ? ` · in ${days} day${days === 1 ? "" : "s"}` : ""}`}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.shareRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.palText}>Share my scheme on my profile</Text>
          <Text style={s.hint}>{shared ? `Sharing “${shared.label}”${(user as any)?.shared_scheme_uses ? ` · applied by ${(user as any).shared_scheme_uses} fan${(user as any).shared_scheme_uses === 1 ? "" : "s"}` : ""}` : "Fans can preview and apply it in one tap"}</Text>
        </View>
        <Switch testID="share-scheme-switch" value={!!shared} onValueChange={share} />
      </View>
      {!!shared && <Button testID="share-scheme-update" title="Share my current scheme instead" variant="secondary" onPress={() => share(true)} />}
      <SchemePreviewModal accents={preview ? paletteColors(preview.id) : null} title={preview?.label ?? ""} subtitle="This is how the app will look"
        onClose={() => setPreview(null)} onApply={() => { applyPalette(preview!.id); setPreview(null); }} />
      {editing && <CustomSchemeEditor visible initial={custom ? fiveOf(custom) : null} initialLabel={getCustomLabel()} onClose={() => setEditing(false)}
        onSave={(five, label) => { applyPalette("custom", five, label); setEditing(false); toast("Custom scheme applied"); }} />}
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
  teaser: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48, padding: spacing.sm, borderRadius: 12, borderWidth: 2, borderStyle: "dashed", backgroundColor: c.surfaceSecondary },
  shareRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, padding: spacing.sm, borderRadius: 12, borderWidth: 2, borderColor: c.border },
}));
