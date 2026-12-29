import { useQuery } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE, Gift } from "@/src/api";
import { useAuth } from "@/src/auth";
import { CinematicOverlay } from "@/src/components/CinematicOverlay";
import { Button, Header, IconButton, toast } from "@/src/components/ui";
import { playGiftSound } from "@/src/giftSound";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { uploadForm } from "@/src/utils/upload";

type Draft = { id?: string; name: string; coins: string; rarity: string; video_path: string | null; sound_path: string | null; duration: string; volume: string; season: string; published: boolean };
const EMPTY: Draft = { name: "", coins: "500", rarity: "", video_path: null, sound_path: null, duration: "5", volume: "0.8", season: "", published: false };

// Admin Gift Studio: upload a cinematic overlay video (with alpha) and a sound, set price/rarity/season, preview, publish.
export default function GiftStudio() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const q = useQuery({ queryKey: ["gift-studio"], enabled: isAdmin, queryFn: () => api<{ gifts: Gift[]; rarities: string[] }>("/admin/gift-studio") });
  const [d, setD] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));

  const upload = async (kind: "video_path" | "sound_path") => {
    const r = await DocumentPicker.getDocumentAsync({ type: kind === "video_path" ? ["video/webm", "video/quicktime", "video/mp4"] : ["audio/*"], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    setBusy(kind);
    try {
      const res = await uploadForm(`${BASE}/api/upload`, { headers: authHeader(), files: { file: { uri: a.uri, name: a.name, mimeType: a.mimeType ?? undefined } } });
      const j = await res.json();
      if (!res.ok) throw new Error(j.detail || "Upload failed");
      set({ [kind]: j.path } as any);
      toast("Uploaded");
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  const save = async () => {
    setBusy("save");
    try {
      const body = { name: d.name, coins: Number(d.coins), rarity: d.rarity || null, video_path: d.video_path, sound_path: d.sound_path,
        duration: Number(d.duration), volume: Number(d.volume), season: d.season || null, published: d.published };
      await api(d.id ? `/admin/gift-studio/${d.id}` : "/admin/gift-studio", { method: d.id ? "PUT" : "POST", body });
      toast(d.published ? "Published to the gift store" : "Saved as draft");
      setD(EMPTY); q.refetch();
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  const remove = async () => {
    setBusy("delete");
    try {
      await api(`/admin/gift-studio/${d.id}`, { method: "DELETE" });
      toast("Draft deleted");
      setD(EMPTY); q.refetch();
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  const asGift = (): Gift => ({ id: d.id ?? "preview", name: d.name || "Preview", icon: "sparkles", coins: Number(d.coins) || 0, tier: 3, color: "#D4A017",
    rarity: (d.rarity || undefined) as any, video_path: d.video_path, sound_path: d.sound_path, volume: Number(d.volume) });

  if (user && !isAdmin) return <Redirect href="/" />;
  return (
    <View style={s.root}>
      <Header title="Gift Studio" left={<IconButton testID="back-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />} right={<IconButton testID="open-gift-media" name="film-outline" onPress={() => router.push("/gift-media" as any)} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
        <Text style={s.note}>Upload a pre-rendered cinematic (WebM with alpha for web/Android, HEVC-alpha .mov for iPhone, up to 60 MB) and a 48 kHz sound. Gifts play as a separate overlay layer, never inside the live video.</Text>
        {d.id && <Button testID="studio-new" variant="secondary" title="+ New gift (stop editing)" onPress={() => setD(EMPTY)} />}
        <Text style={s.fieldLabel}>Gift name</Text>
        <TextInput testID="studio-name" style={s.input} placeholder="Gift name" placeholderTextColor={colors.muted} value={d.name} onChangeText={(t) => set({ name: t })} />
        <View style={s.row}>
          <Text style={[s.fieldLabel, s.cell]}>Coins</Text>
          <Text style={[s.fieldLabel, s.cell]}>Seconds</Text>
          <Text style={[s.fieldLabel, s.cell]}>Volume 0–1</Text>
        </View>
        <View style={s.row}>
          <TextInput testID="studio-coins" style={[s.input, s.cell]} keyboardType="number-pad" placeholder="Coins" placeholderTextColor={colors.muted} value={d.coins} onChangeText={(t) => set({ coins: t })} />
          <TextInput testID="studio-duration" style={[s.input, s.cell]} keyboardType="decimal-pad" placeholder="Seconds" placeholderTextColor={colors.muted} value={d.duration} onChangeText={(t) => set({ duration: t })} />
          <TextInput testID="studio-volume" style={[s.input, s.cell]} keyboardType="decimal-pad" placeholder="Volume 0–1" placeholderTextColor={colors.muted} value={d.volume} onChangeText={(t) => set({ volume: t })} />
        </View>
        <View style={[s.row, { flexWrap: "wrap" }]}>
          <Text style={[s.fieldLabel, { width: "100%" }]}>Rarity</Text>
          {["", ...(q.data?.rarities ?? [])].map((r) => (
            <Pressable key={r || "auto"} testID={`studio-rarity-${r || "auto"}`} onPress={() => set({ rarity: r })} style={[s.chip, d.rarity === r && s.chipOn]}>
              <Text style={[s.chipText, d.rarity === r && s.chipTextOn]}>{r ? r[0].toUpperCase() + r.slice(1) : "Auto by price"}</Text>
            </Pressable>
          ))}
        </View>
        <TextInput testID="studio-season" style={s.input} placeholder="Season (optional, e.g. Winter 2026)" placeholderTextColor={colors.muted} value={d.season} onChangeText={(t) => set({ season: t })} />
        <View style={s.row}>
          <Button testID="studio-upload-video" variant="secondary" title={busy === "video_path" ? "Uploading…" : d.video_path ? "✓ Video" : "Upload video"} style={{ flex: 1 }} onPress={() => upload("video_path")} />
          <Button testID="studio-upload-sound" variant="secondary" title={busy === "sound_path" ? "Uploading…" : d.sound_path ? "✓ Sound" : "Upload sound"} style={{ flex: 1 }} onPress={() => upload("sound_path")} />
        </View>
        <Pressable testID="studio-published" onPress={() => set({ published: !d.published })} style={[s.chip, d.published && s.chipOn, { alignSelf: "flex-start" }]}>
          <Text style={[s.chipText, d.published && s.chipTextOn]}>{d.published ? "✓ Published in the store" : "Draft (not in the store)"}</Text>
        </Pressable>
        <View style={s.row}>
          <Button testID="studio-preview" variant="secondary" title="Preview" style={{ flex: 1 }} onPress={() => { setPreview(true); playGiftSound(asGift()); }} />
          <Button testID="studio-save" title={busy === "save" ? "Saving…" : d.id ? "Save changes" : "Create gift"} style={{ flex: 1 }} onPress={save} />
        </View>
        {d.id && !d.published && <Button testID="studio-delete" variant="secondary" title={busy === "delete" ? "Deleting…" : "Delete this draft"} onPress={remove} />}
        <Text style={s.h}>Studio gifts</Text>
        {(q.data?.gifts ?? []).map((g) => (
          <Pressable key={g.id} testID={`studio-gift-${g.id}`} style={[s.item, d.id === g.id && s.itemOn]} onPress={() => setD({ id: g.id, name: g.name, coins: String(g.coins), rarity: (g as any).rarity_auto ? "" : g.rarity ?? "", video_path: g.video_path ?? null,
            sound_path: g.sound_path ?? null, duration: String(g.duration ?? 5), volume: String(g.volume ?? 0.8), season: g.season ?? "", published: !!g.published })}>
            <Text style={s.label}>{g.name} · {g.coins} coins · {g.rarity}</Text>
            <Text style={s.note}>{g.published ? "Published" : "Draft"} · v{(g as any).version ?? 1}{g.video_path ? " · video" : ""}{g.sound_path ? " · sound" : ""}</Text>
          </Pressable>
        ))}
        {q.isError && <Button testID="studio-retry" variant="secondary" title="Couldn't load studio gifts. Try again" onPress={() => q.refetch()} />}
        {q.data && !q.data.gifts.length && <Text style={s.note}>No studio gifts yet.</Text>}
      </ScrollView>
      {preview && (
        <Pressable testID="studio-preview-stage" style={s.stage} onPress={() => setPreview(false)}>
          {d.video_path ? <CinematicOverlay path={d.video_path} onEnd={() => setPreview(false)} /> : <Text style={s.stageText}>Upload a video to preview the cinematic. Tap to close.</Text>}
        </Pressable>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  input: { minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, paddingHorizontal: spacing.md, color: c.onSurface, fontFamily: font },
  row: { flexDirection: "row", gap: spacing.sm },
  itemOn: { borderWidth: 2, borderColor: c.brandPrimary },
  chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.border, justifyContent: "center" },
  chipOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  chipTextOn: { color: c.onBrandPrimary },
  cell: { flex: 1, minWidth: 0 },
  fieldLabel: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.muted },
  stageText: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface, textAlign: "center", padding: spacing.lg },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.onSurface },
  h: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase" },
  item: { padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surfaceSecondary, gap: 2 },
  label: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  note: { fontFamily: font, fontSize: 12, color: c.muted },
  stage: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" },
}));
