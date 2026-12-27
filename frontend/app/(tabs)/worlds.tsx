import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IoniconsIconName } from "@react-native-vector-icons/ionicons";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { AppWallpaper } from "@/src/components/Appearance";
import { TopLiveBanner } from "@/src/components/HomeBits";
import { Header, Icon } from "@/src/components/ui";
import { useMaterial } from "@/src/glass/Surface";
import { tabBarSpace } from "@/src/navigation";
import { font, spacing, useTheme } from "@/src/theme";

type Room = { id: string; label: string; sub: string; icon: IoniconsIconName; to: string; hidden?: boolean };

// Worlds: livestreaming, multistreaming, guest boxes, battles and all social/community/entertainment rooms.
export default function Worlds() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useTheme();
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  const minor = !!user?.is_minor;
  const topics = useQuery({ queryKey: ["topics"], queryFn: () => api<{ id: string; label: string }[]>("/topics"), staleTime: Infinity });

  const allRooms: Room[] = [
    { id: "messages", label: "Messages", sub: "Chats with friends and requests", icon: "paper-plane-outline", to: "/buddies" },
    { id: "contacts", label: "Find friends", sub: "Invite and follow people", icon: "person-add-outline", to: "/contacts" },
    { id: "games", label: "Gamer Match", sub: "Match with players and tribes", icon: "game-controller-outline", to: "/gamer-match" },
    { id: "ai-buddy", label: "AI Buddy", sub: "Chat with an AI pal", icon: "sparkles-outline", to: "/ai-buddy" },
  ];
  const rooms = allRooms.filter((r) => !r.hidden);

  const card = (r: Room) => (
    <Pressable key={r.id} testID={`world-${r.id}`} accessibilityRole="button" accessibilityLabel={r.label} onPress={() => router.push(r.to as any)}
      style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, columnGap: 12, opacity: pressed ? 0.65 : 1 }]}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceSecondary, borderWidth: 0.5, borderColor: m.edge }}>
        <Icon name={r.icon} size={22} color={m.accentInk} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: font, fontWeight: "800", fontSize: 15, color: m.text }}>{r.label}</Text>
        <Text numberOfLines={1} style={{ fontFamily: font, fontSize: 12, color: m.textMuted, marginTop: 1 }}>{r.sub}</Text>
      </View>
      <Icon name="chevron-forward" size={19} color={m.textMuted} />
    </Pressable>
  );

  const sectionTitle = (t: string) => (
    <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 12, color: m.textMuted, textTransform: "uppercase", letterSpacing: 0.8, paddingHorizontal: spacing.lg }}>{t}</Text>
  );

  return (
    <View testID="worlds-screen" style={{ flex: 1, backgroundColor: colors.surface }}>
      <AppWallpaper />
      <Header large title="Worlds" />
      <ScrollView contentContainerStyle={{ paddingBottom: tabBarSpace(insets.bottom) + spacing.xl, gap: spacing.md }} showsVerticalScrollIndicator={false}>
        {sectionTitle("Live now")}
        <TopLiveBanner />
        <Text style={{ fontFamily: font, fontSize: 12, color: m.textMuted, paddingHorizontal: spacing.lg, marginTop: -spacing.xs }}>
          Open any live to join guest boxes, battles and multistream moments.
        </Text>

        {!minor && (
          <View style={{ gap: spacing.sm }}>
            {sectionTitle("Go live & multistream")}
            <View style={{ marginHorizontal: spacing.lg, borderRadius: 20, borderWidth: 0.5, borderColor: m.edge, backgroundColor: m.fillSolid, overflow: "hidden" }}>
              <Pressable testID="worlds-go-live" accessibilityRole="button" accessibilityLabel="Go LIVE or multistream" onPress={() => router.push("/stream/new" as any)}
                style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, columnGap: 12, opacity: pressed ? 0.65 : 1 }]}>
                <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.live, borderWidth: 0.5, borderColor: colors.live }}>
                  <Icon name="radio-outline" size={22} color={colors.onLive} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ fontFamily: font, fontWeight: "800", fontSize: 15, color: m.text }}>Go LIVE</Text>
                  <Text numberOfLines={1} style={{ fontFamily: font, fontSize: 12, color: m.textMuted, marginTop: 1 }}>Solo, multistream, guest boxes or a battle</Text>
                </View>
                <Icon name="chevron-forward" size={19} color={m.textMuted} />
              </Pressable>
              <Pressable testID="worlds-all-live" accessibilityRole="button" accessibilityLabel="All live streams" onPress={() => router.push("/live" as any)}
                style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, columnGap: 12, opacity: pressed ? 0.65 : 1, borderTopWidth: 0.5, borderTopColor: m.edge }]}>
                <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceSecondary, borderWidth: 0.5, borderColor: m.edge }}>
                  <Icon name="videocam-outline" size={22} color={m.accentInk} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ fontFamily: font, fontWeight: "800", fontSize: 15, color: m.text }}>All live streams</Text>
                  <Text numberOfLines={1} style={{ fontFamily: font, fontSize: 12, color: m.textMuted, marginTop: 1 }}>Discover every streamer who is live now</Text>
                </View>
                <Icon name="chevron-forward" size={19} color={m.textMuted} />
              </Pressable>
            </View>
          </View>
        )}

        <View style={{ gap: spacing.sm }}>
          {sectionTitle("Social rooms")}
          <View style={{ marginHorizontal: spacing.lg, borderRadius: 20, borderWidth: 0.5, borderColor: m.edge, backgroundColor: m.fillSolid, overflow: "hidden" }}>
            {rooms.map((r, i) => (
              <View key={r.id} style={i > 0 ? { borderTopWidth: 0.5, borderTopColor: m.edge } : null}>{card(r)}</View>
            ))}
          </View>
        </View>

        {!!(topics.data ?? []).length && (
          <View style={{ gap: spacing.sm }}>
            {sectionTitle("Communities")}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.sm }} testID="worlds-communities">
              {(topics.data ?? []).map((t) => (
                <Pressable key={t.id} testID={`world-tribe-${t.id}`} accessibilityRole="button" accessibilityLabel={`${t.label} community`} onPress={() => router.push(`/tribe/${t.id}` as any)}
                  style={({ pressed }) => [{ minHeight: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: m.edge, backgroundColor: m.fillSolid, opacity: pressed ? 0.65 : 1 }]}>
                  <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 13, color: m.text }}>#{t.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
