import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Gift } from "@/src/api";
import { useAuth } from "@/src/auth";
import { SoundPicker } from "@/src/components/SoundPicker";
import { useSoundSetup } from "@/src/components/SoundBoard";
import { Header, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { playGiftSound, playSound } from "@/src/giftSound";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Target = { kind: "pad"; i: number } | { kind: "gift"; g: Gift };

// Streamer: choose the sound for each gift and each of the 8 sound board pads.
export default function SoundsScreen() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const setup = useSoundSetup();
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<{ gifts: Gift[] }>("/gifts/catalog"), staleTime: Infinity });
  const [target, setTarget] = useState<Target | null>(null);

  const pick = async (soundId: string | null) => {
    const t = target!;
    setTarget(null);
    try {
      if (t.kind === "pad") await api("/streamer/pad", { method: "PUT", body: { pad: t.i, sound_id: soundId } });
      else await api("/streamer/gift-sound", { method: "PUT", body: { gift_id: t.g.id, sound_id: soundId } });
      toast(soundId ? "Sound set" : t.kind === "pad" ? "Pad cleared" : "Back to the default gift sound");
      qc.invalidateQueries({ queryKey: ["streamer-sounds"] });
    } catch (e: any) { toast(e.message); }
  };

  if (user?.is_minor) {
    return <View style={s.root}><Header title="Sounds" left={<IconButton name="chevron-back" onPress={() => router.back()} />} /><Text style={s.empty}>Live sounds are for streamers 18 and up.</Text></View>;
  }
  const pads = setup.data?.pads ?? [];
  return (
    <View style={s.root}>
      <Header title="Gift & sound board sounds" left={<IconButton testID="sounds-back" name="chevron-back" onPress={() => router.back()} />} />
      {setup.isLoading ? <Loading /> : (
        <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl, gap: spacing.sm }}>
          <Text style={s.section}>Sound board</Text>
          <Text style={s.hint}>8 pads you can tap during your live. Everyone watching hears them.</Text>
          <View style={s.grid}>
            {Array.from({ length: 8 }).map((_, i) => {
              const p = pads[i];
              return (
                <Pressable key={i} testID={`edit-pad-${i}`} style={s.pad} onPress={() => setTarget({ kind: "pad", i })}>
                  <Text style={s.padNum}>Pad {i + 1}</Text>
                  <Text numberOfLines={2} style={s.padTitle}>{p?.title ?? "Empty"}</Text>
                  {!!p && <Pressable testID={`preview-pad-${i}`} hitSlop={6} onPress={() => playSound(p)} style={s.mini}><Icon name="play" size={14} color={colors.onSurface} /></Pressable>}
                </Pressable>
              );
            })}
          </View>

          <Text style={[s.section, { marginTop: spacing.lg }]}>Gift sounds</Text>
          <Text style={s.hint}>Pick the sound viewers hear when they send you each gift on your live.</Text>
          {(catalog.data?.gifts ?? []).map((g) => {
            const custom = setup.data?.gift_sounds?.[g.id];
            return (
              <Pressable key={g.id} testID={`edit-gift-sound-${g.id}`} style={s.row} onPress={() => setTarget({ kind: "gift", g })}>
                <View style={s.giftIcon}><Icon name={g.icon as any} size={20} color={colors.onSurface} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.title}>{g.name}</Text>
                  <Text numberOfLines={1} style={s.hint}>{custom ? `🎵 ${custom.title}` : "Default gift sound"}</Text>
                </View>
                <Pressable testID={`preview-gift-sound-${g.id}`} hitSlop={6} style={s.mini} onPress={() => (custom ? playSound(custom) : playGiftSound(g))}>
                  <Icon name="play" size={14} color={colors.onSurface} />
                </Pressable>
                <Icon name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      <SoundPicker visible={!!target} onClose={() => setTarget(null)} onPick={pick}
        title={target?.kind === "pad" ? `Sound for pad ${target.i + 1}` : target ? `Sound for ${target.g.name}` : ""}
        canReset={target?.kind === "pad" ? "Leave this pad empty" : target ? "Use the default gift sound" : undefined} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  empty: { fontFamily: font, color: c.muted, textAlign: "center", marginTop: spacing.xxl },
  section: { fontFamily: font, fontWeight: "800", fontSize: 17, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 13, color: c.muted },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.sm },
  pad: { width: "48%", minHeight: 72, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary, padding: spacing.md, justifyContent: "center" },
  padNum: { fontFamily: font, fontSize: 11, fontWeight: "700", color: c.muted },
  padTitle: { fontFamily: font, fontSize: 14, fontWeight: "700", color: c.onSurface, paddingRight: 36 },
  mini: { position: "absolute", right: spacing.sm, top: spacing.sm, width: 32, height: 32, borderRadius: 16, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 60, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: c.divider },
  giftIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
}));
