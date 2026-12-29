import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const STEPS: { icon: any; title: string; body: string }[] = [
  { icon: "videocam", title: "Your camera & mic", body: "Flip the camera, mute yourself and guests with the mic buttons on the right. Tap again to unmute." },
  { icon: "game-controller", title: "Stream games & your screen", body: "Tap the controller to share your screen or get a stream link for a PC, capture card or console Remote Play." },
  { icon: "people", title: "Guests & viewers", body: "Up to 8 viewers can join in guest boxes, with video or voice only. Tap the view count to see who's watching." },
  { icon: "musical-notes", title: "Sound board & gifts", body: "Play sound board pads for everyone, and choose your own gift sounds in Settings." },
  { icon: "shield-checkmark", title: "Security & safety", body: "Tap a name in chat to make them security, mute or remove them. Security get a gold ribbon." },
  { icon: "film", title: "Clips", body: "Viewers can clip your live, and VlBΞ auto-clips big moments. Clips post to your Saved Lives." },
];

// First live only: a short tutorial, then 3-2-1 and the live begins.
export function LiveTutorial({ showTutorial, onDone }: { showTutorial: boolean; onDone: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [step, setStep] = useState(showTutorial ? 0 : STEPS.length);
  const [count, setCount] = useState(3);
  const counting = step >= STEPS.length;
  useEffect(() => {
    if (!counting) return;
    if (count === 0) { onDone(); return; }
    const t = setTimeout(() => setCount(count - 1), 1000);
    return () => clearTimeout(t);
  }, [counting, count]); // eslint-disable-line react-hooks/exhaustive-deps

  if (counting) {
    return (
      <View testID="live-countdown" style={s.wrap} pointerEvents="none">
        <Text testID="live-countdown-number" style={s.count}>{count > 0 ? count : ""}</Text>
        <Text style={s.sub}>Going live…</Text>
      </View>
    );
  }
  const st = STEPS[step];
  return (
    <View testID="live-tutorial" style={s.wrap}>
      <View style={s.card}>
        <Icon name={st.icon} size={36} color={colors.onSurface} />
        <Text style={s.title}>{st.title}</Text>
        <Text style={s.body}>{st.body}</Text>
        <View style={s.dots}>{STEPS.map((_, i) => <View key={i} style={[s.dot, i === step && { backgroundColor: colors.accent4, width: 18 }]} />)}</View>
        <View style={{ flexDirection: "row", gap: spacing.sm, alignSelf: "stretch" }}>
          <Pressable testID="live-tutorial-skip" style={[s.btn, s.ghost]} onPress={() => setStep(STEPS.length)}><Text style={s.btnText}>Skip</Text></Pressable>
          <Pressable testID="live-tutorial-next" style={s.btn} onPress={() => setStep(step + 1)}>
            <Text style={s.nextText}>{step === STEPS.length - 1 ? "Start my live" : "Next"}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrap: { ...StyleSheet.absoluteFill, backgroundColor: c.surface + "E6", alignItems: "center", justifyContent: "center", padding: spacing.xl, zIndex: 50 },
  card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.xl, alignItems: "center", gap: spacing.md, maxWidth: 380, width: "100%", borderWidth: 1, borderColor: c.border },
  title: { fontFamily: font, fontWeight: "900", fontSize: 20, color: c.onSurface, textAlign: "center" },
  body: { fontFamily: font, fontSize: 15, lineHeight: 21, color: c.onSurface, textAlign: "center" },
  dots: { flexDirection: "row", gap: 6, marginVertical: spacing.sm },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.borderStrong },
  btn: { flex: 1, minHeight: 48, borderRadius: radius.pill, backgroundColor: c.accent4, alignItems: "center", justifyContent: "center" },
  ghost: { backgroundColor: "transparent", borderWidth: 1, borderColor: c.borderStrong },
  btnText: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  nextText: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onGold },
  count: { fontFamily: font, fontWeight: "900", fontSize: 140, color: c.onSurface },
  sub: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
}));
