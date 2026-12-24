import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";

import { tr, useLang } from "@/src/i18n";
import { useSupportWaiting } from "@/src/supportBadge";
import { usesNativeTabs } from "@/src/navigation";
import { LiquidGlassTabBar } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { BRAND } from "@/src/theme";

const TABS = [
  { name: "index", label: "Home", icon: "home", sf: "house.fill" },
  { name: "explore", label: "Discover", icon: "compass", sf: "safari.fill" },
  { name: "live", label: "Go Live", icon: "radio", sf: "dot.radiowaves.left.and.right" },
  { name: "buddies", label: "Messages", icon: "chatbubbles", sf: "bubble.left.and.bubble.right.fill" },
  { name: "profile", label: "Profile", icon: "person-circle", sf: "person.crop.circle.fill" },
] as const;

export default function TabsLayout() {
  const m = useMaterial();
  useLang(); // re-render tab labels when the app language changes
  const waiting = useSupportWaiting();
  const badge = (name: string) => (name === "profile" && waiting > 0 ? (waiting > 99 ? "99+" : String(waiting)) : undefined);
  if (usesNativeTabs) {
    // iOS 26+: the system tab bar is Apple's own Liquid Glass; gold marks the selected tab.
    return (
      <NativeTabs tintColor={m.accent}>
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
      tabBar={(p) => <LiquidGlassTabBar {...p} meta={Object.fromEntries(TABS.map((t) => [t.name, { icon: t.icon, label: tr(t.label), badge: badge(t.name) }]))} />}
      screenOptions={{ headerShown: false, tabBarStyle: { position: "absolute", backgroundColor: "transparent", borderTopWidth: 0 }, sceneStyle: { backgroundColor: BRAND.obsidian } }}>
      {TABS.map((t) => <Tabs.Screen key={t.name} name={t.name} options={{ title: tr(t.label) }} />)}
    </Tabs>
  );
}
