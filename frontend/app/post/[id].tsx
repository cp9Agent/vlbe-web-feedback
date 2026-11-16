import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Post, User } from "@/src/api";
import { PostCard } from "@/src/components/PostCard";
import { Avatar, Header, Icon, IconButton, Loading, timeAgo, toast } from "@/src/components/ui";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

type Comment = { comment_id: string; text: string; created_at: string; author: User };

export default function PostDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const post = useQuery({ queryKey: ["post", id], queryFn: () => api<Post>(`/posts/${id}`) });
  const comments = useQuery({ queryKey: ["comments", id], queryFn: () => api<Comment[]>(`/posts/${id}/comments`), refetchInterval: 8000 });

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    try {
      const c = await api<Comment>(`/posts/${id}/comments`, { method: "POST", body: { text: t } });
      qc.setQueryData<Comment[]>(["comments", id], (o) => [...(o ?? []), c]);
      qc.invalidateQueries({ queryKey: ["feed"] });
    } catch (e: any) {
      setText(t);
      toast(e.message);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <Header title="Post" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      {post.isLoading ? <Loading /> : (
        <FlatList
          testID="comments-list"
          data={comments.data ?? []}
          keyExtractor={(c) => c.comment_id}
          ListHeaderComponent={post.data ? <PostCard post={post.data} /> : undefined}
          contentContainerStyle={{ paddingBottom: spacing.lg }}
          ListEmptyComponent={<Text style={s.none}>No comments yet. Start the conversation.</Text>}
          renderItem={({ item }) => (
            <Pressable style={s.comment} onPress={() => router.push(`/user/${item.author.user_id}` as any)}>
              <Avatar uri={item.author.avatar} name={item.author.name} size={32} />
              <View style={{ flex: 1 }}>
                <Text style={s.text}><Text style={s.bold}>{item.author.username} </Text>{item.text}</Text>
                <Text style={s.time}>{timeAgo(item.created_at)}</Text>
              </View>
            </Pressable>
          )}
        />
      )}
      <View style={[s.bar, { paddingBottom: insets.bottom + spacing.sm }]}>
        <TextInput testID="comment-input" style={s.input} placeholder="Add a comment…" placeholderTextColor={colors.muted} value={text} onChangeText={setText} onSubmitEditing={send} />
        <Pressable testID="comment-send-button" onPress={send} hitSlop={8} style={{ opacity: text.trim() ? 1 : 0.4, padding: spacing.sm }}>
          <Icon name="send" size={22} color={colors.onSurface} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  none: { fontFamily: font, color: c.muted, fontSize: 14, paddingHorizontal: spacing.lg },
  comment: { flexDirection: "row", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  text: { fontFamily: font, fontSize: 14, color: c.onSurface, lineHeight: 20 },
  bold: { fontWeight: "700" },
  time: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: 2 },
  bar: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surface },
  input: { flex: 1, height: 44, borderRadius: 22, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface },
}));
