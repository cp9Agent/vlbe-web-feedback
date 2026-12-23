import { useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, Header, IconButton } from "@/src/components/ui";
import { font, makeStyles, spacing } from "@/src/theme";

export default function ImportScreen() {
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={s.root}>
      <Header title="Bring over posts" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ gap: spacing.lg, padding: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
      <Text style={s.section}>From your phone</Text>
      <Text style={s.sub}>Pick photos, videos or reels you saved from Instagram or Facebook. They&apos;ll show a &quot;via&quot; tag on your page.</Text>
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Button testID="import-phone-instagram" title="Instagram" icon="logo-instagram" variant="secondary" style={{ flex: 1 }} onPress={() => router.push("/post/new?source=instagram" as any)} />
        <Button testID="import-phone-facebook" title="Facebook" icon="logo-facebook" variant="secondary" style={{ flex: 1 }} onPress={() => router.push("/post/new?source=facebook" as any)} />
      </View>
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  section: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  sub: { fontFamily: font, fontSize: 13, color: c.onSurfaceSecondary, lineHeight: 18 },
}));
