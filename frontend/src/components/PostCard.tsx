import { useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Alert, Platform, Pressable, Share, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";

import { api, imgSrc, Post, shareUrl } from "@/src/api";
import { useAuth } from "@/src/auth";
import { PostVideo, SourceBadge } from "@/src/components/Media";
import { Avatar, Icon, IconButton, timeAgo, toast } from "@/src/components/ui";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

export function PostCard({ post, onDeleted }: { post: Post; onDeleted?: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [liked, setLiked] = useState(post.liked);
  const [count, setCount] = useState(post.like_count);
  const lastTap = useRef(0);
  const heart = useSharedValue(0);
  const heartStyle = useAnimatedStyle(() => ({ opacity: heart.value, transform: [{ scale: 0.6 + heart.value * 0.6 }] }));

  const toggle = async (forceLike = false) => {
    if (forceLike && liked) return;
    const next = !liked;
    setLiked(next);
    setCount((c) => c + (next ? 1 : -1));
    try {
      const r = await api(`/posts/${post.post_id}/like`, { method: "POST" });
      setLiked(r.liked);
      setCount(r.like_count);
    } catch {
      setLiked(!next);
      setCount((c) => c + (next ? -1 : 1));
    }
  };

  const onImagePress = () => {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      heart.value = withSequence(withSpring(1), withTiming(0, { duration: 500 }));
      if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      toggle(true);
    }
    lastTap.current = now;
  };

  const link = shareUrl(post.post_id);
  const share = async () => {
    try {
      await Share.share({ message: `${post.author.name} on TapIn: ${post.caption || "Check out this post"}\n${link}`, url: link });
    } catch {}
  };
  const copy = async () => {
    await Clipboard.setStringAsync(link);
    toast("Link copied");
  };
  const del = () => {
    const go = async () => {
      try {
        await api(`/posts/${post.post_id}`, { method: "DELETE" });
        toast("Post deleted");
        qc.invalidateQueries({ queryKey: ["feed"] });
        qc.invalidateQueries({ queryKey: ["user-posts"] });
        if (onDeleted) onDeleted();
      } catch (e: any) {
        toast(e.message);
      }
    };
    if (Platform.OS === "web") return window.confirm("Delete this post? This can't be undone.") && go();
    Alert.alert("Delete this post?", "This can't be undone.", [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: go }]);
  };

  const a = post.author;
  const video = post.media_type === "video";
  return (
    <View testID={`post-card-${post.post_id}`} style={s.card}>
      <Pressable testID={`post-author-${post.post_id}`} style={s.head} onPress={() => router.push(`/user/${a.user_id}` as any)}>
        <Avatar uri={a.avatar} name={a.name} size={36} />
        <View style={{ flex: 1 }}>
          <Text style={s.name}>{a.name}</Text>
          <Text style={s.meta}>@{a.username} · {timeAgo(post.created_at)}</Text>
        </View>
        <SourceBadge source={post.source} testID={`post-source-${post.post_id}`} />
        {(a.user_id === user?.user_id || user?.role === "admin") && (
          <IconButton testID={`post-delete-${post.post_id}`} name="trash-outline" size={20} onPress={del} />
        )}
      </Pressable>
      {video ? <PostVideo testID={`post-video-${post.post_id}`} path={post.image} style={s.image} /> : (
        <Pressable testID={`post-image-${post.post_id}`} onPress={onImagePress}>
          <Image source={imgSrc(post.image)} style={s.image} contentFit="cover" transition={200} />
          <Animated.View pointerEvents="none" style={[s.bigHeart, heartStyle]}>
            <Icon name="heart" size={96} color={colors.surface} />
          </Animated.View>
        </Pressable>
      )}
      <View style={s.actions}>
        <IconButton testID={`post-like-${post.post_id}`} name={liked ? "heart" : "heart-outline"} color={liked ? colors.live : colors.onSurface} onPress={() => toggle()} />
        <IconButton testID={`post-comment-${post.post_id}`} name="chatbubble-outline" onPress={() => router.push(`/post/${post.post_id}` as any)} />
        <IconButton testID={`post-message-${post.post_id}`} name="paper-plane-outline" onPress={() => router.push(`/chat/${a.user_id}` as any)} />
        <View style={{ flex: 1 }} />
        <IconButton testID={`post-copy-link-${post.post_id}`} name="link-outline" onPress={copy} />
        <IconButton testID={`post-share-${post.post_id}`} name="share-social-outline" onPress={share} />
      </View>
      <View style={s.body}>
        <Text testID={`post-likes-${post.post_id}`} style={s.likes}>{count} {count === 1 ? "like" : "likes"}</Text>
        {!!post.caption && <Text style={s.caption}><Text style={s.name}>{a.username} </Text>{post.caption}</Text>}
        {post.comment_count > 0 && (
          <Pressable onPress={() => router.push(`/post/${post.post_id}` as any)}>
            <Text style={s.meta}>View all {post.comment_count} comments</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surface, marginBottom: spacing.lg },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  name: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  meta: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: 2 },
  image: { width: "100%", aspectRatio: 1, backgroundColor: c.surfaceTertiary },
  bigHeart: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  actions: { flexDirection: "row", paddingHorizontal: spacing.sm },
  body: { paddingHorizontal: spacing.lg, gap: spacing.xs },
  likes: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  caption: { fontFamily: font, fontSize: 14, color: c.onSurface, lineHeight: 20 },
}));
