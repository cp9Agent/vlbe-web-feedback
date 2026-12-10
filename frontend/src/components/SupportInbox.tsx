import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Alert, FlatList, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { api, User } from "@/src/api";
import { Avatar, Button, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Row = { user: User; last_text: string; last_at: string; needs_reply: boolean; waiting_since?: string | null; low_rated?: boolean };
type Msg = { message_id: string; from_staff: boolean; text: string; created_at: string; rating?: "up" | "down" | null };

const HOUR = 3600000;
const waitedLabel = (since: string) => {
  const m = Math.max(0, (Date.now() - new Date(since).getTime()) / 60000);
  return m < 60 ? `${Math.round(m)} min` : m < 1440 ? `${Math.floor(m / 60)}h ${Math.floor(m % 60)}m` : `${Math.floor(m / 1440)}d`;
};

// Admin › Support: every reply people send to "VlBΞ Admin", whichever admin account they wrote to.
export function SupportInbox({ bottom }: { bottom: number }) {
  const s = useStyles();
  const { colors } = useTheme();
  const list = useQuery({ queryKey: ["admin-support"], queryFn: () => api<Row[]>("/admin/support"), refetchInterval: 60000 });
  const [open, setOpen] = useState<User | null>(null);
  const thread = useQuery({ queryKey: ["admin-support", open?.user_id], queryFn: () => api<Msg[]>(`/admin/support/${open!.user_id}`), enabled: !!open });
  const [text, setText] = useState("");
  const [inputH, setInputH] = useState(48);
  const qc = useQueryClient();
  const listRef = useRef<FlatList<Msg>>(null);
  const send = async () => {
    try {
      await api(`/admin/support/${open!.user_id}`, { method: "POST", body: { text } });
      setText("");
      thread.refetch();
      list.refetch();
      qc.invalidateQueries({ queryKey: ["support-waiting"] });
      qc.invalidateQueries({ queryKey: ["support-stats"] });
    } catch (e: any) {
      toast(e.message);
    }
  };
  if (open) {
    return (
      <View style={{ flex: 1, padding: spacing.lg, gap: spacing.md, paddingBottom: bottom + spacing.lg }}>
        <Button testID="support-back" title={`← All conversations`} variant="secondary" onPress={() => setOpen(null)} />
        <Text style={s.name}>@{open.username}</Text>
        <FlatList ref={listRef} style={{ flex: 1 }} onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })} testID="support-thread" data={thread.data ?? []} keyExtractor={(m) => m.message_id} contentContainerStyle={{ gap: spacing.sm }}
          renderItem={({ item }) => (
            <View style={[s.bubble, item.from_staff ? { alignSelf: "flex-end", backgroundColor: colors.accent1 } : { alignSelf: "flex-start" }]}>
              <Text style={[s.text, item.from_staff && { color: colors.onAccent }]}>{item.text}</Text>
              {item.from_staff && !!item.rating && (
                <Text testID={`support-rating-${item.message_id}`} style={[s.muted, { color: colors.onAccent }]}>{item.rating === "up" ? "👍 Helpful" : "👎 Not helpful"}</Text>
              )}
            </View>
          )} />
        <SavedReplies current={text} onPick={setText} />
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <TextInput testID="support-reply-input" style={[s.input, { height: Math.min(160, Math.max(48, inputH)) }]} onContentSizeChange={(e) => setInputH(e.nativeEvent.contentSize.height + 16)} value={text} onChangeText={setText} placeholder="Reply as VlBΞ Admin · type / for saved replies" placeholderTextColor={colors.muted} multiline />
          <Button testID="support-reply-send" title="Send" disabled={!text.trim() || text.startsWith("/")} onPress={send} />
        </View>
      </View>
    );
  }
  return (
    <FlatList
      testID="admin-support-list"
      data={list.data ?? []}
      keyExtractor={(r) => r.user.user_id}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: bottom + spacing.xl }}
      ListHeaderComponent={<ReplyTimes />}
      ListEmptyComponent={<Text style={s.muted}>No replies to VlBΞ Admin yet.</Text>}
      renderItem={({ item }) => {
        // Reply Goal Alerts: anyone waiting over an hour is shown in red
        const overdue = item.needs_reply && !!item.waiting_since && Date.now() - new Date(item.waiting_since).getTime() > HOUR;
        return (
        <Pressable testID={`support-row-${item.user.user_id}`} onPress={() => setOpen(item.user)}
          style={[s.row, item.needs_reply && { borderColor: colors.error }, item.low_rated && { borderColor: colors.warning, borderWidth: 3 }, overdue && { backgroundColor: colors.error }]}>
          <Avatar uri={item.user.avatar} name={item.user.name} size={40} />
          <View style={{ flex: 1 }}>
            <Text style={[s.name, overdue && s.onError]}>@{item.user.username}{item.needs_reply ? "  · needs reply" : ""}</Text>
            {overdue && <Text testID={`support-overdue-${item.user.user_id}`} style={[s.name, s.onError]}>⏰ Waiting {waitedLabel(item.waiting_since!)}</Text>}
            {item.low_rated && (
              <View testID={`support-lowrated-${item.user.user_id}`} style={s.lowTag}>
                <Text style={s.lowTagText}>👎 Last answer wasn&apos;t helpful — another admin can step in</Text>
              </View>
            )}
            <Text numberOfLines={2} style={[s.muted, overdue && s.onError]}>{item.last_text}</Text>
          </View>
        </Pressable>
        );
      }}
    />
  );
}

type Saved = { reply_id: string; text: string };

