import Slider from "@react-native-community/slider";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { Icon } from "@/src/components/ui";
import { GlassSheet } from "@/src/components/live/Glass";
import { type CameraChoice, listCameras, pickCamera, setExposure, setTorch, setZoom, useLiveCamera, zoomPresets } from "@/src/liveCamera";
import { LUX } from "@/src/liveUI";
import { useTheme } from "@/src/theme";

// Streamer / guest camera helpers over the live video: tap-to-focus ring + brightness slider, zoom presets, light.
export function CameraAssist({ width, height, top }: { width: number; height: number; top: number }) {
  const cam = useLiveCamera();
  const [ring, setRing] = useState<typeof cam.focus>(null);
  const hide = useRef<any>(null);
  const keep = (ms = 3000) => { clearTimeout(hide.current); hide.current = setTimeout(() => setRing(null), ms); };
  useEffect(() => {
    setRing(cam.focus);
    if (cam.focus) keep(cam.evMax > cam.evMin ? 3000 : 1400);
    return () => clearTimeout(hide.current);
  }, [cam.focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const presets = cam.live ? zoomPresets(cam) : [];
  const slider = !!ring && cam.evMax > cam.evMin;
  return (
    <>
      {ring && (
        <Animated.View testID="focus-ring" entering={FadeIn.duration(120)} exiting={FadeOut.duration(250)} pointerEvents="box-none"
          style={[s.ring, { left: Math.min(width - 164, Math.max(4, ring.x - 80)), top: Math.min(height - 150, Math.max(4, ring.y - 40)) }]}>
          <View style={s.ringInner} pointerEvents="none" />
          <Text style={s.ringText} pointerEvents="none">{ring.mode === "hardware" ? "Focus + light" : ring.mode === "brightness" ? "Brightness" : "Not on this camera"}</Text>
          {slider && (
            <View style={s.evRow}>
              <Icon name="sunny-outline" size={14} color={LUX.gold} />
              <Slider testID="exposure-slider" accessibilityLabel="Brightness" style={{ width: 120, height: 36 }} minimumValue={cam.evMin} maximumValue={cam.evMax} step={0.1} value={cam.ev}
                onValueChange={(v: number) => { setExposure(v); keep(); }} minimumTrackTintColor={LUX.gold} maximumTrackTintColor="rgba(255,255,255,0.3)" thumbTintColor={LUX.gold} />
            </View>
          )}
        </Animated.View>
      )}
      {(presets.length > 1 || cam.torchOk) && (
        <View style={[s.bar, { top }]} pointerEvents="box-none">
          {presets.length > 1 && presets.map((z) => {
            const on = Math.abs(cam.zoom - z) < 0.05;
            return (
              <Pressable key={z} testID={`zoom-preset-${z}`} accessibilityLabel={`Zoom ${z} times`} onPress={() => setZoom(z)} style={[s.pre, on && s.preOn]} hitSlop={4}>
                <Text style={[s.preText, on && { color: LUX.obsidian }]}>{z === 0.5 ? ".5" : z}×</Text>
              </Pressable>
            );
          })}
          {presets.length > 1 && !presets.some((z) => Math.abs(cam.zoom - z) < 0.05) && (
            <Pressable testID="zoom-chip" accessibilityLabel={`Zoom ${cam.zoom.toFixed(1)} times, tap for 1 times`} onPress={() => setZoom(1)} style={[s.pre, s.preOn]}>
              <Text style={[s.preText, { color: LUX.obsidian }]}>{cam.zoom.toFixed(1)}×</Text>
            </Pressable>
          )}
          {cam.torchOk && cam.actual === "back" && (
            <Pressable testID="torch-quick" accessibilityLabel={cam.torch ? "Turn light off" : "Turn light on"} onPress={() => setTorch(!cam.torch)} style={[s.pre, cam.torch && s.preOn]}>
              <Icon name={cam.torch ? "flashlight" : "flashlight-outline"} size={16} color={cam.torch ? LUX.obsidian : LUX.pearl} />
            </Pressable>
          )}
        </View>
      )}
      {presets.length <= 1 && cam.zoom > 1.01 && (
        <Pressable testID="zoom-chip" accessibilityLabel={`Zoom ${cam.zoom.toFixed(1)} times, tap to reset`} onPress={() => setZoom(1)} style={[s.chip, { top: top + 52 }]} hitSlop={8}>
          <Text style={s.chipText}>{cam.zoom.toFixed(1)}×</Text>
        </Pressable>
      )}
    </>
  );
}

/** Browser streamers: choose any connected webcam (USB, capture card, built-in). */
export function CameraPickerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { colors } = useTheme();
  const cam = useLiveCamera();
  const [list, setList] = useState<CameraChoice[] | null>(null);
  useEffect(() => { if (visible) listCameras().then(setList).catch(() => setList([])); }, [visible]);
  return (
    <GlassSheet testID="camera-picker-sheet" visible={visible} title="Choose camera" onClose={onClose}>
      {list === null ? <Text style={[s.note, { color: colors.muted }]}>Looking for cameras…</Text>
        : list.length === 0 ? <Text style={[s.note, { color: colors.muted }]}>No cameras found. Allow camera access in your browser, then try again.</Text>
        : list.map((c, i) => {
          const on = cam.cameraId ? cam.cameraId === c.id : i === 0;
          return (
            <Pressable key={c.id} testID={`camera-choice-${i}`} accessibilityLabel={`Use ${c.label}`} onPress={() => { pickCamera(c.id); onClose(); }} style={[s.row, { borderColor: colors.border, backgroundColor: colors.surfaceTertiary }, on && { borderColor: colors.accent4, backgroundColor: colors.accent4 }]}>
              <Text style={[s.rowText, { color: on ? colors.onGold : colors.onSurface }]} numberOfLines={1}>{c.label}</Text>
              {on && <Text style={[s.rowTick, { color: colors.onGold }]}>In use</Text>}
            </Pressable>
          );
        })}
      <Text style={[s.note, { color: colors.muted }]}>Switching keeps your live, mic and guests connected.</Text>
    </GlassSheet>
  );
}

const s = StyleSheet.create({
  ring: { position: "absolute", width: 160, alignItems: "center", zIndex: 30 },
  ringInner: { width: 72, height: 72, borderRadius: 14, borderWidth: 2, borderColor: LUX.gold },
  ringText: { marginTop: 4, color: LUX.pearl, fontSize: 12, fontWeight: "800", textAlign: "center", textShadowColor: "rgba(0,0,0,0.8)", textShadowRadius: 4 },
  evRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4, paddingHorizontal: 8, borderRadius: 18, backgroundColor: "rgba(10,10,10,0.55)" },
  bar: { position: "absolute", alignSelf: "center", flexDirection: "row", gap: 6, padding: 4, borderRadius: 26, backgroundColor: "rgba(10,10,10,0.5)", zIndex: 30 },
  pre: { minWidth: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  preOn: { backgroundColor: LUX.gold },
  preText: { color: LUX.pearl, fontWeight: "800", fontSize: 13 },
  chip: { position: "absolute", alignSelf: "center", minHeight: 44, minWidth: 64, paddingHorizontal: 14, borderRadius: 22, justifyContent: "center", alignItems: "center",
    backgroundColor: "rgba(10,10,10,0.6)", borderWidth: 1, borderColor: LUX.gold, zIndex: 30 },
  chipText: { color: LUX.pearl, fontWeight: "800", fontSize: 14 },
  row: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", marginBottom: 8 },
  rowOn: { borderColor: LUX.gold },
  rowText: { color: LUX.pearl, fontWeight: "700", flex: 1 },
  rowTick: { color: LUX.gold, fontSize: 12, fontWeight: "800", marginLeft: 8 },
  note: { color: "rgba(245,245,245,0.7)", fontSize: 12, marginTop: 4 },
});
