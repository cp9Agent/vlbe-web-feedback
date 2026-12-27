import { useRouter } from "expo-router";

import { FloatingGlassTabBar } from "@/src/glass/TabBar";
import { tr, useLang } from "@/src/i18n";
import { APP_TABS } from "@/src/tabs";

// Floating bottom navigation shown on every LOOPZ subsection inside Create.
// It is the same five-tab Liquid Glass bar, with Create kept highlighted, and returns to the Create menu.
export function LoopzBottomNav() {
  const router = useRouter();
  useLang();
  const items = APP_TABS.map((tab) => ({ id: tab.name, label: tr(tab.label), icon: tab.icon }));
  const go = (id: string) => {
    const tab = APP_TABS.find((x) => x.name === id);
    if (!tab) return;
    router.navigate(tab.route as any);
  };
  return <FloatingGlassTabBar items={items} activeId="create" onPress={go} zIndex={80} />;
}
