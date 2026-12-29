import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut, FadeOutUp, ZoomIn } from "react-native-reanimated";

import type { GridLayout, LiveState } from "@/src/api";
import { LiveTileSpot } from "@/src/components/LiveCrew";
import { Avatar, Icon } from "@/src/components/ui";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { LUX } from "@/src/liveUI";
import { useTiles } from "@/src/liveTiles";
import { font } from "@/src/theme";

// Live overlay colors sit on top of video, so they stay the same in light and dark mode.
const QUALITY_COLOR: Record<string, string> = { excellent: "#22C55E", good: "#22C55E", poor: "#F5A524", lost: "#E5484D" };

export type GridPerson = { user_id: string; name: string; username: string; avatar?: string | null; muted: boolean; audio_only?: boolean; host?: boolean };

/** How many tiles sit in each row, top to bottom. Every row is filled edge to edge, so there are never empty slots. */
export function gridRows(n: number, layout: GridLayout): number[] {
  if (n <= 1) return [1];
  if (layout === "spotlight") {
    const rest = n - 1;
    return rest <= 4 ? [1, rest] : [1, Math.ceil(rest / 2), Math.floor(rest / 2)];
  }
  if (n === 2) return layout === "split_h" ? [1, 1] : [2];
  return ({ 3: [1, 2], 4: [2, 2], 5: [1, 2, 2], 6: [2, 2, 2], 7: [1, 3, 3], 8: [2, 3, 3] } as Record<number, number[]>)[n] ?? [3, 3, 3];
}

/** Host first, then guests in join order, re-ordered by the streamer's saved order. The spotlighted person moves to the big tile. */
export function orderPeople(people: GridPerson[], order: string[], spot?: string | null) {
  const idx = (u: string) => { const i = order.indexOf(u); return i < 0 ? 100 : i; };
  const out = people.map((p, i) => ({ p, i })).sort((a, b) => idx(a.p.user_id) - idx(b.p.user_id) || a.i - b.i).map((x) => x.p);
  const si = spot ? out.findIndex((p) => p.user_id === spot) : -1;
  if (si > 0) out.unshift(...out.splice(si, 1));
  return out;
}

type Props = {
  lv?: LiveState; host: GridPerson; myId?: string; top: number; bottom: number; isHost: boolean; showLabels: boolean;
  onTap: (p: GridPerson) => void; onLongPress: (p: GridPerson) => void; onHostSpotlight: (uid: string | null) => void;
};

// Edge-to-edge split screen for the streamer and up to 8 guests. Each tile is a "spot" the LiveKit room draws that
// person's existing video track into, so switching layouts only moves the picture: no camera restarts or reconnects.
export function LiveGrid({ lv, host, myId, top, bottom, isHost, showLabels, onTap, onLongPress, onHostSpotlight }: Props) {
  const tiles = useTiles();
  const [localSpot, setLocalSpot] = useState<string | null>(null);
  const grid = lv?.grid;
  const people = [host, ...(lv?.guests ?? []).map((g) => ({ ...g, host: false }))];
  // a viewer's double-tap enlarges someone just on their own screen; the streamer's choice is shown to everyone
  const spot = localSpot && people.some((p) => p.user_id === localSpot) ? localSpot : grid?.layout === "spotlight" ? grid.spotlight ?? host.user_id : null;
  const layout: GridLayout = spot ? "spotlight" : grid?.layout ?? "auto";
  const list = orderPeople(people, grid?.order ?? [], spot);
  const rows = gridRows(list.length, layout);
  const taps = useRef<{ uid: string; at: number; t: any } | null>(null);
  useEffect(() => () => clearTimeout(taps.current?.t), []);

  const press = (p: GridPerson) => {
    const last = taps.current;
    if (last && last.uid === p.user_id && Date.now() - last.at < 300) { // double tap: spotlight / back to the grid
      clearTimeout(last.t);
      taps.current = null;
      const on = spot !== p.user_id;
      if (isHost) onHostSpotlight(on ? p.user_id : null);
      else setLocalSpot(on ? p.user_id : null);
      return;
    }
    clearTimeout(last?.t);
    taps.current = { uid: p.user_id, at: Date.now(), t: setTimeout(() => { taps.current = null; onTap(p); }, 300) };
  };

  let k = 0;
  return (
    <View testID="live-grid" style={[st.root, { top, bottom }]} pointerEvents="box-none">
      {rows.map((n, ri) => (
        <View key={ri} style={[st.row, { flex: layout === "spotlight" && ri === 0 ? 2 : 1 }]}>
          {list.slice(k, (k += n)).map((p) => (
            <Tile key={p.user_id} p={p} me={p.user_id === myId} lv={lv} speaking={tiles.speaking.includes(p.user_id)} quality={tiles.quality[p.user_id]}
              spot={spot === p.user_id} showLabels={showLabels} onPress={() => press(p)} onLongPress={() => onLongPress(p)} />
          ))}
        </View>
      ))}
    </View>
  );
}

