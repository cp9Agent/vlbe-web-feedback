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
type Feedback = { feedback_id: string; topic: string; text: string; status: string; created_at: string; user?: User | null; votes?: number };

// Streamers send advice for future updates; the VlBΞ team admin reviews everything here.
export default function FeedbackScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const s = useStyles();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View style={s.root}>
      <Header title={user?.role === "admin" ? "All feedback" : "Feedback"} left={<IconButton testID="feedback-back" name="chevron-back" onPress={back} />} />
      {user?.role === "admin" ? <AdminFeedback /> : <UserFeedback />}
    </View>
  );
}

type Idea = Feedback & { votes: number; my_vote: boolean; mine: boolean };

function UserFeedback() {
  const s = useStyles();
  const { colors } = useTheme();
  const [tab, setTab] = useState<"send" | "ideas">("send");
  return (
    <View style={{ flex: 1 }}>
      <View style={s.tabs}>
        {(["send", "ideas"] as const).map((t) => (
          <Pressable key={t} testID={`feedback-tab-${t}`} onPress={() => setTab(t)} style={[s.tab, tab === t && { backgroundColor: colors.brandPrimary }]}>
            <Text style={[s.chipText, tab === t && { color: colors.onBrandPrimary }]}>{t === "send" ? "Send feedback" : "Vote on ideas"}</Text>
          </Pressable>
        ))}
      </View>
      {tab === "send" ? <SendFeedback /> : <Ideas />}
    </View>
  );
}

// Streamers upvote each other's ideas; the most wanted rise to the top for the VlBΞ team.
function Ideas() {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["ideas"], queryFn: () => api<Idea[]>("/feedback/ideas") });
  const vote = async (id: string) => { try { await api(`/feedback/${id}/vote`, { method: "POST" }); q.refetch(); } catch (e: any) { toast(e.message); } };
  if (q.isLoading) return <Loading />;
  return (
    <FlatList testID="ideas-list" data={q.data ?? []} keyExtractor={(f) => f.feedback_id}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
      ListEmptyComponent={<Text style={s.muted}>No ideas yet. Be the first!</Text>}
      renderItem={({ item }) => (
        <View testID={`idea-${item.feedback_id}`} style={[s.card, { flexDirection: "row", alignItems: "center" }]}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={s.meta}>@{item.user?.username ?? "someone"} · {TOPICS.find((t) => t.id === item.topic)?.label ?? item.topic}{item.status === "reviewed" ? " · ✓ Seen by VlBΞ" : ""}</Text>
            <Text style={s.body}>{item.text}</Text>
          </View>
          <Pressable testID={`idea-vote-${item.feedback_id}`} disabled={item.mine} onPress={() => vote(item.feedback_id)}
            style={[s.vote, item.my_vote && { backgroundColor: colors.brandPrimary }, item.mine && { opacity: 0.5 }]}>
            <Text style={[s.voteText, item.my_vote && { color: colors.onBrandPrimary }]}>▲</Text>
            <Text testID={`idea-votes-${item.feedback_id}`} style={[s.voteText, item.my_vote && { color: colors.onBrandPrimary }]}>{item.votes}</Text>
          </Pressable>
        </View>
      )} />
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
    try { await api("/feedback", { method: "POST", body: { topic, text } }); setText(""); toast("Thanks! The VlBΞ team reads every message."); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
        <Text style={s.body}>What should VlBΞ build or improve next? Your advice goes straight to the VlBΞ team.</Text>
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
            <Text testID={`feedback-votes-${item.feedback_id}`} style={s.chipText}>▲ {item.votes ?? 0}</Text>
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
  tabs: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  tab: { flex: 1, minHeight: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary },
  vote: { width: 52, minHeight: 56, borderRadius: radius.md, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary, marginLeft: spacing.md },
  voteText: { fontFamily: font, fontWeight: "900", fontSize: 14, color: c.onSurface },
  card: { borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary, padding: spacing.md, gap: spacing.sm },
}));
