import { useRouter } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppWallpaper } from "@/src/components/Appearance";
import { GamerMatch } from "@/src/components/GamerMatch";
import { Header, IconButton } from "@/src/components/ui";
import { useTheme } from "@/src/theme";

// Worlds › Gamer Match: swipe, matches and tribes live here, not in Interactions.
export default function GamerMatchScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <View testID="gamer-match-screen" style={{ flex: 1, backgroundColor: colors.surface }}>
      <AppWallpaper />
      <Header
        title="Gamer Match"
        left={<IconButton testID="gamer-match-back" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)/worlds" as any))} />}
      />
      <View style={{ flex: 1, paddingBottom: insets.bottom }}>
        <GamerMatch />
      </View>
    </View>
  );
}
