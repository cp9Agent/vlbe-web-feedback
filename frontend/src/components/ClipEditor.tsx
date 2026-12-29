import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc } from "@/src/api";
import { toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

function useClipTheme() {
  const s = useStyles();
  const { colors } = useTheme();
  return { s, colors, WHITE: colors.onSurface, GOLD: colors.accent4, DIM: colors.muted };
}

type Draft = { status: string; frames: string[]; highlights: { start: number; end: number; label: string }[]; posted: boolean };

// After a viewer stops their clip: pick which part to post, or use VlBΞ's highlights.
export function ClipEditor({ sid, job, onClose }: { sid: string; job: string | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { s, colors, WHITE, GOLD, DIM } = useClipTheme();
  const [d, setD] = useState<Draft | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [tapStart, setTapStart] = useState(true);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(0);

  useEffect(() => { // wait for the last frames to be saved
    if (!job) { setD(null); setRange(null); return; }
    let alive = true;
    const tick = async () => {
      const r = await api<Draft>(`/streams/${sid}/clip/${job}`).catch(() => null);
      if (!alive) return;
      if (r?.status === "ready") {
        setD(r);
        const h = r.highlights[0];
        setRange(h ? [h.start, h.end] : [0, Math.max(0, r.frames.length - 1)]);
      } else setTimeout(tick, 1000);
    };
    tick();
    return () => { alive = false; };
  }, [sid, job]);

  useEffect(() => { // loop the chosen part as a preview
    if (!range) return;
    setPreview(range[0]);
    const t = setInterval(() => setPreview((p) => (p >= range[1] ? range[0] : p + 1)), 700);
    return () => clearInterval(t);
  }, [range]);

  const tapFrame = (i: number) => {
    if (!range) return;
    if (tapStart) setRange([i, Math.max(i, range[1])]);
    else setRange([Math.min(range[0], i), i]);
    setTapStart(!tapStart);
  };
  const post = async () => {
    if (!range) return;
    setBusy(true);
    try {
      await api(`/streams/${sid}/clip/${job}/post`, { method: "POST", body: { start: range[0], end: range[1] } });
      toast("Clip posted to the streamer's Saved Lives with your name");
      onClose();
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  const frames = d?.frames ?? [];
  return (
    <Modal visible={!!job} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.scrim }} />
      <View testID="clip-editor" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>Post your clip</Text>
        {!d ? <View style={{ alignItems: "center", gap: spacing.sm, padding: spacing.xl }}><ActivityIndicator color={colors.onSurface} /><Text style={s.note}>Finishing your clip…</Text></View>
          : !frames.length ? <Text style={s.note}>Nothing was captured — the live may have been paused.</Text> : (
          <>
            <Image testID="clip-editor-preview" source={imgSrc(frames[preview])} style={s.preview} contentFit="cover" transition={0} />
            <Text style={s.h}>VlBΞ highlights</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
              <Pressable testID="clip-pick-all" style={[s.chip, range?.[0] === 0 && range?.[1] === Math.min(frames.length - 1, 119) && s.chipOn]} onPress={() => setRange([0, Math.min(frames.length - 1, 119)])}>
                <Text style={s.chipText}>Whole clip</Text>
              </Pressable>
              {d.highlights.map((h, i) => (
                <Pressable key={i} testID={`clip-highlight-${i}`} style={[s.chip, range?.[0] === h.start && range?.[1] === h.end && s.chipOn]} onPress={() => setRange([h.start, h.end])}>
                  <Text style={s.chipText}>⚡ {h.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Text style={s.h}>Or choose the part yourself</Text>
            <Text style={s.note}>Tap a frame to set the {tapStart ? "start" : "end"}. Selected: {range ? range[1] - range[0] + 1 : 0}s</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }}>
              {frames.map((f, i) => {
                const on = !!range && i >= range[0] && i <= range[1];
                return (
                  <Pressable key={f} testID={`clip-frame-${i}`} onPress={() => tapFrame(i)} style={[s.thumb, on && { borderColor: GOLD }]}>
                    <Image source={imgSrc(f)} style={{ flex: 1, opacity: on ? 1 : 0.45 }} contentFit="cover" />
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable testID="clip-post-button" disabled={busy} style={[s.btn, busy && { opacity: 0.6 }]} onPress={post}>
              {busy ? <ActivityIndicator color={colors.onAccent} /> : <Text style={s.btnText}>Post to Saved Lives</Text>}
            </Pressable>
          </>
        )}
        <Pressable testID="clip-discard-button" style={s.ghost} onPress={onClose}><Text style={s.ghostText}>Discard</Text></Pressable>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => {
  const WHITE = c.onSurface;
  const GOLD = c.accent4;
  const SHEET = c.surface;
  const DIM = c.muted;
  return {
  sheet: { backgroundColor: SHEET, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: WHITE },
  h: { fontFamily: font, fontWeight: "800", fontSize: 14, color: WHITE },
  note: { fontFamily: font, fontSize: 12, color: DIM },
  preview: { width: "100%", aspectRatio: 16 / 10, borderRadius: radius.md, backgroundColor: "#000000" },
  chip: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.border, justifyContent: "center", backgroundColor: c.surfaceSecondary },
  chipOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onBrandPrimary },
  thumb: { width: 48, height: 64, borderRadius: 6, overflow: "hidden", borderWidth: 2, borderColor: "transparent" },
  btn: { minHeight: 48, borderRadius: radius.pill, backgroundColor: GOLD, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onAccent },
  ghost: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  ghostText: { fontFamily: font, fontWeight: "700", color: DIM },
  };
});
