import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import { api, imgSrc } from "@/src/api";
import { Icon } from "@/src/components/ui";
import { fmtTime, type LoopzPost } from "@/src/loopz";
import { font, radius, spacing, useTheme } from "@/src/theme";

// Recommended LOOPZ strip inside Create. Opens the full-screen LOOPZ feed at that loop.
export function LoopzRow() {
  const router = useRouter();
  const { colors } = useTheme();
  const q = useQuery({
    queryKey: ["loopz-create"],
    queryFn: () => api<{ items: LoopzPost[] }>("/loopz/feed?tab=foryou&limit=8"),
    staleTime: 60_000,
  });
  const items = (q.data?.items ?? []).filter((p) => p && p.post_id);
  if (!items.length) return null;
  return (
    <View testID="create-loopz-row">
      <View style={s.head}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View style={[s.badge, { backgroundColor: colors.brandPrimary }]}><Icon name="film" size={14} color={colors.onBrandPrimary} /></View>
          <Text style={[s.title, { color: colors.onSurface }]}>LOOPZ for you</Text>
        </View>
        <Pressable testID="create-loopz-see-all" accessibilityRole="button" accessibilityLabel="Open the LOOPZ feed" onPress={() => router.push("/loopz" as any)} style={s.seeAll}>
          <Text style={[s.seeAllText, { color: colors.onSurfaceSecondary }]}>See all</Text>
          <Icon name="chevron-forward" size={14} color={colors.onSurfaceSecondary} />
        </Pressable>
      </View>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(p) => p.post_id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}
        renderItem={({ item }) => {
          const src = imgSrc(item.thumbnail || item.image);
          const author = item.author?.username || item.author?.name || "creator";
          const sound = item.loopz?.sound?.title;
          const dur = item.loopz?.mode === "quick" ? 6 : undefined;
          return (
            <Pressable testID={`create-loopz-card-${item.post_id}`} accessibilityRole="button" accessibilityLabel={`Open LOOPZ by ${author}`}
              onPress={() => router.push(`/loopz?start=${item.post_id}` as any)}
              style={({ pressed }) => [s.card, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }, pressed && { opacity: 0.8 }]}>
              <View style={s.thumbWrap}>
                {!!src && <Image source={src} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />}
                <View style={s.shade} />
                {item.kind === "loopz" && item.loopz?.mode === "quick" && (
                  <View style={[s.quick, { backgroundColor: colors.brandPrimary }]}><Icon name="repeat" size={10} color={colors.onBrandPrimary} /><Text style={[s.quickText, { color: colors.onBrandPrimary }]}>QUICK LOOP</Text></View>
                )}
                <View style={[s.play, { backgroundColor: colors.surface + "D9" }]}><Icon name="play" size={18} color={colors.onSurface} /></View>
                {!!dur && <Text style={[s.dur, { color: colors.onSurface, backgroundColor: colors.surface + "CC" }]}>{fmtTime(dur)}</Text>}
                <View style={[s.meta, { backgroundColor: colors.surface + "E6" }]}>
                  <Text numberOfLines={1} style={[s.author, { color: colors.onSurface }]}>@{author}</Text>
                  {!!sound && (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                      <Icon name="musical-notes" size={11} color={colors.onSurface} />
                      <Text numberOfLines={1} style={[s.sound, { color: colors.onSurface }]}>{sound}</Text>
                    </View>
                  )}
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  title: { fontFamily: font, fontWeight: "900", fontSize: 16 },
  badge: { width: 26, height: 26, borderRadius: 9, alignItems: "center", justifyContent: "center" },
  seeAll: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 6, paddingLeft: 10 },
  seeAllText: { fontFamily: font, fontWeight: "800", fontSize: 12 },
  card: { width: 126, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  thumbWrap: { width: "100%", aspectRatio: 9 / 16, justifyContent: "flex-end" },
  shade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.12)" },
  play: { position: "absolute", alignSelf: "center", top: "42%", width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  quick: { position: "absolute", top: 6, left: 6, flexDirection: "row", alignItems: "center", gap: 3, borderRadius: 8, paddingHorizontal: 5, paddingVertical: 2 },
  quickText: { fontFamily: font, fontWeight: "900", fontSize: 8 },
  dur: { position: "absolute", top: 8, right: 7, fontFamily: font, fontWeight: "800", fontSize: 10, paddingHorizontal: 5, borderRadius: 6, overflow: "hidden" },
  meta: { padding: 7, gap: 2 },
  author: { fontFamily: font, fontWeight: "800", fontSize: 11 },
  sound: { fontFamily: font, fontWeight: "600", fontSize: 10, flexShrink: 1 },
});
