import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, Platform, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Message, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar, Empty, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const qc = useQueryClient();
  const list = useRef<FlatList>(null);
  const [text, setText] = useState("");
  const other = useQuery({ queryKey: ["user", id], queryFn: () => api<User>(`/users/${id}`), refetchInterval: 30000 });
  const msgs = useQuery({ queryKey: ["msgs", id], queryFn: () => api<Message[]>(`/messages/${id}`), refetchInterval: 2500 });

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const m = await api<Message>(`/messages/${id}`, { method: "POST", body: { text: t } });
      qc.setQueryData<Message[]>(["msgs", id], (old) => [...(old ?? []), m]);
      qc.invalidateQueries({ queryKey: ["convs"] });
    } catch (e: any) {
      setText(t);
      toast(e.message);
    }
  };

  const o = other.data;
  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <View style={[s.header, { paddingTop: insets.top + spacing.xs }]}>
        <IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />
        <Pressable testID="chat-header-profile" style={s.headerInfo} onPress={() => router.push(`/user/${id}` as any)}>
          <Avatar uri={o?.avatar} name={o?.name} size={36} online={o?.online} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={s.name}>{o?.name ?? ""}</Text>
            <Text testID="chat-status" numberOfLines={1} style={s.status}>{o ? (o.away_message ? `“${o.away_message}”` : o.online ? "Online" : "Offline") : ""}</Text>
          </View>
        </Pressable>
      </View>
      {msgs.isLoading ? <Loading /> : (
        <FlatList
          ref={list}
          testID="chat-messages-list"
          data={msgs.data ?? []}
          keyExtractor={(m) => m.message_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.xs, flexGrow: 1 }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
          ListEmptyComponent={<Empty icon="hand-left-outline" title={`Say hi to ${o?.name?.split(" ")[0] ?? "your buddy"}!`} subtitle="Messages appear here instantly." />}
          renderItem={({ item }) => {
            const mine = item.sender_id === user?.user_id;
            return (
              <View style={[s.bubble, mine ? s.mine : s.theirs]}>
                <Text style={[s.msg, mine && { color: colors.onBrandPrimary }]}>{item.text}</Text>
              </View>
            );
          }}
        />
      )}
      <View style={[s.inputBar, { paddingBottom: insets.bottom + spacing.sm }]}>
        <TextInput testID="chat-message-input" style={s.input} placeholder="Message…" placeholderTextColor={colors.muted} value={text} onChangeText={setText} multiline />
        <Pressable testID="chat-send-button" onPress={send} disabled={!text.trim()} style={[s.send, !text.trim() && { opacity: 0.4 }]}>
          <Icon name="arrow-up" size={20} color={colors.onBrandPrimary} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 0.5, borderBottomColor: c.border },
  headerInfo: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.md },
  name: { fontFamily: font, fontWeight: "700", fontSize: 16, color: c.onSurface },
  status: { fontFamily: font, fontSize: 12, color: c.muted, fontStyle: "italic" },
  bubble: { maxWidth: "78%", paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, borderRadius: radius.lg },
  mine: { alignSelf: "flex-end", backgroundColor: c.brandPrimary, borderBottomRightRadius: radius.sm },
  theirs: { alignSelf: "flex-start", backgroundColor: c.surfaceTertiary, borderBottomLeftRadius: radius.sm },
  msg: { fontFamily: font, fontSize: 15, color: c.onSurface, lineHeight: 20 },
  inputBar: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surface },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, paddingTop: 12, paddingBottom: 12, fontFamily: font, fontSize: 15, color: c.onSurface },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
}));
