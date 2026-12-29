import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { StyledName } from "@/src/components/NameText";
import { Avatar } from "@/src/components/ui";
import { useMaterial } from "@/src/glass/Surface";
import { font, mono, spacing } from "@/src/theme";

type Period = "live" | "week" | "all";
type Row = { user: User; coins: number };
const MEDALS = ["🥇", "🥈", "🥉"];

// Ranked gifters to one streamer, with "This live / This week / All time" tabs.
export function GifterBoard({ uid, streamId, liveLabel = "This live", onOpenUser }: {
  uid: string; streamId?: string; dark?: boolean; liveLabel?: string; onOpenUser?: () => void;
}) {
  const router = useRouter();
  const m = useMaterial();
  const [period, setPeriod] = useState<Period>("live");
  const q = useQuery({
    queryKey: ["gifter-board", uid, period, streamId ?? ""],
    queryFn: () => api<Row[]>(`/users/${uid}/top-supporters?period=${period}${streamId && period === "live" ? `&stream_id=${streamId}` : ""}`),
    refetchInterval: period === "live" && streamId ? 10000 : false,
  });
  const text = m.text;
  const muted = m.textMuted;
  const accent = m.accentInk;
  const tabs: [Period, string][] = [["live", liveLabel], ["week", "This week"], ["all", "All time"]];
  return (
    <View testID="gifter-board" style={{ gap: spacing.sm }}>
      <View style={[st.tabs, { borderColor: m.edge }]}>
        {tabs.map(([k, label]) => {
          const on = period === k;
          return (
            <Pressable key={k} testID={`gifter-tab-${k}`} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setPeriod(k)}
              style={[st.tab, on && { backgroundColor: m.fillSolid, borderColor: m.edgeHi }]}>
              <Text style={[st.tabText, { color: on ? accent : muted }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {q.isLoading ? <ActivityIndicator color={accent} style={{ padding: spacing.lg }} /> : !(q.data ?? []).length ? (
        <Text testID="gifter-board-empty" style={[st.empty, { color: muted }]}>No gifts yet. The first gifter takes the crown.</Text>
      ) : (q.data ?? []).map((r, i) => (
        <Pressable key={r.user.user_id} testID={`gifter-row-${i + 1}`} style={[st.row, { borderColor: m.edge }]}
          onPress={() => { onOpenUser?.(); router.push(`/user/${r.user.user_id}` as any); }}>
          <Text style={[st.rank, { color: text }]}>{MEDALS[i] ?? `#${i + 1}`}</Text>
          <Avatar uri={r.user.avatar} name={r.user.name} size={34} />
          <View style={{ flex: 1 }}>
            <StyledName st={r.user.style} numberOfLines={1} style={[st.name, { color: text }]}>{r.user.name}</StyledName>
            {!!r.user.username && <Text numberOfLines={1} style={[st.sub, { color: muted }]}>@{r.user.username}</Text>}
          </View>
          <Text style={[st.coins, { color: accent }]}>🪙 {r.coins.toLocaleString("en-US")}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const st = StyleSheet.create({
  tabs: { flexDirection: "row", gap: 4, padding: 3, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  tab: { flex: 1, minHeight: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent" },
  tabText: { fontFamily: font, fontWeight: "800", fontSize: 12 },
  empty: { fontFamily: font, fontSize: 13, textAlign: "center", padding: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  rank: { width: 30, fontFamily: font, fontWeight: "900", fontSize: 15, textAlign: "center" },
  name: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  sub: { fontFamily: font, fontSize: 11 },
  coins: { fontFamily: mono, fontWeight: "900", fontSize: 13 },
});
