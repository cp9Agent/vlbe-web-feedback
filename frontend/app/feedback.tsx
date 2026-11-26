import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar, Button, Header, IconButton, Loading, timeAgo, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const TOPICS = [{ id: "idea", label: "💡 Idea" }, { id: "live", label: "🔴 Lives" }, { id: "bug", label: "🐞 Something's broken" }, { id: "other", label: "💬 Other" }];
type Feedback = { feedback_id: string; topic: string; text: string; status: string; created_at: string; user?: User | null };

// Streamers send advice for future updates; the VYBE team admin reviews everything here.
export default function FeedbackScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const s = useStyles();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View style={s.root}>
      <Header title={user?.role === "admin" ? "All feedback" : "Feedback"} left={<IconButton testID="feedback-back" name="chevron-back" onPress={back} />} />
      {user?.role === "admin" ? <AdminFeedback /> : <SendFeedback />}
    </View>
  );
}

function SendFeedback() {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [topic, setTopic] = useState("idea");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await api("/feedback", { method: "POST", body: { topic, text } }); setText(""); toast("Thanks! The VYBE team reads every message."); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
        <Text style={s.body}>What should VYBE build or improve next? Your advice goes straight to the VYBE team.</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
          {TOPICS.map((t) => (
            <Pressable key={t.id} testID={`feedback-topic-${t.id}`} onPress={() => setTopic(t.id)} style={[s.chip, topic === t.id && { backgroundColor: colors.brandPrimary }]}>
              <Text style={[s.chipText, topic === t.id && { color: colors.onBrandPrimary }]}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
        <TextInput testID="feedback-input" style={s.input} value={text} onChangeText={setText} multiline maxLength={2000}
          placeholder="Your idea or advice…" placeholderTextColor={colors.muted} />
        <Button testID="feedback-send" title="Send feedback" icon="send" loading={busy} disabled={text.trim().length < 3} onPress={send} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function AdminFeedback() {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-feedback"], queryFn: () => api<Feedback[]>("/admin/feedback") });
  const mark = async (id: string) => { try { await api(`/admin/feedback/${id}/reviewed`, { method: "POST" }); q.refetch(); } catch (e: any) { toast(e.message); } };
  if (q.isLoading) return <Loading />;
  return (
    <FlatList testID="admin-feedback-list" data={q.data ?? []} keyExtractor={(f) => f.feedback_id}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
      ListEmptyComponent={<Text style={s.muted}>No feedback yet.</Text>}
      renderItem={({ item }) => (
        <View testID={`feedback-${item.feedback_id}`} style={s.card}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <Avatar uri={item.user?.avatar} name={item.user?.name} size={32} />
            <Text style={[s.meta, { flex: 1 }]}>@{item.user?.username ?? "deleted"} · {TOPICS.find((t) => t.id === item.topic)?.label ?? item.topic} · {timeAgo(item.created_at)}</Text>
          </View>
          <Text style={s.body}>{item.text}</Text>
          {item.status === "new" ? (
            <Pressable testID={`feedback-reviewed-${item.feedback_id}`} style={s.chip} onPress={() => mark(item.feedback_id)}><Text style={s.chipText}>Mark reviewed</Text></Pressable>
          ) : <Text style={s.meta}>✓ Reviewed</Text>}
        </View>
      )} />
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  body: { fontFamily: font, fontSize: 15, lineHeight: 21, color: c.onSurface },
  muted: { fontFamily: font, color: c.muted, textAlign: "center", marginTop: spacing.xl },
  meta: { fontFamily: font, fontSize: 12, color: c.muted },
  chip: { alignSelf: "flex-start", minHeight: 40, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: c.surfaceTertiary },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  input: { minHeight: 140, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, padding: spacing.md, fontFamily: font, fontSize: 15, color: c.onSurface, textAlignVertical: "top" },
  card: { borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary, padding: spacing.md, gap: spacing.sm },
}));
