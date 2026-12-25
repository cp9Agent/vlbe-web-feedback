import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { GlassSheet } from "@/src/components/live/Glass";
import { type CameraChoice, listCameras, pickCamera, setZoom, useLiveCamera } from "@/src/liveCamera";
import { LUX } from "@/src/liveUI";

// Streamer camera helpers drawn over the live video: the tap-to-focus ring and the zoom level chip.
export function CameraAssist({ width, height, top }: { width: number; height: number; top: number }) {
  const cam = useLiveCamera();
  const [ring, setRing] = useState<typeof cam.focus>(null);
  useEffect(() => {
    if (!cam.focus) { setRing(null); return; }
    setRing(cam.focus);
    const t = setTimeout(() => setRing(null), 1400);
    return () => clearTimeout(t);
  }, [cam.focus]);
  return (
    <>
      {ring && (
        <Animated.View testID="focus-ring" entering={FadeIn.duration(120)} exiting={FadeOut.duration(250)} pointerEvents="none"
          style={[s.ring, { left: Math.min(width - 124, Math.max(4, ring.x * width - 60)), top: Math.min(height - 100, Math.max(4, ring.y * height - 40)) }]}>
          <View style={s.ringInner} />
          <Text style={s.ringText}>{ring.mode === "hardware" ? "Focus + light" : ring.mode === "brightness" ? "Brightness" : "Not on this camera"}</Text>
        </Animated.View>
      )}
      {cam.zoom > 1.01 && (
        <Pressable testID="zoom-chip" accessibilityLabel={`Zoom ${cam.zoom.toFixed(1)} times, tap to reset`} onPress={() => setZoom(1)} style={[s.chip, { top }]} hitSlop={8}>
          <Text style={s.chipText}>{cam.zoom.toFixed(1)}×</Text>
        </Pressable>
      )}
    </>
  );
}

/** Browser streamers: choose any connected webcam (USB, capture card, built-in). */
export function CameraPickerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const cam = useLiveCamera();
  const [list, setList] = useState<CameraChoice[] | null>(null);
  useEffect(() => { if (visible) listCameras().then(setList).catch(() => setList([])); }, [visible]);
  return (
    <GlassSheet testID="camera-picker-sheet" visible={visible} title="Choose camera" onClose={onClose}>
      {list === null ? <Text style={s.note}>Looking for cameras…</Text>
        : list.length === 0 ? <Text style={s.note}>No cameras found. Allow camera access in your browser, then try again.</Text>
        : list.map((c, i) => {
          const on = cam.cameraId ? cam.cameraId === c.id : i === 0;
          return (
            <Pressable key={c.id} testID={`camera-choice-${i}`} accessibilityLabel={`Use ${c.label}`} onPress={() => { pickCamera(c.id); onClose(); }} style={[s.row, on && s.rowOn]}>
              <Text style={[s.rowText, on && { color: LUX.gold }]} numberOfLines={1}>{c.label}</Text>
              {on && <Text style={s.rowTick}>In use</Text>}
            </Pressable>
          );
        })}
      <Text style={s.note}>Switching keeps your live, mic and guests connected.</Text>
    </GlassSheet>
  );
}

const s = StyleSheet.create({
  ring: { position: "absolute", width: 120, alignItems: "center", zIndex: 30 },
  ringInner: { width: 72, height: 72, borderRadius: 14, borderWidth: 2, borderColor: LUX.gold },
  ringText: { marginTop: 4, color: LUX.pearl, fontSize: 12, textAlign: "center", fontWeight: "800", textShadowColor: "rgba(0,0,0,0.8)", textShadowRadius: 4 },
  chip: { position: "absolute", alignSelf: "center", minHeight: 44, minWidth: 64, paddingHorizontal: 14, borderRadius: 22, justifyContent: "center", alignItems: "center",
    backgroundColor: "rgba(10,10,10,0.6)", borderWidth: 1, borderColor: LUX.gold, zIndex: 30 },
  chipText: { color: LUX.pearl, fontWeight: "800", fontSize: 14 },
  row: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", marginBottom: 8 },
  rowOn: { borderColor: LUX.gold },
  rowText: { color: LUX.pearl, fontWeight: "700", flex: 1 },
  rowTick: { color: LUX.gold, fontSize: 12, fontWeight: "800", marginLeft: 8 },
  note: { color: "rgba(245,245,245,0.7)", fontSize: 12, marginTop: 4 },
});