// One-tap saved answers shared by all admins: tap to fill the reply box, long-press to remove, "+ Save" stores the current text.
function SavedReplies({ current, onPick }: { current: string; onPick: (t: string) => void }) {
  const s = useStyles();
  const q = useQuery({ queryKey: ["saved-replies"], queryFn: () => api<Saved[]>("/admin/saved-replies") });
  const save = async () => {
    try {
      await api("/admin/saved-replies", { method: "POST", body: { text: current } });
      toast("Saved for next time");
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };
  const remove = (r: Saved) => {
    const go = async () => {
      try {
        await api(`/admin/saved-replies/${r.reply_id}`, { method: "DELETE" });
        q.refetch();
      } catch (e: any) {
        toast(e.message);
      }
    };
    if (Platform.OS === "web") {
      if ((globalThis as any).confirm?.(`Remove saved reply?\n\n${r.text}`)) go();
      return;
    }
    Alert.alert("Remove saved reply?", r.text, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: go },
    ]);
  };
  // Reply shortcuts: typing "/word" narrows the saved replies to ones containing that word; tap to insert.
  const slash = current.startsWith("/") ? current.slice(1).trim().toLowerCase() : null;
  const shown = (q.data ?? []).filter((r) => slash === null || r.text.toLowerCase().includes(slash));
  return (
    <View style={{ gap: spacing.xs, flexShrink: 0 }}>
      {slash !== null && (
        <Text testID="saved-reply-hint" style={s.hint}>
          {slash === "" ? "Type a word after / to find a saved reply" : shown.length ? `${shown.length === 1 ? "1 saved reply matches" : `${shown.length} saved replies match`} “${slash}” — tap one to insert` : `No saved reply matches “${slash}”`}
        </Text>
      )}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }} style={{ flexGrow: 0, flexShrink: 0 }}>
      {shown.map((r) => (
        <Pressable key={r.reply_id} testID={`saved-reply-${r.reply_id}`} onPress={() => onPick(r.text)} onLongPress={() => remove(r)} style={s.chip}>
          <Text numberOfLines={2} style={s.chipText}>{r.text}</Text>
        </Pressable>
      ))}
      {slash === null && !!current.trim() && !(q.data ?? []).some((r) => r.text.trim() === current.trim()) && (
        <Pressable testID="saved-reply-add" onPress={save} style={[s.chip, s.chipAdd]}>
          <Text style={s.chipText}>+ Save this reply</Text>
        </Pressable>
      )}
    </ScrollView>
    </View>
  );
}

type StatRow = { avg_minutes: number | null; count: number; up: number; down: number };
type Stats = { mine: StatRow; team: StatRow };
const fmtMins = (m: number | null) => (m === null ? "—" : m < 60 ? `${Math.max(1, Math.round(m))} min` : `${(m / 60).toFixed(1)} h`);

// Support Response Times: this week's average time from a person's message to an admin's reply.
function ReplyTimes() {
  const s = useStyles();
  const q = useQuery({ queryKey: ["support-stats"], queryFn: () => api<Stats>("/admin/support/stats") });
  if (q.isError) return <Button testID="support-stats-retry" title="Couldn't load reply times · Retry" variant="secondary" onPress={() => q.refetch()} />;
  if (!q.data) return null;
  return (
    <View testID="support-stats" style={s.stats}>
      <View style={{ flex: 1 }}>
        <Text style={s.muted}>Your avg reply · this week</Text>
        <Text testID="support-stats-mine" style={s.statNum}>{fmtMins(q.data.mine.avg_minutes)}</Text>
        <Text style={s.muted}>{q.data.mine.count} repl{q.data.mine.count === 1 ? "y" : "ies"}</Text>
        <Text testID="support-ratings-mine" style={s.muted}>👍 {q.data.mine.up}  👎 {q.data.mine.down}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.muted}>Team avg · this week</Text>
        <Text testID="support-stats-team" style={s.statNum}>{fmtMins(q.data.team.avg_minutes)}</Text>
        <Text style={s.muted}>{q.data.team.count} repl{q.data.team.count === 1 ? "y" : "ies"}</Text>
        <Text testID="support-ratings-team" style={s.muted}>👍 {q.data.team.up}  👎 {q.data.team.down}</Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  chip: { width: 180, minHeight: 48, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, backgroundColor: c.surfaceSecondary },
  chipAdd: { width: "auto", borderStyle: "dashed" },
  chipText: { fontFamily: font, fontSize: 12, fontWeight: "700", color: c.onSurface },
  onError: { color: "#FFFFFF" },
  lowTag: { alignSelf: "flex-start", marginVertical: 2, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.sm, backgroundColor: c.surface, borderWidth: 1, borderColor: c.onSurface },
  lowTagText: { fontFamily: font, fontSize: 11, fontWeight: "800", color: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, fontWeight: "700", color: c.muted },
  stats: { flexDirection: "row", gap: spacing.md, borderWidth: 2, borderColor: c.onSurface, borderRadius: radius.md, padding: spacing.md, backgroundColor: c.surfaceSecondary },
  statNum: { fontFamily: font, fontSize: 22, fontWeight: "900", color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 2, borderColor: c.onSurface, padding: spacing.md, minHeight: 64 },
  name: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 12, color: c.muted },
  text: { fontFamily: font, fontSize: 14, color: c.onSurface },
  bubble: { maxWidth: "80%", padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary },
  input: { flex: 1, minHeight: 48, maxHeight: 120, borderWidth: 2, borderColor: c.onSurface, borderRadius: radius.md, paddingHorizontal: spacing.md, fontFamily: font, color: c.onSurface },
}));
