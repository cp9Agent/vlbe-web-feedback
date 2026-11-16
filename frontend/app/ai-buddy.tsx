import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Alert, FlatList, Linking, Platform, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, streamSSE } from "@/src/api";
import { ModelChips } from "@/src/components/AI";
import { MicButton } from "@/src/components/MicButton";
import { Empty, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { speak, stopSpeaking } from "@/src/speech";
import { font, makeStyles, mono, radius, spacing, useTheme } from "@/src/theme";

type Msg = { id: string; role: "user" | "assistant"; content: string; model?: string; citations?: string[] };
const MODELS = [
  { id: "claude", label: "Claude" },
  { id: "gpt", label: "ChatGPT" },
  { id: "gemini", label: "Gemini" },
  { id: "perplexity", label: "Perplexity 🌐" },
];
const LABEL: Record<string, string> = Object.fromEntries(MODELS.map((m) => [m.id, m.label]));

export default function AIBuddy() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const hist = useQuery({ queryKey: ["ai-buddy"], queryFn: () => api<Msg[]>("/ai/buddy") });
  const [model, setModel] = useState("claude");
  const [text, setText] = useState("");
  const [live, setLive] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const list = useRef<FlatList>(null);
  const msgs = [...(hist.data ?? []), ...live];

  const send = async (raw?: string) => {
    const t = (raw ?? text).trim();
    if (!t || busy) return;
    setText("");
    setBusy(true);
    const mine: Msg = { id: `u${Date.now()}`, role: "user", content: t };
    const reply: Msg = { id: `a${Date.now()}`, role: "assistant", content: "", model };
    setLive([mine, reply]);
    let full = "";
    try {
      await streamSSE("/ai/buddy", { text: t, model }, (kind, data) => {
        if (kind === "token") { full += data.text; setLive([mine, { ...reply, content: full }]); }
        if (kind === "done") setLive([mine, { ...reply, content: full, citations: data.citations }]);
        if (kind === "error") throw new Error(data.message);
      });
      await qc.invalidateQueries({ queryKey: ["ai-buddy"] });
      setLive([]);
      if (voiceOn && full) speak(full);
    } catch (e: any) {
      toast(e.message);
      setLive([]);
      setText(t);
      qc.invalidateQueries({ queryKey: ["ai-buddy"] });
    }
    setBusy(false);
  };

  const clear = () => {
    const go = async () => { await api("/ai/buddy", { method: "DELETE" }); qc.setQueryData(["ai-buddy"], []); };
    if (Platform.OS === "web") return window.confirm("Clear your chat with TapIn Buddy?") && go();
    Alert.alert("Clear chat?", "Your chat with TapIn Buddy will be erased.", [{ text: "Cancel", style: "cancel" }, { text: "Clear", style: "destructive", onPress: go }]);
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <View style={[s.header, { paddingTop: insets.top + spacing.sm }]}>
        <IconButton testID="back-button" name="chevron-back" onPress={() => { stopSpeaking(); router.back(); }} />
        <View style={s.bot}><Icon name="sparkles" size={20} color={colors.onAccent} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.name}>TapIn Buddy</Text>
          <Text style={s.status}>Your AI pal · not a real person</Text>
        </View>
        <IconButton testID="buddy-voice-toggle" name={voiceOn ? "volume-high" : "volume-mute-outline"} onPress={() => { if (voiceOn) stopSpeaking(); setVoiceOn(!voiceOn); toast(voiceOn ? "Buddy voice off" : "Buddy will speak its replies"); }} />
        <IconButton testID="buddy-clear" name="trash-outline" onPress={clear} />
      </View>
      <View style={s.models}><ModelChips value={model} onChange={setModel} models={MODELS} testPrefix="buddy-model" /></View>
      {hist.isLoading ? <Loading /> : (
        <FlatList
          ref={list}
          testID="buddy-messages"
          data={msgs}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, flexGrow: 1 }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
          ListEmptyComponent={<Empty icon="sparkles-outline" title="Say hi to TapIn Buddy!" subtitle="Ask for stream ideas, captions, or just chat. Tap the mic to talk." />}
          renderItem={({ item }) => {
            const mine = item.role === "user";
            return (
              <View testID={`buddy-msg-${item.role}`} style={[s.bubble, mine ? s.mine : s.theirs]}>
                {!mine && <Text style={s.from}>{LABEL[item.model ?? ""] ?? "Buddy"}</Text>}
                <Text style={[s.msg, mine && { color: colors.onBrandPrimary }]}>{item.content.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+\s/gm, "") || "…"}</Text>
                {!!item.citations?.length && item.citations.map((u: string, i: number) => (
                  <Text key={u} style={s.cite} onPress={() => Linking.openURL(u)} numberOfLines={1}>[{i + 1}] {u}</Text>
                ))}
                {!mine && !!item.content && (
                  <Pressable testID="buddy-speak" hitSlop={8} onPress={() => speak(item.content)} style={s.speak}>
                    <Icon name="volume-medium-outline" size={16} color={colors.onSurface} />
                  </Pressable>
                )}
              </View>
            );
          }}
        />
      )}
      <View style={[s.inputBar, { paddingBottom: insets.bottom + spacing.sm }]}>
        <MicButton testID="buddy-mic" onText={(t) => send(t)} why="TapIn uses your microphone only while you talk to your AI buddy." />
        <TextInput testID="buddy-input" style={s.input} placeholder={`Message ${LABEL[model]}…`} placeholderTextColor={colors.muted} value={text} onChangeText={setText} multiline maxLength={2000} />
        <Pressable testID="buddy-send" onPress={() => send()} disabled={!text.trim() || busy} style={[s.send, (!text.trim() || busy) && { opacity: 0.4 }]}>
          <Icon name="arrow-up" size={20} color={colors.onBrandPrimary} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: 2, borderBottomColor: c.onSurface },
  bot: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.accent5, borderWidth: 2, borderColor: c.onSurface, alignItems: "center", justifyContent: "center" },
  name: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface },
  status: { fontFamily: font, fontSize: 12, color: c.muted },
  models: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  bubble: { maxWidth: "84%", paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, gap: 4 },
  mine: { alignSelf: "flex-end", backgroundColor: c.brandPrimary },
  theirs: { alignSelf: "flex-start", backgroundColor: c.surfaceSecondary, paddingRight: 36 },
  from: { fontFamily: mono, fontSize: 10, fontWeight: "900", color: c.muted },
  msg: { fontFamily: font, fontSize: 15, lineHeight: 21, color: c.onSurface },
  cite: { fontFamily: mono, fontSize: 11, color: c.accent5 },
  speak: { position: "absolute", right: 8, top: 8, padding: 2 },
  inputBar: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.sm, borderTopWidth: 2, borderTopColor: c.onSurface },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, paddingTop: 12, fontFamily: font, fontSize: 15, color: c.onSurface },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
}));
