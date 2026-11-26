import { Image } from "expo-image";
import { Redirect, useRouter } from "expo-router";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { BrandName } from "@/src/components/BrandName";
import { Button, Header, IconButton, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";

// Admin: preview the VlBΞ app icon and splash screen before publishing.
export default function BrandPreview() {
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  if (user && user.role !== "admin") return <Redirect href="/" />;
  return (
    <View testID="brand-preview-screen" style={s.root}>
      <Header title="App icon & splash" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={s.h}>App icon</Text>
        <View style={s.iconRow}>
          <View style={{ alignItems: "center", gap: spacing.xs }}>
            <Image testID="preview-icon-ios" source={require("../assets/images/icon.png")} style={[s.icon, { borderRadius: 26 }]} />
            <Text style={s.cap}>iPhone</Text>
          </View>
          <View style={{ alignItems: "center", gap: spacing.xs }}>
            <Image testID="preview-icon-android" source={require("../assets/images/adaptive-icon.png")} style={[s.icon, { borderRadius: 60 }]} />
            <Text style={s.cap}>Android</Text>
          </View>
          <View style={{ alignItems: "center", gap: spacing.xs }}>
            <Image source={require("../assets/images/icon.png")} style={[s.small, { borderRadius: 12 }]} />
            <BrandName style={s.cap} />
          </View>
        </View>
        <Text style={s.h}>Splash screen</Text>
        <View testID="preview-splash" style={s.phone}>
          <Image source={require("../assets/images/splash-image.png")} style={s.splash} contentFit="contain" />
        </View>
        <Text style={s.cap}>Shown for a moment while the app opens. Store listing name: VIBΞ: multimedia</Text>
        <Button testID="brand-approve" title="Looks good" icon="checkmark-circle" onPress={() => { toast("Approved. These will be used when you publish."); router.back(); }} />
        <Button testID="brand-change" title="Ask for changes" variant="secondary" icon="color-palette-outline" onPress={() => router.push("/feedback" as any)} />
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  h: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  cap: { fontFamily: font, fontSize: 12, color: c.muted, textAlign: "center" },
  iconRow: { flexDirection: "row", justifyContent: "space-around", alignItems: "flex-end" },
  icon: { width: 120, height: 120 },
  small: { width: 56, height: 56 },
  // Black to match the real splash background.
  phone: { alignSelf: "center", width: 220, aspectRatio: 9 / 19.5, borderRadius: radius.lg, backgroundColor: "#000000", borderWidth: 4, borderColor: c.onSurface, alignItems: "center", justifyContent: "center" },
  splash: { width: "80%", aspectRatio: 904 / 450 },
}));
