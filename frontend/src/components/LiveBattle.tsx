import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { LiveRoom } from "@/src/components/LiveRoom";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";

// Battle overlay sits on top of live video, so its colors stay the same in light and dark mode.
const WHITE = "#FFFFFF";
const PINK = "#FF3B6B";
const BLUE = "#3B82F6";
const GOLD = "#F5B301";
const SHEET = "#17151C";
const GLASS = "rgba(0,0,0,0.55)";

type Side = { stream_id: string; host: User | null; team: User[]; score: number; taps: number; gift_points: number };
export type Battle = {
  battle_id: string; status: "pending" | "live" | "ended"; minutes: number; ends_at: string | null; expires_at: string | null;
  my_side: number; winner: number | null; sides: Side[]; i_challenged: boolean; i_am_invited: boolean; can_tap: boolean; my_taps: number; in_battle: boolean;
  i_host: boolean; rematch_of: string | null; supporters: Supporter[][];
};
type Supporter = { user: User; coins: number; mvp: boolean };
type Opp = { stream_id: string; title: string; host: User; guests: number; battle_wins: number };

function useSecondsLeft(iso: string | null) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!iso) return;
    const tick = () => setN(Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [iso]);
  return n;
}
const clock = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
const handle = (u?: User | null) => `@${u?.username || u?.name || "streamer"}`;

