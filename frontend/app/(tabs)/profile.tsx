import { handleTextStyle } from "@/src/components/NameText";
import { useRouter } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { AppWallpaper } from "@/src/components/Appearance";
import { ProfileView } from "@/src/components/ProfileView";
import { Header, IconButton } from "@/src/components/ui";
import { tabBarSpace, usesNativeTabs } from "@/src/navigation";
import { useTheme } from "@/src/theme";

export default function Profile() {
  const { user } = useAuth();
  const router = useRouter();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (!user) return null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <AppWallpaper />
      <Header large title={`@${user.username}`} titleStyle={handleTextStyle(user.style)} right={<IconButton testID="settings-button" name="settings-outline" onPress={() => router.push("/settings")} />} />
      <ProfileView uid={user.user_id} bottomPad={tabBarSpace(insets.bottom)} />
    </View>
  );
}
