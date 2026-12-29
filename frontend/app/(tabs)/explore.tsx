import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Linking, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Post, User } from "@/src/api";
import { AppWallpaper } from "@/src/components/Appearance";
import { OnlineStrip, TopLiveBanner } from "@/src/components/HomeBits";
import { PostCard } from "@/src/components/PostCard";
import { StreakLeaders } from "@/src/components/StreakLeaders";
import { SchemeGallery } from "@/src/components/SchemeGallery";
import { ScheduleCalendar } from "@/src/components/ScheduleCalendar";
import { Button, Empty, Header, Icon, Loading } from "@/src/components/ui";
import { tabBarSpace, usesNativeTabs } from "@/src/navigation";
import { getPlaybackBudget, useFeedPlayback } from "@/src/media/FeedPlayback";
import { useFeedVisibility } from "@/src/media/FeedVisibility";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type YtVideo = { id: string; title: string; channel: string; thumbnail?: string | null; views?: number | null; url: string };
type YtResp = { configured: boolean; items: YtVideo[]; error?: string };

// TikTok, Instagram and Facebook don't share their explore feeds, so these open in their own app/site.
// Brand colors stay the same in light and dark themes.
const OUTSIDE = [
  { id: "tiktok", label: "TikTok", icon: "logo-tiktok", url: "https://www.tiktok.com/explore" },
  { id: "instagram", label: "Instagram", icon: "logo-instagram", url: "https://www.instagram.com/explore/" },
  { id: "facebook", label: "Facebook", icon: "logo-facebook", url: "https://www.facebook.com/watch" },
  { id: "youtube", label: "YouTube", icon: "logo-youtube", url: "https://www.youtube.com/feed/trending" },
] as const;

const TABS = ["VlBΞ", "Schedule", "YouTube"] as const;
const LABEL = { "VlBΞ": "Trending", Schedule: "This week", YouTube: "YouTube" } as const;
const TAB_ID = { "VlBΞ": "vybe", Schedule: "schedule", YouTube: "youtube" } as const;

