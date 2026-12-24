import { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { useAuth } from "@/src/auth";
import { useAlerts } from "@/src/components/AlertsBell";
import { Icon } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { font, spacing, useTheme } from "@/src/theme";

type Item = { id: string; label: string; icon: IoniconsIconName; to: string; badge?: number; hidden?: boolean; keywords?: string };
type Category = { id: string; label: string; icon: IoniconsIconName; items: Item[] };

// One top-right menu on Home holding every user feature, grouped into categories.
export function HomeMenu() {
  const router = useRouter();
  const { colors } = useTheme();
  const m = useMaterial();
  const { user } = useAuth();
  const alerts = useAlerts();
  const unread = alerts.data?.unread ?? 0;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>("create");
  const [q, setQ] = useState("");
  const minor = !!user?.is_minor;
  const admin = user?.role === "admin";

  const cats: Category[] = [
    { id: "create", label: "Create", icon: "add-circle-outline", items: [
      { id: "new-post", label: "New post", icon: "create-outline", to: "/post/new" },
      { id: "go-live", label: "Go live", icon: "radio-outline", to: "/stream/new", hidden: minor },
      { id: "sounds", label: "My sounds", icon: "musical-notes-outline", to: "/sounds", hidden: minor },
      { id: "import", label: "Import posts", icon: "cloud-download-outline", to: "/import" },
    ] },
    { id: "social", label: "Messages & friends", icon: "chatbubbles-outline", items: [
      { id: "messages", label: "Messages", icon: "paper-plane-outline", to: "/buddies" },
      { id: "contacts", label: "Find friends", icon: "person-add-outline", to: "/contacts" },
      { id: "games", label: "Gamer Match", icon: "game-controller-outline", to: "/games" },
      { id: "ai-buddy", label: "AI Buddy", icon: "sparkles-outline", to: "/ai-buddy" },
    ] },
    { id: "money", label: "Wallet & rewards", icon: "wallet-outline", items: [
      { id: "wallet", label: "Buy coins", icon: "logo-bitcoin", to: "/wallet", hidden: minor },
      { id: "cashout", label: "Cash out earnings", icon: "cash-outline", to: "/wallet", hidden: minor },
      { id: "rewards", label: "Rewards", icon: "gift-outline", to: "/rewards" },
    ] },
    { id: "news", label: "News & alerts", icon: "notifications-outline", items: [
      { id: "alerts", label: "Alerts", icon: unread ? "notifications" : "notifications-outline", to: "/alerts", badge: unread },
      { id: "tutorial", label: "App tutorial", icon: "school-outline", to: "/tutorial" },
    ] },
    { id: "me", label: "My profile & page", icon: "person-circle-outline", items: [
      { id: "edit-profile", label: "Edit profile", icon: "create-outline", to: "/edit-profile" },
      { id: "edit-page", label: "Customize my page", icon: "color-palette-outline", to: "/edit-page", keywords: "theme song music banner top 8" },
      { id: "settings", label: "Settings", icon: "settings-outline", to: "/settings" },
    ] },
    { id: "help", label: "Safety & help", icon: "shield-checkmark-outline", items: [
      { id: "safety", label: "Safety center", icon: "shield-outline", to: "/safety" },
      { id: "my-reports", label: "My reports", icon: "flag-outline", to: "/my-reports" },
      { id: "privacy", label: "Privacy policy", icon: "document-text-outline", to: "/privacy" },
      { id: "feedback", label: "Send feedback", icon: "bulb-outline", to: "/feedback" },
    ] },
    ...(admin ? [{ id: "admin", label: "Admin", icon: "shield-half-outline" as IoniconsIconName, items: [
      { id: "admin", label: "Admin control", icon: "shield-half-outline" as IoniconsIconName, to: "/admin" },
      { id: "gift-studio", label: "Gift studio", icon: "cube-outline" as IoniconsIconName, to: "/gift-studio" },
      { id: "gift-media", label: "Gift media", icon: "film-outline" as IoniconsIconName, to: "/gift-media" },
    ] }] : []),
  ];

  const go = (to: string) => { setOpen(false); setQ(""); router.push(to as any); };
  const term = q.trim().toLowerCase();
  const hits = term ? cats.flatMap((c) => c.items.filter((i) => !i.hidden && (i.label.toLowerCase().includes(term) || (i.keywords ?? "").includes(term) || c.label.toLowerCase().includes(term))).map((i) => ({ ...i, cat: c.label }))) : [];
  const row = (i: Item & { cat?: string }) => (
    <Pressable key={`${i.cat ?? ""}-${i.id}`} testID={`menu-item-${i.id}`} accessibilityRole="button" onPress={() => go(i.to)}
      style={({ pressed }) => [st.item, { borderTopColor: m.edge, opacity: pressed ? 0.6 : 1 }, i.cat ? { paddingLeft: spacing.lg } : null]}>
      <Icon name={i.icon} size={18} color={m.text} />
      <View style={{ flex: 1 }}>
        <Text style={[st.itemText, { color: m.text }]}>{i.label}</Text>
        {!!i.cat && <Text style={[st.catSub, { color: m.textMuted }]}>{i.cat}</Text>}
      </View>
      {!!i.badge && <View style={[st.badge, { backgroundColor: colors.live }]}><Text style={[st.dotText, { color: colors.onLive }]}>{i.badge > 9 ? "9+" : i.badge}</Text></View>}
      <Icon name="chevron-forward" size={16} color={m.textMuted} />
    </Pressable>
  );
  return (
    <>
      <Pressable testID="home-menu-button" accessibilityRole="button" accessibilityLabel="Menu" onPress={() => setOpen(true)} hitSlop={6}
        style={({ pressed }) => [st.menuBtn, { borderColor: m.edge, backgroundColor: m.fillSolid, opacity: pressed ? 0.7 : 1 }]}>
        <Icon name="menu" size={22} />
        <Text style={[st.menuText, { color: colors.onSurface }]}>Menu</Text>
        {unread > 0 && <View pointerEvents="none" style={[st.dot, { backgroundColor: colors.live }]}><Text style={[st.dotText, { color: colors.onLive }]}>{unread > 9 ? "9+" : unread}</Text></View>}
      </Pressable>
      <LiquidGlassBottomSheet testID="home-menu" visible={open} onClose={() => { setOpen(false); setQ(""); }} title="Menu">
        <View style={[st.search, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
          <Icon name="search" size={18} color={m.textMuted} />
          <TextInput testID="menu-search-input" value={q} onChangeText={setQ} placeholder="Search features" placeholderTextColor={m.textMuted}
            style={[st.searchInput, { color: m.text }]} autoCorrect={false} returnKeyType="search" />
          {!!q && <Pressable testID="menu-search-clear" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQ("")}><Icon name="close-circle" size={18} color={m.textMuted} /></Pressable>}
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {term ? (
            hits.length ? <View testID="menu-search-results" style={[st.cat, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>{hits.map(row)}</View>
              : <Text testID="menu-search-empty" style={[st.catSub, { color: m.textMuted, textAlign: "center", padding: spacing.lg }]}>No features match “{q.trim()}”</Text>
          ) : cats.map((c) => {
            const items = c.items.filter((i) => !i.hidden);
            if (!items.length) return null;
            const on = expanded === c.id;
            return (
              <View key={c.id} style={[st.cat, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
                <Pressable testID={`menu-cat-${c.id}`} accessibilityRole="button" accessibilityState={{ expanded: on }} onPress={() => setExpanded(on ? null : c.id)} style={st.catHead}>
                  <Icon name={c.icon} size={20} color={m.accentInk} />
                  <Text style={[st.catText, { color: m.text }]}>{c.label}</Text>
                  {c.items.some((i) => !!i.badge) && !on && <View style={[st.badge, { backgroundColor: colors.live }]}><Text style={[st.dotText, { color: colors.onLive }]}>{unread > 9 ? "9+" : unread}</Text></View>}
                  <Icon name={on ? "chevron-up" : "chevron-down"} size={18} color={m.textMuted} />
                </Pressable>
                {on && items.map((i) => row(i))}
              </View>
            );
          })}
        </ScrollView>
      </LiquidGlassBottomSheet>
    </>
  );
}

const st = StyleSheet.create({
  menuBtn: { flexDirection: "row", alignItems: "center", gap: 6, height: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, marginRight: spacing.xs },
  menuText: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  dot: { position: "absolute", top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  dotText: { fontFamily: font, fontWeight: "900", fontSize: 10 },
  cat: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  catHead: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 52, paddingHorizontal: spacing.lg },
  catText: { flex: 1, fontFamily: font, fontWeight: "800", fontSize: 15 },
  item: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48, paddingLeft: spacing.xl + spacing.md, paddingRight: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth },
  itemText: { flex: 1, fontFamily: font, fontWeight: "600", fontSize: 14 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  catSub: { fontFamily: font, fontSize: 11 },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 46, borderRadius: 23, paddingHorizontal: spacing.md, borderWidth: StyleSheet.hairlineWidth },
  searchInput: { flex: 1, height: 46, fontFamily: font, fontSize: 15 },
});
