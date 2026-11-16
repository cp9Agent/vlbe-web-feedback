import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";

import { useAuth } from "@/src/auth";
import { useEffect, useState } from "react";
import { Platform, ScrollView, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { api, imgSrc, Stream, User } from "@/src/api";
import { LivePreview, useHoverPeek } from "@/src/components/LivePreview";
import { Pop } from "@/src/components/Pop";
import { Avatar, Icon } from "@/src/components/ui";
import { font, makeStyles, mono, spacing, useTheme } from "@/src/theme";

const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : `${n}`);
const RANK = [(c: any) => c.accent1, (c: any) => c.accent4, (c: any) => c.accent2, (c: any) => c.accent3, (c: any) => c.accent5];

function LiveDot() {
  const s = useStyles();
  const t = useSharedValue(0);
  useEffect(() => { t.value = withRepeat(withTiming(1, { duration: 900 }), -1, true); }, [t]);
  const st = useAnimatedStyle(() => ({ opacity: 0.4 + t.value * 0.6, transform: [{ scale: 0.8 + t.value * 0.4 }] }));
  return <Animated.View style={[s.liveDot, st]} />;
}

// Big chunky shortcuts: stream, share, chat.
export function QuickActions() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const items = [
    ...(user?.is_minor ? [] : [{ id: "go-live", label: "Go Live", icon: "radio", bg: colors.accent3, to: "/stream/new" }] as const),
    { id: "post", label: "Post", icon: "add-circle", bg: colors.accent1, to: "/post/new" },
    { id: "chats", label: "Chats", icon: "chatbubbles", bg: colors.accent5, to: "/buddies" },
  ] as const;
  return (
    <View style={s.quick}>
      {items.map((it) => (
        <View key={it.id} style={{ flex: 1 }}>
          <Pop testID={`quick-${it.id}`} onPress={() => router.push(it.to as any)} radius={20} style={[s.quickBtn, { backgroundColor: it.bg }]}>
            <Icon name={it.icon} size={26} color={colors.onAccent} />
            <Text style={s.quickText}>{it.label}</Text>
          </Pop>
        </View>
      ))}
    </View>
  );
}

// Top 10 live right now, ranked by viewers.
export function TopLiveBanner() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const q = useQuery({ queryKey: ["streams"], queryFn: () => api<Stream[]>("/streams"), refetchInterval: 15000 });
  const top = [...(q.data ?? [])].sort((a, b) => b.viewers - a.viewers).slice(0, 10);
  const [peek, setPeek] = useState<Stream | null>(null);
  const hover = useHoverPeek<Stream>(setPeek);
  return (
    <View testID="top-live-banner" style={s.wrap}>
      <LivePreview stream={peek} onClose={() => setPeek(null)} />
      <View style={s.titleRow}>
        <LiveDot />
        <Text style={s.title}>Top 10 Live</Text>
        <View style={{ flex: 1 }} />
        <Text testID="top-live-see-all" onPress={() => router.push("/live" as any)} style={s.all}>See all →</Text>
      </View>
      {top.length === 0 ? <Text style={s.empty}>No one is live right now. Be the first!</Text> : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={158} decelerationRate="fast" contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.sm, paddingVertical: 4 }}>
          {top.map((st, i) => (
            <Pop key={st.stream_id} testID={`top-live-${i + 1}`} onPress={() => { hover.cancel(); router.push(`/stream/${st.stream_id}` as any); }} radius={22}
              onLongPress={() => setPeek(st)} onHoverIn={Platform.OS === "web" ? () => hover.onHoverIn(st) : undefined} onHoverOut={hover.onHoverOut}
              style={[s.ticket, { backgroundColor: RANK[i % RANK.length](colors) }]}>
              {st.cover ? <Image source={imgSrc(st.cover)} style={s.cover} contentFit="cover" /> : <View style={s.cover} />}
              <View style={s.rankBadge}><Text style={s.rankText}>#{i + 1}</Text></View>
              <View style={s.livePill}><Text style={s.livePillText}>LIVE</Text></View>
              <View style={s.ticketBody}>
                <Avatar uri={st.host.avatar} name={st.host.name} size={28} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={s.name}>@{st.host.username}</Text>
                  <Text style={s.viewers}>👀 {fmt(st.viewers)}</Text>
                </View>
              </View>
            </Pop>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

// Who's online, as friendly chips — tap to chat.
export function OnlineStrip({ users }: { users: User[] }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const online = users.filter((u) => u.online);
  return (
    <View testID="online-strip" style={{ gap: spacing.sm, marginBottom: spacing.md }}>
      <Text style={[s.title, { paddingHorizontal: spacing.lg }]}>Online now · {online.length}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
        {online.length === 0 && <Text style={s.empty}>Nobody's around yet</Text>}
        {online.map((u, i) => (
          <Pop key={u.user_id} testID={`online-${u.user_id}`} onPress={() => router.push(`/chat/${u.user_id}` as any)} radius={30} depth={3}
            style={[s.chip, { backgroundColor: [colors.accent1, colors.accent3, colors.accent5, colors.accent4][i % 4] }]}>
            <Avatar uri={u.avatar} name={u.name} size={30} online />
            <Text numberOfLines={1} style={s.chipName}>{u.username}</Text>
          </Pop>
        ))}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  quick: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md },
  quickBtn: { height: 76, alignItems: "center", justifyContent: "center", gap: 4 },
  quickText: { fontFamily: font, fontWeight: "900", fontSize: 14, color: c.onAccent },
  wrap: { paddingBottom: spacing.md, gap: spacing.sm },
  titleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg },
  liveDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: c.live, borderWidth: 2, borderColor: c.onSurface },
  title: { fontFamily: font, fontWeight: "900", fontSize: 20, color: c.onSurface },
  all: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface, paddingVertical: 10 },
  empty: { fontFamily: font, fontSize: 13, color: c.muted, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  ticket: { width: 150, height: 196 },
  cover: { height: 118, backgroundColor: c.surfaceTertiary, borderBottomWidth: 3, borderBottomColor: c.onSurface },
  rankBadge: { position: "absolute", top: 8, left: 8, backgroundColor: c.surface, borderWidth: 2, borderColor: c.onSurface, borderRadius: 12, paddingHorizontal: 8, paddingVertical: 2 },
  rankText: { fontFamily: mono, fontWeight: "900", fontSize: 14, color: c.onSurface },
  livePill: { position: "absolute", top: 8, right: 8, backgroundColor: c.live, borderWidth: 2, borderColor: c.onSurface, borderRadius: 10, paddingHorizontal: 6, paddingVertical: 1 },
  livePillText: { fontFamily: font, fontWeight: "900", fontSize: 10, color: c.onLive },
  ticketBody: { flex: 1, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: spacing.sm },
  name: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onAccent },
  viewers: { fontFamily: font, fontSize: 12, fontWeight: "800", color: c.onAccent },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 4, paddingRight: 12, height: 42 },
  chipName: { fontFamily: font, fontSize: 13, fontWeight: "800", color: c.onAccent, maxWidth: 110 },
}));
