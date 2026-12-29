import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useIsFocused, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppWallpaper } from "@/src/components/Appearance";
import { api, Post } from "@/src/api";
import { PostCard } from "@/src/components/PostCard";
import { HomeMenu } from "@/src/components/HomeMenu";
import { GlimpsesRow } from "@/src/components/GlimpsesRow";
import { Button, Empty, Header, Loading } from "@/src/components/ui";
import { tabBarSpace } from "@/src/navigation";
import { onTabScroll } from "@/src/glass/TabBar";
import { getPlaybackBudget, useFeedPlayback } from "@/src/media/FeedPlayback";
import { useFeedVisibility } from "@/src/media/FeedVisibility";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

// Simplified Home: minimal header, Your Glimpse + Away Message, followed Glimpses, and the content feed.
// Everything else lives in the bottom navigation (Discover, Create, Worlds, Profile).
export default function Home() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const bottomChrome = tabBarSpace(insets.bottom);
  const [feedTab, setFeedTab] = useState<"foryou" | "following">("foryou");
  const focused = useIsFocused();
  const feed = useQuery({ queryKey: ["feed", feedTab], queryFn: () => api<Post[]>(feedTab === "following" ? "/feed?following=1" : "/feed") });
  const playback = useFeedPlayback();
  const budget = getPlaybackBudget(playback.dataSaver, playback.pressure);
  const ids = useMemo(() => (feed.data ?? []).map((p) => p.post_id), [feed.data]);
  const visibility = useFeedVisibility(ids, focused, budget.preloadNeighbors);

  const top = (
    <View>
      <GlimpsesRow />
      <View testID="home-feed-tabs" style={s.feedTabs}>
        {([["foryou", "For You"], ["following", "Following"]] as const).map(([k, label]) => {
          const on = feedTab === k;
          return (
            <Pressable key={k} testID={`home-feed-${k}`} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setFeedTab(k)}
              style={[s.feedTab, { borderColor: on ? colors.brandPrimary : colors.border, backgroundColor: on ? colors.brandPrimary : "transparent" }]}>
              <Text style={[s.feedTabText, { color: on ? colors.onBrandPrimary : colors.onSurfaceSecondary }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={s.root}>
      <AppWallpaper />
      <Header large title="VlBΞ" right={<HomeMenu />} />
      {feed.isLoading ? <Loading /> : feed.isError ? (
        <Empty icon="cloud-offline-outline" title="Couldn't load your feed" action={<Button title="Retry" onPress={() => feed.refetch()} />} />
      ) : (
        <FlatList
          testID="home-feed-list"
          style={s.list}
          data={feed.data}
          keyExtractor={(p) => p.post_id}
          extraData={`${visibility.activeId ?? ""}|${budget.preloadNeighbors}`}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          windowSize={5}
          updateCellsBatchingPeriod={40}
          renderItem={({ item, index }) => (
            <View ref={(node) => visibility.registerItem(item.post_id, node)} collapsable={false} onLayout={visibility.measure}>
              <PostCard post={item} active={visibility.activeId === item.post_id} preload={visibility.isNear(index)} mediaRef={visibility.getMediaRef(item.post_id)} />
            </View>
          )}
          ListHeaderComponent={top}
          contentContainerStyle={{ paddingBottom: bottomChrome + spacing.lg }}
          onScroll={(e) => { onTabScroll(e); visibility.onScroll(); }}
          scrollEventThrottle={32}
          refreshControl={<RefreshControl refreshing={feed.isRefetching} onRefresh={() => { feed.refetch(); qc.invalidateQueries({ queryKey: ["glimpse-feed"] }); }} />}
          ListEmptyComponent={feedTab === "following"
            ? <Empty icon="people-outline" title="No posts from people you follow yet" subtitle="Find creators in Discover." action={<Button title="Open Discover" onPress={() => router.push("/(tabs)/explore" as any)} />} />
            : <Empty icon="camera-outline" title="No posts yet" subtitle="Share your first photo or video." action={<Button title="Create post" onPress={() => router.push("/post/new" as any)} />} />}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  list: { backgroundColor: "transparent" },
  feedTabs: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  feedTab: { minHeight: 38, paddingHorizontal: spacing.lg, borderRadius: 19, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  feedTabText: { fontFamily: font, fontWeight: "800", fontSize: 13 },
}));
