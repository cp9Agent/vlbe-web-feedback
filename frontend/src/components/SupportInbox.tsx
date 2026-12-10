import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Alert, FlatList, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { api, User } from "@/src/api";
import { Avatar, Button, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Row = { user: User; last_text: string; last_at: string; needs_reply: boolean };
type Msg = { message_id: string; from_staff: boolean; text: string; created_at: string };

// Admin › Support: every reply people send to "VlBΞ Admin", whichever admin account they wrote to.
export function SupportInbox({ bottom }: { bottom: number }) {
  const s = useStyles();
  const { colors } = useTheme();
  const list = useQuery({ queryKey: ["admin-support"], queryFn: () => api<Row[]>("/admin/support") });
  const [open, setOpen] = useState<User | null>(null);
  const thread = useQuery({ queryKey: ["admin-support", open?.user_id], queryFn: () => api<Msg[]>(`/admin/support/${open!.user_id}`), enabled: !!open });
  const [text, setText] = useState("");
  const qc = useQueryClient();
  const listRef = useRef<FlatList<Msg>>(null);
  const send = async () => {
    try {
      await api(`/admin/support/${open!.user_id}`, { method: "POST", body: { text } });
      setText("");
      thread.refetch();
      list.refetch();
      qc.invalidateQueries({ queryKey: ["support-waiting"] });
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
            </View>
          )} />
        <SavedReplies current={text} onPick={setText} />
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <TextInput testID="support-reply-input" style={s.input} value={text} onChangeText={setText} placeholder="Reply as VlBΞ Admin" placeholderTextColor={colors.muted} multiline />
          <Button testID="support-reply-send" title="Send" disabled={!text.trim()} onPress={send} />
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
      ListEmptyComponent={<Text style={s.muted}>No replies to VlBΞ Admin yet.</Text>}
      renderItem={({ item }) => (
        <Pressable testID={`support-row-${item.user.user_id}`} onPress={() => setOpen(item.user)} style={[s.row, item.needs_reply && { borderColor: colors.error }]}>
          <Avatar uri={item.user.avatar} name={item.user.name} size={40} />
          <View style={{ flex: 1 }}>
            <Text style={s.name}>@{item.user.username}{item.needs_reply ? "  · needs reply" : ""}</Text>
            <Text numberOfLines={2} style={s.muted}>{item.last_text}</Text>
          </View>
        </Pressable>
      )}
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
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }} style={{ flexGrow: 0, flexShrink: 0 }}>
      {(q.data ?? []).map((r) => (
        <Pressable key={r.reply_id} testID={`saved-reply-${r.reply_id}`} onPress={() => onPick(r.text)} onLongPress={() => remove(r)} style={s.chip}>
          <Text numberOfLines={2} style={s.chipText}>{r.text}</Text>
        </Pressable>
      ))}
      {!!current.trim() && !(q.data ?? []).some((r) => r.text.trim() === current.trim()) && (
        <Pressable testID="saved-reply-add" onPress={save} style={[s.chip, s.chipAdd]}>
          <Text style={s.chipText}>+ Save this reply</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

const useStyles = makeStyles((c) => ({
  chip: { width: 180, minHeight: 48, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, backgroundColor: c.surfaceSecondary },
  chipAdd: { width: "auto", borderStyle: "dashed" },
  chipText: { fontFamily: font, fontSize: 12, fontWeight: "700", color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 2, borderColor: c.onSurface, padding: spacing.md, minHeight: 64 },
  name: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 12, color: c.muted },
  text: { fontFamily: font, fontSize: 14, color: c.onSurface },
  bubble: { maxWidth: "80%", padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary },
  input: { flex: 1, minHeight: 48, maxHeight: 120, borderWidth: 2, borderColor: c.onSurface, borderRadius: radius.md, paddingHorizontal: spacing.md, fontFamily: font, color: c.onSurface },
}));
