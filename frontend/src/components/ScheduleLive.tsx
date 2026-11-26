import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";

import { addLiveToCalendar } from "@/src/addToCalendar";
import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type Scheduled = { schedule_id: string; user_id: string; title: string; category?: string | null; starts_at: string; status: string; reminded: boolean; reminder_count: number };

const dayLabel = (d: Date, i: number) => (i === 0 ? "Today" : i === 1 ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" }));
const pad = (n: number) => String(n).padStart(2, "0");
function countdown(iso: string, nowMs: number) {
  const ms = new Date(iso).getTime() - nowMs;
  if (ms <= 0) return "Starting now";
  const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  if (d > 0) return `Starts in ${d}d ${h}h`;
  if (h > 0) return `Starts in ${h}h ${m % 60}m`;
  return `Starts in ${pad(m)}:${pad(Math.floor((ms % 60000) / 1000))}`;
}
type Best = { enough_data: boolean; slots: { starts_at: string; share: number }[] };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// Go Live screen: plan a live for later. Followers get a join alert when it starts.
export function ScheduleLive({ title, category }: { title: string; category: string }) {
  const s = useStyles();
  const qc = useQueryClient();
  const days = Array.from({ length: 8 }, (_, i) => new Date(Date.now() + i * 86400000));
  const [day, setDay] = useState(1);
  const [time, setTime] = useState("19:00");
  const [busy, setBusy] = useState(false);
  const best = useQuery({ queryKey: ["best-times"], queryFn: () => api<Best>("/me/best-times") });
  const pick = (iso: string) => {
    const t = new Date(iso);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const start = new Date(t); start.setHours(0, 0, 0, 0);
    setDay(Math.min(7, Math.round((start.getTime() - today.getTime()) / 86400000)));
    setTime(`${pad(t.getHours())}:${pad(t.getMinutes())}`);
  };
  const save = async () => {
    if (!title.trim()) return toast("Give your stream a title first");
    const m = time.match(/^(\d{1,2}):(\d{2})$/);
    if (!m || +m[1] > 23 || +m[2] > 59) return toast("Enter a time like 19:30");
    const d = new Date(days[day]);
    d.setHours(+m[1], +m[2], 0, 0);
    setBusy(true);
    try {
      await api("/scheduled-lives", { method: "POST", body: { title, category, starts_at: d.toISOString() } });
      toast(`Scheduled for ${when(d.toISOString())}`);
      qc.invalidateQueries({ queryKey: ["scheduled"] });
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <View testID="schedule-live" style={s.box}>
      <Text style={s.title}>Or schedule it for later</Text>
      <Text style={s.sub}>Followers get a join alert when you go live within 2 hours of this time.</Text>
      <View testID="best-times" style={s.best}>
        <Text style={s.bestTitle}>✨ Best times for your followers</Text>
        {best.data?.enough_data ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing.sm }}>
            {[...best.data.slots].sort((a, b) => b.share - a.share).map((b, i) => (
              <Pressable key={b.starts_at} testID={`best-time-${i}`} style={s.chip} onPress={() => pick(b.starts_at)}>
                <Text style={s.chipText}>{new Date(b.starts_at).toLocaleString(undefined, { weekday: "short", hour: "numeric" })} · {Math.round(b.share * 100)}%</Text>
              </Pressable>
            ))}
          </View>
        ) : <Text testID="best-times-empty" style={s.sub}>Not enough follower activity yet. Evenings (7–9pm) and weekends usually work best.</Text>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {days.map((d, i) => (
          <Pressable key={i} testID={`schedule-day-${i}`} onPress={() => setDay(i)} style={[s.chip, day === i && s.chipOn]}>
            <Text style={[s.chipText, day === i && s.chipTextOn]}>{dayLabel(d, i)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
        <TextInput testID="schedule-time-input" style={s.input} value={time} onChangeText={setTime} placeholder="19:30" maxLength={5} keyboardType="numbers-and-punctuation" />
        <Button testID="schedule-live-button" title="Schedule" icon="calendar" variant="secondary" loading={busy} onPress={save} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

// Profile: upcoming lives. The owner can cancel them.
export function UpcomingLives({ uid, hostName }: { uid: string; hostName?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["scheduled", uid], queryFn: () => api<Scheduled[]>(`/users/${uid}/scheduled-lives`), refetchInterval: 60000 });
  const mine = user?.user_id === uid;
  const [nowMs, setNowMs] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!q.data?.length) return null;
  const remind = async (x: Scheduled) => {
    try {
      const r = await api<Scheduled>(`/scheduled-lives/${x.schedule_id}/remind`, { method: "POST" });
      toast(r.reminded ? "We'll remind you 10 minutes before" : "Reminder off");
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };
  const cancel = async (x: Scheduled) => {
    try {
      await api(`/scheduled-lives/${x.schedule_id}`, { method: "DELETE" });
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <View testID="upcoming-lives" style={s.box}>
      <Text style={s.title}>Upcoming lives</Text>
      {q.data.map((x) => (
        <View key={x.schedule_id} testID={`upcoming-${x.schedule_id}`} style={s.row}>
          <Icon name="calendar" size={18} color={colors.onSurface} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={s.rowTitle}>{x.title}</Text>
            <Text style={s.sub}>{when(x.starts_at)}{x.category ? ` · ${x.category}` : ""}</Text>
            <Text testID={`countdown-${x.schedule_id}`} style={s.count}>{countdown(x.starts_at, nowMs)}</Text>
          </View>
          {mine && x.reminder_count > 0 && <Text style={s.sub}>🔔 {x.reminder_count}</Text>}
          {!mine && (
            <Pressable testID={`upcoming-calendar-${x.schedule_id}`} hitSlop={6} style={[s.remind, { width: 44, justifyContent: "center", paddingHorizontal: 0 }]} onPress={() => addLiveToCalendar(x, hostName)}>
              <Icon name="calendar-outline" size={16} color={colors.onSurface} />
            </Pressable>
          )}
          {!mine && (
            <Pressable testID={`upcoming-remind-${x.schedule_id}`} style={[s.remind, x.reminded && s.remindOn]} onPress={() => remind(x)}>
              <Icon name={x.reminded ? "notifications" : "notifications-outline"} size={16} color={x.reminded ? colors.surface : colors.onSurface} />
              <Text style={[s.remindText, x.reminded && { color: colors.surface }]}>{x.reminded ? "Reminder set" : "Remind me"}</Text>
            </Pressable>
          )}
          {mine && (
            <Pressable testID={`upcoming-cancel-${x.schedule_id}`} hitSlop={8} style={s.cancel} onPress={() => cancel(x)}>
              <Text style={s.cancelText}>Cancel</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  title: { fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, justifyContent: "center" },
  chipOn: { backgroundColor: c.onSurface },
  chipText: { fontFamily: font, fontWeight: "700", color: c.onSurface },
  chipTextOn: { color: c.surface },
  input: { width: 96, minHeight: 48, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 16, color: c.onSurface, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  count: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
  best: { gap: spacing.xs, padding: spacing.sm, borderRadius: radius.md, backgroundColor: c.surfaceTertiary },
  bestTitle: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  rowTitle: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  remind: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface },
  remindOn: { backgroundColor: c.onSurface },
  remindText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  cancel: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.sm },
  cancelText: { fontFamily: font, fontWeight: "800", color: c.error },
}));
