import { useQuery } from "@tanstack/react-query";
import { Redirect, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Gift, GiftCue } from "@/src/api";
import { useAuth } from "@/src/auth";
import { CinematicOverlay } from "@/src/components/CinematicOverlay";
import { GiftArt } from "@/src/components/gifts";
import { Button, Header, IconButton, toast } from "@/src/components/ui";
import { playSound } from "@/src/giftSound";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Media = { video_path?: string | null; video_audio?: boolean; sound_path?: string | null; cues: GiftCue[]; volume: number };
type Row = Gift & { brief: [string, string]; asset: { published: boolean; version: number; draft: Media; live: Partial<Media>; has_source: boolean } };
type Task = { task_id: string; gift_id: string; kind: string; status: string; error?: string };

// Number field that keeps what you type ("1.", "0.5") and commits the parsed value.
function NumField({ value, onChange, testID, style }: { value: number; onChange: (v: number) => void; testID?: string; style: any }) {
  const [t, setT] = useState(String(value));
  useEffect(() => { if (Number(t) !== value) setT(String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <TextInput testID={testID} style={style} value={t} keyboardType="decimal-pad"
    onChangeText={(v) => { const c = v.replace(",", ".").replace(/[^0-9.]/g, ""); setT(c); const n = parseFloat(c); if (!isNaN(n)) onChange(n); }} />;
}

const KIND_TEXT: Record<string, string> = { clip: "Rendering the cinematic clip (usually 1 to 4 minutes)…", synced: "Making sound that follows the clip's motion…", sfx: "Making the sound effect…" };

// Gift Media: every gift gets an AI cinematic clip, motion-synced sound and timed cues. Admin reviews, then publishes.
export default function GiftMedia() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const q = useQuery({ queryKey: ["gift-assets"], enabled: isAdmin, queryFn: () => api<{ gifts: Row[]; running: Task[] }>("/admin/gift-assets") });
  const [open, setOpen] = useState<string | null>(null);
  const [m, setM] = useState<Media>({ cues: [], volume: 0.85 });
  const [clipP, setClipP] = useState("");
  const [syncP, setSyncP] = useState("");
  const [sfxP, setSfxP] = useState("");
  const [cueT, setCueT] = useState("");
  const [task, setTask] = useState<Task | null>(null);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const row = q.data?.gifts.find((g) => g.id === open);
  const loaded = useRef<string | null>(null);
  // the editor is a Modal, which draws above the app-wide toast, so it shows its own status line too
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 4000); return () => clearTimeout(t); }, [note]);
  const say = (t: string) => { toast(t); setNote(t); };

  useEffect(() => {
    if (!row || loaded.current === `${row.id}:${row.asset.version}:${task?.status}`) return;
    loaded.current = `${row.id}:${row.asset.version}:${task?.status}`;
    setM({ ...row.asset.draft, cues: row.asset.draft.cues ?? [] });
    if (!clipP) setClipP(row.brief[0]);
    if (!syncP) setSyncP(row.brief[1]);
    if (!sfxP) setSfxP(row.brief[1]);
  }, [row, task?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!task && q.data?.running?.[0]) setTask(q.data.running[0]); }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!task || task.status !== "running") return;
    const t = setInterval(async () => {
      try {
        const r = await api<Task>(`/admin/gift-tasks/${task.task_id}`);
        if (r.status !== "running") {
          setTask(r); loaded.current = null; q.refetch();
          say(r.status === "done" ? "Ready to review" : r.error || "Generation failed");
        }
      } catch {}
    }, 3000);
    return () => clearInterval(t);
  }, [task]); // eslint-disable-line react-hooks/exhaustive-deps

  if (user && !isAdmin) return <Redirect href="/" />;
  const pick = (g: Row) => { setOpen(g.id); setClipP(g.brief[0]); setSyncP(g.brief[1]); setSfxP(g.brief[1]); setCueT(""); loaded.current = null; };
  const gen = async (kind: "clip" | "synced" | "sfx") => {
    if (!row) return;
    const prompt = kind === "clip" ? clipP : kind === "synced" ? syncP : sfxP;
    const t = cueT.trim() ? Number(cueT) : null;
    if (kind === "sfx" && t !== null && !(t >= 0 && t <= 30)) return say("Cue time must be 0 to 30 seconds");
    try {
      const r = await api<Task>(`/admin/gift-assets/${row.id}/generate`, { method: "POST", body: { kind, prompt, cue_t: kind === "sfx" ? t : null, duration: kind === "sfx" ? null : row.duration ?? 5 } });
      setTask({ ...r, gift_id: row.id, kind });
    } catch (e: any) { say(e.message); }
  };
  // "draft" keeps whatever viewers see now; "publish" ships the draft; "unpublish" returns to the original look
  const save = async (action: "draft" | "publish" | "unpublish") => {
    if (!row) return;
    setBusy(true);
    try {
      await api(`/admin/gift-assets/${row.id}`, { method: "PUT", body: { ...m, action } });
      say(action === "publish" ? `${row.name} is live with its new look and sound` : action === "draft" ? "Draft saved. Viewers still see the current version" : `${row.name} is back to its original look`);
      loaded.current = null; q.refetch();
    } catch (e: any) { say(e.message); }
    setBusy(false);
  };
  const setCue = (i: number, k: keyof GiftCue, v: number) => setM((x) => ({ ...x, cues: x.cues.map((c, j) => (j === i ? { ...c, [k]: v } : c)) }));
  const running = task?.status === "running";

  return (
    <View style={s.root}>
      <Header title="Gift Media" left={<IconButton testID="back-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={s.muted}>Give every gift an AI-rendered cinematic clip and its own sound. Prices, balances and earnings never change. Each generation uses your Emergent balance; viewers only see what you publish.</Text>
        {running && <View testID="gift-task-running" style={s.task}><Text style={s.taskText}>{q.data?.gifts.find((g) => g.id === task!.gift_id)?.name}: {KIND_TEXT[task!.kind]}</Text></View>}
        {task?.status === "failed" && <Text testID="gift-task-error" style={[s.muted, { color: colors.error }]}>{task.error}</Text>}
        {(q.data?.gifts ?? []).map((g) => (
          <Pressable key={g.id} testID={`gift-media-${g.id}`} onPress={() => pick(g)} style={[s.item, open === g.id && { borderColor: colors.onSurface }]}>
            <GiftArt gift={g} size={36} />
            <View style={{ flex: 1 }}>
              <Text style={s.name}>{g.name} · {g.coins.toLocaleString("en-US")} coins</Text>
              <Text style={s.muted}>{g.rarity} · {g.asset.published ? `live v${g.asset.version}` : g.asset.draft.video_path || g.asset.draft.sound_path ? "draft ready" : "original look"}</Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>

      <Modal visible={!!row} animationType="slide" onRequestClose={() => setOpen(null)}>
        <View style={[s.root, { paddingTop: insets.top }]}>
          <Header title={row?.name ?? ""} left={<IconButton testID="gm-close" name="chevron-back" onPress={() => setOpen(null)} />} />
          <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
            {!!note && <View testID="gm-note" style={s.task}><Text style={s.taskText}>{note}</Text></View>}
            {running && <View style={s.task}><Text style={s.taskText}>{KIND_TEXT[task!.kind]}</Text></View>}
            <Text style={s.h}>1 · Cinematic clip</Text>
            <TextInput testID="gm-clip-prompt" style={[s.input, s.area]} multiline value={clipP} onChangeText={setClipP} placeholderTextColor={colors.muted} placeholder="What the gift looks like and does" />
            <Button testID="gm-gen-clip" title={m.video_path ? "Make a new clip" : "Generate clip"} disabled={running} onPress={() => gen("clip")} />
            <Text style={s.muted}>{m.video_path ? `Clip ready${m.video_audio ? " with motion-synced sound" : " (silent)"}.` : "No clip yet."}</Text>

            <Text style={s.h}>2 · Sound that follows the motion</Text>
            <TextInput testID="gm-sync-prompt" style={[s.input, s.area]} multiline value={syncP} onChangeText={setSyncP} placeholderTextColor={colors.muted} placeholder="What it should sound like" />
            <Button testID="gm-gen-synced" variant="secondary" title="Generate synced sound" disabled={running || !row?.asset.has_source} onPress={() => gen("synced")} />
            {!row?.asset.has_source && <Text style={s.muted}>Generate the clip first: the sound is made from its frames so each move lands on time.</Text>}

            <Text style={s.h}>3 · Extra sound effects</Text>
            <TextInput testID="gm-sfx-prompt" style={[s.input, s.area]} multiline value={sfxP} onChangeText={setSfxP} placeholderTextColor={colors.muted} placeholder="e.g. lion roar, close and powerful" />
            <View style={s.row}>
              <TextInput testID="gm-cue-t" style={[s.input, { flex: 1, minWidth: 0 }]} value={cueT} onChangeText={setCueT} keyboardType="decimal-pad" placeholder="At second (blank = main sound)" placeholderTextColor={colors.muted} />
              <Button testID="gm-gen-sfx" variant="secondary" title="Generate" disabled={running} onPress={() => gen("sfx")} />
            </View>
            {!!m.sound_path && (
              <View style={s.row}>
                <Text style={[s.name, { flex: 1 }]}>Main sound</Text>
                <Button testID="gm-play-main" variant="secondary" title="Play" onPress={() => playSound({ sound_id: "gm-main", title: "main", path: m.sound_path! }, 8000)} />
                <Button testID="gm-remove-main" variant="secondary" title="Remove" onPress={() => setM((x) => ({ ...x, sound_path: null }))} />
              </View>
            )}
            {m.cues.map((c, i) => (
              <View key={c.id} testID={`gm-cue-${c.id}`} style={s.cue}>
                <Text numberOfLines={1} style={s.name}>{c.label || "Cue"}</Text>
                <View style={s.row}>
                  <Text style={s.muted}>At s</Text><NumField testID={`gm-cue-t-${c.id}`} style={[s.input, s.small]} value={c.t} onChange={(v) => setCue(i, "t", v)} />
                  <Text style={s.muted}>Vol</Text><NumField testID={`gm-cue-vol-${c.id}`} style={[s.input, s.small]} value={c.volume ?? 0.9} onChange={(v) => setCue(i, "volume", v)} />
                  <Text style={s.muted}>Pitch</Text><NumField testID={`gm-cue-pitch-${c.id}`} style={[s.input, s.small]} value={c.pitch ?? 1} onChange={(v) => setCue(i, "pitch", v)} />
                </View>
                <View style={s.row}>
                  <Button testID={`gm-cue-play-${c.id}`} variant="secondary" title="Play" onPress={() => playSound({ sound_id: `gm-${c.id}`, title: "cue", path: c.sound_path }, 8000)} />
                  <Button testID={`gm-cue-remove-${c.id}`} variant="secondary" title="Remove" onPress={() => setM((x) => ({ ...x, cues: x.cues.filter((y) => y.id !== c.id) }))} />
                </View>
              </View>
            ))}

            <Text style={s.h}>4 · Review and publish</Text>
            <View style={s.row}>
              <Text style={s.muted}>Gift volume 0–1</Text>
              <NumField testID="gm-volume" style={[s.input, s.small]} value={m.volume} onChange={(v) => setM((x) => ({ ...x, volume: Math.max(0, Math.min(1, v)) }))} />
            </View>
            <Button testID="gm-preview" variant="secondary" title="Preview with sound" disabled={!m.video_path} onPress={() => setPreview(true)} />
            <View style={s.row}>
              <Button testID="gm-save-draft" variant="secondary" title="Save draft" disabled={busy} style={{ flex: 1 }} onPress={() => save("draft")} />
              <Button testID="gm-publish" title={row?.asset.published ? "Publish update" : "Publish"} disabled={busy} style={{ flex: 1 }} onPress={() => save("publish")} />
            </View>
            {row?.asset.published && <Button testID="gm-unpublish" variant="secondary" title="Back to the original look" disabled={busy} onPress={() => save("unpublish")} />}
          </ScrollView>
        </View>
        {preview && !!m.video_path && (
          <Pressable testID="gm-preview-stage" style={s.stage} onPress={() => setPreview(false)}>
            <CinematicOverlay path={m.video_path} hasAudio={!!m.video_audio} cues={m.cues} volume={m.volume} onEnd={() => setPreview(false)} />
          </Pressable>
        )}
      </Modal>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  h: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface, marginTop: spacing.sm },
  name: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 13, color: c.muted },
  item: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.surfaceTertiary, minHeight: 56 },
  input: { minHeight: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 14, color: c.onSurface },
  area: { minHeight: 72, paddingTop: spacing.sm, textAlignVertical: "top" },
  small: { width: 56, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  cue: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: c.surfaceTertiary },
  task: { padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surfaceTertiary },
  taskText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  stage: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "#08080C" },
}));
