import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Header, IconButton, Loading } from "@/src/components/ui";
import { useXP } from "@/src/components/VibeLevel";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const ACTION: Record<string, string> = {
  post: "Share a post", comment: "Comment on someone's post", vote: "Vote on a poll or quiz", live: "Go live for 5+ minutes",
  got_like: "Get a like from someone", got_comment: "Get a comment from someone",
};
const ALL_BADGES = [5, 10, 25, 50, 75, 100];

export default function Rewards() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const xp = useXP();
  const lb = useQuery({ queryKey: ["xp-leaderboard"], queryFn: () => api<{ user: User; week_xp: number; level: number }[]>("/xp/leaderboard") });
  const x = xp.data;
  return (
    <View style={s.root}>
      <Header title="Vibe rewards" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      {!x ? <Loading /> : (
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}
          refreshControl={<RefreshControl refreshing={xp.isFetching} onRefresh={() => { xp.refetch(); lb.refetch(); }} />}>
          <View testID="rewards-level" style={s.hero}>
            <Text style={s.big}>Level {x.level}</Text>
            <Text style={s.rank}>{x.rank} · {x.xp.toLocaleString("en-US")} XP</Text>
            <View style={s.track}><View style={[s.fill, { width: `${Math.round(x.progress * 100)}%`, backgroundColor: colors.brandPrimary }]} /></View>
            <Text style={s.sub}>{x.next_level_at ? `${(x.next_level_at - x.xp).toLocaleString("en-US")} XP to level ${x.level + 1}` : "You reached the top level!"} · {x.week_xp} XP this week</Text>
          </View>

          <Pressable testID="open-game-leaderboard" style={[s.hero, s.row]} onPress={() => router.push("/games" as any)}>
            <Text style={s.emoji}>🏆</Text>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>Comment game leaderboard</Text>
              <Text style={s.sub}>Win Caption This, Wrong Answers Only and Guess the Song to earn the Game Champ badge</Text>
            </View>
            <IconButton name="chevron-forward" onPress={() => router.push("/games" as any)} />
          </Pressable>

          <Text style={s.h}>Weekly challenges</Text>
          {x.challenges.map((c) => (
            <View key={c.id} testID={`challenge-${c.id}`} style={s.row}>
              <Text style={s.emoji}>{c.done ? "✅" : "🎯"}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>{c.title}</Text>
                <Text style={s.sub}>{c.progress}/{c.goal} · +{c.reward} XP</Text>
              </View>
            </View>
          ))}
          <Text style={s.note}>Challenges reset every Monday. There are no streaks to keep — take breaks whenever you like.</Text>

          <Text style={s.h}>Ways to earn today</Text>
          {x.today.map((t) => (
            <View key={t.action} testID={`earn-${t.action}`} style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>{ACTION[t.action] ?? t.action}</Text>
                <Text style={s.sub}>+{t.xp} XP each · {t.done}/{t.cap} today</Text>
              </View>
            </View>
          ))}

          <Text style={s.h}>Badges</Text>
          <View style={s.badges}>
            {ALL_BADGES.map((lv) => {
              const b = x.badges.find((y) => y.level === lv);
              return (
                <View key={lv} testID={`badge-${lv}`} style={[s.badge, !b && { opacity: 0.6 }]}>
                  <Text style={{ fontSize: 26 }}>{b ? "🏅" : "🔒"}</Text>
                  <Text style={s.bName} numberOfLines={2}>{b?.name ?? `Level ${lv}`}</Text>
                </View>
              );
            })}
          </View>

          <Text style={s.h}>This week&apos;s top vibes</Text>
          {!lb.data?.length && <Text style={s.sub}>No one has earned XP yet this week.</Text>}
          {lb.data?.map((r, i) => (
            <View key={r.user.user_id} testID={`xp-leader-${i}`} style={s.row}>
              <Text style={s.place}>{i + 1}</Text>
              <Avatar uri={r.user.avatar} name={r.user.name} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={s.label} numberOfLines={1}>{r.user.name}</Text>
                <Text style={s.sub}>Level {r.level}</Text>
              </View>
              <Text style={s.label}>{r.week_xp} XP</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  hero: { padding: spacing.lg, borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border, gap: spacing.sm },
  big: { fontFamily: font, fontWeight: "900", fontSize: 32, color: c.onSurface },
  rank: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurfaceSecondary },
  track: { height: 8, borderRadius: 4, backgroundColor: c.surfaceTertiary, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  h: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  emoji: { fontSize: 22 },
  label: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  note: { fontFamily: font, fontSize: 12, color: c.muted, fontStyle: "italic" },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  badge: { width: "31%", alignItems: "center", gap: 4, padding: spacing.sm, borderRadius: radius.md, backgroundColor: c.surfaceSecondary },
  bName: { fontFamily: font, fontSize: 11, fontWeight: "700", color: c.onSurface, textAlign: "center" },
  place: { width: 22, fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface, textAlign: "center" },
}));
