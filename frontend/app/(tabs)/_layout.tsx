import { Ionicons } from "@react-native-vector-icons/ionicons";
import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { Platform } from "react-native";

import { tr, useLang } from "@/src/i18n";
import { useSupportWaiting } from "@/src/supportBadge";
import { usesNativeTabs } from "@/src/navigation";
import { font, useTheme } from "@/src/theme";

const TABS = [
  { name: "index", label: "Home", icon: "home", sf: "house.fill" },
  { name: "live", label: "Live", icon: "radio", sf: "dot.radiowaves.left.and.right" },
  { name: "explore", label: "Explore", icon: "compass", sf: "safari.fill" },
  { name: "buddies", label: "Interactions", icon: "chatbubbles", sf: "bubble.left.and.bubble.right.fill" },
  { name: "profile", label: "Profile", icon: "person-circle", sf: "person.crop.circle.fill" },
] as const;

export default function TabsLayout() {
  const { colors } = useTheme();
  useLang(); // re-render tab labels when the app language changes
  const waiting = useSupportWaiting();
  const badge = (name: string) => (name === "profile" && waiting > 0 ? (waiting > 99 ? "99+" : String(waiting)) : undefined);
  if (usesNativeTabs) {
    return (
      <NativeTabs>
        {TABS.map((t) => (
          <NativeTabs.Trigger key={t.name} name={t.name}>
            <NativeTabs.Trigger.Icon sf={t.sf as any} />
            <NativeTabs.Trigger.Label>{tr(t.label)}</NativeTabs.Trigger.Label>
            <NativeTabs.Trigger.Badge hidden={!badge(t.name)}>{badge(t.name)}</NativeTabs.Trigger.Badge>
          </NativeTabs.Trigger>
        ))}
      </NativeTabs>
    );
  }
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.onAccent,
        tabBarInactiveTintColor: colors.onSurface,
        tabBarActiveBackgroundColor: colors.accent1,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.onSurface, borderTopWidth: 3, ...(Platform.OS === "web" ? { height: 68 } : {}) },
        tabBarItemStyle: { alignSelf: "center", borderRadius: 16, marginHorizontal: 6, marginVertical: 6 },
        tabBarLabelStyle: { fontFamily: font, fontWeight: "800", fontSize: 10 },
        tabBarAllowFontScaling: false,
      }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{
          title: tr(t.label),
          tabBarButtonTestID: `tab-${t.name}`,
          tabBarBadge: badge(t.name),
          tabBarBadgeStyle: { backgroundColor: colors.error, color: "#FFFFFF", fontFamily: font, fontWeight: "900", fontSize: 10 },
          tabBarIcon: ({ color, focused, size }) => <Ionicons name={(focused ? t.icon : `${t.icon}-outline`) as any} size={size} color={color} />,
        }} />
      ))}
    </Tabs>
  );
}
