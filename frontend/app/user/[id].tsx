import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProfileView } from "@/src/components/ProfileView";
import { Header, IconButton } from "@/src/components/ui";
import { useTheme } from "@/src/theme";

export default function UserScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Header title="Profile" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <ProfileView uid={id} bottomPad={insets.bottom} />
    </View>
  );
}
