import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { startCall } from "@/src/components/CallWatcher";
import { Avatar, Icon, timeAgo, toast } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";

type Missed = { user: User; reason: "missed_call" | "declined" | "alert"; stream_title: string; at: string };

// Fixed dark colours: shown over the ended live and on the Interactions tab alike.
const WHITE = "#FFFFFF";
const BG = "#17151C";
const GREEN = "#22C55E";
const LABEL = { missed_call: "Missed your call", declined: "Declined your call", alert: "Didn't come after your alert" };

// After a live: who missed the streamer's call or join alert, with one-tap call back.
export function MissedRecap({ sid, testID = "missed-recap" }: { sid?: string; testID?: string }) {
  const router = useRouter();
  const q = useQuery({ queryKey: ["missed-recap", sid ?? "all"], queryFn: () => api<Missed[]>(`/me/missed-recap${sid ? `?sid=${sid}` : ""}`), refetchInterval: 15000 });
  const rows = q.data ?? [];
  if (!rows.length) return null;
  const callBack = async (u: User) => {
    try {
      const c = await startCall(u.user_id, "audio");
      router.push(`/call/${c.call_id}` as any);
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <View testID={testID} style={s.box}>
      <Text style={s.title}>Missed you during your live</Text>
      <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
        {rows.map((r) => (
          <View key={r.user.user_id} testID={`missed-row-${r.user.user_id}`} style={s.row}>
            <Avatar uri={r.user.avatar} name={r.user.name} size={36} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={s.name}>{r.user.name}</Text>
              <Text numberOfLines={1} style={s.sub}>{LABEL[r.reason]} · {timeAgo(r.at)}</Text>
            </View>
            <Pressable testID={`missed-callback-${r.user.user_id}`} style={s.call} onPress={() => callBack(r.user)}>
              <Icon name="call" size={16} color={WHITE} /><Text style={s.callText}>Call back</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: BG, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm, borderWidth: 2, borderColor: GREEN },
  title: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 16 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingVertical: spacing.xs },
  name: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 14 },
  sub: { color: "rgba(255,255,255,0.65)", fontFamily: font, fontSize: 12 },
  call: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: GREEN, borderRadius: radius.pill, minHeight: 44, paddingHorizontal: spacing.md },
  callText: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 13 },
});
