import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { toast } from "@/src/components/ui";
import { tap } from "@/src/components/StreamHealth";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type LivePollData = { poll_id: string; question: string; options: { text: string; votes: number }[]; total: number; my_vote: number | null; ends_at: string; open: boolean };

/** One-tap poll card for viewers (results after voting) and the streamer (live results + End). */
export function LivePoll({ sid, poll, isHost, onChange }: { sid: string; poll: LivePollData; isHost: boolean; onChange: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const t = () => setLeft(Math.max(0, Math.round((new Date(poll.ends_at).getTime() - Date.now()) / 1000)));
    t();
    const i = setInterval(t, 1000);
    return () => clearInterval(i);
  }, [poll.ends_at]);
  const showResults = isHost || poll.my_vote != null || !poll.open;
  const vote = async (i: number) => {
    tap();
    try { await api(`/streams/${sid}/poll/vote`, { method: "POST", body: { option: i } }); onChange(); } catch (e: any) { toast(e.message); }
  };
  const lead = Math.max(...poll.options.map((o) => o.votes));
  return (
    <View testID="live-poll" style={s.card}>
      <View style={s.head}>
        <Text style={s.q} numberOfLines={2}>📊 {poll.question}</Text>
        <Text style={s.meta}>{poll.open ? `${left}s` : "Final"}</Text>
      </View>
      {poll.options.map((o, i) => {
        const pct = poll.total ? Math.round((o.votes / poll.total) * 100) : 0;
        return (
          <Pressable key={i} testID={`live-poll-option-${i}`} disabled={showResults} onPress={() => vote(i)} style={[s.opt, poll.my_vote === i && { borderColor: colors.accent4 }]}>
            {showResults && <View style={[s.fill, { width: `${pct}%` }, !poll.open && o.votes === lead && lead > 0 && { backgroundColor: colors.accent4 + "88" }]} />}
            <Text style={s.optText} numberOfLines={1}>{o.text}</Text>
            {showResults && <Text style={s.optText}>{pct}%</Text>}
          </Pressable>
        );
      })}
      <View style={s.head}>
        <Text style={s.meta}>{poll.total} vote{poll.total === 1 ? "" : "s"}</Text>
        {isHost && poll.open && (
          <Pressable testID="live-poll-end" hitSlop={8} onPress={async () => { tap(); try { await api(`/streams/${sid}/poll/end`, { method: "POST" }); onChange(); } catch (e: any) { toast(e.message); } }}>
            <Text style={[s.meta, { color: colors.onSurface, fontWeight: "800" }]}>End poll</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Streamer: write a question with 2–4 answers and pick how long it runs. */
export function PollSheet({ sid, visible, onClose, onStarted }: { sid: string; visible: boolean; onClose: () => void; onStarted: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  const [secs, setSecs] = useState(60);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await api(`/streams/${sid}/poll`, { method: "POST", body: { question: q, options: opts, seconds: secs } });
      setQ(""); setOpts(["", ""]); onStarted(); onClose();
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.dim} onPress={onClose} />
      <View testID="poll-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>📊 Start a live poll</Text>
        <TextInput testID="poll-question" value={q} onChangeText={setQ} placeholder="Ask your viewers…" placeholderTextColor={colors.muted} style={s.input} maxLength={120} />
        {opts.map((o, i) => (
          <TextInput key={i} testID={`poll-answer-${i}`} value={o} onChangeText={(t) => setOpts(opts.map((x, j) => (j === i ? t : x)))} placeholder={`Answer ${i + 1}`}
            placeholderTextColor={colors.muted} style={s.input} maxLength={40} />
        ))}
        <View style={s.row}>
          {opts.length < 4 && <Pressable testID="poll-add-answer" style={s.chip} onPress={() => setOpts([...opts, ""])}><Text style={s.optText}>+ Answer</Text></Pressable>}
          {[30, 60, 120].map((n) => (
            <Pressable key={n} testID={`poll-secs-${n}`} style={[s.chip, secs === n && { backgroundColor: colors.accent4, borderColor: colors.accent4 }]} onPress={() => setSecs(n)}>
              <Text style={[s.optText, secs === n && { color: colors.onGold }]}>{n < 60 ? `${n}s` : `${n / 60} min`}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable testID="poll-start" disabled={busy} style={[s.start, busy && { opacity: 0.6 }]} onPress={start}><Text style={[s.optText, { color: colors.onGold }]}>Start poll</Text></Pressable>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  card: { marginHorizontal: spacing.lg, padding: spacing.md, gap: 6, borderRadius: radius.md, backgroundColor: c.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: c.accent4 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  q: { flex: 1, color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 14 },
  meta: { color: c.muted, fontFamily: font, fontSize: 12 },
  opt: { minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: c.borderStrong, overflow: "hidden", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.md },
  fill: { position: "absolute", left: 0, top: 0, bottom: 0, backgroundColor: c.accent4 + "33" },
  optText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 13 },
  dim: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.sm },
  title: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 18 },
  input: { minHeight: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, color: c.onSurface, paddingHorizontal: spacing.md, fontFamily: font, borderWidth: 1, borderColor: c.border },
  row: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.borderStrong, justifyContent: "center" },
  start: { minHeight: 48, borderRadius: radius.pill, backgroundColor: c.accent4, alignItems: "center", justifyContent: "center", marginTop: spacing.sm },
}));
