import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IoniconsIconName } from "@react-native-vector-icons/ionicons";

import { useAuth } from "@/src/auth";
import { AppWallpaper } from "@/src/components/Appearance";
import { LoopzRow } from "@/src/components/LoopzRow";
import { AwayMessageSheet } from "@/src/components/Presence";
import { Header, Icon } from "@/src/components/ui";
import { useMaterial } from "@/src/glass/Surface";
import { tabBarSpace } from "@/src/navigation";
import { BRAND, font, spacing, useTheme } from "@/src/theme";

type Action = { id: string; label: string; sub: string; icon: IoniconsIconName; to?: string; hidden?: boolean; onPress?: () => void };

// Create (+): all content creation tools in one place. Everything here opens an existing working screen.
export default function Create() {
  const router = useRouter();
  const { user } = useAuth();
  const { colors } = useTheme();
  const m = useMaterial();
  const insets = useSafeAreaInsets();
  const [awayOpen, setAwayOpen] = useState(false);
  const minor = !!user?.is_minor;

  const groups: { id: string; title: string; items: Action[] }[] = [
    { id: "live", title: "Go live", items: [
      { id: "go-live", label: "Go LIVE", sub: "Solo, multistream, guest boxes or a battle", icon: "radio-outline", to: "/stream/new", hidden: minor },
    ] },
    { id: "loopz", title: "LOOPZ", items: [
      { id: "watch-loopz", label: "Watch LOOPZ", sub: "Full-screen vertical video feed — For You, Following and more", icon: "play-circle-outline", to: "/loopz" },
      { id: "new-loopz", label: "Create a LOOPZ", sub: "Quick Loop, Studio edits, licensed sounds and remixes", icon: "film-outline", to: "/loopz/create" },
      { id: "loopz-sounds", label: "LOOPZ sound library", sub: "Licensed music, original sounds and effects", icon: "musical-notes-outline", to: "/loopz/sounds" },
      { id: "loopz-academy", label: "LOOPZ Academy", sub: "Learn to record, edit, publish and earn", icon: "school-outline", to: "/loopz/academy" },
    ] },
    { id: "post", title: "Post & Glimpses", items: [
      { id: "new-post", label: "New post", sub: "Share a photo, video or text", icon: "create-outline", to: "/post/new" },
      { id: "new-glimpse", label: "Create a Glimpse", sub: "Post a moment for your friends", icon: "camera-outline", to: "/glimpse/new" },
      { id: "import", label: "Import posts", sub: "Bring over photos and videos", icon: "cloud-download-outline", to: "/import" },
    ] },
    { id: "presence", title: "Your status", items: [
      { id: "away", label: "Update Away Message", sub: "Tell friends what you're up to", icon: "time-outline", onPress: () => setAwayOpen(true) },
    ] },
    { id: "creator", title: "Sound", items: [
      { id: "sound-board", label: "Sound board", sub: "Sounds for your lives and gifts", icon: "musical-notes-outline", to: "/sounds", hidden: minor },
    ] },
  ];

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <AppWallpaper />
      <Header large title="Create" />
      <ScrollView contentContainerStyle={{ paddingTop: spacing.lg, gap: spacing.lg, paddingBottom: tabBarSpace(insets.bottom) + spacing.xl }} showsVerticalScrollIndicator={false}>
        <View style={{ paddingHorizontal: spacing.lg }}>
          <Pressable testID="create-studio" accessibilityRole="button" accessibilityLabel="Open Creative Studio" onPress={() => router.push("/studio" as any)} style={({ pressed }) => [{ borderRadius: 24, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.55)", opacity: pressed ? 0.82 : 1 }]}>
            <LinearGradient colors={[colors.surfaceSecondary, colors.surfaceTertiary, colors.surface]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 16, gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <View style={{ width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceTertiary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.65)" }}>
                  <Icon name="diamond-outline" size={26} color={colors.onSurface} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 12, color: colors.onSurface, letterSpacing: 1.2 }}>VlBΞ CREATIVE STUDIO</Text>
                  <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 20, color: colors.onSurface, marginTop: 2 }}>Camera · Edit · Vibe · Publish</Text>
                </View>
              </View>
              <Text style={{ fontFamily: font, fontWeight: "600", fontSize: 13, lineHeight: 19, color: colors.muted }}>Record a Post, Glimpse or Loopz in one edge-to-edge studio. Add filters, text, music, voiceovers and VlBΞ tools, then publish to Posts, Glimpses and LOOPZ with one upload and destination-specific output.</Text>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 12, color: colors.onSurface }}>One studio for Posts, Glimpses & Loopz</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: BRAND.gold, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 }}>
                  <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 12, color: colors.onGold }}>Open studio</Text>
                  <Icon name="arrow-forward" size={14} color={colors.onGold} />
                </View>
              </View>
            </LinearGradient>
          </Pressable>
        </View>
        <LoopzRow />
        <View style={{ paddingHorizontal: spacing.lg, gap: spacing.lg }}>
        {groups.map((g) => {
          const items = g.items.filter((i) => !i.hidden);
          if (!items.length) return null;
          return (
            <View key={g.id} style={{ gap: spacing.sm }}>
              <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 12, color: m.textMuted, textTransform: "uppercase", letterSpacing: 0.8 }}>{g.title}</Text>
              <View style={{ borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, borderColor: m.edge, backgroundColor: m.fillSolid, overflow: "hidden" }}>
                {items.map((it, idx) => (
                  <Pressable key={it.id} testID={`create-${it.id}`} accessibilityRole="button" accessibilityLabel={it.label}
                    onPress={() => { if (it.onPress) it.onPress(); else if (it.to) router.push(it.to as any); }}
                    style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", minHeight: 64, paddingHorizontal: 16, paddingVertical: 12, columnGap: 12, opacity: pressed ? 0.65 : 1 },
                      idx > 0 ? { borderTopWidth: 0.5, borderTopColor: m.edge } : null]}>
                    <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceSecondary, borderWidth: 0.5, borderColor: m.edge }}>
                      <Icon name={it.icon} size={22} color={m.accentInk} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ fontFamily: font, fontWeight: "800", fontSize: 16, color: m.text }}>{it.label}</Text>
                      <Text numberOfLines={1} style={{ fontFamily: font, fontSize: 12, color: m.textMuted, marginTop: 1 }}>{it.sub}</Text>
                    </View>
                    <Icon name="chevron-forward" size={19} color={m.textMuted} />
                  </Pressable>
                ))}
              </View>
            </View>
          );
        })}
        </View>
      </ScrollView>
      <AwayMessageSheet visible={awayOpen} onClose={() => setAwayOpen(false)} />
    </View>
  );
}

