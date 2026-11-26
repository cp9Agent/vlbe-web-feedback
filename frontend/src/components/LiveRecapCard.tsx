import { useQuery } from "@tanstack/react-query";
import { StyleSheet, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { font, radius, spacing } from "@/src/theme";

type Recap = { minutes: number; peak_viewers: number; total_viewers: number; gifts: number; diamonds_earned: number; gifters: number;
  top_gifter: User | null; new_followers: number; chat_messages: number; likes: number };

// Fixed dark colours: shown over the ended live video.
const WHITE = "#FFFFFF";
const BG = "#17151C";
const GOLD = "#F5B301";

// Streamer-only summary shown once a live ends.
export function LiveRecapCard({ sid }: { sid: string }) {
  const q = useQuery({ queryKey: ["stream-recap", sid], queryFn: () => api<Recap>(`/streams/${sid}/recap`) });
  const r = q.data;
  if (!r) return null;
  const stats = [
    { k: "peak", label: "Peak viewers", v: r.peak_viewers },
    { k: "viewers", label: "Total viewers", v: r.total_viewers },
    { k: "diamonds", label: "💎 Earned", v: r.diamonds_earned },
    { k: "gifts", label: "Gifts", v: r.gifts },
    { k: "followers", label: "New followers", v: r.new_followers },
    { k: "minutes", label: "Minutes live", v: r.minutes },
  ];
  return (
    <View testID="live-recap-card" style={s.box}>
      <Text style={s.title}>Your live recap</Text>
      <View style={s.grid}>
        {stats.map((x) => (
          <View key={x.k} style={s.cell}>
            <Text testID={`recap-${x.k}`} style={s.num}>{x.v.toLocaleString()}</Text>
            <Text style={s.lbl}>{x.label}</Text>
          </View>
        ))}
      </View>
      {!!r.top_gifter && <Text testID="recap-top-gifter" style={s.top}>🏆 Top gifter: {r.top_gifter.name}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  box: { backgroundColor: BG, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm, borderWidth: 2, borderColor: GOLD },
  title: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 16 },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: spacing.sm },
  cell: { width: "33.33%", alignItems: "center" },
  num: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 20 },
  lbl: { color: "rgba(255,255,255,0.65)", fontFamily: font, fontSize: 11 },
  top: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 13 },
});
