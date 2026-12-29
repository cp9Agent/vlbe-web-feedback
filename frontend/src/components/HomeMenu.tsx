import { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { useAlerts } from "@/src/components/AlertsBell";
import { Icon } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { endStreamOfflineSafe, getLive, setLive, useLive } from "@/src/liveSession";
import { font, spacing, useTheme } from "@/src/theme";

type Item = { id: string; label: string; icon: IoniconsIconName; to: string; badge?: number; hidden?: boolean; keywords?: string };
type Category = { id: string; label: string; icon: IoniconsIconName; items: Item[] };

// One reusable menu row: every icon sits in a 24dp box, every label starts at the same x,
// every arrow hugs the right edge, and rows are at least 52dp tall (spec: home menu alignment).
export function MenuRow({ icon, label, sub, badge, iconColor, textColor, subColor, borderTopColor, trailing, onPress, testID, accessibilityState, strong }: {
  icon: IoniconsIconName; label: string; sub?: string; badge?: number; iconColor: string; textColor: string; subColor: string;
  borderTopColor?: string; trailing?: React.ReactNode; onPress: () => void; testID?: string; accessibilityState?: { expanded?: boolean; selected?: boolean }; strong?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={accessibilityState} onPress={onPress}
      style={({ pressed }) => [st.row, borderTopColor ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor } : null, pressed && { opacity: 0.65 }]}>
      <View style={st.iconBox}><Icon name={icon} size={22} color={iconColor} /></View>
      <View style={st.textBox}>
        <Text numberOfLines={2} style={[st.label, { color: textColor }, strong && { fontWeight: "800" }]}>{label}</Text>
        {!!sub && <Text numberOfLines={1} style={[st.sub, { color: subColor }]}>{sub}</Text>}
      </View>
      <View style={st.trail}>
        {!!badge && badge > 0 && (
          <View style={[st.badge, { backgroundColor: colors.live }]}><Text style={[st.dotText, { color: colors.onLive }]}>{badge > 9 ? "9+" : badge}</Text></View>
        )}
        {trailing}
      </View>
    </Pressable>
  );
}

