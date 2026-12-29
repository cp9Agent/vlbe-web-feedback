import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Alert, FlatList, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { api, User } from "@/src/api";
import { Avatar, Button, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Row = { user: User; last_text: string; last_at: string; needs_reply: boolean; waiting_since?: string | null; low_rated?: boolean; tags?: string[] };
const TAGS = [
  { key: "billing", label: "💳 Billing" },
  { key: "safety", label: "🛡️ Safety" },
  { key: "bug", label: "🐞 Bug" },
] as const;
const tagLabel = (k: string) => TAGS.find((t) => t.key === k)?.label ?? k;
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
  const [filter, setFilter] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string[] | null>(null);
  const openTags = tagDraft ?? (list.data ?? []).find((r) => r.user.user_id === open?.user_id)?.tags ?? [];
  const tagSave = useRef(Promise.resolve());
  const toggleTag = (k: string) => {
    const next = openTags.includes(k) ? openTags.filter((t) => t !== k) : [...openTags, k];
    setTagDraft(next); // show it straight away; saves run one after another so quick taps land in order
    const uid = open!.user_id;
    tagSave.current = tagSave.current.then(async () => {
      try {
        await api(`/admin/support/${uid}/tags`, { method: "POST", body: { tags: next } });
      } catch (e: any) {
        toast(e.message);
        setTagDraft(null);
      }
      await list.refetch();
    });
  };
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
        <Button testID="support-back" title={`← All conversations`} variant="secondary" onPress={() => { setOpen(null); setTagDraft(null); }} />
        <Text style={s.name}>@{open.username}</Text>
        <View style={s.tagRow}>
          {TAGS.map((t) => (
            <Pressable key={t.key} testID={`support-tag-toggle-${t.key}`} onPress={() => toggleTag(t.key)} style={[s.tagChip, openTags.includes(t.key) && s.tagOn]}>
              <Text style={[s.tagText, openTags.includes(t.key) && s.tagTextOn]}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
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
      data={(list.data ?? []).filter((r) => !filter || (r.tags ?? []).includes(filter))}
      keyExtractor={(r) => r.user.user_id}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: bottom + spacing.xl }}
      ListHeaderComponent={
        <View style={{ gap: spacing.md }}>
          <ReplyTimes />
          <RatingTrend />
          <View style={s.tagRow}>
            {[{ key: null, label: "All" }, ...TAGS].map((t) => (
              <Pressable key={t.key ?? "all"} testID={`support-filter-${t.key ?? "all"}`} onPress={() => setFilter(t.key)} style={[s.tagChip, filter === t.key && s.tagOn]}>
                <Text style={[s.tagText, filter === t.key && s.tagTextOn]}>
                  {t.label}{t.key ? ` · ${(list.data ?? []).filter((r) => (r.tags ?? []).includes(t.key!)).length}` : ""}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      }
      ListEmptyComponent={<Text style={s.muted}>{filter ? `No chats tagged ${tagLabel(filter)}` : "No replies to VlBΞ Admin yet."}</Text>}
      renderItem={({ item }) => {
        // Reply Goal Alerts: anyone waiting over an hour is shown in red
        const overdue = item.needs_reply && !!item.waiting_since && Date.now() - new Date(item.waiting_since).getTime() > HOUR;
        return (
        <Pressable testID={`support-row-${item.user.user_id}`} onPress={() => { setTagDraft(null); setOpen(item.user); }}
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
            {!!item.tags?.length && (
              <View style={[s.tagRow, { marginTop: 4 }]}>
                {item.tags.map((t) => (
                  <View key={t} testID={`support-row-tag-${item.user.user_id}-${t}`} style={s.tagPill}><Text style={s.tagPillText}>{tagLabel(t)}</Text></View>
                ))}
              </View>
            )}
          </View>
        </Pressable>
        );
      }}
    />
  );
}

type Week = { week: string; up: number; down: number };

// Satisfaction Trend: 👍 vs 👎 on admin answers for the last 8 weeks.
function RatingTrend() {
  const s = useStyles();
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ["support-trend"], queryFn: () => api<Week[]>("/admin/support/trend") });
  if (!q.data) return null;
  const max = Math.max(1, ...q.data.map((w) => w.up + w.down));
  const total = q.data.reduce((a, w) => a + w.up + w.down, 0);
  return (
    <View testID="support-trend" style={s.stats}>
      <View style={{ flex: 1, gap: spacing.sm }}>
        <Text style={s.muted}>👍 vs 👎 · last 8 weeks</Text>
        {total === 0 ? <Text style={s.muted}>No ratings yet — they appear when people rate your answers.</Text> : (
          <View style={s.chart}>
            {q.data.map((w) => {
              const n = w.up + w.down;
              return (
                <View key={w.week} testID={`support-trend-${w.week}`} style={s.barCol} accessibilityLabel={`Week of ${w.week}: ${w.up} up, ${w.down} down`}>
                  <Text style={s.barNum}>{n ? `${Math.round((w.up / n) * 100)}%` : ""}</Text>
                  <View style={[s.barTrack, { height: 72 }]}>
                    <View style={{ height: (72 * w.down) / max, backgroundColor: colors.error }} />
                    <View style={{ height: (72 * w.up) / max, backgroundColor: colors.success }} />
                  </View>
                  <Text style={s.barLabel}>{new Date(w.week + "T00:00:00Z").toLocaleDateString("en-US", { month: "numeric", day: "numeric", timeZone: "UTC" })}</Text>
                </View>
              );
            })}
          </View>
        )}
        {total > 0 && <Text style={s.muted}>Green = 👍 helpful · Red = 👎 not helpful · % = share of 👍</Text>}
      </View>
    </View>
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
  onError: { color: c.onError },
  tagRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  tagChip: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  tagOn: { backgroundColor: c.brandPrimary },
  tagText: { fontFamily: font, fontSize: 12, fontWeight: "800", color: c.onSurface },
  tagTextOn: { color: c.onBrandPrimary },
  tagPill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border },
  tagPillText: { fontFamily: font, fontSize: 11, fontWeight: "700", color: c.onSurface },
  chart: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: 4 },
  barCol: { flex: 1, alignItems: "center", gap: 2 },
  barTrack: { width: "70%", justifyContent: "flex-end", borderRadius: 4, overflow: "hidden", backgroundColor: c.surface },
  barNum: { fontFamily: font, fontSize: 9, fontWeight: "800", color: c.onSurface },
  barLabel: { fontFamily: font, fontSize: 9, color: c.muted },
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
