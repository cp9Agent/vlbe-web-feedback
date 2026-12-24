import { useQuery } from "@tanstack/react-query";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { api, BASE, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Icon } from "@/src/components/ui";
import { shareLink } from "@/src/share";
import { shareImage } from "@/src/shareImage";
import { ShoutoutButton } from "@/src/components/ShoutoutButton";
import { font, radius, spacing } from "@/src/theme";

type Recap = { minutes: number; peak_viewers: number; total_viewers: number; gifts: number; diamonds_earned: number; gifters: number;
  top_gifter: User | null; new_followers: number; chat_messages: number; likes: number };

// Fixed dark colors: shown over the ended live video.
const WHITE = "#FFFFFF";
const BG = "#17151C";
const GOLD = "#F5B301";

const n = (v: number, w: string) => `${v.toLocaleString("en-US")} ${w}${v === 1 ? "" : "s"}`;

// Streamer-only summary shown once a live ends.
export function LiveRecapCard({ sid }: { sid: string }) {
  const { user } = useAuth();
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
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[s.title, { flex: 1 }]}>Your live recap</Text>
        <Pressable testID="recap-share" style={s.share} onPress={() => shareLink(
          `My VlBΞ live recap: ${n(r.peak_viewers, "peak viewer")}, ${r.diamonds_earned.toLocaleString("en-US")} 💎, ${n(r.gifts, "gift")} and ${n(r.new_followers, "new follower")}${r.minutes ? ` in ${r.minutes} min` : ""}! Follow me for the next one`,
          `${BASE}/user/${user?.user_id ?? ""}`)}>
          <Icon name="share-social" size={16} color="#000000" /><Text style={s.shareText}>Share</Text>
        </Pressable>
        <Pressable testID="recap-share-image" style={[s.share, { marginLeft: spacing.sm }]} onPress={() => shareImage(`/api/streams/${sid}/recap-card.png`, "live-recap.png", "My live recap")}>
          <Icon name="image" size={16} color="#000000" /><Text style={s.shareText}>Picture</Text>
        </Pressable>
      </View>
      <View style={s.grid}>
        {stats.map((x) => (
          <View key={x.k} style={s.cell}>
            <Text testID={`recap-${x.k}`} style={s.num}>{x.v.toLocaleString("en-US")}</Text>
            <Text style={s.lbl}>{x.label}</Text>
          </View>
        ))}
      </View>
      {!!r.top_gifter && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <Text testID="recap-top-gifter" style={[s.top, { flex: 1 }]}>🏆 Top gifter: {r.top_gifter.name}</Text>
          <ShoutoutButton fan={r.top_gifter} dark />
        </View>
      )}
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
  share: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: GOLD, borderRadius: radius.pill, minHeight: 44, paddingHorizontal: spacing.md },
  shareText: { color: "#000000", fontFamily: font, fontWeight: "800", fontSize: 13 },
  top: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 13 },
});
