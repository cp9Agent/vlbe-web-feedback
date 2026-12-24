import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import * as Haptics from "expo-haptics";

import { api, Interactive, Post } from "@/src/api";
import { toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const TITLE: Record<Interactive["kind"], string> = { poll: "📊 POLL", this_or_that: "⚡ THIS OR THAT", hot_take: "🌶️ HOT TAKE", quiz: "🧠 QUIZ", countdown: "⏳ COUNTDOWN",
  versus: "⚔️ VIBE VERSUS", caption_this: "📸 CAPTION THIS", wrong_answers: "🙃 WRONG ANSWERS ONLY", guess_song: "🎵 GUESS THE SONG" };
const GAME_HINT: Record<string, string> = {
  caption_this: "Comment your funniest caption · tap 👑 on the best one",
  wrong_answers: "Only wrong answers allowed · tap 👑 on the best one",
  guess_song: "Comment your guess — get it right and the answer unlocks for you",
};

function left(ends: string) {
  const ms = new Date(ends).getTime() - Date.now();
  if (ms <= 0) return null;
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000), sec = Math.floor((ms % 60000) / 1000);
  return [d ? `${d}d` : "", `${h}h`, `${String(m).padStart(2, "0")}m`, `${String(sec).padStart(2, "0")}s`].filter(Boolean).join(" ");
}

