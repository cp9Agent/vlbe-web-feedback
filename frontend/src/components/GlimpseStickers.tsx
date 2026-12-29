import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { SongLibrary } from "@/src/components/SongLibrary";
import { Icon, toast } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import type { Sticker } from "@/src/glimpses";
import { contrastInk, font, makeStyles, readableAccent, spacing, useTheme } from "@/src/theme";

const GIPHY_KEY = process.env.EXPO_PUBLIC_GIPHY_API_KEY;

function useNow(on: boolean) {
  const [t, setT] = useState(Date.now());
  useEffect(() => { if (!on) return; const i = setInterval(() => setT(Date.now()), 1000); return () => clearInterval(i); }, [on]);
  return t;
}

// Stickers with a show window appear only on that part of the video timeline.
export function stickerVisibleAt(s: Sticker, time: number, isVideo: boolean): boolean {
  if (!isVideo) return true;
  const start = s.show_start ?? null;
  const end = s.show_end ?? null;
  if (start == null && end == null) return true;
  return time >= (start ?? 0) - 0.02 && (end == null || time <= end + 0.02);
}

function left(ms: number) {
  if (ms <= 0) return "Done!";
  const d = Math.floor(ms / 86400000), h = Math.floor(ms / 3600000) % 24, m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60;
  return d ? `${d}d ${h}h ${m}m` : `${h}h ${m}m ${s}s`;
}

// One sticker on a Glimpse. `gid` = live Glimpse (interactive); without it the sticker is a preview in the editor.
function useStickerTheme() {
  const st = useStyles();
  const { colors, scheme } = useTheme();
  return { st, colors, LUX: { obsidian: contrastInk(colors.accent4), gold: readableAccent(colors.accent4, scheme), muted: colors.muted, pearl: colors.onSurface } };
}

export function StickerView({ s, gid, mine, onChanged, onFocusInput }: { s: Sticker; gid?: string; mine?: boolean; onChanged?: () => void; onFocusInput?: (on: boolean) => void }) {
  const router = useRouter();
  const { st, colors, LUX } = useStickerTheme();
  const now = useNow(s.type === "countdown");
  const [ans, setAns] = useState("");
  const [busy, setBusy] = useState(false);
  if (s.type === "poll") {
    const voted = s.my_vote != null || mine;
    const vote = async (i: number) => {
      if (!gid || voted || busy) return;
      setBusy(true);
      try { await api(`/glimpses/${gid}/vote`, { method: "POST", body: { sticker_id: s.id, option: i } }); onChanged?.(); } catch (e: any) { toast(e.message); }
      setBusy(false);
    };
    return (
      <View testID="sticker-poll" style={st.card}>
        <Text style={st.q}>{s.question}</Text>
        {s.options.map((o, i) => {
          const pct = s.counts && s.total ? Math.round((s.counts[i] / s.total) * 100) : 0;
          return (
            <Pressable key={i} testID={`poll-option-${i}`} accessibilityRole="button" accessibilityState={{ selected: s.my_vote === i }} disabled={!gid || voted} onPress={() => vote(i)} style={[st.opt, s.my_vote === i && { borderColor: LUX.gold }]}>
              {voted && s.counts && <View style={[st.fill, { width: `${pct}%` }]} />}
              <Text style={st.optText}>{o}</Text>
              {voted && s.counts && <Text style={st.pct}>{pct}%</Text>}
            </Pressable>
          );
        })}
        {voted && s.total != null && <Text style={st.meta}>{s.total} vote{s.total === 1 ? "" : "s"}</Text>}
      </View>
    );
  }
  if (s.type === "question") {
    const send = async () => {
      if (!gid || !ans.trim()) return;
      try { await api(`/glimpses/${gid}/answer`, { method: "POST", body: { text: ans } }); setAns(""); onFocusInput?.(false); toast("Answer sent privately"); } catch (e: any) { toast(e.message); }
    };
    return (
      <View testID="sticker-question" style={st.card}>
        <Text style={st.q}>{s.prompt}</Text>
        {mine ? <Text style={st.meta}>{s.answer_count ?? 0} answer{s.answer_count === 1 ? "" : "s"} · see them in Viewers</Text> : (
          <View style={st.ansRow}>
            <TextInput testID="question-answer-input" value={ans} onChangeText={setAns} editable={!!gid} maxLength={200} placeholder="Type your answer…" placeholderTextColor={LUX.muted}
              onFocus={() => onFocusInput?.(true)} onBlur={() => !ans && onFocusInput?.(false)} style={st.ans} onSubmitEditing={send} returnKeyType="send" />
            {!!ans.trim() && <Pressable testID="question-answer-send" accessibilityLabel="Send answer" onPress={send} style={st.send}><Icon name="arrow-up" size={16} color={LUX.obsidian} /></Pressable>}
          </View>
        )}
      </View>
    );
  }
  if (s.type === "mention") {
    return (
      <Pressable testID="sticker-mention" disabled={!gid || !s.user_id} onPress={() => router.push(`/user/${s.user_id}` as any)} style={st.chip}>
        <Text style={st.chipText}>@{s.username}</Text>
      </Pressable>
    );
  }
  if (s.type === "countdown") {
    return (
      <View testID="sticker-countdown" style={st.card}>
        <Text style={st.meta}>{s.title.toUpperCase()}</Text>
        <Text style={st.count}>{left(new Date(s.ends_at).getTime() - now)}</Text>
      </View>
    );
  }
  if (s.type === "gif") return <Image testID="sticker-gif" source={{ uri: s.url }} style={{ width: 150, height: 150 / (s.aspect || 1), borderRadius: 12 }} contentFit="contain" autoplay />;
  return (
    <View testID="sticker-music" style={st.chip}>
      {s.cover ? <Image source={{ uri: s.cover }} style={st.cover} /> : <Icon name="musical-notes" size={16} color={LUX.gold} />}
      <Text numberOfLines={1} style={[st.chipText, { maxWidth: 200 }]}>♫ {s.title} · {s.artist}{s.label ? ` · ${s.label}` : ""}{s.start_sec != null && s.end_sec != null ? ` · ${Math.round(s.end_sec - s.start_sec)}s clip` : ""}</Text>
    </View>
  );
}

