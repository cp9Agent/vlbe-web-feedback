import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { addLiveToCalendar } from "@/src/addToCalendar";
import type { Scheduled } from "@/src/components/ScheduleLive";
import { Avatar, Empty, Icon, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Item = Scheduled & { host: User };

const dayKey = (iso: string) => new Date(iso).toDateString();
const dayTitle = (iso: string) => {
  const d = new Date(iso), t = new Date();
  const tm = new Date(t.getTime() + 86400000);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === tm.toDateString()) return "Tomorrow";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
};

// Explore › This week: upcoming lives from people you follow, grouped by day, with Remind me.
export function ScheduleCalendar({ head, bottom }: { head: React.ReactElement; bottom: number }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const q = useQuery({ queryKey: ["follow-schedule"], queryFn: () => api<Item[]>("/explore/schedule"), refetchInterval: 60000 });
  const remind = async (x: Item) => {
    try {
      const r = await api<Scheduled>(`/scheduled-lives/${x.schedule_id}/remind`, { method: "POST" });
      toast(r.reminded ? "We'll remind you 10 minutes before" : "Reminder off");
      q.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <FlatList
      testID="explore-schedule-list"
      data={q.data ?? []}
      keyExtractor={(x) => x.schedule_id}
      ListHeaderComponent={head}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: bottom }}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} />}
      ListEmptyComponent={q.isLoading ? <Loading /> : <Empty testID="explore-schedule-empty" icon="calendar-outline" title="No lives planned this week" subtitle="When people you follow schedule a live, it shows up here." />}
      renderItem={({ item, index }) => {
        const first = index === 0 || dayKey(q.data![index - 1].starts_at) !== dayKey(item.starts_at);
        return (
          <View>
            {first && <Text testID={`schedule-day-header-${index}`} style={s.day}>{dayTitle(item.starts_at)}</Text>}
            <View testID={`schedule-item-${item.schedule_id}`} style={s.row}>
              <Text style={s.time}>{new Date(item.starts_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</Text>
              <Pressable style={s.who} onPress={() => router.push(`/user/${item.host.user_id}` as any)}>
                <Avatar uri={item.host.avatar} name={item.host.name} size={36} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.title}>{item.title}</Text>
                  <Text numberOfLines={1} style={s.sub}>@{item.host.username}{item.category ? ` · ${item.category}` : ""}</Text>
                </View>
              </Pressable>
              <Pressable testID={`schedule-calendar-${item.schedule_id}`} hitSlop={6} style={s.bell} onPress={() => addLiveToCalendar(item)}>
                <Icon name="calendar-outline" size={18} color={colors.onSurface} />
              </Pressable>
              <Pressable testID={`schedule-remind-${item.schedule_id}`} hitSlop={6} style={[s.bell, item.reminded && { backgroundColor: colors.onSurface }]} onPress={() => remind(item)}>
                <Icon name={item.reminded ? "notifications" : "notifications-outline"} size={18} color={item.reminded ? colors.surface : colors.onSurface} />
              </Pressable>
            </View>
          </View>
        );
      }}
    />
  );
}

const useStyles = makeStyles((c) => ({
  day: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface, marginTop: spacing.md, marginBottom: spacing.xs },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  time: { width: 64, fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
  who: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  bell: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: c.onSurface, alignItems: "center", justifyContent: "center" },
}));