// One top-right menu on Home holding every user feature, grouped into categories, with Sign Out at the bottom.
export function HomeMenu() {
  const router = useRouter();
  const qc = useQueryClient();
  const { colors } = useTheme();
  const m = useMaterial();
  const { user, logout } = useAuth();
  const live = useLive();
  const alerts = useAlerts();
  const unread = alerts.data?.unread ?? 0;
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>("create");
  const [q, setQ] = useState("");
  const [confirmOut, setConfirmOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const minor = !!user?.is_minor;
  const admin = user?.role === "admin";

  const cats: Category[] = [
    { id: "create", label: "Create", icon: "add-circle-outline", items: [
      { id: "new-loopz", label: "Create a LOOPZ", icon: "film-outline", to: "/loopz/create", keywords: "loopz studio quick loop remix continue video" },
      { id: "new-post", label: "New post", icon: "create-outline", to: "/post/new" },
      { id: "go-live", label: "Go live", icon: "radio-outline", to: "/stream/new", hidden: minor },
      { id: "sounds", label: "Sound board", icon: "musical-notes-outline", to: "/sounds", hidden: minor },
      { id: "import", label: "Import posts", icon: "cloud-download-outline", to: "/import" },
    ] },
    { id: "social", label: "Messages & friends", icon: "chatbubbles-outline", items: [
      { id: "messages", label: "Messages", icon: "paper-plane-outline", to: "/buddies" },
      { id: "contacts", label: "Find friends", icon: "person-add-outline", to: "/contacts" },
      { id: "games", label: "Gamer Match", icon: "game-controller-outline", to: "/gamer-match" },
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
      { id: "loopz-academy", label: "LOOPZ Academy", icon: "play-circle-outline", to: "/loopz/academy", keywords: "loopz tutorial learn studio" },
      { id: "loopz-analytics", label: "LOOPZ analytics", icon: "stats-chart-outline", to: "/loopz/analytics" },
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

  const closeSheet = () => { setOpen(false); setQ(""); setConfirmOut(false); };
  const go = (to: string) => { closeSheet(); router.push(to as any); };
  const term = q.trim().toLowerCase();
  const hits = term ? cats.flatMap((c) => c.items.filter((i) => !i.hidden && (i.label.toLowerCase().includes(term) || (i.keywords ?? "").includes(term) || c.label.toLowerCase().includes(term))).map((i) => ({ ...i, cat: c.label }))) : [];

  const chevron = (name: IoniconsIconName) => <Icon name={name} size={19} color={m.textMuted} />;

  const itemRow = (i: Item & { cat?: string }) => (
    <MenuRow key={`${i.cat ?? ""}-${i.id}`} testID={`menu-item-${i.id}`} icon={i.icon} label={i.label} sub={i.cat}
      badge={i.badge} iconColor={m.text} textColor={m.text} subColor={m.textMuted} borderTopColor={m.edge}
      trailing={chevron("chevron-forward")} onPress={() => go(i.to)} />
  );

  const liveWarning = live.hosting
    ? "You're live right now. Signing out will end your livestream and disconnect viewers."
    : live.watching
      ? "You're in a live session. Signing out will disconnect you."
      : null;

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const { hosting, watching } = getLive();
      if (hosting) await endStreamOfflineSafe(hosting, 1500);
      if (watching) await Promise.race([api(`/streams/${watching.id}/leave`, { method: "POST" }).catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
      setLive({ hosting: null, watching: null, onScreen: null });
    } catch {}
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    qc.clear(); // nothing from this account stays cached for the next sign-in
    await logout();
    setSigningOut(false);
    closeSheet();
  };

  return (
    <>
      <Pressable testID="home-menu-button" accessibilityRole="button" accessibilityLabel="Menu" onPress={() => setOpen(true)} hitSlop={6}
        style={({ pressed }) => [st.menuBtn, { borderColor: m.edge, backgroundColor: m.fillSolid, opacity: pressed ? 0.7 : 1 }]}>
        <Icon name="menu" size={22} />
        <Text style={[st.menuText, { color: colors.onSurface }]}>Menu</Text>
        {unread > 0 && <View pointerEvents="none" style={[st.dot, { backgroundColor: colors.live }]}><Text style={[st.dotText, { color: colors.onLive }]}>{unread > 9 ? "9+" : unread}</Text></View>}
      </Pressable>
      <LiquidGlassBottomSheet testID="home-menu" visible={open} onClose={closeSheet} title="Menu">
        <View style={[st.search, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
          <View style={st.iconBox}><Icon name="search" size={20} color={m.textMuted} /></View>
          <TextInput testID="menu-search-input" value={q} onChangeText={setQ} placeholder="Search features" placeholderTextColor={m.textMuted}
            style={[st.searchInput, { color: m.text }]} autoCorrect={false} returnKeyType="search" />
          {!!q && <Pressable testID="menu-search-clear" accessibilityLabel="Clear search" hitSlop={10} onPress={() => setQ("")}><Icon name="close-circle" size={20} color={m.textMuted} /></Pressable>}
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {term ? (
            hits.length ? <View testID="menu-search-results" style={[st.cat, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>{hits.map(itemRow)}</View>
              : <Text testID="menu-search-empty" style={[st.empty, { color: m.textMuted }]}>No features match “{q.trim()}”</Text>
          ) : cats.map((c) => {
            const items = c.items.filter((i) => !i.hidden);
            if (!items.length) return null;
            const on = expanded === c.id;
            const badge = c.items.some((i) => !!i.badge) ? unread : 0;
            return (
              <View key={c.id} style={[st.cat, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
                <MenuRow testID={`menu-cat-${c.id}`} icon={c.icon} label={c.label} badge={badge} iconColor={m.accentInk}
                  textColor={m.text} subColor={m.textMuted} strong accessibilityState={{ expanded: on }}
                  trailing={chevron(on ? "chevron-up" : "chevron-down")} onPress={() => setExpanded(on ? null : c.id)} />
                {on && items.map(itemRow)}
              </View>
            );
          })}
        </ScrollView>
        {confirmOut ? (
          <View testID="menu-signout-confirm-panel" style={[st.confirm, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
            <Text style={[st.confirmTitle, { color: m.text }]}>Sign out of VlBΞ?</Text>
            <Text style={[st.confirmText, { color: m.textMuted }]}>
              {liveWarning ? `${liveWarning} ` : ""}You'll need to sign in again to get back to your account. Your profile, posts and purchases are saved.
            </Text>
            <View style={st.confirmRow}>
              <Pressable testID="menu-signout-cancel" accessibilityRole="button" disabled={signingOut} onPress={() => setConfirmOut(false)}
                style={({ pressed }) => [st.confirmBtn, { borderColor: m.edge, opacity: pressed ? 0.7 : 1 }]}>
                <Text style={[st.confirmBtnText, { color: m.text }]}>Cancel</Text>
              </Pressable>
              <Pressable testID="menu-signout-confirm" accessibilityRole="button" disabled={signingOut} onPress={signOut}
                style={({ pressed }) => [st.confirmBtn, { backgroundColor: colors.live, borderColor: colors.live, opacity: pressed || signingOut ? 0.7 : 1 }]}>
                <Text style={[st.confirmBtnText, { color: colors.onLive }]}>{signingOut ? "Signing out…" : "Sign Out"}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={[st.cat, { borderColor: m.edge, backgroundColor: m.fillSolid }]}>
            <MenuRow testID="menu-sign-out" icon="log-out-outline" label="Sign Out" iconColor={colors.live} textColor={colors.live} subColor={m.textMuted}
              strong onPress={() => { Haptics.selectionAsync().catch(() => {}); setConfirmOut(true); }} />
          </View>
        )}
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
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 52, paddingHorizontal: 16, paddingVertical: 12, columnGap: 12 },
  iconBox: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  textBox: { flex: 1, minWidth: 0, justifyContent: "center" },
  label: { fontFamily: font, fontWeight: "600", fontSize: 15, lineHeight: 20 },
  sub: { fontFamily: font, fontSize: 11, lineHeight: 15, marginTop: 1 },
  trail: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 },
  badge: { minWidth: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  search: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, borderRadius: 24, paddingHorizontal: 12, borderWidth: StyleSheet.hairlineWidth },
  searchInput: { flex: 1, minWidth: 0, height: 46, fontFamily: font, fontSize: 15, paddingVertical: 0 },
  empty: { fontFamily: font, fontSize: 13, textAlign: "center", padding: spacing.lg },
  confirm: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 16, gap: 8 },
  confirmTitle: { fontFamily: font, fontWeight: "800", fontSize: 16 },
  confirmText: { fontFamily: font, fontSize: 13, lineHeight: 19 },
  confirmRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10, marginTop: 4 },
  confirmBtn: { minHeight: 44, paddingHorizontal: 18, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  confirmBtnText: { fontFamily: font, fontWeight: "800", fontSize: 14 },
});