type GifHit = { id: string; images: { fixed_width_small?: { url: string; width: string; height: string }; fixed_width?: { url: string; width: string; height: string } } };

function GifPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (s: Sticker) => void }) {
  const m = useMaterial();
  const { st } = useStickerTheme();
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 450); return () => clearTimeout(t); }, [q]);
  // GIPHY asks apps to call it straight from the device (no proxy); the key is a public client key
  const res = useQuery({
    queryKey: ["giphy", term, user?.is_minor], enabled: visible && !!GIPHY_KEY,
    queryFn: async () => {
      const p = new URLSearchParams({ api_key: GIPHY_KEY!, limit: "24", rating: user?.is_minor ? "g" : "pg-13", ...(term ? { q: term } : {}) });
      const r = await fetch(`https://api.giphy.com/v1/gifs/${term ? "search" : "trending"}?${p}`);
      if (!r.ok) throw new Error(r.status === 429 ? "GIF search is busy. Try again in a minute." : "GIF search isn't available right now.");
      return ((await r.json()).data ?? []) as GifHit[];
    },
  });
  return (
    <LiquidGlassBottomSheet testID="gif-picker" visible={visible} onClose={onClose} title="GIFs" maxHeight={0.9}>
      {!GIPHY_KEY ? <Text style={[st.meta, { color: m.textMuted }]}>GIF search isn&apos;t set up yet.</Text> : (
        <>
          <TextInput testID="gif-search-input" value={q} onChangeText={setQ} placeholder="Search GIPHY" placeholderTextColor={m.textMuted} style={[st.search, { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid }]} />
          <Text style={[st.powered, { color: m.textMuted }]}>Powered By GIPHY</Text>
          {res.isLoading ? <ActivityIndicator /> : res.isError ? <Text style={[st.meta, { color: m.textMuted }]}>{(res.error as Error).message}</Text> : (
            <FlatList data={res.data ?? []} numColumns={3} keyExtractor={(g) => g.id} style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => {
                const img = item.images.fixed_width_small ?? item.images.fixed_width;
                if (!img) return null;
                const big = item.images.fixed_width ?? img;
                return (
                  <Pressable testID={`gif-${item.id}`} style={st.gifCell} onPress={() => onPick({ type: "gif", url: big.url, aspect: Number(big.width) / Number(big.height) || 1 })}>
                    <Image source={{ uri: img.url }} style={StyleSheet.absoluteFill} contentFit="cover" autoplay />
                  </Pressable>
                );
              }} />
          )}
        </>
      )}
    </LiquidGlassBottomSheet>
  );
}

const KINDS = [
  ["poll", "Poll", "stats-chart-outline"], ["question", "Question", "help-circle-outline"], ["mention", "Mention", "at"],
  ["countdown", "Countdown", "timer-outline"], ["gif", "GIF", "happy-outline"], ["music", "Music", "musical-notes-outline"],
] as const;

