import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { ProfileView } from "@/src/components/ProfileView";
import { Header } from "@/src/components/ui";
import { usesNativeTabs } from "@/src/navigation";
import { useTheme } from "@/src/theme";

export default function Profile() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  if (!user) return null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Header large title={`@${user.username}`} />
      <ProfileView uid={user.user_id} bottomPad={usesNativeTabs ? insets.bottom : 0} />
    </View>
  );
}
