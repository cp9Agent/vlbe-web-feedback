import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";

import { useAlerts } from "@/src/components/AlertsBell";
import { tr, useLang } from "@/src/i18n";
import { useSupportWaiting } from "@/src/supportBadge";
import { usesNativeTabs } from "@/src/navigation";
import { LiquidGlassTabBar } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { APP_TABS } from "@/src/tabs";
import { useTheme } from "@/src/theme";

// Bottom navigation: Home, Discover, Create (+), Worlds, Profile — five evenly spaced tabs.
// LOOPZ lives inside Create, so there is no standalone LOOPZ tab.
export default function TabsLayout() {
  const m = useMaterial();
  const { colors } = useTheme();
  useLang(); // re-render tab labels when the app language changes
  const waiting = useSupportWaiting();
  const alerts = useAlerts();
  const unread = alerts.data?.unread ?? 0;
  // Unread alerts and support replies both live under Profile, so their badge sits on that tab.
  const profileBadge = unread + waiting;
  const badge = (name: string) => (name === "profile" && profileBadge > 0 ? (profileBadge > 99 ? "99+" : String(profileBadge)) : undefined);
  if (usesNativeTabs) {
    // iOS 26+: the system tab bar is Apple's own Liquid Glass; gold marks the selected tab.
    return (
      <NativeTabs tintColor={m.accent}>
        {APP_TABS.map((t) => (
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
      tabBar={(p) => <LiquidGlassTabBar {...p} order={APP_TABS.map((t) => t.name)} meta={Object.fromEntries(APP_TABS.map((t) => [t.name, { icon: t.icon, label: tr(t.label), badge: badge(t.name) }]))} />}
      screenOptions={{ headerShown: false, tabBarStyle: { position: "absolute", backgroundColor: "transparent", borderTopWidth: 0 }, sceneStyle: { backgroundColor: colors.surface } }}>
      {APP_TABS.map((t) => <Tabs.Screen key={t.name} name={t.name} options={{ title: tr(t.label) }} />)}
    </Tabs>
  );
}