// Sticker tray + editors for the create screen.
export function StickerTray({ stickers, onChange }: { stickers: Sticker[]; onChange: (s: Sticker[]) => void }) {
  const m = useMaterial();
  const { st, colors, LUX } = useStickerTheme();
  const [open, setOpen] = useState<"" | (typeof KINDS)[number][0]>("");
  const [a, setA] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  const [days, setDays] = useState("0");
  const [hours, setHours] = useState("1");
  const add = (s: Sticker) => {
    if (stickers.length >= 6) return toast("Up to 6 stickers per Glimpse");
    if (["poll", "question", "music", "countdown"].includes(s.type) && stickers.some((x) => x.type === s.type)) return toast(`Only one ${s.type} sticker per Glimpse`);
    onChange([...stickers, s]); setOpen(""); setA(""); setOpts(["", ""]);
  };
  const tx = { color: m.text, borderColor: m.edge, backgroundColor: m.fillSolid };
  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={st.label}>STICKERS</Text>
      <View style={st.tray}>
        {KINDS.map(([k, l, ic]) => (
          <Pressable key={k} testID={`sticker-add-${k}`} accessibilityRole="button" onPress={() => setOpen(k)} style={st.trayBtn}>
            <Icon name={ic as any} size={20} color={LUX.gold} /><Text style={st.trayText}>{l}</Text>
          </Pressable>
        ))}
      </View>
      {stickers.map((s, i) => (
        <View key={i} testID={`sticker-added-${s.type}`} style={st.addedRow}>
          <Text style={st.trayText} numberOfLines={1}>{s.type === "poll" ? `Poll: ${s.question}` : s.type === "question" ? `Question: ${s.prompt}` : s.type === "mention" ? `@${s.username}` : s.type === "countdown" ? `Countdown: ${s.title}` : s.type === "gif" ? "GIF" : `♫ ${s.title}`}</Text>
          <Pressable testID={`sticker-remove-${i}`} accessibilityLabel="Remove sticker" hitSlop={10} onPress={() => onChange(stickers.filter((_, j) => j !== i))}><Icon name="close-circle" size={20} color={LUX.muted} /></Pressable>
        </View>
      ))}
      <LiquidGlassBottomSheet testID="sticker-editor" visible={["poll", "question", "mention", "countdown"].includes(open)} onClose={() => setOpen("")}
        title={open === "poll" ? "Poll" : open === "question" ? "Question" : open === "mention" ? "Mention someone" : "Countdown"}>
        {open === "poll" && <>
          <TextInput testID="poll-question-input" value={a} onChangeText={setA} maxLength={80} placeholder="Ask a question…" placeholderTextColor={m.textMuted} style={[st.search, tx]} />
          {opts.map((o, i) => (
            <TextInput key={i} testID={`poll-option-input-${i}`} value={o} maxLength={30} placeholder={`Option ${i + 1}`} placeholderTextColor={m.textMuted} style={[st.search, tx]}
              onChangeText={(v) => setOpts(opts.map((x, j) => (j === i ? v : x)))} />
          ))}
          {opts.length < 4 && <Pressable testID="poll-add-option" onPress={() => setOpts([...opts, ""])} style={st.link}><Text style={[st.trayText, { color: m.accentInk }]}>+ Add option</Text></Pressable>}
          <Pressable testID="sticker-editor-add" style={st.addBtn} onPress={() => {
            const o = opts.map((x) => x.trim()).filter(Boolean);
            if (!a.trim() || o.length < 2) return toast("Add a question and at least 2 options");
            add({ type: "poll", question: a.trim(), options: o });
          }}><Text style={st.addText}>Add poll</Text></Pressable>
        </>}
        {open === "question" && <>
          <TextInput testID="question-prompt-input" value={a} onChangeText={setA} maxLength={80} placeholder="Ask me anything" placeholderTextColor={m.textMuted} style={[st.search, tx]} />
          <Text style={[st.meta, { color: m.textMuted }]}>Answers come to you privately.</Text>
          <Pressable testID="sticker-editor-add" style={st.addBtn} onPress={() => add({ type: "question", prompt: a.trim() || "Ask me anything" })}><Text style={st.addText}>Add question</Text></Pressable>
        </>}
        {open === "mention" && <>
          <TextInput testID="mention-input" value={a} onChangeText={setA} autoCapitalize="none" autoCorrect={false} maxLength={30} placeholder="@username" placeholderTextColor={m.textMuted} style={[st.search, tx]} />
          <Text style={[st.meta, { color: m.textMuted }]}>They&apos;ll get an alert that you mentioned them.</Text>
          <Pressable testID="sticker-editor-add" style={st.addBtn} onPress={() => a.trim() ? add({ type: "mention", username: a.trim().replace(/^@/, "").toLowerCase() }) : toast("Type a username")}><Text style={st.addText}>Add mention</Text></Pressable>
        </>}
        {open === "countdown" && <>
          <TextInput testID="countdown-title-input" value={a} onChangeText={setA} maxLength={40} placeholder="What are you counting down to?" placeholderTextColor={m.textMuted} style={[st.search, tx]} />
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <TextInput testID="countdown-days-input" value={days} onChangeText={(v) => setDays(v.replace(/\D/g, "").slice(0, 3))} keyboardType="number-pad" placeholder="Days" placeholderTextColor={m.textMuted} style={[st.search, tx, { flex: 1 }]} />
            <TextInput testID="countdown-hours-input" value={hours} onChangeText={(v) => setHours(v.replace(/\D/g, "").slice(0, 2))} keyboardType="number-pad" placeholder="Hours" placeholderTextColor={m.textMuted} style={[st.search, tx, { flex: 1 }]} />
          </View>
          <Text style={[st.meta, { color: m.textMuted }]}>Ends in {Number(days) || 0} days {Number(hours) || 0} hours</Text>
          <Pressable testID="sticker-editor-add" style={st.addBtn} onPress={() => {
            const ms = ((Number(days) || 0) * 24 + (Number(hours) || 0)) * 3600000;
            if (ms <= 0 || ms > 365 * 86400000) return toast("Pick a time within the next year");
            add({ type: "countdown", title: a.trim() || "Countdown", ends_at: new Date(Date.now() + ms).toISOString() });
          }}><Text style={st.addText}>Add countdown</Text></Pressable>
        </>}
      </LiquidGlassBottomSheet>
      <GifPicker visible={open === "gif"} onClose={() => setOpen("")} onPick={add} />
      <SongLibrary visible={open === "music"} context="glimpse" onClose={() => setOpen("")} onPick={(x) => add({ ...x, type: "music", deezer_id: x.ext_id, title: x.title, artist: x.artist ?? "", cover: x.cover, url: x.preview_url ?? x.url })} />
    </View>
  );
}

