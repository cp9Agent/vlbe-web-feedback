import { useQuery } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { AwayMessageSheet } from "@/src/components/Presence";
import { presenceOf } from "@/src/presence";
import { Avatar, Icon } from "@/src/components/ui";
import { glassHaptic } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { GlimpseGroup, RING } from "@/src/glimpses";
import { font, spacing, useTheme } from "@/src/theme";

export const useGlimpseFeed = () => useQuery({ queryKey: ["glimpse-feed"], queryFn: () => api<GlimpseGroup[]>("/glimpses/feed"), refetchInterval: 60000 });

// Horizontal Glimpses row at the top of Home. Ring: gold = unseen, green = Close Friends, red = live now, grey = seen.
export function GlimpsesRow() {
  const router = useRouter();
  const m = useMaterial();
  const { colors } = useTheme();
  const q = useGlimpseFeed();
  const { user } = useAuth();
  const [awayOpen, setAwayOpen] = useState(false);
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const away = user?.away_message;
  const pc = presenceOf(user?.status_choice ?? "online");
  const awayChip = (
    <Pressable testID="home-away-message" accessibilityRole="button" accessibilityLabel={away ? `Your away message: ${away}. Tap to edit` : "Set an away message"}
      onPress={() => setAwayOpen(true)} style={[st.away, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
      <View>
        <Avatar uri={user?.avatar} name={user?.name} size={30} />
        <View style={[st.awayDot, { backgroundColor: pc.color, borderColor: m.fillSolid, boxShadow: `0px 0px 6px ${pc.color}` } as any]} />
      </View>
      <Text numberOfLines={3} style={[st.awayText, { color: away ? m.text : m.textMuted }]}>{away || "Set an away message…"}</Text>
    </Pressable>
  );
  return (
    <>
    <AwayMessageSheet visible={awayOpen} onClose={() => setAwayOpen(false)} />
    <FlatList testID="glimpses-row" horizontal data={rows} keyExtractor={(r) => r.user.user_id} showsHorizontalScrollIndicator={false}
      contentContainerStyle={st.row} initialNumToRender={8} windowSize={5}
      renderItem={({ item: r }) => {
        if (r.is_me) return <View style={{ flexDirection: "row", gap: spacing.md }}>{ringItem(r)}{awayChip}</View>;
        return ringItem(r);
      }} />
    </>
  );

  function ringItem(r: GlimpseGroup) {
        const live = !!r.live_stream_id;
        const ring = live ? RING.live : !r.glimpses.length ? null : r.has_unseen ? (r.close ? RING.close : RING.unseen) : RING.seen;
        const label = r.is_me ? "Your Glimpse" : r.user.username || r.user.name;
        const open = () => {
          glassHaptic();
          if (r.is_me && !r.glimpses.length) return router.push("/glimpse/new" as any);
          if (!r.glimpses.length && live) return router.push(`/stream/${r.live_stream_id}` as any);
          router.push(`/glimpse/${r.user.user_id}` as any);
        };
        return (
          <Pressable testID={`glimpse-ring-${r.user.user_id}`} accessibilityRole="button"
            accessibilityLabel={`${label}${live ? ", live now" : ""}${r.has_unseen ? ", new Glimpse" : ""}${r.close ? ", Close Friends" : ""}`}
            onPress={open} onLongPress={r.is_me ? () => router.push("/glimpse/new" as any) : undefined} style={st.item}>
            <View>
              {ring ? (
                <LinearGradient colors={ring as any} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={st.ring}>
                  <View style={[st.gap, { backgroundColor: m.fillSolid }]}><Avatar uri={r.user.avatar} name={r.user.name} size={58} /></View>
                </LinearGradient>
              ) : <View style={[st.ring, { borderWidth: 1, borderColor: m.edge }]}><View style={[st.gap, { backgroundColor: m.fillSolid }]}><Avatar uri={r.user.avatar} name={r.user.name} size={58} /></View></View>}
              {live && <View style={[st.liveTag, { backgroundColor: colors.live }]}><Text style={[st.liveText, { color: colors.onLive }]}>LIVE</Text></View>}
              {r.is_me && (
                <Pressable testID="glimpse-add-button" accessibilityLabel="Create a Glimpse" hitSlop={12} onPress={() => router.push("/glimpse/new" as any)} style={[st.add, { backgroundColor: colors.brandPrimary, borderColor: m.fillSolid }]}>
                  <Icon name="add" size={16} color={colors.onBrandPrimary} />
                </Pressable>
              )}
            </View>
            <Text numberOfLines={1} style={[st.name, { color: m.text }]}>{label}</Text>
          </Pressable>
        );
  }
}

const st = StyleSheet.create({
  away: { width: 132, height: 70, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, alignSelf: "flex-start" },
  awayDot: { position: "absolute", right: -1, bottom: -1, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
  awayText: { flex: 1, fontFamily: font, fontWeight: "600", fontSize: 11, lineHeight: 14 },
  row: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: spacing.md },
  item: { width: 72, alignItems: "center", gap: 4 },
  ring: { width: 70, height: 70, borderRadius: 35, alignItems: "center", justifyContent: "center" },
  gap: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  liveTag: { position: "absolute", bottom: -4, alignSelf: "center", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  liveText: { fontFamily: font, fontWeight: "900", fontSize: 9, letterSpacing: 0.5 },
  add: { position: "absolute", right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  name: { fontFamily: font, fontWeight: "700", fontSize: 11, maxWidth: 72 },
});
