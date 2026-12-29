import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc } from "@/src/api";
import { LoopzBottomNav } from "@/src/components/LoopzBottomNav";
import { Icon } from "@/src/components/ui";
import { floatingTabBarSpace } from "@/src/navigation";
import { contrastInk, font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";

type Totals = {
  views: number; unique_viewers: number; avg_watch_ms: number; completion_rate: number; replays: number; likes: number; reactions: number;
  comments: number; shares: number; saves: number; followers_gained: number; profile_visits: number; gift_earnings: number;
};
type VideoRow = {
  post_id: string; thumbnail?: string | null; image?: string | null; caption?: string; created_at?: string; views: number; unique_viewers: number; avg_watch_ms: number;
  completion_rate: number; replays: number; likes: number; reactions?: number; comments: number; shares: number; saves: number; gift_earnings: number;
};
type Analytics = {
  totals: Totals; retention: { bucket: string; rate: number }[]; traffic_sources: { source: string; views: number }[];
  videos: VideoRow[]; transactions: { id: string; coins: number; created_at: string; from?: string; gift_id?: string; post_id?: string }[];
  platform_fee_pct?: number;
};

const EMPTY: Totals = { views: 0, unique_viewers: 0, avg_watch_ms: 0, completion_rate: 0, replays: 0, likes: 0, reactions: 0, comments: 0, shares: 0, saves: 0, followers_gained: 0, profile_visits: 0, gift_earnings: 0 };
const NO_VIDEOS: VideoRow[] = [];
const pct = (x?: number) => `${Math.round((x ?? 0) * (x && x <= 1 ? 100 : 1))}%`;

export default function LoopzAnalytics() {
  const s = useStyles();
  const { colors, scheme } = useTheme();
  const BRAND = { gold: colors.accent4, goldInk: readableAccent(colors.accent4, scheme), pearl: colors.onSurface, obsidian: contrastInk(colors.accent4) };
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [compare, setCompare] = useState<string[]>([]);
  const q = useQuery({ queryKey: ["loopz-analytics"], queryFn: () => api<Analytics>("/loopz/analytics") });
  const data = q.data;
  const totals = data?.totals ?? EMPTY;
  const fee = data?.platform_fee_pct ?? 10;
  const net = Math.round(totals.gift_earnings * (1 - fee / 100));
  const videos = data?.videos ?? NO_VIDEOS;
  const picked = useMemo(() => compare.map((id) => videos.find((v) => v.post_id === id)).filter(Boolean) as VideoRow[], [compare, videos]);

  const toggleCompare = (id: string) => {
    setCompare((cur) => cur.includes(id) ? cur.filter((x) => x !== id) : cur.length >= 2 ? [cur[1], id] : [...cur, id]);
  };

  const cards: { label: string; value: string; icon: string }[] = [
    { label: "Total views", value: totals.views.toLocaleString(), icon: "eye-outline" },
    { label: "Unique viewers", value: totals.unique_viewers.toLocaleString(), icon: "people-outline" },
    { label: "Avg watch time", value: `${(totals.avg_watch_ms / 1000).toFixed(1)}s`, icon: "time-outline" },
    { label: "Completion rate", value: pct(totals.completion_rate), icon: "checkmark-done-outline" },
    { label: "Replays", value: totals.replays.toLocaleString(), icon: "repeat-outline" },
    { label: "Likes", value: totals.likes.toLocaleString(), icon: "heart-outline" },
    { label: "Reactions", value: (totals.reactions ?? 0).toLocaleString(), icon: "happy-outline" },
    { label: "Comments", value: totals.comments.toLocaleString(), icon: "chatbubble-outline" },
    { label: "Shares", value: totals.shares.toLocaleString(), icon: "share-outline" },
    { label: "Saves", value: totals.saves.toLocaleString(), icon: "bookmark-outline" },
    { label: "Followers gained", value: totals.followers_gained.toLocaleString(), icon: "person-add-outline" },
    { label: "Profile visits", value: totals.profile_visits.toLocaleString(), icon: "person-circle-outline" },
  ];

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={s.header}>
        <Pressable testID="analytics-back" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/create" as any))} style={s.iconBtn}><Icon name="chevron-back" size={24} color={BRAND.pearl} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>LOOPZ Analytics</Text>
          <Text style={s.subtitle}>Understand what resonates with your audience</Text>
        </View>
        <Pressable testID="analytics-open-sounds" onPress={() => router.push("/loopz/sounds" as any)} style={s.iconBtn}><Icon name="musical-notes-outline" size={21} color={BRAND.goldInk} /></Pressable>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: floatingTabBarSpace(insets.bottom) + spacing.xl }}
        refreshControl={<RefreshControl refreshing={q.isFetching} onRefresh={() => { q.refetch(); }} tintColor={BRAND.goldInk} />}
        showsVerticalScrollIndicator={false}
      >
        {q.isLoading ? <View style={s.center}><ActivityIndicator color={BRAND.goldInk} /></View> : q.isError ? (
          <View style={s.card}><Icon name="analytics-outline" size={32} color={BRAND.goldInk} /><Text style={s.cardTitle}>Analytics couldn&apos;t load</Text><Text style={s.muted}>{(q.error as any)?.message}</Text></View>
        ) : (
          <>
            <View style={s.earningsCard}>
              <View style={{ flex: 1 }}>
                <Text style={s.earningsLabel}>ELIGIBLE GIFT EARNINGS</Text>
                <Text testID="analytics-gift-earnings" style={s.earningsValue}>{totals.gift_earnings.toLocaleString()} <Text style={s.earningsUnit}>coins</Text></Text>
                <Text style={s.earningsNet}>Estimated net after {fee}% platform fee: {net.toLocaleString()} diamonds</Text>
                <Text style={s.earningsNote}>Gifts come from eligible adult viewers. Coins convert to diamonds for eligible creators; cash-out requires identity, tax and payment checks. Fake engagement, self-gifting or duplicate payouts are blocked.</Text>
              </View>
              <Pressable testID="analytics-wallet" onPress={() => router.push("/wallet" as any)} style={s.goldBtn}><Text style={s.goldBtnText}>Wallet</Text></Pressable>
            </View>

            <View style={s.grid}>
              {cards.map((c) => (
                <View key={c.label} testID={`analytics-card-${c.label.toLowerCase().replace(/\s+/g, "-")}`} style={s.statCard}>
                  <Icon name={c.icon as any} size={18} color={BRAND.goldInk} />
                  <Text style={s.statValue}>{c.value}</Text>
                  <Text style={s.statLabel}>{c.label}</Text>
                </View>
              ))}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Audience retention</Text>
              <Text style={s.muted}>How far viewers watch on average before leaving.</Text>
              {(!data?.retention?.length) ? <Text style={s.muted}>Retention appears after viewers start watching your LOOPZ.</Text> : data.retention.map((r) => (
                <View key={r.bucket} style={s.barRow}>
                  <Text style={s.barLabel}>{r.bucket}</Text>
                  <View style={s.barTrack}><View style={[s.barFill, { width: `${Math.max(2, Math.min(100, r.rate * (r.rate <= 1 ? 100 : 1)))}%` }]} /></View>
                  <Text style={s.barValue}>{pct(r.rate)}</Text>
                </View>
              ))}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Traffic sources</Text>
              <Text style={s.muted}>Where viewers found your LOOPZ.</Text>
              {(!data?.traffic_sources?.length) ? <Text style={s.muted}>No traffic data yet.</Text> : data.traffic_sources.map((t) => {
                const max = Math.max(1, ...data.traffic_sources.map((x) => x.views));
                return (
                  <View key={t.source} style={s.barRow}>
                    <Text style={s.barLabel} numberOfLines={1}>{t.source}</Text>
                    <View style={s.barTrack}><View style={[s.barFill, { width: `${Math.max(2, (t.views / max) * 100)}%` }]} /></View>
                    <Text style={s.barValue}>{t.views}</Text>
                  </View>
                );
              })}
            </View>

            <View style={s.card}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                <View style={{ flex: 1 }}><Text style={s.cardTitle}>Video performance</Text><Text style={s.muted}>Tap two videos to compare them side by side.</Text></View>
              </View>
              {!videos.length ? (
                <View style={{ alignItems: "center", gap: spacing.sm, paddingVertical: spacing.lg }}>
                  <Icon name="videocam-outline" size={34} color={BRAND.goldInk} />
                  <Text style={s.muted}>Publish your first LOOPZ to see views, watch time, followers and gift earnings per video.</Text>
                  <Pressable testID="analytics-create-loopz" onPress={() => router.push("/loopz/create" as any)} style={s.goldBtn}><Text style={s.goldBtnText}>Create a LOOPZ</Text></Pressable>
                </View>
              ) : videos.map((v) => {
                const on = compare.includes(v.post_id);
                const thumb = imgSrc(v.thumbnail || v.image);
                return (
                  <Pressable key={v.post_id} testID={`analytics-video-${v.post_id}`} onPress={() => toggleCompare(v.post_id)} style={[s.videoRow, on && { borderColor: BRAND.gold, backgroundColor: "rgba(212,175,55,0.12)" }]}>
                    <View style={s.thumb}>{thumb && <Image source={thumb} style={StyleSheet.absoluteFill} contentFit="cover" />}</View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={s.videoTitle}>{v.caption || "Untitled LOOPZ"}</Text>
                      <Text style={s.mutedSmall}>{v.views} views · {v.unique_viewers} unique · {v.completion_rate ? pct(v.completion_rate) : "0%"} done · {v.likes} likes · {v.shares} shares · {v.saves} saves</Text>
                      <Text style={s.mutedSmall}>{v.comments} comments · avg {((v.avg_watch_ms || 0) / 1000).toFixed(1)}s · {v.gift_earnings || 0} gift coins</Text>
                    </View>
                    <View style={[s.check, on && { backgroundColor: BRAND.gold, borderColor: BRAND.gold }]}>{on && <Icon name="checkmark" size={14} color={BRAND.obsidian} />}</View>
                  </Pressable>
                );
              })}
            </View>

            {picked.length > 0 && (
              <View testID="analytics-compare" style={s.card}>
                <Text style={s.cardTitle}>Compare videos</Text>
                {picked.map((v, i) => (
                  <View key={v.post_id} style={{ marginTop: spacing.sm }}>
                    <Text style={[s.compareName, { color: i === 0 ? BRAND.goldInk : readableAccent(colors.accent5, scheme) }]} numberOfLines={1}>{v.caption || "Untitled LOOPZ"}</Text>
                    {([
                      ["Views", v.views], ["Unique viewers", v.unique_viewers], ["Avg watch (s)", (v.avg_watch_ms / 1000).toFixed(1)], ["Completion", pct(v.completion_rate)],
                      ["Replays", v.replays], ["Likes", v.likes], ["Comments", v.comments], ["Shares", v.shares], ["Saves", v.saves], ["Gift coins", v.gift_earnings || 0],
                    ] as [string, string | number][]).map(([label, val]) => (
                      <View key={label} style={s.compareRow}><Text style={s.mutedSmall}>{label}</Text><Text style={s.compareVal}>{val}</Text></View>
                    ))}
                  </View>
                ))}
              </View>
            )}

            <View style={s.card}>
              <Text style={s.cardTitle}>Gift history</Text>
              <Text style={s.muted}>Transparent record of eligible LOOPZ gifts. Fees are applied when cashing out.</Text>
              {(!data?.transactions?.length) ? <Text style={s.muted}>No gift earnings yet. Eligible creators can receive gifts on their LOOPZ.</Text> : data.transactions.map((t) => (
                <View key={t.id} style={s.txRow}>
                  <View style={s.txIcon}><Icon name="gift" size={16} color={BRAND.goldInk} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.txTitle}>{t.from ? `Gift from ${t.from}` : "LOOPZ gift"}{t.gift_id ? ` · ${t.gift_id}` : ""}</Text>
                    <Text style={s.mutedSmall}>{t.created_at ? new Date(/Z|[+-]\d\d:\d\d$/.test(t.created_at) ? t.created_at : t.created_at + "Z").toLocaleString() : ""}{t.post_id ? ` · ${t.post_id}` : ""}</Text>
                  </View>
                  <Text style={s.txCoins}>+{t.coins}</Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
      <LoopzBottomNav />
    </View>
  );
}

const useStyles = makeStyles((c) => {
  const BRAND = { gold: c.accent4, pearl: c.onSurface, obsidian: contrastInk(c.accent4) };
  return {
  root: { flex: 1, backgroundColor: c.surface },
  header: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary },
  title: { fontFamily: font, fontWeight: "900", fontSize: 24, color: BRAND.pearl },
  subtitle: { fontFamily: font, fontSize: 12, color: c.muted },
  center: { padding: spacing.xxl, alignItems: "center" },
  card: { borderRadius: radius.lg, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.26)", padding: spacing.lg, gap: spacing.sm },
  cardTitle: { fontFamily: font, fontWeight: "800", fontSize: 17, color: BRAND.pearl },
  muted: { fontFamily: font, fontSize: 12, color: c.muted, lineHeight: 18 },
  mutedSmall: { fontFamily: font, fontSize: 11, color: c.muted, lineHeight: 16 },
  earningsCard: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderRadius: radius.lg, padding: spacing.lg, backgroundColor: "rgba(212,175,55,0.13)", borderWidth: 1, borderColor: "rgba(212,175,55,0.55)" },
  earningsLabel: { fontFamily: font, fontWeight: "800", fontSize: 10, letterSpacing: 1, color: BRAND.pearl },
  earningsValue: { fontFamily: font, fontWeight: "900", fontSize: 30, color: BRAND.pearl, marginTop: 4 },
  earningsUnit: { fontWeight: "600", fontSize: 14, color: c.muted },
  earningsNet: { fontFamily: font, fontWeight: "700", fontSize: 12, color: BRAND.pearl, marginTop: 2 },
  earningsNote: { fontFamily: font, fontSize: 10.5, color: c.muted, lineHeight: 15, marginTop: 6 },
  goldBtn: { backgroundColor: BRAND.gold, paddingHorizontal: spacing.md, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  goldBtnText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: BRAND.obsidian },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  statCard: { width: "48.2%", borderRadius: radius.md, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, padding: spacing.md, gap: 4 },
  statValue: { fontFamily: font, fontWeight: "900", fontSize: 22, color: BRAND.pearl, marginTop: 4 },
  statLabel: { fontFamily: font, fontWeight: "600", fontSize: 11.5, color: c.muted },
  barRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: 4 },
  barLabel: { width: 88, fontFamily: font, fontSize: 11.5, color: c.muted },
  barTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: c.border, overflow: "hidden" },
  barFill: { height: 8, borderRadius: 4, backgroundColor: BRAND.gold },
  barValue: { width: 42, textAlign: "right", fontFamily: font, fontWeight: "700", fontSize: 11.5, color: BRAND.pearl },
  videoRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, padding: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceTertiary, marginTop: spacing.xs },
  thumb: { width: 44, height: 58, borderRadius: 9, overflow: "hidden", backgroundColor: "#000" },
  videoTitle: { fontFamily: font, fontWeight: "800", fontSize: 13.5, color: BRAND.pearl },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center" },
  compareName: { fontFamily: font, fontWeight: "800", fontSize: 14 },
  compareRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  compareVal: { fontFamily: font, fontWeight: "800", fontSize: 12.5, color: BRAND.pearl },
  txRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.xs },
  txIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(212,175,55,0.16)", alignItems: "center", justifyContent: "center" },
  txTitle: { fontFamily: font, fontWeight: "700", fontSize: 12.5, color: BRAND.pearl },
  txCoins: { fontFamily: font, fontWeight: "900", fontSize: 14, color: BRAND.pearl },
  };
});