// Two lives side by side: my live on the left, the other team's live on the right, a shared vote bar viewers fill with taps (+ gifts).
export function BattleOverlay({ battle, top, isHost, mediaReady, onChange, onHeight }: { battle: Battle; top: number; isHost: boolean; mediaReady: boolean; onChange: () => void; onHeight?: (h: number) => void }) {
  const left = battle.sides[battle.my_side];
  const right = battle.sides[1 - battle.my_side];
  const secs = useSecondsLeft(battle.status === "live" ? battle.ends_at : battle.expires_at);
  const [busy, setBusy] = useState(false);
  const [bump, setBump] = useState<[number, number]>([0, 0]); // optimistic taps not yet in the server score
  const pending = useRef<[number, number]>([0, 0]);
  const scoreKey = `${battle.sides[0].score}-${battle.sides[1].score}`;
  useEffect(() => { setBump([0, 0]); }, [scoreKey]);
  // Quick taps are batched and sent twice a second, so tapping fast never floods the server.
  const capped = useRef(battle.my_taps >= 300);
  const [isCapped, setIsCapped] = useState(battle.my_taps >= 300);
  useEffect(() => {
    if (!battle.can_tap) return;
    const t = setInterval(() => {
      for (const side of [0, 1] as const) {
        const n = Math.min(pending.current[side], 10);
        if (!n || capped.current) continue;
        pending.current[side] -= n;
        api(`/battles/${battle.battle_id}/tap`, { method: "POST", body: { side, taps: n } }).catch((e: any) => {
          const m = String(e.message);
          if (m.startsWith("Easy")) { pending.current[side] += n; return; } // too quick: send these taps with the next batch
          if (m.startsWith("You've used all")) { capped.current = true; setIsCapped(true); setBump([0, 0]); }
          pending.current = [0, 0];
          toast(m);
        });
        break; // one side per tick (server allows one request every 0.4s)
      }
    }, 500);
    return () => clearInterval(t);
  }, [battle.can_tap, battle.battle_id]);

  const act = async (action: string) => {
    setBusy(true);
    try { await api(`/battles/${battle.battle_id}/${action}`, { method: "POST" }); onChange(); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };

  if (battle.status === "pending") {
    if (battle.i_am_invited) {
      return (
        <View testID="battle-invite" style={[s.card, { top }]}>
          <Text style={s.cardTitle}>{battle.rematch_of ? `🔁 ${handle(right.host)} wants a rematch!` : `⚔️ ${handle(right.host)} wants a ${battle.minutes}-minute team battle`}</Text>
          <Text style={s.cardSub}>Your guests join your team. Viewers on both lives tap the bar and send gifts to vote. {secs}s to answer.</Text>
          <View style={s.row}>
            <Pressable testID="battle-decline" disabled={busy} style={[s.btn, { backgroundColor: "rgba(255,255,255,0.18)" }]} onPress={() => act("decline")}><Text style={s.btnText}>Decline</Text></Pressable>
            <Pressable testID="battle-accept" disabled={busy} style={[s.btn, { backgroundColor: PINK }]} onPress={() => act("accept")}><Text style={s.btnText}>Accept battle</Text></Pressable>
          </View>
        </View>
      );
    }
    if (battle.i_challenged) {
      return (
        <View testID="battle-waiting" style={[s.card, { top }]}>
          <View style={s.row}><ActivityIndicator color={WHITE} /><Text style={s.cardTitle}>Waiting for {handle(right.host)} to accept… {secs}s</Text></View>
          <Pressable testID="battle-cancel" disabled={busy} style={[s.btn, { backgroundColor: "rgba(255,255,255,0.18)" }]} onPress={() => act("cancel")}><Text style={s.btnText}>Cancel challenge</Text></Pressable>
        </View>
      );
    }
    return null;
  }

  const lScore = left.score + bump[battle.my_side];
  const rScore = right.score + bump[1 - battle.my_side];
  const total = lScore + rScore;
  const lPct = total ? Math.min(92, Math.max(8, (lScore / total) * 100)) : 50;
  const tap = (sideIdx: number) => {
    if (capped.current) return;
    pending.current[sideIdx as 0 | 1] += 1;
    setBump((b) => { const n: [number, number] = [b[0], b[1]]; n[sideIdx] += 1; return n; });
  };
  const ended = battle.status === "ended";
  const winSide = ended && battle.winner !== null && battle.winner >= 0 ? battle.sides[battle.winner] : null;

  return (
    <View testID="battle-overlay" pointerEvents="box-none" style={[s.wrap, { top }]} onLayout={(e) => onHeight?.(e.nativeEvent.layout.height)}>
      <View style={s.panes} pointerEvents="box-none">
        <View style={s.pane} pointerEvents="none">
          <TeamTag side={left} color={PINK} align="left" />
        </View>
        <View testID="battle-opponent-pane" style={[s.pane, s.oppPane]} pointerEvents="none">
          <OpponentVideo side={right} mediaReady={mediaReady} />
          <TeamTag side={right} color={BLUE} align="right" />
        </View>
      </View>
      <View testID="battle-vote-bar" style={s.bar} pointerEvents="none">
        <View style={[s.seg, { width: `${lPct}%`, backgroundColor: PINK }]}><Text testID="battle-score-left" style={s.score}>{lScore.toLocaleString("en-US")}</Text></View>
        <View style={[s.seg, { flex: 1, backgroundColor: BLUE, alignItems: "flex-end" }]}><Text testID="battle-score-right" style={s.score}>{rScore.toLocaleString("en-US")}</Text></View>
        <View style={s.clock} pointerEvents="none"><Text testID="battle-clock" style={s.clockText}>{ended ? "END" : `⚔️ ${clock(secs)}`}</Text></View>
      </View>
      <View style={s.supRow} pointerEvents="none">
        <Supporters list={battle.supporters?.[battle.my_side] ?? []} color={PINK} testID="battle-supporters-left" />
        <Supporters list={battle.supporters?.[1 - battle.my_side] ?? []} color={BLUE} testID="battle-supporters-right" />
      </View>
      {ended ? (
        <View style={{ gap: spacing.sm, alignItems: "center" }}>
          <ResultBanner text={winSide ? `🏆 Team ${handle(winSide.host)} wins!` : "🤝 It's a tie!"} />
          {battle.i_host && (
            <Pressable testID="battle-rematch" disabled={busy} style={[s.smallBtn, { backgroundColor: PINK, marginLeft: 0 }]} onPress={() => act("rematch")}>
              {busy ? <ActivityIndicator color={WHITE} /> : <Text style={s.btnText}>🔁 Rematch</Text>}
            </Pressable>
          )}
        </View>
      ) : battle.can_tap && isCapped ? (
        <Text testID="battle-taps-used" style={[s.hint, { alignSelf: "center" }]}>All your taps are in · send a gift to add more points</Text>
      ) : battle.can_tap ? (
        <View style={s.row}>
          <TapButton testID="battle-tap-left" color={PINK} label={`Tap for ${handle(left.host)}`} onPress={() => tap(battle.my_side)} />
          <TapButton testID="battle-tap-right" color={BLUE} label={`Tap for ${handle(right.host)}`} onPress={() => tap(1 - battle.my_side)} />
        </View>
      ) : isHost ? (
        <View style={s.row}>
          <Text style={s.hint}>Viewers tap the bar · every gifted coin is a point</Text>
          <Pressable testID="battle-end" disabled={busy} style={[s.smallBtn]} onPress={() => act("end")}><Text style={s.btnText}>End battle</Text></Pressable>
        </View>
      ) : battle.in_battle ? <Text style={s.hint}>You&apos;re on a team · your viewers vote for you</Text> : null}
    </View>
  );
}

// Top 3 gifters for a side during this battle; the battle's biggest gifter wears the 👑 MVP crown.
function Supporters({ list, color, testID }: { list: Supporter[]; color: string; testID: string }) {
  return (
    <View testID={testID} style={[s.sup, { borderColor: color }]}>
      {list.length === 0 ? <Text style={s.supEmpty}>Send a gift to support</Text> : list.map((x, k) => (
        <View key={x.user.user_id} testID={`${testID}-${k}`} style={s.supItem}>
          <View>
            <Avatar uri={x.user.avatar} name={x.user.name} size={26} />
            {x.mvp && <Text testID="battle-mvp" style={s.crown}>👑</Text>}
          </View>
          <Text style={s.supCoins}>{x.coins >= 1000 ? `${(x.coins / 1000).toFixed(1)}k` : x.coins}</Text>
        </View>
      ))}
    </View>
  );
}

function TeamTag({ side, color, align }: { side: Side; color: string; align: "left" | "right" }) {
  return (
    <View style={[s.tag, align === "right" ? { right: 6, alignItems: "flex-end" } : { left: 6 }]} pointerEvents="none">
      <View style={[s.hostChip, { borderColor: color }]}>
        <Avatar uri={side.host?.avatar} name={side.host?.name} size={22} />
        <Text numberOfLines={1} style={s.chipText}>{handle(side.host)}</Text>
      </View>
      {side.team.length > 0 && (
        <View testID={`battle-team-${align}`} style={s.teamRow}>
          {side.team.slice(0, 5).map((g) => <Avatar key={g.user_id} uri={g.avatar} name={g.name} size={20} />)}
          <Text style={s.teamText}>+{side.team.length} team</Text>
        </View>
      )}
    </View>
  );
}

function OpponentVideo({ side, mediaReady }: { side: Side; mediaReady: boolean }) {
  const [st, setSt] = useState<"connecting" | "connected" | "unavailable">("connecting");
  return (
    <View style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, s.oppFallback]}>
        <Avatar uri={side.host?.avatar} name={side.host?.name} size={64} />
        {st !== "connected" && <Text style={s.hint}>{mediaReady && st === "connecting" ? "Connecting…" : "LIVE"}</Text>}
      </View>
      {mediaReady && side.host && (
        <LiveRoom roomType="stream" id={side.stream_id} video secondary hostId={side.host.user_id} style={StyleSheet.absoluteFill} onStatus={setSt} />
      )}
    </View>
  );
}

