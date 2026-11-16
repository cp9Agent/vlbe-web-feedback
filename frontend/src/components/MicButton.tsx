import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Platform, Pressable, Text, View } from "react-native";

import { transcribe } from "@/src/api";
import { Button, Icon, toast } from "@/src/components/ui";
import { stopSpeaking } from "@/src/speech";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

const MAX_MS = 120_000;

// Tap to talk, tap again to stop; your words come back as text.
export function MicButton({ onText, testID = "mic-dictate-button", size = 44, why = "TapIn uses your microphone only while you talk, to type your words for you." }: {
  onText: (text: string) => void; testID?: string; size?: number; why?: string;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const rec = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const st = useAudioRecorderState(rec, 250);
  const [phase, setPhase] = useState<"idle" | "listening" | "thinking">("idle");
  const [ask, setAsk] = useState<null | "explain" | "blocked">(null);
  const preparing = useRef(false);
  const turn = useRef(0);

  useEffect(() => {
    if (phase === "listening" && st.durationMillis >= MAX_MS) stop();
  }, [st.durationMillis]); // eslint-disable-line react-hooks/exhaustive-deps

  useFocusEffect(useCallback(() => () => {
    try { if (rec.isRecording) rec.stop().catch(() => {}); } catch {}
  }, [rec]));

  const begin = async () => {
    if (preparing.current) return;
    preparing.current = true;
    try {
      stopSpeaking();
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await rec.prepareToRecordAsync();
      rec.record();
      setPhase("listening");
    } catch {
      toast("Couldn't start the microphone");
      setPhase("idle");
    } finally {
      preparing.current = false;
    }
  };
  const stop = async () => {
    const ms = st.durationMillis;
    const my = ++turn.current;
    setPhase("thinking");
    try {
      await rec.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!rec.uri || ms < 400) { toast("Didn't catch that, try again"); return; }
      const text = await transcribe({ uri: rec.uri, fileName: Platform.OS === "web" ? "talk.webm" : "talk.m4a", mimeType: Platform.OS === "web" ? "audio/webm" : "audio/mp4" });
      if (my !== turn.current) return;
      if (!text) toast("Didn't catch that, try again");
      else onText(text);
    } catch (e: any) {
      toast(e.message ?? "Couldn't hear that, try again");
    } finally {
      setPhase("idle");
    }
  };
  const tap = async () => {
    if (phase === "thinking") return;
    if (phase === "listening") return stop();
    const p = await AudioModule.getRecordingPermissionsAsync();
    if (p.granted) return begin();
    setAsk(p.canAskAgain ? "explain" : "blocked");
  };
  const allow = async () => {
    const p = await AudioModule.requestRecordingPermissionsAsync();
    if (p.granted) { setAsk(null); return begin(); }
    setAsk(p.canAskAgain ? "explain" : "blocked");
  };

  const on = phase === "listening";
  return (
    <>
      <Pressable testID={testID} onPress={tap} hitSlop={6} accessibilityLabel={on ? "Stop and type what I said" : "Talk to type"}
        style={[s.mic, { width: size, height: size, borderRadius: size / 2 }, on && { backgroundColor: colors.live }]}>
        {phase === "thinking" ? <ActivityIndicator color={colors.onSurface} /> : <Icon name={on ? "stop" : "mic"} size={on ? 16 : 20} color={on ? colors.onLive : colors.onSurface} />}
      </Pressable>
      <Modal visible={!!ask} transparent animationType="fade" onRequestClose={() => setAsk(null)}>
        <View style={s.backdrop}>
          <View testID="dictate-permission-card" style={s.card}>
            <Text style={s.cardTitle}>Talk instead of typing</Text>
            <Text style={s.cardText}>{ask === "blocked" ? "Microphone access is off for TapIn. Turn it on in Settings to talk instead of typing." : why}</Text>
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button testID="dictate-not-now" title="Not now" variant="secondary" style={{ flex: 1 }} onPress={() => setAsk(null)} />
              {ask === "blocked"
                ? <Button testID="dictate-open-settings" title="Open Settings" style={{ flex: 1 }} onPress={() => { setAsk(null); Linking.openSettings(); }} />
                : <Button testID="dictate-allow" title="Allow mic" style={{ flex: 1 }} onPress={allow} />}
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  mic: { alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.accent4 },
  backdrop: { flex: 1, backgroundColor: c.scrim, justifyContent: "center", padding: spacing.xl },
  card: { backgroundColor: c.surface, borderWidth: 3, borderColor: c.onSurface, padding: spacing.lg, gap: spacing.md },
  cardTitle: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  cardText: { fontFamily: font, fontSize: 14, lineHeight: 20, color: c.onSurfaceSecondary },
}));