const useStyles = makeStyles((c) => {
  const LUX = { obsidian: contrastInk(c.accent4), gold: c.accent4, muted: c.muted, pearl: c.onSurface, line: c.border, lineSoft: c.border };
  return {
  card: { minWidth: 220, maxWidth: 300, gap: 6, padding: spacing.md, borderRadius: 18, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  q: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 16, textAlign: "center" },
  opt: { minHeight: 44, borderRadius: 14, justifyContent: "center", paddingHorizontal: spacing.md, borderWidth: 1, borderColor: LUX.lineSoft, overflow: "hidden", flexDirection: "row", alignItems: "center" },
  fill: { position: "absolute", left: 0, top: 0, bottom: 0, backgroundColor: "rgba(212,175,55,0.35)" },
  optText: { flex: 1, color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 14 },
  pct: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 13 },
  meta: { color: LUX.muted, fontFamily: font, fontSize: 12, textAlign: "center" },
  ansRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  ans: { flex: 1, minHeight: 44, borderRadius: 14, paddingHorizontal: spacing.md, color: LUX.pearl, fontFamily: font, backgroundColor: c.surfaceTertiary },
  send: { width: 40, height: 40, borderRadius: 20, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.gold },
  chipText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 14 },
  cover: { width: 24, height: 24, borderRadius: 4 },
  count: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 24, textAlign: "center" },
  search: { minHeight: 46, borderRadius: 16, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 15, borderWidth: StyleSheet.hairlineWidth },
  powered: { fontFamily: font, fontWeight: "700", fontSize: 11, textAlign: "right" },
  gifCell: { flex: 1 / 3, aspectRatio: 1, margin: 2, borderRadius: 8, overflow: "hidden", backgroundColor: "rgba(127,127,127,0.2)" },
  label: { color: LUX.muted, fontFamily: font, fontWeight: "800", fontSize: 12, letterSpacing: 1 },
  tray: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  trayBtn: { width: "31%", minHeight: 56, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 2, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line },
  trayText: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 12, flexShrink: 1 },
  addedRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 40, paddingHorizontal: spacing.md, borderRadius: 12, backgroundColor: "rgba(212,175,55,0.12)" },
  link: { minHeight: 44, justifyContent: "center" },
  addBtn: { minHeight: 50, borderRadius: 25, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  addText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 15 },
  };
});
