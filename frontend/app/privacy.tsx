import { useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Header, IconButton } from "@/src/components/ui";
import { font, makeStyles, spacing } from "@/src/theme";

const SECTIONS: [string, string][] = [
  ["The short version", "VYBE never sells your data and never shares it for advertising. Outside services only get the smallest piece of data a feature needs, only to make that feature work, and you can switch optional features off in Settings → Data sharing."],
  ["What we keep", "Your account (name, username, email, birthday, optional phone), what you post, your messages, lives, gifts, coins and earnings, and the photos, videos and sounds you upload."],
  ["Who can see it", "Your profile, posts and lives are public to other VYBE users of your own age group. Your email, phone number and birthday are never shown to anyone. Private messages are only visible to you and the person you chat with. Photos, videos, sounds and live frames only open for signed-in VYBE users, using links that expire."],
  ["Outside services we use", "• Safety checks (always on): text, images and live frames are checked by AI to protect kids and block hate, threats and nudity.\n• AI tools (optional): your prompt text goes to the AI model you choose.\n• Voice features (optional): audio for voice-to-text, or text for read-aloud voices.\n• Email & text alerts (optional): your email address or phone number goes to the email/text provider.\n• Payments: card and payout details are handled directly by the payment provider and never stored by VYBE.\n• Sound search: only the words you search for are sent to the sound library."],
  ["Security", "Passwords are hashed and never stored in plain text. Sign-in tokens live in your phone's secure keychain. Sign-in locks for 15 minutes after 5 wrong passwords. You can sign out on all devices at any time."],
  ["Your choices", "Download a copy of all your data or permanently delete your account in Settings → Privacy & data protection. Deleting erases your account, posts, messages, lives, coins and earnings. Payment records are anonymized and kept only where the law requires."],
  ["Kids", "VYBE is for ages 13 and up. Teens 13–17 can't buy or send gifts, go live, join guest boxes or contact adults. Anyone pretending to be a different age is permanently banned and may be reported to the authorities."],
];

export default function Privacy() {
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={s.root}>
      <Header title="Privacy policy" left={<IconButton testID="privacy-back" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/settings" as any))} />} />
      <ScrollView testID="privacy-policy" contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xxl, gap: spacing.lg }}>
        {SECTIONS.map(([h, b]) => (
          <View key={h} style={{ gap: spacing.xs }}>
            <Text style={s.h}>{h}</Text>
            <Text style={s.b}>{b}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  h: { fontFamily: font, fontWeight: "800", fontSize: 17, color: c.onSurface },
  b: { fontFamily: font, fontSize: 14, lineHeight: 21, color: c.onSurface },
}));
