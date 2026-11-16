import { Image } from "expo-image";
import { useState } from "react";
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc } from "@/src/api";
import { Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

export const WRITER_MODELS = [
  { id: "claude", label: "Claude" },
  { id: "gpt", label: "ChatGPT" },
  { id: "gemini", label: "Gemini" },
] as const;

export function ModelChips({ value, onChange, models = WRITER_MODELS as any, testPrefix = "ai-model" }: {
  value: string; onChange: (m: string) => void; models?: readonly { id: string; label: string }[]; testPrefix?: string;
}) {
  const s = useStyles();
  return (
    <View style={s.chips}>
      {models.map((m) => (
        <Pressable key={m.id} testID={`${testPrefix}-${m.id}`} onPress={() => onChange(m.id)} style={[s.chip, value === m.id && s.chipOn]}>
          <Text style={[s.chipText, value === m.id && s.chipTextOn]}>{m.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Sheet({ visible, onClose, title, children, testID }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode; testID: string }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <KeyboardAvoidingView behavior="padding" style={s.wrap}>
        <View testID={testID} style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.grabber} />
          <Text style={s.title}>{title}</Text>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function AIPill({ label, onPress, testID }: { label: string; onPress: () => void; testID: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} onPress={onPress} style={s.pill} hitSlop={6}>
      <Icon name="sparkles" size={14} color={colors.onAccent} />
      <Text style={s.pillText}>{label}</Text>
    </Pressable>
  );
}

const KIND_LABEL = { caption: "caption", bio: "bio", title: "live title" } as const;

// "✨ Write with AI" for captions, bios and live titles.
export function AIWriteButton({ kind, current, onText }: { kind: keyof typeof KIND_LABEL; current?: string; onText: (t: string) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState("claude");
  const [hint, setHint] = useState("");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      setOut((await api<{ text: string }>("/ai/write", { method: "POST", body: { kind, hint, model } })).text);
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <>
      <AIPill testID={`ai-write-${kind}`} label="Write with AI" onPress={() => { setHint(current ?? ""); setOut(""); setOpen(true); }} />
      <Sheet testID="ai-write-sheet" visible={open} onClose={() => setOpen(false)} title={`AI ${KIND_LABEL[kind]} writer`}>
        <Text style={s.label}>WHICH AI?</Text>
        <ModelChips value={model} onChange={setModel} />
        <Text style={s.label}>WHAT'S IT ABOUT?</Text>
        <TextInput testID="ai-write-hint" style={s.input} value={hint} onChangeText={setHint} maxLength={300} placeholder="e.g. beach day with my dog" placeholderTextColor={colors.muted} />
        {busy ? <ActivityIndicator color={colors.onSurface} /> : !!out && <View testID="ai-write-result" style={s.result}><Text style={s.resultText}>{out}</Text></View>}
        <View style={s.row}>
          <Button testID="ai-write-generate" title={out ? "Try again" : "Write it"} icon="sparkles" variant={out ? "secondary" : "primary"} style={{ flex: 1 }} loading={busy} onPress={go} />
          {!!out && !busy && <Button testID="ai-write-use" title="Use this" style={{ flex: 1 }} onPress={() => { onText(out); setOpen(false); }} />}
        </View>
      </Sheet>
    </>
  );
}

const PURPOSE = { post: { title: "AI post art", ratio: 1 }, banner: { title: "AI banner", ratio: 3 }, cover: { title: "AI live cover", ratio: 0.8 } } as const;

// Make an image from a prompt; returns an uploaded file path.
export function AIImageButton({ purpose, onImage, label = "Make with AI" }: { purpose: keyof typeof PURPOSE; onImage: (path: string) => void; label?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [path, setPath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!prompt.trim()) return toast("Describe the picture first");
    setBusy(true);
    try {
      setPath((await api<{ path: string }>("/ai/image", { method: "POST", body: { prompt, purpose } })).path);
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <>
      <AIPill testID={`ai-image-${purpose}`} label={label} onPress={() => { setPath(null); setOpen(true); }} />
      <Sheet testID="ai-image-sheet" visible={open} onClose={() => setOpen(false)} title={PURPOSE[purpose].title}>
        <TextInput testID="ai-image-prompt" style={[s.input, { minHeight: 70, textAlignVertical: "top", paddingTop: spacing.sm }]} multiline value={prompt} onChangeText={setPrompt}
          maxLength={400} placeholder="e.g. neon city skyline at night, vaporwave" placeholderTextColor={colors.muted} />
        {busy ? (
          <View style={[s.preview, { aspectRatio: PURPOSE[purpose].ratio }]}><ActivityIndicator color={colors.onSurface} /><Text style={s.mono}>PAINTING… ABOUT 20 SEC</Text></View>
        ) : !!path && <Image testID="ai-image-result" source={imgSrc(path)} style={[s.preview, { aspectRatio: PURPOSE[purpose].ratio }]} contentFit="cover" />}
        <View style={s.row}>
          <Button testID="ai-image-generate" title={path ? "Try again" : "Create"} icon="color-wand" variant={path ? "secondary" : "primary"} style={{ flex: 1 }} loading={busy} onPress={go} />
          {!!path && !busy && <Button testID="ai-image-use" title="Use this" style={{ flex: 1 }} onPress={() => { onImage(path); setOpen(false); }} />}
        </View>
      </Sheet>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  wrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopWidth: 3, borderColor: c.onSurface, padding: spacing.lg, gap: spacing.md },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: c.borderStrong },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  label: { fontFamily: mono, fontWeight: "900", fontSize: 11, color: c.onSurface, letterSpacing: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 40, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  chipOn: { backgroundColor: c.accent5 },
  chipText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  chipTextOn: { color: c.onAccent },
  input: { minHeight: 48, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 15, color: c.onSurface },
  result: { borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.accent4, padding: spacing.md },
  resultText: { fontFamily: font, fontSize: 15, fontWeight: "700", color: c.onAccent },
  row: { flexDirection: "row", gap: spacing.sm },
  preview: { width: "100%", borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceTertiary, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  mono: { fontFamily: mono, fontSize: 11, color: c.onSurface },
  pill: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", minHeight: 32, paddingHorizontal: 10, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.accent4, borderRadius: 16 },
  pillText: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onAccent },
}));
