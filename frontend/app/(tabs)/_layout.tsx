import { Ionicons } from "@react-native-vector-icons/ionicons";
import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { Platform } from "react-native";

import { usesNativeTabs } from "@/src/navigation";
import { font, useTheme } from "@/src/theme";

const TABS = [
  { name: "index", label: "Home", icon: "home", sf: "house.fill" },
  { name: "live", label: "Live", icon: "radio", sf: "dot.radiowaves.left.and.right" },
  { name: "buddies", label: "Buddies", icon: "chatbubbles", sf: "bubble.left.and.bubble.right.fill" },
  { name: "profile", label: "Profile", icon: "person-circle", sf: "person.crop.circle.fill" },
] as const;

export default function TabsLayout() {
  const { colors } = useTheme();
  if (usesNativeTabs) {
    return (
      <NativeTabs>
        {TABS.map((t) => (
          <NativeTabs.Trigger key={t.name} name={t.name}>
            <NativeTabs.Trigger.Icon sf={t.sf as any} />
            <NativeTabs.Trigger.Label>{t.label}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        ))}
      </NativeTabs>
    );
  }
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.onSurface,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, ...(Platform.OS === "web" ? { height: 64 } : {}) },
        tabBarItemStyle: { alignSelf: "center" },
        tabBarLabelStyle: { fontFamily: font, fontWeight: "600", fontSize: 11 },
      }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{
          title: t.label,
          tabBarButtonTestID: `tab-${t.name}`,
          tabBarIcon: ({ color, focused, size }) => <Ionicons name={(focused ? t.icon : `${t.icon}-outline`) as any} size={size} color={color} />,
        }} />
      ))}
    </Tabs>
  );
}
