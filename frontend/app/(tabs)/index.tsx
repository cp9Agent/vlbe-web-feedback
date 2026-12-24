import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppWallpaper } from "@/src/components/Appearance";
import { api, Post, User } from "@/src/api";
import { PostCard } from "@/src/components/PostCard";
import { AlertsBell } from "@/src/components/AlertsBell";
import { OnlineStrip, QuickActions, TopLiveBanner } from "@/src/components/HomeBits";
import { AbstractBackground } from "@/src/components/Pop";
import { Button, Empty, Header, IconButton, Loading } from "@/src/components/ui";
import { tabBarSpace, usesNativeTabs } from "@/src/navigation";
import { onTabScroll } from "@/src/glass/TabBar";
import { useAuth } from "@/src/auth";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

export default function Home() {
  const { user } = useAuth();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const bottomChrome = tabBarSpace(insets.bottom);
  const [topic, setTopic] = useState<string | null>(null);
  const feed = useQuery({ queryKey: ["feed", topic], queryFn: () => api<Post[]>(topic ? `/feed?topic=${topic}` : "/feed") });
  const topics = useQuery({ queryKey: ["topics"], queryFn: () => api<{ id: string; label: string }[]>("/topics"), staleTime: Infinity });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<User[]>("/users") });
  const buddies = [...(users.data ?? [])].sort((a, b) => Number(b.online) - Number(a.online) || Number(b.is_following) - Number(a.is_following));

  const top = (
    <View>
      <QuickActions />
      <TopLiveBanner />
      <OnlineStrip users={buddies} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.topics} testID="topic-chips">
        {[{ id: "", label: "For you" }, ...(topics.data ?? [])].map((t) => {
          const on = (topic ?? "") === t.id;
          return (
            <Pressable key={t.id || "all"} testID={`topic-chip-${t.id || "all"}`} onPress={() => setTopic(t.id || null)} style={[s.topic, on && { backgroundColor: colors.accent1 }]}>
              <Text style={[s.topicText, on && { color: colors.onAccent }]}>{t.id ? `#${t.id}` : t.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={s.root}>
      <AppWallpaper />
      <AbstractBackground />
      <Header large title="VlBΞ" right={
        <>
          <IconButton testID="header-feedback-button" name="bulb-outline" onPress={() => router.push("/feedback" as any)} />
          <AlertsBell />
          <IconButton testID="header-new-post-button" name="add-circle-outline" onPress={() => router.push("/post/new")} />
          <IconButton testID="header-messages-button" name="paper-plane-outline" onPress={() => router.push("/buddies")} />
          {!user?.is_minor && <IconButton testID="header-wallet-button" name="wallet-outline" onPress={() => router.push("/wallet")} />}
        </>
      } />
      {feed.isLoading ? <Loading /> : feed.isError ? (
        <Empty icon="cloud-offline-outline" title="Couldn't load your feed" action={<Button title="Retry" onPress={() => feed.refetch()} />} />
      ) : (
        <FlatList
          testID="home-feed-list"
          style={s.list}
          data={feed.data}
          keyExtractor={(p) => p.post_id}
          renderItem={({ item }) => <PostCard post={item} />}
          ListHeaderComponent={top}
          contentContainerStyle={{ paddingBottom: bottomChrome + spacing.lg }}
          onScroll={onTabScroll}
          scrollEventThrottle={32}
          refreshControl={<RefreshControl refreshing={feed.isRefetching} onRefresh={() => { feed.refetch(); users.refetch(); qc.invalidateQueries({ queryKey: ["streams"] }); }} />}
          ListEmptyComponent={topic ? <Empty icon="pricetag-outline" title={`No #${topic} posts yet`} subtitle="Be the first to post one!" /> : <Empty icon="camera-outline" title="Follow friends to see posts" subtitle="Or share your first photo." action={<Button title="Create post" onPress={() => router.push("/post/new")} />} />}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  list: { backgroundColor: "transparent" },
  topics: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  topic: { minHeight: 36, flexShrink: 0, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: 18, backgroundColor: c.surface },
  topicText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
}));
