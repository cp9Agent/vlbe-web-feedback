import { setRecordingAudio } from "@/src/media/AudioSession";
import { AudioModule, RecordingPresets, useAudioPlayer, useAudioPlayerStatus, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, Text, View } from "react-native";

import { imgSrc } from "@/src/api";
import { Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const MAX_MS = 60_000;
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
export type Recording = { uri: string; ms: number; fileName: string; mimeType: string };

// Tap the mic to explain + ask for permission (once), tap again to record, tap stop to finish.
export function VoiceRecorder({ onDone }: { onDone: (r: Recording) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const rec = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const st = useAudioRecorderState(rec, 200);
  const [ask, setAsk] = useState<null | "explain" | "blocked">(null);

  const begin = async () => {
    try {
      await setRecordingAudio(true);
      await rec.prepareToRecordAsync();
      rec.record();
    } catch {
      await setRecordingAudio(false).catch(() => {});
      toast("Couldn't start the microphone");
    }
  };
  const tap = async () => {
    if (st.isRecording) return stop();
    const p = await AudioModule.getRecordingPermissionsAsync();
    if (p.granted) return begin();
    setAsk(p.canAskAgain ? "explain" : "blocked");
  };
  const allow = async () => {
    const p = await AudioModule.requestRecordingPermissionsAsync();
    if (p.granted) { setAsk(null); return begin(); }
    setAsk(p.canAskAgain ? "explain" : "blocked");
  };
  const stop = async () => {
    const ms = st.durationMillis;
    try { await rec.stop(); } finally { await setRecordingAudio(false).catch(() => {}); }
    if (!rec.uri || ms < 800) return toast("Hold on a little longer to record a voice note");
    onDone({ uri: rec.uri, ms, fileName: Platform.OS === "web" ? "voice.webm" : "voice.m4a", mimeType: Platform.OS === "web" ? "audio/webm" : "audio/mp4" });
  };

  useEffect(() => {
    if (st.isRecording && st.durationMillis >= MAX_MS) stop();
  }, [st.durationMillis]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Pressable testID="comment-voice-button" onPress={tap} hitSlop={8} style={[s.mic, st.isRecording && { backgroundColor: colors.live }]}>
        <Icon name={st.isRecording ? "stop" : "mic-outline"} size={st.isRecording ? 16 : 24} color={st.isRecording ? colors.onLive : colors.onSurface} />
        {st.isRecording && <Text testID="voice-timer" style={s.timer}>{fmt(st.durationMillis)}</Text>}
      </Pressable>
      {ask && (
        <View testID="mic-permission-card" style={s.card}>
          <Text style={s.cardTitle}>Leave voice notes</Text>
          <Text style={s.cardText}>{ask === "blocked" ? "Microphone access is off for VlBΞ. Turn it on in Settings to record voice comments." : "VlBΞ uses your microphone only while you record a voice comment."}</Text>
          <View style={{ flexDirection: "row", gap: spacing.sm }}>
            <Button testID="mic-not-now" title="Not now" variant="secondary" style={{ flex: 1 }} onPress={() => setAsk(null)} />
            {ask === "blocked"
              ? <Button testID="mic-open-settings" title="Open Settings" style={{ flex: 1 }} onPress={() => Linking.openSettings()} />
              : <Button testID="mic-allow" title="Allow mic" style={{ flex: 1 }} onPress={allow} />}
          </View>
        </View>
      )}
    </>
  );
}

export function VoiceBubble({ src, ms, testID }: { src: string; ms?: number | null; testID?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const player = useAudioPlayer(src.startsWith("file:") || src.startsWith("blob:") || src.startsWith("data:") ? { uri: src } : imgSrc(src));
  const st = useAudioPlayerStatus(player);
  const total = (st.duration ? st.duration * 1000 : 0) || ms || 0;
  const pct = total ? Math.min(1, (st.currentTime * 1000) / total) : 0;
  const toggle = () => {
    if (st.playing) return player.pause();
    if (st.didJustFinish || (total && st.currentTime * 1000 >= total - 100)) player.seekTo(0);
    player.play();
  };
  return (
    <Pressable testID={testID} onPress={toggle} style={s.bubble}>
      <Icon name={st.playing ? "pause" : "play"} size={18} color={colors.onSurface} />
      <View style={s.track}><View style={[s.fill, { width: `${pct * 100}%` }]} /></View>
      <Text style={s.dur}>{fmt(st.playing ? st.currentTime * 1000 : total)}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  mic: { flexDirection: "row", alignItems: "center", gap: 4, minWidth: 36, height: 36, borderRadius: 18, justifyContent: "center", paddingHorizontal: 6 },
  timer: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onLive },
  card: { position: "absolute", left: spacing.lg, right: spacing.lg, bottom: 70, backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.sm },
  cardTitle: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  cardText: { fontFamily: font, fontSize: 13, color: c.onSurfaceSecondary, lineHeight: 18 },
  bubble: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: c.surfaceTertiary, borderRadius: radius.pill, paddingHorizontal: spacing.md, height: 40, marginTop: 6, width: 220 },
  track: { flex: 1, height: 4, borderRadius: 2, backgroundColor: c.borderStrong, overflow: "hidden" },
  fill: { height: 4, backgroundColor: c.onSurface },
  dur: { fontFamily: font, fontSize: 12, color: c.muted, fontWeight: "600" },
}));
