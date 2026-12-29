import { useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, Header, Icon, IconButton } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const TIPS = [
  ["lock-closed-outline", "Never share your password or sign-in codes. VlBΞ staff will never ask for them."],
  ["eye-off-outline", "Keep your address, school, phone number and passwords out of posts, lives and chats."],
  ["people-outline", "Only meet people from VlBΞ in person in a public place, and tell someone you trust."],
  ["cash-outline", "Ignore anyone asking for money, gift cards, coins or crypto outside the app — it's a scam."],
  ["camera-outline", "Never send private photos. If someone pressures or threatens you, block and report them."],
  ["heart-outline", "If something online upsets you, take a break and talk to someone you trust."],
] as const;

const BLOCK = [
  "Open the person's profile and tap Block.",
  "Choose to block their messages, their calls, or both.",
  "They won't be told. You can unblock anytime in Settings › Blocked.",
  "In your own live, tap a name in chat to kick them from the live.",
];

const REPORTS = [
  ["flag-outline", "Tap 🚩 on a post or comment, long-press a message, tap a name in live chat, or use Report on a profile."],
  ["shield-outline", "Reports are private. The person you report never sees your name."],
  ["search-outline", "The VlBΞ team reviews every report. Repeat offenders get looked at first."],
  ["checkmark-done-outline", "We may remove the content or restrict the account. You'll get a message when we've reviewed it."],
] as const;

// Settings › Safety center: tips, how to block, and how reports are handled.
export default function Safety() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const Row = ({ icon, text }: { icon: string; text: string }) => (
    <View style={s.row}><Icon name={icon as any} size={18} color={colors.success} /><Text style={s.text}>{text}</Text></View>
  );
  return (
    <View style={s.root}>
      <Header title="Safety center" left={<IconButton testID="back-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/settings" as any))} />} />
      <ScrollView testID="safety-center" contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={s.section}>Staying safe</Text>
        <View style={s.card}>{TIPS.map(([i, t]) => <Row key={t} icon={i} text={t} />)}</View>

        <Text style={s.section}>Blocking someone</Text>
        <View testID="safety-blocking" style={s.card}>
          {BLOCK.map((t, i) => (
            <View key={t} style={s.row}><Text style={s.num}>{i + 1}</Text><Text style={s.text}>{t}</Text></View>
          ))}
        </View>

        <Text style={s.section}>How reports are handled</Text>
        <View testID="safety-reports" style={s.card}>
          {REPORTS.map(([i, t]) => <Row key={t} icon={i} text={t} />)}
          <Button testID="safety-open-my-reports" title="See my reports" variant="secondary" icon="flag-outline" onPress={() => router.push("/my-reports" as any)} />
        </View>

        <Text style={s.section}>In danger right now?</Text>
        <View style={s.card}>
          <Text style={s.text}>If you or someone else is in immediate danger, contact your local emergency number (911 in the US) before reporting in the app.</Text>
        </View>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  section: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  row: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  text: { flex: 1, fontFamily: font, fontSize: 14, color: c.onSurface, lineHeight: 20 },
  num: { width: 24, height: 24, borderRadius: 12, textAlign: "center", lineHeight: 24, fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onBrandPrimary, backgroundColor: c.brandPrimary, overflow: "hidden" },
}));
