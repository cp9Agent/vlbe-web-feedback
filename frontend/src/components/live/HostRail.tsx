import { memo } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { GlassButton } from "@/src/components/live/Glass";
import { Icon } from "@/src/components/ui";
import { LUX } from "@/src/liveUI";

export type RailGroup = { id: string; label: string; icon: string; on?: boolean };

// Streamer's collapsible vertical toolbar (right side). Every button carries a short text label.
// Mic, camera flip and full screen are always one tap away; grouped advanced tools open bottom sheets.
// The end control is always visible and asks first.
export const HostRail = memo(function HostRail({ muted, onMute, camGranted, onFlip, onEnableCam, groups, open, onToggle, onGroup, onEnd, essential, guestBadge, onFull }: {
  muted: boolean; onMute: () => void; camGranted: boolean; onFlip: () => void; onEnableCam: () => void; groups: RailGroup[];
  open: boolean; onToggle: () => void; onGroup: (id: string) => void; onEnd: () => void; essential: boolean; guestBadge: number; onFull: () => void;
}) {
  return (
    <View testID="host-rail" style={r.wrap} pointerEvents="box-none">
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={r.col} showsVerticalScrollIndicator={open} persistentScrollbar indicatorStyle="white">
        <GlassButton testID="host-mute-toggle" icon={muted ? "mic-off" : "mic"} label={muted ? "Unmute microphone" : "Mute microphone"} caption={muted ? "Unmute" : "Mute"} on={muted} onPress={onMute} />
        {!essential && (camGranted
          ? <GlassButton testID="host-flip-camera" icon="camera-reverse-outline" label="Switch camera" caption="Flip" onPress={onFlip} />
          : <GlassButton testID="host-enable-camera" icon="videocam" label="Turn on camera" caption="Camera" on onPress={onEnableCam} />)}
        <GlassButton testID="full-screen-toggle" icon="expand-outline" label="Full screen: hide everything except chat" caption="Full screen" onPress={onFull} />
        {!essential && (
          <GlassButton testID="host-more-tools" icon={open ? "chevron-up" : "apps-outline"} label={open ? "Fewer tools" : "More tools"} caption={open ? "Less" : "Tools"} on={open} onPress={onToggle} />
        )}
        {!essential && open && groups.map((gr) => (
          <Animated.View key={gr.id} entering={FadeIn.duration(160)} exiting={FadeOut.duration(120)}>
            <GlassButton testID={`rail-${gr.id}`} icon={gr.icon} label={gr.label} caption={gr.label} on={gr.on} onPress={() => onGroup(gr.id)} />
            {gr.id === "guests" && guestBadge > 0 && <View style={r.badge} pointerEvents="none"><Icon name="ellipse" size={8} color={LUX.gold} /></View>}
          </Animated.View>
        ))}
      </ScrollView>
      <GlassButton testID="end-stream-button" icon="power" label="End live" caption="End live" tint={LUX.live} onPress={onEnd} style={{ borderColor: "rgba(229,72,77,0.55)" }} />
    </View>
  );
});

const r = StyleSheet.create({
  wrap: { width: 64, alignItems: "center", gap: 8, paddingVertical: 4, flexShrink: 1 },
  col: { alignItems: "center", gap: 8, paddingVertical: 2 },
  badge: { position: "absolute", top: 0, right: 6 },
});