function Tile({ p, me, lv, speaking, quality, spot, showLabels, onPress, onLongPress }: {
  p: GridPerson; me: boolean; lv?: LiveState; speaking: boolean; quality?: string; spot: boolean; showLabels: boolean; onPress: () => void; onLongPress: () => void;
}) {
  const gifts = lv?.tile_gifts?.[p.user_id];
  const coins = gifts?.coins ?? 0;
  const prev = useRef<number | null>(null);
  const [pop, setPop] = useState<{ n: number; key: number } | null>(null);
  useEffect(() => { // a gift just landed on this person: "+N" floats up from their tile
    if (prev.current !== null && coins > prev.current) {
      setPop({ n: coins - prev.current, key: Date.now() });
      const t = setTimeout(() => setPop(null), 1800);
      prev.current = coins;
      return () => clearTimeout(t);
    }
    prev.current = coins;
  }, [coins]);
  const muted = p.muted;
  return (
    <Pressable testID={`grid-tile-${p.user_id}`} accessibilityLabel={`@${p.username}${p.host ? ", streamer" : ""}${speaking ? ", speaking" : ""}`}
      onPress={onPress} onLongPress={onLongPress} delayLongPress={450} style={st.tile}>
      {p.audio_only ? (
        <View testID={`grid-voice-${p.user_id}`} style={st.voice}><Avatar uri={p.avatar} name={p.name} size={56} /></View>
      ) : <LiveTileSpot uid={p.user_id} radius={0} />}
      {speaking && <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(200)} pointerEvents="none" testID={`grid-speaking-${p.user_id}`} style={st.glow} />}
      {showLabels && (
        <>
          <View style={st.label} pointerEvents="none">
            <Icon name={muted ? "mic-off" : "mic"} size={11} color={muted ? LUX.live : speaking ? LUX.gold : LUX.pearl} />
            <Text numberOfLines={1} style={st.name}>{p.host ? "★ " : ""}@{p.username}{me ? " (you)" : ""}</Text>
            {!!quality && <View testID={`grid-quality-${p.user_id}`} style={[st.dot, { backgroundColor: QUALITY_COLOR[quality] ?? LUX.muted }]} />}
          </View>
          {coins > 0 && (
            <View testID={`grid-gifts-${p.user_id}`} style={st.gifts} pointerEvents="none">
              <Text style={st.giftText}>🎁 {coins.toLocaleString("en-US")}</Text>
            </View>
          )}
          {spot && <View style={st.spotTag} pointerEvents="none"><Icon name="expand-outline" size={11} color={LUX.gold} /></View>}
        </>
      )}
      <LiquidGoldBorder radius={0} />
      {pop && (
        <Animated.View key={pop.key} entering={ZoomIn.springify().damping(12)} exiting={FadeOutUp.duration(500)} pointerEvents="none" style={st.pop}>
          <Text testID={`grid-gift-pop-${p.user_id}`} style={st.popText}>+{pop.n.toLocaleString("en-US")} 🎁</Text>
        </Animated.View>
      )}
    </Pressable>
  );
}

const st = StyleSheet.create({
  root: { position: "absolute", left: 0, right: 0, overflow: "hidden" },
  row: { flexDirection: "row", minHeight: 0 },
  // Every tile takes the same share of its row (flexBasis 0 + minWidth 0): equal boxes, no overflow.
  tile: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, overflow: "hidden", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(0,0,0,0.6)" },
  voice: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(20,18,14,0.92)" },
  glow: { ...StyleSheet.absoluteFill, borderWidth: 3, borderColor: LUX.gold, shadowColor: LUX.gold, shadowOpacity: 0.9, shadowRadius: 10, shadowOffset: { width: 0, height: 0 } },
  label: { position: "absolute", left: 6, top: 6, maxWidth: "62%", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 10, backgroundColor: "rgba(10,10,10,0.55)" },
  name: { flexShrink: 1, color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 11 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  gifts: { position: "absolute", right: 6, top: 6, paddingHorizontal: 7, paddingVertical: 3, borderRadius: 10, backgroundColor: "rgba(10,10,10,0.55)", borderWidth: StyleSheet.hairlineWidth, borderColor: LUX.gold },
  giftText: { color: LUX.gold, fontFamily: font, fontWeight: "900", fontSize: 11 },
  spotTag: { position: "absolute", left: 6, bottom: 6, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(10,10,10,0.55)" },
  pop: { position: "absolute", alignSelf: "center", top: "38%" },
  popText: { color: LUX.gold, fontFamily: font, fontWeight: "900", fontSize: 22, textShadowColor: "rgba(0,0,0,0.8)", textShadowRadius: 6 },
});
