import MaskedViewBase from "@react-native-masked-view/masked-view";
import { Asset } from "expo-asset";
import { DeviceMotion } from "expo-sensors";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { GestureResponderEvent, Image, Platform, Pressable, StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation, Easing, interpolate, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming,
} from "react-native-reanimated";

import { useLogoMotion } from "@/src/brandMotion";
import { useTheme } from "@/src/theme";

// Rendered from the original VlBΞ lettering by scripts/brand/build_logo.py (3D bevel, specular gold, iridescent glass).
export const LOGO = { dark: require("../../assets/brand/app/logo-dark.png"), light: require("../../assets/brand/app/logo-light.png"), mask: require("../../assets/brand/app/logo-mask.png") };
export const LOGO_ASPECT = 1.7661;

// Material colours are part of the logo itself, so they are the same in light and dark mode.
const MaskedView = MaskedViewBase as unknown as React.ComponentType<any>; // its class typings clash with React 19 JSX types

const MOLTEN = ["rgba(255,214,110,0)", "rgba(255,236,170,0.9)", "rgba(214,140,20,0.2)", "rgba(255,200,80,0.75)", "rgba(255,214,110,0)"] as const;
const IRIDESCENT = ["rgba(247,231,206,0)", "rgba(232,165,152,0.85)", "rgba(229,228,226,0.6)", "rgba(167,139,250,0.85)", "rgba(96,165,250,0.85)", "rgba(247,231,206,0)"] as const;
const SWEEP = ["rgba(255,255,255,0)", "rgba(255,250,232,0.95)", "rgba(255,255,255,0)"] as const;

function Masked({ w, h, children }: { w: number; h: number; children: React.ReactNode }) {
  if (Platform.OS === "web") { // browsers: CSS mask with the logo's own alpha
    const uri = Asset.fromModule(LOGO.mask).uri;
    const m = { WebkitMaskImage: `url(${uri})`, maskImage: `url(${uri})`, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" } as any;
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: "hidden" }, m]}>{children}</View>;
  }
  return (
    <MaskedView pointerEvents="none" style={StyleSheet.absoluteFill} maskElement={<Image source={LOGO.mask} style={{ width: w, height: h }} resizeMode="stretch" />}>
      <View style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}>{children}</View>
    </MaskedView>
  );
}

