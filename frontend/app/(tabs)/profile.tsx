import { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuth } from "@/src/auth";
import { useAlerts } from "@/src/components/AlertsBell";
import { AppWallpaper } from "@/src/components/Appearance";
import { MenuRow } from "@/src/components/HomeMenu";
import { handleTextStyle } from "@/src/components/NameText";
import { ProfileView } from "@/src/components/ProfileView";
import { Header, Icon, IconButton } from "@/src/components/ui";
import { LiquidGlassBottomSheet } from "@/src/glass";
import { useMaterial } from "@/src/glass/Surface";
import { tabBarSpace } from "@/src/navigation";
import { font, spacing, useTheme } from "@/src/theme";

type HubItem = { id: string; label: string; icon: IoniconsIconName; to: string; badge?: number; hidden?: boolean };
type HubCategory = { id: string; label: string; icon: IoniconsIconName; items: HubItem[] };

// Profile tab: the personal profile plus the account hub. Messages, notifications, followers,
// wallet, rewards, settings, safety and admin tools all live here now (they left the bottom bar).
export default function Profile() {
  const { user } = useAuth();
  const router = useRouter();
  const { colors } = useTheme();
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  const alerts = useAlerts();
  const unread = alerts.data?.unread ?? 0;
  const [hubOpen, setHubOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>("inbox");
  const [q, setQ] = useState("");
  if (!user) return null;
  const minor = !!user.is_minor;
  const admin = user.role === "admin";

  const cats: HubCategory[] = [
    { id: "inbox", label: "Messages & alerts", icon: "chatbubbles-outline", items: [
      { id: "messages", label: "Messages", icon: "paper-plane-outline", to: "/buddies" },
      { id: "alerts", label: "Alerts", icon: unread ? "notifications" : "notifications-outline", to: "/alerts", badge: unread },
      { id: "contacts", label: "Find friends", icon: "person-add-outline", to: "/contacts" },
      { id: "follow-requests", label: "Follow requests", icon: "people-outline", to: "/follow-requests" },
    ] },
    { id: "social", label: "Friends & followers", icon: "people-outline", items: [
      { id: "followers", label: "Followers", icon: "people-outline", to: `/user/follows?id=${user.user_id}&tab=followers` },
      { id: "following", label: "Following", icon: "person-outline", to: `/user/follows?id=${user.user_id}&tab=following` },
    ] },
    { id: "money", label: "Wallet & rewards", icon: "wallet-outline", items: [
      { id: "wallet", label: "Wallet, coins & cash out", icon: "wallet-outline", to: "/wallet", hidden: minor },
      { id: "rewards", label: "Rewards", icon: "gift-outline", to: "/rewards" },
    ] },
    { id: "creator", label: "Profile & creator tools", icon: "color-palette-outline", items: [
      { id: "edit-profile", label: "Edit profile", icon: "create-outline", to: "/edit-profile" },
      { id: "edit-page", label: "Customize my page", icon: "color-palette-outline", to: "/edit-page", },
      { id: "sounds", label: "Sound board", icon: "musical-notes-outline", to: "/sounds", hidden: minor },
      { id: "import", label: "Import posts", icon: "cloud-download-outline", to: "/import" },
    ] },
    { id: "account", label: "Settings & tutorials", icon: "settings-outline", items: [
      { id: "settings", label: "Settings & privacy", icon: "settings-outline", to: "/settings" },
      { id: "tutorial", label: "App tutorial", icon: "school-outline", to: "/tutorial" },
    ] },
    { id: "safety", label: "Safety & help", icon: "shield-checkmark-outline", items: [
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

  const closeHub = () => { setHubOpen(false); setQ(""); };
  const go = (to: string) => { closeHub(); router.push(to as any); };
  const term = q.trim().toLowerCase();
  const hits = term ? cats.flatMap((c) => c.items.filter((i) => !i.hidden && (i.label.toLowerCase().includes(term) || c.label.toLowerCase().includes(term))).map((i) => ({ ...i, cat: c.label }))) : [];
  const row = (i: HubItem & { cat?: string }) => (
    <MenuRow key={`${i.cat ?? ""}-${i.id}`} testID={`account-item-${i.id}`} icon={i.icon} label={i.label} sub={i.cat}
      badge={i.badge} iconColor={m.text} textColor={m.text} subColor={m.textMuted} borderTopColor={m.edge}
      trailing={<Icon name="chevron-forward" size={19} color={m.textMuted} />} onPress={() => go(i.to)} />
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <AppWallpaper />
      <Header large title={`@${user.username}`} titleStyle={handleTextStyle(user.style)}
        right={
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <IconButton testID="profile-hub-button" name="grid-outline" onPress={() => setHubOpen(true)} />
            <IconButton testID="settings-button" name="settings-outline" onPress={() => router.push("/settings" as any)} />
          </View>
        } />
      <ProfileView uid={user.user_id} bottomPad={tabBarSpace(insets.bottom)} />

      <LiquidGlassBottomSheet testID="profile-hub" visible={hubOpen} onClose={closeHub} title="Account">
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 48, borderRadius: 24, paddingHorizontal: 12, borderWidth: 0.5, borderColor: m.edge, backgroundColor: m.fillSolid }}>
          <View style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}><Icon name="search" size={20} color={m.textMuted} /></View>
          <TextInput testID="profile-hub-search" value={q} onChangeText={setQ} placeholder="Search account features" placeholderTextColor={m.textMuted}
            style={{ flex: 1, minWidth: 0, height: 46, fontFamily: font, fontSize: 15, color: m.text, paddingVertical: 0 }} autoCorrect={false} returnKeyType="search" />
        </View>
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.sm, paddingBottom: insets.bottom + spacing.md }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {term ? (
            hits.length
              ? <View style={{ borderRadius: 18, borderWidth: 0.5, borderColor: m.edge, backgroundColor: m.fillSolid, overflow: "hidden" }}>{hits.map(row)}</View>
              : <Text style={{ fontFamily: font, fontSize: 13, color: m.textMuted, textAlign: "center", padding: spacing.lg }}>No account features match “{q.trim()}”</Text>
          ) : cats.map((c) => {
            const items = c.items.filter((i) => !i.hidden);
            if (!items.length) return null;
            const on = expanded === c.id;
            const badge = c.id === "inbox" ? unread : 0;
            return (
              <View key={c.id} style={{ borderRadius: 18, borderWidth: 0.5, borderColor: m.edge, backgroundColor: m.fillSolid, overflow: "hidden" }}>
                <MenuRow testID={`account-cat-${c.id}`} icon={c.icon} label={c.label} badge={badge} iconColor={m.accentInk} textColor={m.text} subColor={m.textMuted} strong
                  accessibilityState={{ expanded: on }} trailing={<Icon name={on ? "chevron-up" : "chevron-down"} size={19} color={m.textMuted} />}
                  onPress={() => setExpanded(on ? null : c.id)} />
                {on && items.map(row)}
              </View>
            );
          })}
        </ScrollView>
      </LiquidGlassBottomSheet>
    </View>
  );
}
