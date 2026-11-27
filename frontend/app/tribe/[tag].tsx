import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { StyledName } from "@/src/components/NameText";
import { TranslatableText } from "@/src/components/Translatable";
import { TribeEvents } from "@/src/components/TribeEvents";
import { TrophyShelf, type Trophy } from "@/src/components/TrophyShelf";
import { Avatar, Button, Empty, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type TMsg = { message_id: string; text: string; user: User; created_at: string };

// A #tribe's group chat: plan matches and squad up together.
export default function TribeChat() {
  const { tag } = useLocalSearchParams<{ tag: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const qc = useQueryClient();
  const list = useRef<FlatList>(null);
  const [text, setText] = useState("");
  const tribe = useQuery({ queryKey: ["gamer", "tribe", tag], queryFn: () => api<{ members: number; joined: boolean; trophies?: Trophy[]; trophy_counts?: Record<string, number> }>(`/tribes/${tag}`) });
  const msgs = useQuery({ queryKey: ["tribe-msgs", tag], queryFn: () => api<TMsg[]>(`/tribes/${tag}/messages`), refetchInterval: 3000, retry: false, enabled: !!tribe.data?.joined });

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    try {
      const m = await api<TMsg>(`/tribes/${tag}/messages`, { method: "POST", body: { text: t } });
      qc.setQueryData<TMsg[]>(["tribe-msgs", tag], (old) => [...(old ?? []), m]);
    } catch (e: any) {
      setText(t);
      toast(e.message);
    }
  };
  const join = async () => {
    try {
      await api(`/tribes/${tag}/join`, { method: "POST" });
      await tribe.refetch();
      qc.invalidateQueries({ queryKey: ["gamer", "tribes"] });
    } catch (e: any) {
      toast(e.message);
    }
  };

  const notMember = tribe.data && !tribe.data.joined;
  if (!tribe.data) return <View style={s.root}><Loading /></View>;
  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <View style={[s.header, { paddingTop: insets.top + spacing.xs }]}>
        <IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />
        <View style={s.hashIcon}><Text style={s.hash}>#</Text></View>
        <View style={{ flex: 1 }}>
          <Text testID="tribe-chat-title" numberOfLines={1} style={s.name}>#{tag}</Text>
          <Text style={s.sub}>{tribe.data ? `${tribe.data.members} member${tribe.data.members === 1 ? "" : "s"} · group chat` : ""}</Text>
        </View>
      </View>
      {notMember ? (
        <View style={{ flex: 1, justifyContent: "center", padding: spacing.xl, gap: spacing.md }}>
          <Empty icon="people-outline" title={`Join #${tag} to chat with the tribe`} />
          <Button testID="tribe-chat-join" title="Join tribe" onPress={join} />
        </View>
      ) : msgs.isLoading ? <Loading /> : (<>
        {!!tribe.data?.trophies?.length && <View style={{ paddingHorizontal: spacing.md, paddingTop: spacing.sm }}><TrophyShelf compact trophies={tribe.data.trophies} counts={tribe.data.trophy_counts} /></View>}
        <TribeEvents tag={tag} />
        <FlatList
          ref={list}
          testID="tribe-chat-list"
          data={msgs.data ?? []}
          keyExtractor={(m) => m.message_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={<Empty icon="game-controller-outline" title="Start the plan" subtitle="Say which game and when — everyone in the tribe sees it." />}
          renderItem={({ item }) => {
            const mine = item.user.user_id === user?.user_id;
            return (
              <View style={[s.line, mine && { flexDirection: "row-reverse" }]}>
                {!mine && <Pressable onPress={() => router.push(`/user/${item.user.user_id}` as any)}><Avatar uri={item.user.avatar} name={item.user.name} size={32} /></Pressable>}
                <View style={[s.bubble, mine ? s.mine : s.theirs]}>
                  {!mine && <StyledName st={item.user.style} numberOfLines={1} style={s.author}>{item.user.name}</StyledName>}
                  {mine ? <Text style={[s.msg, { color: colors.onBrandPrimary }]}>{item.text}</Text>
                    : <TranslatableText testID={`tribe-msg-${item.message_id}`} text={item.text} style={s.msg} />}
                </View>
              </View>
            );
          }}
        />
      </>)}
      {!notMember && (
        <View style={[s.inputBar, { paddingBottom: insets.bottom + spacing.sm }]}>
          <TextInput testID="tribe-chat-input" style={s.input} placeholder="Message the tribe…" placeholderTextColor={colors.muted} value={text} onChangeText={setText} multiline maxLength={500} />
          <Pressable testID="tribe-chat-send" accessibilityLabel="Send" onPress={send} disabled={!text.trim()} style={[s.send, !text.trim() && { opacity: 0.4 }]}>
            <Icon name="arrow-up" size={20} color={colors.onBrandPrimary} />
          </Pressable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 0.5, borderBottomColor: c.border },
  hashIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: c.accent1, alignItems: "center", justifyContent: "center" },
  hash: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onAccent },
  name: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  line: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  bubble: { maxWidth: "78%", paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.lg },
  mine: { backgroundColor: c.brandPrimary, borderBottomRightRadius: radius.sm },
  theirs: { backgroundColor: c.surfaceTertiary, borderBottomLeftRadius: radius.sm },
  author: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface, marginBottom: 2 },
  msg: { fontFamily: font, fontSize: 15, color: c.onSurface, lineHeight: 20 },
  inputBar: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surface },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, paddingTop: 12, paddingBottom: 12, fontFamily: font, fontSize: 15, color: c.onSurface },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
}));
