import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Alert, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { addEventToCalendar } from "@/src/addToCalendar";
import { api, User } from "@/src/api";
import { Avatar, Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type TEvent = { event_id: string; tag: string; title: string; game: string; starts_at: string; going_count: number; going: boolean; is_creator: boolean; going_users: User[] };

const pad = (n: number) => String(n).padStart(2, "0");
const dayLabel = (d: Date, i: number) => (i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" }));
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Tribe chat: upcoming game nights members can RSVP to and add to their calendar.
export function TribeEvents({ tag }: { tag: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["tribe-events", tag], queryFn: () => api<TEvent[]>(`/tribes/${tag}/events`), refetchInterval: 30000 });
  const [open, setOpen] = useState(false);
  const days = Array.from({ length: 14 }, (_, i) => new Date(Date.now() + i * 86400000));
  const [day, setDay] = useState(0);
  const [time, setTime] = useState("21:00");
  const [title, setTitle] = useState("");
  const [game, setGame] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const m = time.match(/^(\d{1,2}):(\d{2})$/);
    if (!m || +m[1] > 23 || +m[2] > 59) return toast("Enter a time like 21:30");
    const d = new Date(days[day]);
    d.setHours(+m[1], +m[2], 0, 0);
    setBusy(true);
    try {
      await api(`/tribes/${tag}/events`, { method: "POST", body: { title, game, starts_at: d.toISOString() } });
      toast(`Game night set for ${when(d.toISOString())}`);
      setOpen(false);
      setTitle("");
      setGame("");
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  const act = async (path: string, method = "POST") => {
    try {
      await api(path, { method });
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };
  const cancel = (e: TEvent) => {
    const go = () => act(`/tribes/events/${e.event_id}`, "DELETE");
    if (Platform.OS === "web") { if (window.confirm(`Cancel "${e.title}"?`)) go(); return; }
    Alert.alert("Cancel game night?", `"${e.title}" will be removed for everyone.`, [{ text: "Keep", style: "cancel" }, { text: "Cancel it", style: "destructive", onPress: go }]);
  };
  const calendar = (e: TEvent) => addEventToCalendar({ title: `#${e.tag} game night: ${e.title}`, startsAt: e.starts_at, hours: 2, alarmMin: 15,
    notes: "Plan it in the tribe chat on VlBΞ", icsPath: `/tribes/events/${e.event_id}.ics`, filename: `vlbe-game-night-${e.event_id}.ics`, what: "game night" });

  return (
    <View testID="tribe-events" style={s.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.md }}>
        <Pressable testID="tribe-event-new" onPress={() => setOpen(true)} style={[s.card, s.newCard]}>
          <Icon name="add-circle" size={26} color={colors.onSurface} />
          <Text style={s.newText}>Plan a game night</Text>
        </Pressable>
        {(q.data ?? []).map((e) => (
          <View key={e.event_id} testID={`tribe-event-${e.event_id}`} style={s.card}>
            <Text numberOfLines={1} style={s.title}>📅 {e.title}</Text>
            <Text numberOfLines={1} style={s.sub}>{when(e.starts_at)}{e.game ? ` · ${e.game}` : ""}</Text>
            <View style={s.goingRow}>
              {e.going_users.slice(0, 4).map((u) => <Avatar key={u.user_id} uri={u.avatar} name={u.name} size={20} />)}
              <Text testID={`tribe-event-count-${e.event_id}`} style={s.sub}>{e.going_count} going</Text>
            </View>
            <View style={s.actions}>
              <Pressable testID={`tribe-event-rsvp-${e.event_id}`} onPress={() => act(`/tribes/events/${e.event_id}/rsvp`)} style={[s.rsvp, e.going && s.rsvpOn]}>
                <Text style={[s.rsvpText, e.going && { color: colors.onAccent }]}>{e.going ? "Going ✓" : "RSVP"}</Text>
              </Pressable>
              <Pressable testID={`tribe-event-calendar-${e.event_id}`} accessibilityLabel="Add to calendar" onPress={() => calendar(e)} style={s.iconBtn}>
                <Icon name="calendar-outline" size={18} color={colors.onSurface} />
              </Pressable>
              {e.is_creator && (
                <Pressable testID={`tribe-event-cancel-${e.event_id}`} accessibilityLabel="Cancel game night" onPress={() => cancel(e)} style={s.iconBtn}>
                  <Icon name="trash-outline" size={18} color={colors.error} />
                </Pressable>
              )}
            </View>
          </View>
        ))}
      </ScrollView>

      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={s.backdrop} onPress={() => setOpen(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Text style={s.sheetTitle}>Plan a game night</Text>
          <TextInput testID="tribe-event-title-input" style={s.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="e.g. Ranked grind" placeholderTextColor={colors.muted} />
          <TextInput testID="tribe-event-game-input" style={s.input} value={game} onChangeText={setGame} maxLength={40} placeholder="Game (optional)" placeholderTextColor={colors.muted} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
            {days.map((d, i) => (
              <Pressable key={i} testID={`tribe-event-day-${i}`} onPress={() => setDay(i)} style={[s.chip, day === i && s.rsvpOn]}>
                <Text style={[s.rsvpText, day === i && { color: colors.onAccent }]}>{dayLabel(d, i)}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
            <TextInput testID="tribe-event-time-input" style={[s.input, { width: 100, textAlign: "center" }]} value={time} onChangeText={setTime} maxLength={5} placeholder="21:00"
              placeholderTextColor={colors.muted} keyboardType="numbers-and-punctuation" />
            <Text style={[s.sub, { flex: 1 }]}>Your local time ({pad(new Date().getHours())}:{pad(new Date().getMinutes())} now)</Text>
          </View>
          <Button testID="tribe-event-create" title="Post to the tribe" icon="calendar" loading={busy} disabled={!title.trim()} onPress={create} />
        </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  bar: { paddingVertical: spacing.sm, borderBottomWidth: 0.5, borderBottomColor: c.border },
  card: { width: 210, padding: spacing.sm, gap: 4, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  newCard: { width: 120, alignItems: "center", justifyContent: "center", borderStyle: "dashed" },
  newText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface, textAlign: "center" },
  title: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  goingRow: { flexDirection: "row", alignItems: "center", gap: 2 },
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  rsvp: { flex: 1, minHeight: 44, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, alignItems: "center", justifyContent: "center" },
  rsvpOn: { backgroundColor: c.accent1 },
  rsvpText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  iconBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  sheetTitle: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onSurface },
  input: { minHeight: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 15, color: c.onSurface },
  chip: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, justifyContent: "center" },
}));