// Interactive posts: polls, this-or-that, hot takes, quizzes (answer shown after you pick) and live countdowns.
export function InteractiveBlock({ post }: { post: Post }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [it, setIt] = useState<Interactive>(post.interactive!);
  const [busy, setBusy] = useState(false);
  const refreshed = useRef(false);
  const [, tick] = useState(0);
  useEffect(() => { setIt(post.interactive!); }, [post.interactive]);
  useEffect(() => {
    if (it.kind !== "countdown" && !(it.kind === "versus" && it.status === "open")) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [it.kind, it.status]);
  const vote = async (i: number) => {
    if (busy || it.my_vote != null) return;
    setBusy(true);
    const prev = it;
    setIt({ ...it, my_vote: i }); // optimistic
    Haptics.selectionAsync().catch(() => {});
    try {
      setIt(await api<Interactive>(`/posts/${post.post_id}/vote`, { method: "POST", body: { choice: i } }));
    } catch (e: any) {
      setIt(prev);
      toast(e.message);
    }
    setBusy(false);
  };
  const id = post.post_id;
  if (it.kind === "countdown") {
    const t = it.ends_at ? left(it.ends_at) : null;
    return (
      <View testID={`interactive-${id}`} style={[s.box, { backgroundColor: colors.brandTertiary }]}>
        <Text style={s.kind}>{TITLE.countdown}</Text>
        <Text style={s.q}>{it.question}</Text>
        <Text testID={`countdown-${id}`} style={s.count}>{t ?? "🎉 It's here!"}</Text>
        {!!it.ends_at && <Text style={s.meta}>{new Date(it.ends_at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</Text>}
      </View>
    );
  }
  if (it.kind in GAME_HINT) {
    return (
      <View testID={`interactive-${id}`} style={s.box}>
        <Text style={s.kind}>{TITLE[it.kind]}</Text>
        <Text style={s.q}>{it.question}</Text>
        <Text style={s.meta}>{GAME_HINT[it.kind]}</Text>
        {it.kind === "guess_song" && (
          <Text testID={`game-song-${id}`} style={s.optText}>{it.secret ? `🎶 Answer: ${it.secret}` : "🔒 Answer hidden"} · {it.solved ?? 0} solved</Text>
        )}
        <Text style={s.meta}>{it.entries_voted ?? 0} 👑 votes cast</Text>
      </View>
    );
  }
  if (it.kind === "versus") {
    const answer = async (a: "accept" | "decline") => {
      try { setIt(await api<Interactive>(`/posts/${post.post_id}/versus/${a}`, { method: "POST" })); } catch (e: any) { toast(e.message); }
    };
    const t = it.ends_at && it.status === "open" ? left(it.ends_at) : null;
    if (it.status === "open" && it.ends_at && !t && !refreshed.current) { // time ran out while watching: refresh once to get the final result
      refreshed.current = true;
      setTimeout(() => api<Post>(`/posts/${post.post_id}`).then((p) => p.interactive && setIt(p.interactive)).catch(() => {}), 1500);
    }
    return (
      <View testID={`interactive-${id}`} style={s.box}>
        <Text style={s.kind}>{TITLE.versus}</Text>
        <Text style={s.q}>{it.question}</Text>
        {it.status === "pending" && (it.i_am_opponent ? (
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Pressable testID={`versus-accept-${id}`} onPress={() => answer("accept")} style={[s.opt, { flex: 1, borderColor: colors.brandPrimary }]}><Text style={s.optText}>⚔️ Accept battle</Text></Pressable>
            <Pressable testID={`versus-decline-${id}`} onPress={() => answer("decline")} style={[s.opt, { flex: 1 }]}><Text style={s.optText}>Decline</Text></Pressable>
          </View>
        ) : <Text testID={`versus-waiting-${id}`} style={s.meta}>Waiting for @{it.opponent} to accept the battle…</Text>)}
        {it.status === "declined" && <Text style={s.meta}>@{it.opponent} declined this battle.</Text>}
        {(it.status === "open" || it.status === "ended") && (
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            {it.options.map((o, i) => {
              const n = it.counts?.[i] ?? 0;
              const pct = it.total ? Math.round((n / it.total) * 100) : 0;
              const win = it.status === "ended" && it.winner === i;
              return (
                <Pressable key={i} testID={`vote-${id}-${i}`} disabled={it.my_vote != null || it.status === "ended"} onPress={() => vote(i)}
                  style={[s.vs, it.my_vote === i && { borderColor: colors.brandPrimary }, win && { borderColor: colors.success }]}>
                  {it.counts != null && <View style={[s.bar, { width: `${pct}%`, backgroundColor: win ? colors.success : colors.brandPrimary, opacity: 0.3 }]} />}
                  <Text style={s.optText} numberOfLines={1}>{win ? "👑 " : ""}{o}</Text>
                  {it.counts != null && <Text testID={`vote-pct-${id}-${i}`} style={s.pct}>{pct}%</Text>}
                </Pressable>
              );
            })}
          </View>
        )}
        <Text style={s.meta}>{it.status === "ended" ? (it.winner == null ? `It's a tie! · ${it.total} votes` : `${it.options[it.winner]} wins · ${it.total} ${it.total === 1 ? "vote" : "votes"}`) : it.status === "open" ? `${it.total} ${it.total === 1 ? "vote" : "votes"} · ${t ?? ""} left${it.my_vote == null ? " · tap to vote" : ""}` : ""}</Text>
      </View>
    );
  }
  const shown = it.counts != null;
  const row = it.kind === "this_or_that" || it.kind === "hot_take";
  return (
    <View testID={`interactive-${id}`} style={s.box}>
      <Text style={s.kind}>{TITLE[it.kind]}</Text>
      <Text style={s.q}>{it.question}</Text>
      <View style={[{ gap: spacing.sm }, row && { flexDirection: "row" }]}>
        {it.options.map((o, i) => {
          const n = it.counts?.[i] ?? 0;
          const pct = it.total ? Math.round((n / it.total) * 100) : 0;
          const right = it.kind === "quiz" && it.answer === i;
          const wrong = it.kind === "quiz" && it.my_vote === i && it.answer != null && it.answer !== i;
          const fill = right ? colors.success : wrong ? colors.error : it.my_vote === i ? colors.brandPrimary : colors.surfaceTertiary;
          return (
            <Pressable key={i} testID={`vote-${id}-${i}`} accessibilityRole="button" disabled={it.my_vote != null}
              onPress={() => vote(i)} style={[s.opt, row && { flex: 1 }, it.my_vote === i && { borderColor: colors.brandPrimary }]}>
              {shown && <View style={[s.bar, { width: `${pct}%`, backgroundColor: fill, opacity: 0.35 }]} />}
              <Text style={s.optText} numberOfLines={2}>{right ? "✅ " : wrong ? "❌ " : ""}{o}</Text>
              {shown && <Text testID={`vote-pct-${id}-${i}`} style={s.pct}>{pct}%</Text>}
            </Pressable>
          );
        })}
      </View>
      <Text style={s.meta}>{it.total} {it.total === 1 ? "vote" : "votes"}{it.my_vote == null ? " · tap to vote" : it.kind === "quiz" ? (it.my_vote === it.answer ? " · you got it! 🎉" : " · nice try") : ""}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { marginHorizontal: spacing.md, marginTop: spacing.sm, padding: spacing.md, gap: spacing.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary },
  kind: { fontFamily: font, fontWeight: "900", fontSize: 11, letterSpacing: 1, color: c.muted },
  q: { fontFamily: font, fontWeight: "800", fontSize: 17, color: c.onSurface },
  opt: { minHeight: 48, borderRadius: radius.md, borderWidth: 1.5, borderColor: c.border, overflow: "hidden", flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.md, gap: spacing.sm },
  bar: { position: "absolute", left: 0, top: 0, bottom: 0 },
  optText: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  pct: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  meta: { fontFamily: font, fontSize: 12, color: c.muted },
  vs: { flex: 1, minHeight: 64, borderRadius: radius.md, borderWidth: 2, borderColor: c.border, overflow: "hidden", alignItems: "center", justifyContent: "center", gap: 2, padding: spacing.sm },
  count: { fontFamily: font, fontWeight: "900", fontSize: 28, color: c.onSurface, fontVariant: ["tabular-nums"] },
}));

const VIBES = ["🔥", "😂", "😍", "😮", "😢", "😡"];

// Vibe Check: a live meter of how the community feels about a post. One mood per person; tap again to clear.
export function VibeCheck({ post }: { post: Post }) {
  const s = useVibeStyles();
  const { colors } = useTheme();
  const [v, setV] = useState(post.vibe ?? { counts: {}, total: 0, mine: null });
  useEffect(() => { if (post.vibe) setV(post.vibe); }, [post.vibe]);
  const pick = async (m: string) => {
    const prev = v;
    const counts = { ...v.counts };
    if (v.mine) counts[v.mine] = Math.max(0, (counts[v.mine] ?? 1) - 1);
    const clear = v.mine === m;
    if (!clear) counts[m] = (counts[m] ?? 0) + 1;
    setV({ counts, total: v.total + (clear ? -1 : v.mine ? 0 : 1), mine: clear ? null : m });
    Haptics.selectionAsync().catch(() => {});
    try { setV(await api(`/posts/${post.post_id}/vibe`, { method: "POST", body: { mood: m } })); } catch (e: any) { setV(prev); toast(e.message); }
  };
  const top = Object.entries(v.counts).sort((a, b) => b[1] - a[1])[0];
  return (
    <View testID={`vibe-check-${post.post_id}`} style={s.wrap}>
      <View style={s.meter}>
        {VIBES.map((m) => {
          const n = v.counts[m] ?? 0;
          return v.total && n ? <View key={m} style={{ flex: n, backgroundColor: MOOD_COLORS[m] }} /> : null;
        })}
        {!v.total && <View style={{ flex: 1, backgroundColor: colors.surfaceTertiary }} />}
      </View>
      <View style={s.row}>
        <Text style={s.label} numberOfLines={1}>{v.total ? `${top?.[0]} ${v.total}` : "Vibe"}</Text>
        {VIBES.map((m) => (
          <Pressable key={m} testID={`vibe-${post.post_id}-${m}`} accessibilityLabel={`Vibe ${m}`} onPress={() => pick(m)} hitSlop={4}
            style={[s.mood, v.mine === m && { backgroundColor: colors.brandTertiary, borderColor: colors.brandPrimary }]}>
            <Text style={{ fontSize: 18 }}>{m}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// Fixed mood colors (same in light and dark themes).
const MOOD_COLORS: Record<string, string> = { "🔥": "#F97316", "😂": "#EAB308", "😍": "#EC4899", "😮": "#8B5CF6", "😢": "#3B82F6", "😡": "#EF4444" };

const useVibeStyles = makeStyles((c) => ({
  wrap: { marginHorizontal: spacing.md, marginTop: spacing.sm, gap: 6 },
  meter: { height: 6, borderRadius: 3, overflow: "hidden", flexDirection: "row", backgroundColor: c.surfaceTertiary },
  row: { flexDirection: "row", alignItems: "center", gap: 4 },
  label: { flexShrink: 0, fontFamily: font, fontWeight: "700", fontSize: 12, color: c.muted },
  mood: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "transparent" },
}));
