import { setRecordingAudio } from "@/src/media/AudioSession";
import { AudioModule, createAudioPlayer, RecordingPresets, useAudioRecorder, useAudioRecorderState } from "expo-audio";
import { useEffect, useState } from "react";
import { Linking, Platform, Pressable, Text, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Pre-live audio check: real mic level from the phone's recorder (metering) and a speaker test tone.
export function AudioCheck() {
  const s = useStyles();
  const { colors } = useTheme();
  const rec = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const st = useAudioRecorderState(rec, 100);
  const [perm, setPerm] = useState<"unknown" | "granted" | "denied" | "blocked">("unknown");
  const [peak, setPeak] = useState(0);
  const [testing, setTesting] = useState(false);
  // metering is dBFS (-160..0); map -60..0 to 0..100
  const level = st.isRecording && st.metering != null ? Math.max(0, Math.min(100, Math.round(((st.metering + 60) / 60) * 100))) : 0;
  useEffect(() => { if (level > peak) setPeak(level); }, [level, peak]);

  const micTest = async () => {
    if (testing) return;
    let p = await AudioModule.getRecordingPermissionsAsync();
    if (!p.granted && p.canAskAgain) p = await AudioModule.requestRecordingPermissionsAsync();
    if (!p.granted) { setPerm(p.canAskAgain ? "denied" : "blocked"); return; }
    setPerm("granted");
    setPeak(0);
    setTesting(true);
    try {
      await setRecordingAudio(true);
      await rec.prepareToRecordAsync();
      rec.record();
      setTimeout(async () => {
        try { await rec.stop(); } catch {}
        await setRecordingAudio(false).catch(() => {});
        setTesting(false);
      }, 4000);
    } catch { await setRecordingAudio(false).catch(() => {}); setTesting(false); }
  };
  const speakerTest = () => {
    try {
      const pl = createAudioPlayer(require("../../assets/sounds/launch_shimmer.wav"));
      pl.volume = 0.8;
      pl.play();
      setTimeout(() => { try { pl.remove(); } catch {} }, 2500);
    } catch {}
  };
  const verdict = testing ? "Say something…" : peak >= 35 ? "✅ Mic sounds good" : peak > 5 ? "⚠️ Quiet. Move closer to the mic" : perm === "granted" ? "No sound picked up. Check your mic" : "";
  return (
    <View testID="audio-check" style={s.card}>
      <Text style={s.title}>Audio check</Text>
      <Text style={s.sub}>Test your mic and speaker before going live. Nothing is recorded or sent.</Text>
      <View style={s.meter}><View testID="audio-check-level" style={[s.bar, { width: `${testing ? level : peak}%`, backgroundColor: colors.brandPrimary }]} /></View>
      {!!verdict && <Text testID="audio-check-verdict" style={s.sub}>{verdict}</Text>}
      {perm === "denied" && <Text style={s.sub}>VlBΞ needs the microphone so viewers can hear you. Tap Test mic again to allow it.</Text>}
      {perm === "blocked" && (
        <Pressable testID="audio-check-settings" onPress={() => Linking.openSettings()} style={s.btn}><Text style={s.btnText}>Open Settings to allow the mic</Text></Pressable>
      )}
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Pressable testID="audio-check-mic" onPress={micTest} style={[s.btn, { flex: 1 }]}><Icon name="mic" size={16} color={colors.onSurface} /><Text style={s.btnText}>{testing ? "Listening…" : "Test mic"}</Text></Pressable>
        <Pressable testID="audio-check-speaker" onPress={speakerTest} style={[s.btn, { flex: 1 }]}><Icon name="volume-high" size={16} color={colors.onSurface} /><Text style={s.btnText}>Test speaker</Text></Pressable>
      </View>
      {Platform.OS === "web" && <Text style={s.sub}>In a browser, allow the microphone when asked.</Text>}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { padding: spacing.lg, gap: spacing.sm, borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border },
  title: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  meter: { height: 10, borderRadius: 5, backgroundColor: c.border, overflow: "hidden" },
  bar: { height: 10 },
  btn: { minHeight: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: c.border, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: spacing.md },
  btnText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
}));
