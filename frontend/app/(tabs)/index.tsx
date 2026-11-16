import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Post, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { PostCard } from "@/src/components/PostCard";
import { Avatar, Button, Empty, Header, IconButton, Loading } from "@/src/components/ui";
import { usesNativeTabs } from "@/src/navigation";
import { font, makeStyles, spacing } from "@/src/theme";

export default function Home() {
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const feed = useQuery({ queryKey: ["feed"], queryFn: () => api<Post[]>("/feed") });
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<User[]>("/users") });
  const buddies = [...(users.data ?? [])].sort((a, b) => Number(b.online) - Number(a.online) || Number(b.is_following) - Number(a.is_following));

  const stories = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.stories}>
      <Pressable testID="story-add-post" style={s.story} onPress={() => router.push("/post/new")}>
        <Avatar uri={user?.avatar} name={user?.name} size={60} />
        <View style={s.plus}><Text style={s.plusText}>+</Text></View>
        <Text numberOfLines={1} style={s.storyName}>You</Text>
      </Pressable>
      {buddies.map((u) => (
        <Pressable key={u.user_id} testID={`story-${u.user_id}`} style={s.story} onPress={() => router.push(`/user/${u.user_id}` as any)}>
          <Avatar uri={u.avatar} name={u.name} size={60} ring={u.online} />
          <Text numberOfLines={1} style={s.storyName}>{u.username}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );

  return (
    <View style={s.root}>
      <Header large title="BuddyStream" right={
        <>
          <IconButton testID="header-new-post-button" name="add-circle-outline" onPress={() => router.push("/post/new")} />
          <IconButton testID="header-messages-button" name="paper-plane-outline" onPress={() => router.push("/buddies")} />
        </>
      } />
      {feed.isLoading ? <Loading /> : feed.isError ? (
        <Empty icon="cloud-offline-outline" title="Couldn't load your feed" action={<Button title="Retry" onPress={() => feed.refetch()} />} />
      ) : (
        <FlatList
          testID="home-feed-list"
          data={feed.data}
          keyExtractor={(p) => p.post_id}
          renderItem={({ item }) => <PostCard post={item} />}
          ListHeaderComponent={stories}
          contentContainerStyle={{ paddingBottom: bottomChrome + spacing.lg }}
          refreshControl={<RefreshControl refreshing={feed.isRefetching} onRefresh={() => { feed.refetch(); users.refetch(); }} />}
          ListEmptyComponent={<Empty icon="camera-outline" title="Follow friends to see posts" subtitle="Or share your first photo." action={<Button title="Create post" onPress={() => router.push("/post/new")} />} />}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  stories: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: spacing.lg, borderBottomWidth: 0.5, borderBottomColor: c.border, marginBottom: spacing.sm },
  story: { alignItems: "center", width: 68, gap: spacing.xs },
  storyName: { fontFamily: font, fontSize: 12, color: c.onSurfaceSecondary, maxWidth: 68 },
  plus: { position: "absolute", top: 42, right: 2, width: 22, height: 22, borderRadius: 11, backgroundColor: c.brandPrimary, borderWidth: 2, borderColor: c.surface, alignItems: "center", justifyContent: "center" },
  plusText: { color: c.onBrandPrimary, fontWeight: "800", fontSize: 14, lineHeight: 16 },
}));
