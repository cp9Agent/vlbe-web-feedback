import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Dimensions, FlatList, Pressable, RefreshControl, Text, View } from "react-native";

import { api, imgSrc, Post, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar, Button, Empty, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type Profile = User & { followers: number; following: number; posts_count: number; is_following: boolean; is_me: boolean };
const TILE = (Dimensions.get("window").width - 4) / 3;

export function ProfileView({ uid, bottomPad = 0 }: { uid: string; bottomPad?: number }) {
  const s = useStyles();
  const router = useRouter();
  const qc = useQueryClient();
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const prof = useQuery({ queryKey: ["user", uid], queryFn: () => api<Profile>(`/users/${uid}`) });
  const posts = useQuery({ queryKey: ["user-posts", uid], queryFn: () => api<Post[]>(`/users/${uid}/posts`) });

  if (prof.isLoading) return <Loading />;
  if (!prof.data) return <Empty icon="alert-circle-outline" title="Could not load profile" action={<Button title="Retry" onPress={() => prof.refetch()} />} />;
  const p = prof.data;

  const follow = async () => {
    setBusy(true);
    try {
      await api(`/users/${uid}/follow`, { method: "POST" });
      await prof.refetch();
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["feed"] });
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  const header = (
    <View style={s.header}>
      <View style={s.top}>
        <Avatar testID="profile-avatar" uri={p.avatar} name={p.name} size={84} online={p.online} />
        <View style={s.stats}>
          {[["posts", p.posts_count], ["followers", p.followers], ["following", p.following]].map(([k, v]) => (
            <View key={k} style={s.stat}>
              <Text testID={`profile-${k}-count`} style={s.statNum}>{v}</Text>
              <Text style={s.statLabel}>{k}</Text>
            </View>
          ))}
        </View>
      </View>
      <Text testID="profile-name" style={s.name}>{p.name}</Text>
      <Text style={s.username}>@{p.username}</Text>
      {!!p.bio && <Text style={s.bio}>{p.bio}</Text>}
      {!!p.away_message && (
        <View style={s.away}><Text testID="profile-away-message" style={s.awayText}>“{p.away_message}”</Text></View>
      )}
      <View style={s.actions}>
        {p.is_me ? (
          <>
            <Button testID="edit-profile-button" title="Edit profile" variant="secondary" style={{ flex: 1 }} onPress={() => router.push("/edit-profile")} />
            <Button testID="logout-button" title="Log out" variant="secondary" icon="log-out-outline" onPress={logout} />
          </>
        ) : (
          <>
            <Button testID="follow-button" title={p.is_following ? "Following" : "Follow"} variant={p.is_following ? "secondary" : "primary"} loading={busy} style={{ flex: 1 }} onPress={follow} />
            <Button testID="message-button" title="Message" variant="secondary" icon="chatbubble-ellipses-outline" style={{ flex: 1 }} onPress={() => router.push(`/chat/${uid}` as any)} />
          </>
        )}
      </View>
    </View>
  );

  return (
    <FlatList
      testID="profile-posts-grid"
      data={posts.data ?? []}
      numColumns={3}
      keyExtractor={(i) => i.post_id}
      ListHeaderComponent={header}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, paddingBottom: bottomPad + spacing.xl }}
      refreshControl={<RefreshControl refreshing={prof.isRefetching} onRefresh={() => { prof.refetch(); posts.refetch(); }} />}
      ListEmptyComponent={posts.isLoading ? <Loading /> : <Empty icon="camera-outline" title="No posts yet" />}
      renderItem={({ item }) => (
        <Pressable testID={`grid-post-${item.post_id}`} onPress={() => router.push(`/post/${item.post_id}` as any)}>
          <Image source={imgSrc(item.image)} style={s.tile} contentFit="cover" transition={150} />
        </Pressable>
      )}
    />
  );
}

const useStyles = makeStyles((c) => ({
  header: { padding: spacing.lg, gap: spacing.xs, marginBottom: spacing.sm },
  top: { flexDirection: "row", alignItems: "center", gap: spacing.xl, marginBottom: spacing.md },
  stats: { flex: 1, flexDirection: "row", justifyContent: "space-around" },
  stat: { alignItems: "center" },
  statNum: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  statLabel: { fontFamily: font, fontSize: 12, color: c.muted },
  name: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  username: { fontFamily: font, fontSize: 14, color: c.muted },
  bio: { fontFamily: font, fontSize: 14, color: c.onSurface, marginTop: spacing.xs, lineHeight: 20 },
  away: { alignSelf: "flex-start", backgroundColor: c.brandTertiary, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginTop: spacing.sm },
  awayText: { fontFamily: font, fontStyle: "italic", fontSize: 13, color: c.onBrandTertiary },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  tile: { width: TILE, height: TILE, backgroundColor: c.surfaceTertiary },
}));