export default function Explore() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottom = (tabBarSpace(insets.bottom)) + spacing.xl;
  const [tab, setTab] = useState<(typeof TABS)[number]>("VlBΞ");
  const focused = useIsFocused();
  const playback = useFeedPlayback();
  const budget = getPlaybackBudget(playback.dataSaver, playback.pressure);
  const vybe = useQuery({ queryKey: ["explore-vybe"], queryFn: () => api<Post[]>("/explore/vybe"), enabled: tab === "VlBΞ" });
  const vybeIds = useMemo(() => (vybe.data ?? []).map((p) => p.post_id), [vybe.data]);
  const visibility = useFeedVisibility(vybeIds, focused && tab === "VlBΞ", budget.preloadNeighbors);
  const yt = useQuery({ queryKey: ["explore-youtube"], queryFn: () => api<YtResp>("/explore/youtube"), staleTime: 10 * 60000 });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<User[]>("/users") });
  const topics = useQuery({ queryKey: ["topics"], queryFn: () => api<{ id: string; label: string }[]>("/topics"), staleTime: Infinity });
  const buddies = [...(users.data ?? [])].sort((a, b) => Number(b.online) - Number(a.online) || Number(b.is_following) - Number(a.is_following));
  // YouTube trending only shows once it's set up and working
  const tabs = TABS.filter((t) => t !== "YouTube" || (yt.data?.configured === true && !yt.data?.error));
  // eslint-disable-next-line react-hooks/set-state-in-effect -- redirect away from YouTube when it is unavailable
  useEffect(() => { if (tab === "YouTube" && yt.data && (!yt.data.configured || yt.data.error)) setTab("VlBΞ"); }, [tab, yt.data]);

  const head = (
    <View style={{ gap: spacing.md }}>
      <TopLiveBanner />
      <OnlineStrip users={buddies} />
      {!!(topics.data ?? []).length && (
        <View style={{ gap: spacing.sm }}>
          <Text style={[s.topicTitle, { color: colors.muted }]}>Trending topics</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }} testID="discover-topics">
            {(topics.data ?? []).map((t) => (
              <Pressable key={t.id} testID={`discover-topic-${t.id}`} style={[s.topicChip, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]} onPress={() => router.push(`/tribe/${t.id}` as any)}>
                <Text style={[s.topicText, { color: colors.onSurface }]}>#{t.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
      <StreakLeaders />
      <SchemeGallery />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.outRow}>
        {OUTSIDE.map((o) => (
          <Pressable key={o.id} testID={`explore-open-${o.id}`} style={[s.outBtn, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]} onPress={() => Linking.openURL(o.url)}>
            <Icon name={o.icon as any} size={18} color={colors.onSurface} />
            <Text style={[s.outText, { color: colors.onSurface }]}>{o.label} explore</Text>
            <Icon name="open-outline" size={14} color={colors.onSurface} />
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.segment}>
        {tabs.map((t) => (
          <Pressable key={t} testID={`explore-tab-${TAB_ID[t]}`} onPress={() => setTab(t)} style={[s.seg, tab === t && { backgroundColor: colors.brandPrimary, borderColor: colors.brandPrimary }]}>
            <Text style={[s.segText, tab === t && { color: colors.onBrandPrimary }]}>{LABEL[t]}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <View testID="explore-screen" style={s.root}>
      <AppWallpaper />
      <Header large title="Discover" />
      {tab === "Schedule" ? <ScheduleCalendar head={head} bottom={bottom} /> : tab === "VlBΞ" ? (
        <FlatList
          testID="explore-vybe-list"
          data={vybe.data ?? []}
          keyExtractor={(p) => p.post_id}
          extraData={`${visibility.activeId ?? ""}|${budget.preloadNeighbors}`}
          ListHeaderComponent={head}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: bottom }}
          onScroll={visibility.onScroll}
          scrollEventThrottle={32}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={5}
          updateCellsBatchingPeriod={40}
          refreshControl={<RefreshControl refreshing={vybe.isRefetching} onRefresh={() => { vybe.refetch(); }} />}
          ListEmptyComponent={vybe.isLoading ? <Loading /> : vybe.isError
            ? <Empty icon="cloud-offline-outline" title="Couldn't load Explore" action={<Button title="Retry" onPress={() => vybe.refetch()} />} />
            : <Empty icon="compass-outline" title="Nothing trending yet" subtitle="Post something and it could show up here!" />}
          renderItem={({ item, index }) => (
            <View ref={(node) => visibility.registerItem(item.post_id, node)} collapsable={false} onLayout={visibility.measure}>
              <PostCard post={item} active={visibility.activeId === item.post_id} preload={visibility.isNear(index)} mediaRef={visibility.getMediaRef(item.post_id)} />
            </View>
          )}
        />
      ) : (
        <FlatList
          testID="explore-youtube-list"
          data={yt.data?.items ?? []}
          keyExtractor={(v) => v.id}
          ListHeaderComponent={head}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: bottom }}
          refreshControl={<RefreshControl refreshing={yt.isRefetching} onRefresh={() => { yt.refetch(); }} />}
          ListEmptyComponent={yt.isLoading ? <Loading /> : (
            <Empty testID="explore-youtube-empty" icon="logo-youtube" title="Couldn't load YouTube trending" subtitle={yt.data?.error}
              action={<Button title="Retry" onPress={() => yt.refetch()} />} />
          )}
          renderItem={({ item }) => (
            <Pressable testID={`yt-video-${item.id}`} style={s.yt} onPress={() => Linking.openURL(item.url)}>
              {item.thumbnail ? <Image source={{ uri: item.thumbnail }} style={s.thumb} contentFit="cover" /> : <View style={s.thumb} />}
              <View style={{ padding: spacing.md, gap: 2 }}>
                <Text numberOfLines={2} style={s.ytTitle}>{item.title}</Text>
                <Text numberOfLines={1} style={s.ytMeta}>{item.channel}{item.views != null ? ` · ${item.views.toLocaleString("en-US")} views` : ""}</Text>
              </View>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  outRow: { gap: spacing.sm },
  outBtn: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: spacing.md, minHeight: 44, borderRadius: radius.pill, borderWidth: 1 },
  outText: { fontFamily: font, fontWeight: "800", fontSize: 13 },
  segment: { flexDirection: "row", gap: spacing.sm },
  seg: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  segText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  yt: { backgroundColor: c.surface, borderRadius: radius.lg, overflow: "hidden", borderWidth: 2, borderColor: c.onSurface },
  thumb: { width: "100%", aspectRatio: 16 / 9, backgroundColor: c.surfaceTertiary },
  ytTitle: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  ytMeta: { fontFamily: font, fontSize: 12, color: c.muted },
  topicTitle: { fontFamily: font, fontWeight: "800", fontSize: 12, textTransform: "uppercase", letterSpacing: 0.8 },
  topicChip: { minHeight: 38, paddingHorizontal: spacing.lg, borderRadius: radius.pill, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  topicText: { fontFamily: font, fontWeight: "800", fontSize: 13 },
}));