function TapButton({ label, color, onPress, testID }: { label: string; color: string; onPress: () => void; testID: string }) {
  const sc = useSharedValue(1);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: sc.value }] }));
  return (
    <Animated.View style={[{ flex: 1 }, st]}>
      <Pressable testID={testID} style={[s.tapBtn, { backgroundColor: color }]}
        onPress={() => { sc.value = withSequence(withTiming(0.9, { duration: 60 }), withSpring(1)); onPress(); }}>
        <Icon name="flash" size={16} color={WHITE} />
        <Text numberOfLines={1} style={s.btnText}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

function ResultBanner({ text }: { text: string }) {
  const sc = useSharedValue(0.6);
  useEffect(() => { sc.value = withSpring(1, { damping: 8 }); }, [sc]);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: sc.value }] }));
  return <Animated.View testID="battle-result" style={[s.result, st]}><Text style={s.resultText}>{text}</Text></Animated.View>;
}

// Streamer: pick another live streamer and a length, then send the challenge.
export function BattleSheet({ sid, visible, onClose, onSent }: { sid: string; visible: boolean; onClose: () => void; onSent: () => void }) {
  const insets = useSafeAreaInsets();
  const [minutes, setMinutes] = useState(5);
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["battle-opps", sid], queryFn: () => api<Opp[]>(`/streams/${sid}/battle/opponents`), enabled: visible, refetchInterval: visible ? 8000 : false });
  const send = async (o: Opp) => {
    setBusy(o.stream_id);
    try {
      await api(`/streams/${sid}/battle`, { method: "POST", body: { stream_id: o.stream_id, minutes } });
      toast(`Challenge sent to @${o.host.username}`);
      onSent();
      onClose();
    } catch (e: any) { toast(e.message); }
    setBusy(null);
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.dim} onPress={onClose} />
      <View testID="battle-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.sheetTitle}>⚔️ Start a team battle</Text>
        <Text style={s.cardSub}>Your guests are your teammates. Viewers on both lives fill the bar by tapping, and gifts add points.</Text>
        <View style={s.row}>
          {[3, 5, 10].map((m) => (
            <Pressable key={m} testID={`battle-minutes-${m}`} style={[s.chip, minutes === m && { backgroundColor: PINK, borderColor: PINK }]} onPress={() => setMinutes(m)}>
              <Text style={s.btnText}>{m} min</Text>
            </Pressable>
          ))}
        </View>
        {q.isLoading ? <ActivityIndicator color={WHITE} /> : (
          <FlatList data={q.data ?? []} keyExtractor={(o) => o.stream_id} style={{ maxHeight: 380 }}
            ListEmptyComponent={<Text style={s.empty}>{q.error ? (q.error as Error).message : "No one else is live and free to battle right now."}</Text>}
            renderItem={({ item }) => (
              <View testID={`battle-opp-${item.host.user_id}`} style={s.oppRow}>
                <Avatar uri={item.host.avatar} name={item.host.name} size={40} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.chipText}>{item.host.name}</Text>
                  <Text numberOfLines={1} style={s.hint}>{item.title}{item.guests ? ` · team of ${item.guests + 1}` : ""}{item.battle_wins ? ` · ${item.battle_wins} win${item.battle_wins === 1 ? "" : "s"}` : ""}</Text>
                </View>
                <Pressable testID={`battle-challenge-${item.host.user_id}`} disabled={!!busy} style={[s.smallBtn, { backgroundColor: PINK }]} onPress={() => send(item)}>
                  {busy === item.stream_id ? <ActivityIndicator color={WHITE} /> : <Text style={s.btnText}>Challenge</Text>}
                </Pressable>
              </View>
            )} />
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  wrap: { position: "absolute", left: 0, right: 0, zIndex: 30, gap: spacing.sm },
  panes: { flexDirection: "row", height: 230, marginHorizontal: spacing.sm, gap: 4 },
  pane: { flex: 1, borderRadius: radius.md, overflow: "hidden", borderWidth: 2, borderColor: PINK },
  oppPane: { borderColor: BLUE, backgroundColor: "#0B1020" },
  oppFallback: { alignItems: "center", justifyContent: "center", gap: spacing.sm },
  tag: { position: "absolute", bottom: 6, maxWidth: "92%", gap: 4 },
  hostChip: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: GLASS, borderRadius: radius.pill, borderWidth: 1.5, paddingRight: 8, paddingLeft: 2, paddingVertical: 2 },
  chipText: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 13, flexShrink: 1 },
  teamRow: { flexDirection: "row", alignItems: "center", gap: 2, backgroundColor: GLASS, borderRadius: radius.pill, paddingHorizontal: 4, paddingVertical: 2 },
  teamText: { color: WHITE, fontFamily: font, fontWeight: "700", fontSize: 11, marginLeft: 2 },
  bar: { flexDirection: "row", height: 28, marginHorizontal: spacing.sm, borderRadius: 14, overflow: "hidden", borderWidth: 2, borderColor: WHITE },
  seg: { justifyContent: "center", paddingHorizontal: 10 },
  score: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 13 },
  clock: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" },
  clockText: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 12, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 10, paddingHorizontal: 8, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm },
  tapBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, minHeight: 44, borderRadius: radius.pill, paddingHorizontal: spacing.md, borderWidth: 2, borderColor: WHITE },
  btn: { flex: 1, minHeight: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  smallBtn: { minHeight: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg, backgroundColor: "rgba(255,255,255,0.2)", marginLeft: "auto" },
  btnText: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 14 },
  hint: { color: "rgba(255,255,255,0.8)", fontFamily: font, fontSize: 12, flexShrink: 1 },
  card: { position: "absolute", left: spacing.lg, right: spacing.lg, zIndex: 35, backgroundColor: "rgba(23,21,28,0.94)", borderRadius: radius.lg, borderWidth: 2, borderColor: PINK, padding: spacing.lg, gap: spacing.md },
  cardTitle: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 16, flexShrink: 1 },
  cardSub: { color: "rgba(255,255,255,0.75)", fontFamily: font, fontSize: 13, lineHeight: 18 },
  result: { alignSelf: "center", backgroundColor: "rgba(0,0,0,0.75)", borderRadius: radius.pill, borderWidth: 2, borderColor: GOLD, paddingHorizontal: spacing.xl, paddingVertical: spacing.sm },
  resultText: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 18 },
  supRow: { flexDirection: "row", gap: 4, marginHorizontal: spacing.sm },
  sup: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 6, borderRadius: radius.md, borderWidth: 1.5, backgroundColor: GLASS },
  supItem: { flexDirection: "row", alignItems: "center", gap: 2 },
  supCoins: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 11 },
  supEmpty: { color: "rgba(255,255,255,0.7)", fontFamily: font, fontSize: 11 },
  crown: { position: "absolute", top: -11, left: 5, fontSize: 13 },
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: SHEET, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  sheetTitle: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 18 },
  chip: { minHeight: 44, paddingHorizontal: spacing.lg, borderRadius: radius.pill, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.4)", alignItems: "center", justifyContent: "center" },
  oppRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  empty: { color: "rgba(255,255,255,0.6)", fontFamily: font, textAlign: "center", padding: spacing.lg },
});
