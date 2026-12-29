import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { api } from "@/src/api";
import { Icon, toast } from "@/src/components/ui";
import { PAD_MAX_MS, playSound, SoundRef, stopSound } from "@/src/giftSound";
import { contrastInk, font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const PAD_COLORS = ["#B4475B", "#4F7FA8", "#5E9A6E", "#B0874A", "#7D62A8", "#3F9A9A", "#B5654A", "#6C7A8C"];

export type SoundSetup = { gift_sounds: Record<string, SoundRef>; pads: (SoundRef | null)[] };
export const useSoundSetup = () => useQuery({ queryKey: ["streamer-sounds"], queryFn: () => api<SoundSetup>("/streamer/sounds") });

// 8-pad sound board for the streamer. Everyone watching hears each tap.
export function SoundBoard({ sid, onPlayed }: { sid: string; onPlayed: (eventId: string) => void }) {
  const router = useRouter();
  const s = useStyles();
  const { colors } = useTheme();
  const setup = useSoundSetup();
  const pads = setup.data?.pads ?? [];
  const [playing, setPlaying] = useState<number | null>(null);
  const timer = useRef<any>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Tap to play (auto-stops after 10s), tap again to stop — for everyone watching.
  const tap = async (i: number, snd: SoundRef | null) => {
    if (!snd) return router.push("/sounds" as any);
    clearTimeout(timer.current);
    if (playing === i) {
      stopSound(snd);
      setPlaying(null);
      api<{ id: string }>(`/streams/${sid}/pad/${i}/stop`, { method: "POST" }).then((r) => onPlayed(r.id)).catch(() => {});
      return;
    }
    const prev = playing !== null ? pads[playing] : null;
    if (prev) { // switching pads: stop the old one for everyone too
      stopSound(prev);
      api<{ id: string }>(`/streams/${sid}/pad/${playing}/stop`, { method: "POST" }).then((r) => onPlayed(r.id)).catch(() => {});
    }
    try {
      const r = await api<{ id: string }>(`/streams/${sid}/pad/${i}`, { method: "POST" });
      onPlayed(r.id);
      playSound(snd, PAD_MAX_MS);
      setPlaying(i);
      timer.current = setTimeout(() => setPlaying(null), PAD_MAX_MS);
    } catch (e: any) { setPlaying(null); toast(e.message); }
  };
  return (
    <View testID="sound-board" style={s.wrap}>
      <View style={s.head}>
        <Text style={s.h}>Sound board · tap to play/stop · 10s max</Text>
        <Pressable testID="sound-board-edit" hitSlop={6} style={s.edit} onPress={() => router.push("/sounds" as any)}>
          <Icon name="create-outline" size={16} color={colors.onSurface} /><Text style={s.editText}>Change sounds</Text>
        </Pressable>
      </View>
      {setup.isLoading && <ActivityIndicator testID="sound-board-loading" color={colors.onSurface} />}
      <View style={s.grid}>
        {pads.map((p, i) => {
          const bg = PAD_COLORS[i % PAD_COLORS.length];
          const fg = contrastInk(bg);
          return (
            <Pressable key={i} testID={`sound-pad-${i}`} onPress={() => tap(i, p)} style={({ pressed }) => [s.pad, { backgroundColor: bg, opacity: pressed ? 0.7 : p ? 1 : 0.45 }, playing === i && s.padOn]}>
              <Icon name={!p ? "add" : playing === i ? "stop" : "musical-note"} size={18} color={fg} />
              <Text numberOfLines={2} style={[s.padText, { color: fg }]}>{p?.title ?? "Empty"}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { marginHorizontal: spacing.lg, marginBottom: spacing.sm, padding: spacing.md, borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, gap: spacing.sm },
  head: { flexDirection: "row", alignItems: "center" },
  h: { flex: 1, color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13 },
  edit: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 32 },
  editText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 12 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  pad: { width: "22.8%", aspectRatio: 1.25, borderRadius: radius.md, alignItems: "center", justifyContent: "center", padding: 4, minHeight: 48 },
  padOn: { borderWidth: 3, borderColor: c.onSurface },
  padText: { fontFamily: font, fontWeight: "700", fontSize: 11, textAlign: "center" },
}));
