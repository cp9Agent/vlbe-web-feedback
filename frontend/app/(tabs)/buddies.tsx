import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Modal, Pressable, RefreshControl, SectionList, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppWallpaper } from "@/src/components/Appearance";
import { api, Message, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { GamerMatch } from "@/src/components/GamerMatch";
import { MissedRecap } from "@/src/components/MissedRecap";
import { SafetyCheckIn } from "@/src/components/SafetyCheckIn";
import { WeeklyHighlights } from "@/src/components/WeeklyHighlights";
import { Suggestions } from "@/src/components/Suggestions";
import { Avatar, Button, Empty, Header, Icon, Loading, timeAgo, toast } from "@/src/components/ui";
import { StyledName } from "@/src/components/NameText";
import { tabBarSpace } from "@/src/navigation";
import { useGlassCard } from "@/src/glass/Surface";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Conv = { user: User; last_message: Message; request?: boolean; spam?: boolean };
type Row = { user: User; sub: string; time?: string; spam?: boolean };

export default function Buddies() {
  const s = useStyles();
  const gc = useGlassCard(20);
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, refresh } = useAuth();
  const bottomChrome = tabBarSpace(insets.bottom);
  const [q, setQ] = useState("");
  const [awayOpen, setAwayOpen] = useState(false);
  const [section, setSection] = useState<"people" | "gamers">("people");
  const [away, setAway] = useState(user?.away_message ?? "");
  const users = useQuery({ queryKey: ["users"], queryFn: () => api<User[]>("/users"), refetchInterval: 30000 });
  const convs = useQuery({ queryKey: ["convs"], queryFn: () => api<Conv[]>("/conversations"), refetchInterval: 5000 });

  const match = (u: User) => !q || `${u.name} ${u.username}`.toLowerCase().includes(q.toLowerCase());
  const all = (users.data ?? []).filter(match);
  const toRow = (u: User): Row => ({ user: u, sub: u.away_message || (u.online ? "Online" : u.last_seen ? `Last seen ${timeAgo(u.last_seen)} ago` : "Offline") });
  const convRow = (c: Conv) => ({ user: c.user, spam: c.spam, sub: (c.last_message.sender_id === user?.user_id ? "You: " : "") + c.last_message.text, time: timeAgo(c.last_message.created_at) });
  const sections = [
    { title: "Message requests", data: (convs.data ?? []).filter((c) => c.request && match(c.user)).map(convRow) },
    { title: "Recent chats", data: (convs.data ?? []).filter((c) => !c.request && match(c.user)).map(convRow) },
    { title: "Online now", data: all.filter((u) => u.is_following && u.online).map(toRow) },
    { title: "Offline", data: all.filter((u) => u.is_following && !u.online).map(toRow) },
    { title: "Discover people", data: all.filter((u) => !u.is_following && !(convs.data ?? []).some((c) => c.request && c.user.user_id === u.user_id)).map(toRow) },
  ].filter((sec) => sec.data.length);

  const saveAway = async () => {
    try {
      await api("/me", { method: "PATCH", body: { away_message: away.trim() } });
      await refresh();
      setAwayOpen(false);
      toast(away.trim() ? "Away message set" : "Away message cleared");
    } catch (e: any) {
      toast(e.message);
    }
  };

  return (
    <View style={s.root}>
      <AppWallpaper />
      <Header large title="Interactions" right={<Button testID="find-contacts-button" title="Contacts" icon="people" variant="secondary" onPress={() => router.push("/contacts" as any)} style={{ height: 44, paddingHorizontal: spacing.md, marginRight: spacing.sm }} />} />
      <View style={s.seg}>
        {(["people", "gamers"] as const).map((k) => (
          <Pressable key={k} testID={`interactions-tab-${k}`} onPress={() => setSection(k)} style={[s.segBtn, section === k && s.segOn]}>
            <Icon name={k === "people" ? "chatbubbles" : "game-controller"} size={16} color={section === k ? colors.onAccent : colors.onSurface} />
            <Text numberOfLines={1} adjustsFontSizeToFit style={[s.segText, { flexShrink: 1 }, section === k && { color: colors.onAccent }]}>{k === "people" ? "People & chats" : "Gamer Match"}</Text>
          </Pressable>
        ))}
      </View>
      {section === "gamers" ? <View style={{ flex: 1, paddingBottom: bottomChrome }}><GamerMatch /></View> : <>
      <SafetyCheckIn />
      <View style={s.top}>
        <Pressable testID="away-message-button" style={s.awayChip} onPress={() => { setAway(user?.away_message ?? ""); setAwayOpen(true); }}>
          <View style={s.onDot} />
          <Text numberOfLines={1} style={s.awayText}>{user?.away_message ? `“${user.away_message}”` : "Set an away message…"}</Text>
          <Icon name="create-outline" size={16} color={colors.onBrandTertiary} />
        </Pressable>
        <View style={s.search}>
          <Icon name="search" size={18} color={colors.muted} />
          <TextInput testID="buddies-search-input" style={s.searchInput} placeholder="Search people" placeholderTextColor={colors.muted} value={q} onChangeText={setQ} />
        </View>
        <Pressable testID="ai-buddy-row" style={s.aiRow} onPress={() => router.push("/ai-buddy" as any)}>
          <View style={s.aiIcon}><Icon name="sparkles" size={22} color={colors.onAccent} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.aiName}>VlBΞ Buddy</Text>
            <Text numberOfLines={1} style={s.aiSub}>AI pal · Claude, ChatGPT, Gemini or Perplexity</Text>
          </View>
          <Icon name="chevron-forward" size={18} color={colors.onAccent} />
        </Pressable>
      </View>
      {users.isLoading ? <Loading /> : (
        <SectionList
          testID="buddy-list"
          sections={sections}
          keyExtractor={(r, i) => r.user.user_id + i}
          stickySectionHeadersEnabled={false}
          ListHeaderComponent={<View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md }}><WeeklyHighlights /><MissedRecap /><Suggestions /></View>}
          contentContainerStyle={{ paddingBottom: bottomChrome + spacing.lg }}
          refreshControl={<RefreshControl refreshing={users.isRefetching} onRefresh={() => { users.refetch(); convs.refetch(); }} />}
          ListEmptyComponent={<Empty icon="people-outline" title={users.isError ? "Failed to load buddies" : "No buddies found"} />}
          renderSectionHeader={({ section }) => <Text style={s.section}>{section.title} ({section.data.length})</Text>}
          renderItem={({ item }) => (
            <Pressable testID={`buddy-row-${item.user.user_id}`} style={({ pressed }) => [s.row, gc, s.rowGap, pressed && { opacity: 0.8 }]} onPress={() => router.push(`/chat/${item.user.user_id}` as any)}>
              <Avatar uri={item.user.avatar} name={item.user.name} size={48} online={item.user.online} status={item.user.status} />
              <View style={{ flex: 1 }}>
                <StyledName st={item.user.style} style={s.name}>{item.user.name}</StyledName>
                {item.spam && <Text testID={`buddy-spam-${item.user.user_id}`} style={s.spam}>⚠ Looks like spam or a scam — be careful</Text>}
                <Text numberOfLines={1} style={s.sub}>{item.sub}</Text>
              </View>
              {item.time && <Text style={s.time}>{item.time}</Text>}
            </Pressable>
          )}
        />
      )}
      </>}

      <Modal visible={awayOpen} transparent animationType="slide" onRequestClose={() => setAwayOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setAwayOpen(false)} />
        <KeyboardAvoidingView behavior="padding" style={s.sheetWrap}>
          <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <View style={s.grabber} />
            <Text style={s.sheetTitle}>Away message</Text>
            <Text style={s.sheetSub}>Let your buddies know what you&apos;re up to.</Text>
            <TextInput testID="away-message-input" style={s.input} value={away} onChangeText={setAway} maxLength={80} placeholder="e.g. brb, grabbing coffee" placeholderTextColor={colors.muted} autoFocus />
            <Button testID="away-message-save" title="Save" onPress={saveAway} />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  top: { padding: spacing.lg, gap: spacing.md },
  seg: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.sm },
  segBtn: { flex: 1, flexDirection: "row", gap: 6, height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  segOn: { backgroundColor: c.accent1 },
  segText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  awayChip: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: c.brandTertiary, borderRadius: radius.pill, paddingHorizontal: spacing.lg, height: 40 },
  onDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.success },
  awayText: { flex: 1, fontFamily: font, fontSize: 13, color: c.onBrandTertiary, fontStyle: "italic" },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: c.surfaceTertiary, borderRadius: radius.md, paddingHorizontal: spacing.md, height: 44 },
  searchInput: { flex: 1, fontFamily: font, fontSize: 15, color: c.onSurface, height: 44 },
  section: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.muted, textTransform: "uppercase", letterSpacing: 0.8, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, paddingBottom: spacing.sm },
  rowGap: { marginHorizontal: spacing.lg, marginBottom: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, minHeight: 64 },
  name: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 13, color: c.onSurface, opacity: 0.75, marginTop: 2 },
  time: { fontFamily: font, fontSize: 12, color: c.muted },
  spam: { fontFamily: font, fontWeight: "800", fontSize: 11, color: c.live, marginTop: 2 },
  aiRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 60, paddingHorizontal: spacing.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.accent5, borderRadius: radius.md },
  aiIcon: { width: 40, height: 40, borderRadius: 20, borderWidth: 2, borderColor: c.onAccent, alignItems: "center", justifyContent: "center", backgroundColor: c.accent4 },
  aiName: { fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onAccent },
  aiSub: { fontFamily: font, fontSize: 12, color: c.onAccent },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheetWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: c.borderStrong },
  sheetTitle: { fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
  sheetSub: { fontFamily: font, fontSize: 14, color: c.muted },
  input: { height: 50, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface },
}));
