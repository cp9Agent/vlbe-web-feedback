import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";

import { AppWallpaper } from "@/src/components/Appearance";
import { useAuth } from "@/src/auth";
import { useState } from "react";
import { Dimensions, FlatList, Platform, Pressable, RefreshControl, Text, View } from "react-native";

import { LivePreview, useHoverPeek } from "@/src/components/LivePreview";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, Stream } from "@/src/api";
import { Avatar, Button, Empty, Header, Loading } from "@/src/components/ui";
import { tabBarSpace, usesNativeTabs } from "@/src/navigation";
import { font, makeStyles, radius, spacing } from "@/src/theme";

const W = (Dimensions.get("window").width - spacing.lg * 2 - spacing.md) / 2;

export function LiveBadge({ viewers }: { viewers?: number }) {
  const s = useStyles();
  return (
    <View style={s.badgeRow}>
      <View style={s.live}><Text style={s.liveText}>LIVE</Text></View>
      {viewers !== undefined && <View style={s.viewers}><Text style={s.viewersText}>{viewers.toLocaleString("en-US")} watching</Text></View>}
    </View>
  );
}

export default function Live() {
  const s = useStyles();
  const router = useRouter();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const bottomChrome = tabBarSpace(insets.bottom);
  const [peek, setPeek] = useState<Stream | null>(null);
  const hover = useHoverPeek<Stream>(setPeek);
  const q = useQuery({ queryKey: ["streams"], queryFn: () => api<Stream[]>("/streams"), refetchInterval: 15000 });

  return (
    <View style={s.root}>
      <AppWallpaper />
      <LivePreview stream={peek} onClose={() => setPeek(null)} />
      <Header large title="Live" right={user?.is_minor ? undefined : <Button testID="go-live-button" title="Go Live" icon="radio" onPress={() => router.push("/stream/new")} style={{ height: 40, paddingHorizontal: spacing.lg, marginRight: spacing.sm }} />} />
      {q.isLoading ? <Loading /> : (
        <FlatList
          testID="live-streams-grid"
          data={q.data ?? []}
          numColumns={2}
          keyExtractor={(i) => i.stream_id}
          columnWrapperStyle={{ gap: spacing.md }}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: bottomChrome + spacing.lg }}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} />}
          ListEmptyComponent={q.isError
            ? <Empty icon="cloud-offline-outline" title="Failed to load streams" action={<Button title="Retry" onPress={() => q.refetch()} />} />
            : <Empty icon="videocam-outline" title="No streams live" subtitle="Be the first to go live!" />}
          renderItem={({ item, index }) => (
            <Animated.View entering={FadeInDown.delay(index * 60)}>
              <Pressable testID={`stream-card-${item.stream_id}`} style={({ pressed }) => [s.card, { opacity: pressed ? 0.85 : 1 }]} onPress={() => { hover.cancel(); router.push(`/stream/${item.stream_id}` as any); }}
                onLongPress={() => setPeek(item)} delayLongPress={350} onHoverIn={Platform.OS === "web" ? () => hover.onHoverIn(item) : undefined} onHoverOut={hover.onHoverOut}>
                <View>
                  {item.cover ? <Image source={imgSrc(item.cover)} style={s.thumb} contentFit="cover" transition={200} /> : <View style={[s.thumb, s.thumbFallback]} />}
                  <LinearGradient colors={["transparent", "rgba(0,0,0,0.6)"]} style={s.thumbScrim} />
                  <View style={s.badgePos}><LiveBadge /></View>
                  <Text style={s.thumbViewers}>{item.viewers.toLocaleString("en-US")} viewers</Text>
                </View>
                <View style={s.info}>
                  <Avatar uri={item.host.avatar} name={item.host.name} size={28} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={2} style={s.title}>{item.title}</Text>
                    <Text numberOfLines={1} style={s.meta}>{item.host.username} · {item.category}</Text>
                  </View>
                </View>
              </Pressable>
            </Animated.View>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  card: { width: W },
  thumb: { width: W, height: W * 1.25, borderRadius: radius.md, backgroundColor: c.surfaceTertiary },
  thumbFallback: { backgroundColor: c.surfaceInverse },
  thumbScrim: { position: "absolute", left: 0, right: 0, bottom: 0, height: 60, borderBottomLeftRadius: radius.md, borderBottomRightRadius: radius.md },
  badgePos: { position: "absolute", top: spacing.sm, left: spacing.sm },
  thumbViewers: { position: "absolute", bottom: spacing.sm, left: spacing.sm, color: c.onSurface, backgroundColor: c.surface, borderRadius: radius.sm, paddingHorizontal: spacing.xs, overflow: "hidden", fontFamily: font, fontWeight: "700", fontSize: 12 },
  info: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  title: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  meta: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: 2 },
  badgeRow: { flexDirection: "row", gap: spacing.xs, alignItems: "center" },
  live: { backgroundColor: c.live, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  liveText: { color: c.onLive, fontFamily: font, fontWeight: "800", fontSize: 11, letterSpacing: 0.5 },
  viewers: { backgroundColor: c.scrim, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  viewersText: { color: c.onSurface, backgroundColor: c.surface, borderRadius: radius.sm, paddingHorizontal: spacing.xs, overflow: "hidden", fontFamily: font, fontWeight: "600", fontSize: 11 },
}));
