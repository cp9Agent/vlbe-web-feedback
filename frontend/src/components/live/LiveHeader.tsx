import { memo, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Avatar } from "@/src/components/ui";
import { GlassButton, GlassPill } from "@/src/components/live/Glass";
import { LUX } from "@/src/liveUI";
import { font, spacing } from "@/src/theme";

// Live header: who's live (top-left), leaderboard / more / exit (top-right), then a status row, then the category.
export const LiveHeader = memo(function LiveHeader({ host, title, category, isLive, viewers, giftTotal, compact, top, health, ended, canViewers,
  onHost, onViewers, onLeaderboard, onMore, onClose, hasLeaders }: {
  host?: { name: string; avatar?: string | null }; title?: string; category?: string; isLive?: boolean; viewers?: number; giftTotal?: number; compact: boolean; top: number;
  health?: ReactNode; ended?: ReactNode; canViewers: boolean; hasLeaders: boolean;
  onHost: () => void; onViewers: () => void; onLeaderboard: () => void; onMore: () => void; onClose: () => void;
}) {
  return (
    <View testID="live-header" pointerEvents="box-none" style={[h.wrap, { paddingTop: top }]}>
      <View style={h.row} pointerEvents="box-none">
        <Pressable testID="stream-host" accessibilityLabel={`${host?.name ?? "Streamer"} profile`} onPress={onHost} style={h.host}>
          <View style={h.ring}><Avatar uri={host?.avatar} name={host?.name} size={34} /></View>
          <View style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={h.name}>{host?.name}</Text>
            {!!title && <Text numberOfLines={1} style={h.title}>{title}</Text>}
          </View>
        </Pressable>
        <View style={h.right}>
          <GlassButton testID="stream-leaderboard-button" icon={hasLeaders ? "trophy" : "trophy-outline"} label="Gifter board" size={36} onPress={onLeaderboard} tint={hasLeaders ? LUX.gold : undefined} />
          <GlassButton testID="stream-more-button" icon="ellipsis-horizontal" label="More options" size={36} onPress={onMore} />
          <GlassButton testID="stream-close-button" icon="close" label="Leave live" size={36} onPress={onClose} />
        </View>
      </View>
      <View style={h.status} pointerEvents="box-none">
        {isLive ? (
          <Pressable testID="open-viewers-list" disabled={!canViewers} onPress={onViewers} hitSlop={8} accessibilityLabel={`${viewers ?? 0} watching`} style={h.liveGroup}>
            <View style={h.live}><View style={h.dot} /><Text style={h.liveText}>LIVE</Text></View>
            {viewers !== undefined && <GlassPill><Text testID="live-viewer-count" style={h.small}>{viewers.toLocaleString("en-US")} watching</Text></GlassPill>}
          </Pressable>
        ) : ended}
        {health}
        {!compact && !!giftTotal && (
          <GlassPill><Text testID="stream-gift-total" style={[h.small, { color: LUX.gold }]}>{giftTotal.toLocaleString("en-US")} coin{giftTotal === 1 ? "" : "s"}</Text></GlassPill>
        )}
      </View>
      {!compact && !!category && (
        <View style={h.catRow} pointerEvents="none"><Text testID="stream-category" numberOfLines={1} style={h.cat}>{category}</Text></View>
      )}
    </View>
  );
});

const h = StyleSheet.create({
  wrap: { paddingHorizontal: spacing.md, gap: 6 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  host: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexShrink: 1, minHeight: 44, paddingRight: spacing.sm },
  ring: { borderRadius: 20, padding: 1.5, borderWidth: 1, borderColor: LUX.gold },
  name: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 14, textShadowColor: "rgba(0,0,0,0.5)", textShadowRadius: 3 },
  title: { color: LUX.muted, fontFamily: font, fontSize: 12, textShadowColor: "rgba(0,0,0,0.5)", textShadowRadius: 3 },
  right: { flexDirection: "row", alignItems: "center", gap: 8 },
  status: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  liveGroup: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 32 },
  live: { flexDirection: "row", alignItems: "center", gap: 5, height: 24, paddingHorizontal: 9, borderRadius: 12, backgroundColor: LUX.live },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: LUX.pearl },
  liveText: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 11, letterSpacing: 0.8 },
  small: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 11 },
  catRow: { flexDirection: "row" },
  cat: { color: LUX.gold, fontFamily: font, fontWeight: "700", fontSize: 11, letterSpacing: 0.4, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10,
    backgroundColor: LUX.glass, borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.line, overflow: "hidden", maxWidth: 200 },
});
