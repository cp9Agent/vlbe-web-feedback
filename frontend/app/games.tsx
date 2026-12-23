import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Header, IconButton, Loading } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type Row = { rank: number; user: User; points: number; wins: number; crowns: number; solves: number };
type Resp = {
  week_start: string; resets_at: string; rows: Row[]; me: Omit<Row, "user"> | null;
  champion: { user: User; points: number; wins: number; week: string } | null; points: { win: number; crown: number; solve: number };
};
const MEDAL = ["🥇", "🥈", "🥉"];

// Weekly comment-game leaderboard; last week's #1 wears the 🏆 Game Champ badge on their profile.
export default function GamesLeaderboard() {
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["games-leaderboard"], queryFn: () => api<Resp>("/games/leaderboard") });
  const d = q.data;
  const days = d ? Math.max(0, Math.ceil((new Date(d.resets_at).getTime() - Date.now()) / 86400000)) : 0;
  return (
    <View style={s.root}>
      <Header title="Game leaderboard" left={<IconButton testID="back-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />} />
      {!d ? (q.error ? <Text style={[s.sub, { padding: spacing.lg }]}>{(q.error as Error).message}</Text> : <Loading />) : (
        <FlatList
          testID="games-leaderboard-list"
          data={d.rows}
          keyExtractor={(r) => r.user.user_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}
          refreshControl={<RefreshControl refreshing={q.isFetching} onRefresh={() => { q.refetch(); }} />}
          ListHeaderComponent={
            <View style={s.headerBox}>
              {d.champion ? (
                <Pressable testID="game-champion" style={[s.card, s.champ]} onPress={() => router.push(`/user/${d.champion!.user.user_id}` as any)}>
                  <Avatar uri={d.champion.user.avatar} name={d.champion.user.name} size={52} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.kicker}>🏆 LAST WEEK&apos;S GAME CHAMP</Text>
                    <Text style={s.name} numberOfLines={1}>{d.champion.user.name}</Text>
                    <Text style={s.sub}>{d.champion.points} pts · {d.champion.wins} game win{d.champion.wins === 1 ? "" : "s"}</Text>
                  </View>
                </Pressable>
              ) : (
                <View style={s.card}><Text style={s.sub}>No Game Champ yet. Top this week&apos;s board to earn the 🏆 badge on your profile.</Text></View>
              )}
              <View testID="my-game-rank" style={s.card}>
                <Text style={s.kicker}>YOUR WEEK</Text>
                <Text style={s.name}>{d.me ? `#${d.me.rank} · ${d.me.points} pts` : "Not on the board yet"}</Text>
                <Text style={s.sub}>{d.me ? `${d.me.wins} win${d.me.wins === 1 ? "" : "s"} · ${d.me.crowns} 👑 votes · ${d.me.solves} songs guessed` : "Play a comment game to get started"}</Text>
              </View>
              <Text style={s.note}>
                Win a game (most 👑 votes on a post) = {d.points.win} pts · each 👑 your entries get = {d.points.crown} pt · each song you guess = {d.points.solve} pts. Resets in {days} day{days === 1 ? "" : "s"} (Monday, 00:00 UTC).
              </Text>
              <Text style={s.h}>This week</Text>
            </View>
          }
          ListEmptyComponent={<Text style={s.sub}>No points yet this week. Make a Caption This, Wrong Answers Only or Guess the Song post!</Text>}
          renderItem={({ item }) => (
            <Pressable testID={`game-leader-${item.rank}`} style={s.row} onPress={() => router.push(`/user/${item.user.user_id}` as any)}>
              <Text style={s.place}>{MEDAL[item.rank - 1] ?? item.rank}</Text>
              <Avatar uri={item.user.avatar} name={item.user.name} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={s.label} numberOfLines={1}>{item.user.name}</Text>
                <Text style={s.sub}>{item.wins} win{item.wins === 1 ? "" : "s"} · {item.crowns} 👑 · {item.solves} 🎵</Text>
              </View>
              <Text style={s.label}>{item.points} pts</Text>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  headerBox: { gap: spacing.md, marginBottom: spacing.sm },
  card: { padding: spacing.lg, borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border, gap: 4 },
  champ: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderColor: c.accent4, borderWidth: 2 },
  kicker: { fontFamily: font, fontWeight: "900", fontSize: 11, letterSpacing: 0.8, color: c.muted },
  name: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  h: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56 },
  place: { width: 28, fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface, textAlign: "center" },
  label: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  note: { fontFamily: font, fontSize: 12, color: c.muted, lineHeight: 17 },
}));