/** Hero logo: liquid gold flowing inside, tilt/touch/cursor holographic parallax, light sweeps, pulse and a tap ripple. */
export function GoldLogo({ width, testID, style }: { width: number; testID?: string; style?: StyleProp<ViewStyle> }) {
  const { scheme } = useTheme();
  const motion = useLogoMotion();
  const h = width / LOGO_ASPECT;
  const flow = useSharedValue(0);
  const sweep = useSharedValue(0);
  const pulse = useSharedValue(0);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const rip = useSharedValue(1);
  const [ripAt, setRipAt] = useState({ x: width / 2, y: h / 2 });

  useEffect(() => {
    if (motion !== "full") {
      [flow, sweep, pulse].forEach((v) => cancelAnimation(v));
      tx.value = withTiming(0); ty.value = withTiming(0);
      return;
    }
    flow.value = 0;
    flow.value = withRepeat(withTiming(1, { duration: 7000, easing: Easing.linear }), -1, false); // one full period → seamless
    sweep.value = 0;
    sweep.value = withRepeat(withSequence(withDelay(3800, withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.cubic) })), withTiming(0, { duration: 0 })), -1, false);
    pulse.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.inOut(Easing.sin) }), -1, true);
    if (Platform.OS === "web") return;
    // Holographic reflections follow the phone's tilt (gyroscope), ~20 updates a second, only while visible.
    let sub: { remove: () => void } | null = null;
    DeviceMotion.isAvailableAsync().then((ok) => {
      if (!ok) return;
      DeviceMotion.setUpdateInterval(50);
      sub = DeviceMotion.addListener((m) => {
        const r = m.rotation;
        if (!r) return;
        tx.value = withSpring(Math.max(-1, Math.min(1, r.gamma / 0.5)), { damping: 18 });
        ty.value = withSpring(Math.max(-1, Math.min(1, (r.beta - 0.7) / 0.5)), { damping: 18 });
      });
    }).catch(() => {});
    return () => sub?.remove();
  }, [motion, flow, sweep, pulse, tx, ty]);

  const tilt = useAnimatedStyle(() => ({
    transform: [{ perspective: 700 }, { rotateY: `${tx.value * 9}deg` }, { rotateX: `${-ty.value * 7}deg` }, { scale: 1 + pulse.value * 0.012 }],
  }));
  const glow = useAnimatedStyle(() => ({ opacity: 0.32 + pulse.value * 0.33, transform: [{ scale: 1.02 + pulse.value * 0.025 }] }));
  const flowSt = useAnimatedStyle(() => ({ transform: [{ translateX: -flow.value * width }] }));
  const iriSt = useAnimatedStyle(() => ({ opacity: 0.18 + Math.abs(tx.value) * 0.22 + Math.abs(ty.value) * 0.12, transform: [{ translateX: -width * 0.5 + tx.value * width * 0.35 }, { translateY: ty.value * h * 0.15 }] }));
  const sweepSt = useAnimatedStyle(() => ({ opacity: sweep.value > 0 && sweep.value < 1 ? 1 : 0, transform: [{ translateX: interpolate(sweep.value, [0, 1], [-width * 0.45, width * 1.15]) }, { rotate: "18deg" }] }));
  const ripSt = useAnimatedStyle(() => ({ opacity: (1 - rip.value) * 0.6, transform: [{ scale: 0.05 + rip.value * 2.2 }] }));

  const move = (x: number, y: number) => {
    tx.value = withSpring(Math.max(-1, Math.min(1, (x / width) * 2 - 1)), { damping: 16 });
    ty.value = withSpring(Math.max(-1, Math.min(1, (y / h) * 2 - 1)), { damping: 16 });
  };
  const release = () => { if (Platform.OS === "web") { tx.value = withSpring(0); ty.value = withSpring(0); } };
  const tap = (e: GestureResponderEvent) => {
    const { locationX, locationY } = e.nativeEvent;
    setRipAt({ x: locationX, y: locationY });
    rip.value = 0;
    rip.value = withTiming(1, { duration: motion === "full" ? 750 : 1, easing: Easing.out(Easing.quad) });
  };
  const pointer = Platform.OS === "web"
    ? ({ onPointerMove: (e: any) => move(e.nativeEvent.offsetX ?? e.nativeEvent.locationX ?? 0, e.nativeEvent.offsetY ?? e.nativeEvent.locationY ?? 0), onPointerLeave: release } as any)
    : {};
  const base = scheme === "light" ? LOGO.light : LOGO.dark;
  const R = width * 0.5;

  return (
    <Pressable testID={testID} accessibilityRole="image" accessibilityLabel="VlBΞ" onPressIn={tap}
      onTouchMove={(e) => move(e.nativeEvent.locationX, e.nativeEvent.locationY)} onTouchEnd={() => { tx.value = withSpring(0); ty.value = withSpring(0); }}
      style={[{ width, height: h }, style]} {...pointer}>
      <Animated.View style={[{ width, height: h }, tilt]} pointerEvents="none">
        {scheme !== "light" && <Animated.Image source={LOGO.dark} blurRadius={Platform.OS === "web" ? 0 : 14} style={[{ position: "absolute", left: 0, top: 0, width, height: h }, glow, Platform.OS === "web" && ({ filter: "blur(14px)" } as any)]} resizeMode="stretch" />}
        <Image source={base} style={{ width, height: h }} resizeMode="stretch" />
        {motion === "full" && (
          <Masked w={width} h={h}>
            <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: width * 2, opacity: 0.3 }, flowSt]}>
              <LinearGradient colors={[...MOLTEN, ...MOLTEN.slice(1)] as any} start={{ x: 0, y: 0.35 }} end={{ x: 1, y: 0.65 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Animated.View style={[{ position: "absolute", top: -h * 0.2, bottom: -h * 0.2, left: 0, width: width * 2 }, iriSt]}>
              <LinearGradient colors={IRIDESCENT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.4 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
            <Animated.View style={[{ position: "absolute", top: -h * 0.4, bottom: -h * 0.4, left: 0, width: width * 0.22 }, sweepSt]}>
              <LinearGradient colors={SWEEP} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
            </Animated.View>
          </Masked>
        )}
        <Masked w={width} h={h}>
          <Animated.View style={[{ position: "absolute", left: ripAt.x - R, top: ripAt.y - R, width: R * 2, height: R * 2, borderRadius: R, borderWidth: R * 0.12, borderColor: "rgba(255,247,220,0.9)", backgroundColor: "rgba(255,226,140,0.25)" }, ripSt]} />
        </Masked>
      </Animated.View>
    </Pressable>
  );
}

/** Lightweight animated logo for loading screens (soft golden pulse only). */
export function LogoLoader({ width = 150 }: { width?: number }) {
  const { scheme } = useTheme();
  const motion = useLogoMotion();
  const p = useSharedValue(0);
  useEffect(() => {
    if (motion !== "full") { cancelAnimation(p); p.value = 0.5; return; }
    p.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) }), -1, true);
  }, [motion, p]);
  const st = useAnimatedStyle(() => ({ opacity: 0.55 + p.value * 0.45, transform: [{ scale: 0.97 + p.value * 0.04 }] }));
  return (
    <View testID="logo-loader" accessibilityLabel="Loading" style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <Animated.Image source={scheme === "light" ? LOGO.light : LOGO.dark} style={[{ width, height: width / LOGO_ASPECT }, st]} resizeMode="stretch" />
    </View>
  );
}
