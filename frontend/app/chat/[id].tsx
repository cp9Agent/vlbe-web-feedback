import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { FlatList, Platform, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Message, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { startCall } from "@/src/components/CallWatcher";
import { useContact } from "@/src/components/Contacts";
import { MicButton } from "@/src/components/MicButton";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { Avatar, Button, Empty, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { TranslatableText } from "@/src/components/Translatable";
import { ClipTile } from "@/src/components/GamerMatch";
import { ReportSheet, ReportTarget } from "@/src/components/ReportSheet";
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
  const [report, setReport] = useState<ReportTarget | null>(null);
  const other = useQuery({ queryKey: ["user", id], queryFn: () => api<User>(`/users/${id}`), refetchInterval: 30000 });
  const msgs = useQuery({ queryKey: ["msgs", id], queryFn: () => api<Message[]>(`/messages/${id}`), refetchInterval: 2500 });
  const ct = useContact(id, true);
  const st = ct.data;

  const answer = async (action: "accept" | "decline") => {
    try {
      await api(`/requests/${id}/chat/${action}`, { method: "POST" });
      qc.invalidateQueries({ queryKey: ["convs"] });
      if (action === "decline") return router.back();
      ct.refetch();
      msgs.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };

  // Reply Ratings: thumbs up/down on answers from VlBΞ Admin (tap again to clear)
  const rate = async (messageId: string, rating: "up" | "down" | null) => {
    qc.setQueryData<Message[]>(["msgs", id], (old) => old?.map((m) => (m.message_id === messageId ? { ...m, rating } : m)));
    try {
      await api(`/messages/rate/${messageId}`, { method: "POST", body: { rating } });
    } catch (e: any) {
      toast(e.message);
      msgs.refetch();
    }
  };

  const call = async (kind: "audio" | "video") => {
    if (st && !st.i_follow) return toast(`Follow ${other.data?.name ?? "them"} to call them`);
    try {
      const c = await startCall(id, kind);
      router.push(`/call/${c.call_id}` as any);
    } catch (e: any) {
      toast(e.message);
    }
  };

  const incomingRequest = st?.chat_in === "pending";
  const lock = st?.blocked.chat ? "You blocked messages from this person. Unblock them in Settings › Blocked."
    : st?.blocked_me.chat ? "You can't message this person."
    : st?.chat_out === "pending" ? `Message request sent. You can chat once ${other.data?.name?.split(" ")[0] ?? "they"} accepts.`
    : incomingRequest ? null : null;

  const replyWithClip = async () => {
    try {
      const m = await api<Message>("/gamer/clip-reply", { method: "POST", body: { user_id: id } });
      qc.setQueryData<Message[]>(["msgs", id], (old) => [...(old ?? []), m]);
    } catch (e: any) {
      toast(e.message);
    }
  };

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      const m = await api<Message & { request?: boolean }>(`/messages/${id}`, { method: "POST", body: { text: t } });
      qc.setQueryData<Message[]>(["msgs", id], (old) => [...(old ?? []), m]);
      qc.invalidateQueries({ queryKey: ["convs"] });
      if (m.request) { toast("Message request sent"); ct.refetch(); }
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
        <Pressable testID="chat-header-profile" style={s.headerInfo} disabled={!!(other.data as any)?.admin_contact} onPress={() => router.push(`/user/${id}` as any)}>
          <Avatar uri={o?.avatar} name={o?.name} size={36} online={o?.online} status={o?.status} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={s.name}>{o?.name ?? ""}</Text>
            <Text testID="chat-status" numberOfLines={1} style={s.status}>{o ? (o.away_message ? `“${o.away_message}”` : o.online ? "Online" : "Offline") : ""}</Text>
          </View>
        </Pressable>
        {!(other.data as any)?.admin_contact && <>
          <IconButton testID="chat-audio-call" name="call-outline" onPress={() => call("audio")} />
          <IconButton testID="chat-video-call" name="videocam-outline" onPress={() => call("video")} />
        </>}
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
              <Pressable testID={`dm-bubble-${item.message_id}`} disabled={mine} delayLongPress={400}
                onLongPress={() => setReport({ kind: "message", id: item.message_id, label: "this message" })} style={[s.bubble, mine ? s.mine : s.theirs]}>
                <LiquidGoldBorder radius={20} corners={mine ? { borderBottomRightRadius: 6 } : { borderBottomLeftRadius: 6 }} />
                {mine ? <Text style={[s.msg, { color: colors.onBrandPrimary }]}>{item.text}</Text>
                  : <TranslatableText testID={`dm-text-${item.message_id}`} text={item.text} style={s.msg} />}
                {!!item.clip && (
                  <View style={{ marginTop: spacing.xs, gap: spacing.xs }}>
                    <ClipTile testID={`dm-clip-${item.message_id}`} clip={item.clip} size={140} onPress={() => router.push(`/post/${item.clip!.post_id}` as any)} />
                    {!mine && item.kind === "clip_react" && !(msgs.data ?? []).some((x) => x.kind === "clip_reply" && x.sender_id === user?.user_id && x.created_at > item.created_at) && (
                      <Pressable testID={`dm-clip-reply-${item.message_id}`} onPress={replyWithClip} style={s.clipReply}>
                        <Text style={s.clipReplyText}>🎬 Reply with my clip</Text>
                      </Pressable>
                    )}
                  </View>
                )}
                {!mine && item.rateable && (
                  <View testID={`dm-rate-${item.message_id}`} style={s.rateRow}>
                    <Text style={s.rateLabel}>{item.rating ? "Thanks for the feedback!" : "Was this helpful?"}</Text>
                    {(["up", "down"] as const).map((r) => (
                      <Pressable key={r} testID={`dm-rate-${r}-${item.message_id}`} accessibilityLabel={r === "up" ? "Helpful" : "Not helpful"}
                        onPress={() => rate(item.message_id, item.rating === r ? null : r)}
                        style={[s.rateBtn, item.rating === r && { backgroundColor: colors.accent1, borderColor: colors.accent1 }]}>
                        <Text style={s.rateEmoji}>{r === "up" ? "👍" : "👎"}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </Pressable>
            );
          }}
        />
      )}
      <ReportSheet target={report} onClose={() => setReport(null)} />
      {incomingRequest ? (
        <View testID="chat-request-banner" style={[s.reqBar, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text style={s.reqTitle}>{o?.name ?? "Someone"} wants to message you</Text>
          <Text style={s.reqSub}>They won't know you've seen this until you accept. Decline removes their messages.</Text>
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Button testID="chat-request-decline" title="Decline" variant="secondary" style={{ flex: 1 }} onPress={() => answer("decline")} />
            <Button testID="chat-request-accept" title="Accept" style={{ flex: 1 }} onPress={() => answer("accept")} />
          </View>
        </View>
      ) : lock ? (
        <View testID="chat-locked-banner" style={[s.reqBar, { paddingBottom: insets.bottom + spacing.md }]}>
          <Text style={s.reqSub}>{lock}</Text>
        </View>
      ) : (
      <View style={[s.inputBar, { paddingBottom: insets.bottom + spacing.sm }]}>
        <MicButton testID="chat-mic-button" onText={(t) => setText((o) => (o ? `${o} ${t}` : t))} />
        <TextInput testID="chat-message-input" style={s.input} placeholder="Message…" placeholderTextColor={colors.muted} value={text} onChangeText={setText} multiline />
        <Pressable testID="chat-send-button" onPress={send} disabled={!text.trim()} style={[s.send, !text.trim() && { opacity: 0.4 }]}>
          <Icon name="arrow-up" size={20} color={colors.onBrandPrimary} />
        </Pressable>
      </View>
      )}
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
  clipReply: { minHeight: 44, borderRadius: radius.pill, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center", backgroundColor: c.accent1 },
  clipReplyText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onAccent },
  rateRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs },
  rateLabel: { flex: 1, fontFamily: font, fontSize: 12, fontWeight: "700", color: c.muted },
  rateBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: c.surface },
  rateEmoji: { fontSize: 18 },
  inputBar: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surface },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, paddingTop: 12, paddingBottom: 12, fontFamily: font, fontSize: 15, color: c.onSurface },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
  reqBar: { padding: spacing.lg, gap: spacing.sm, borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surfaceSecondary },
  reqTitle: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  reqSub: { fontFamily: font, fontSize: 13, color: c.muted, lineHeight: 18 },
}));
