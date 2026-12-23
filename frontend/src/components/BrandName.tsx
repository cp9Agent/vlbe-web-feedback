import MaskedView from "@react-native-masked-view/masked-view";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect } from "react";
import { AccessibilityInfo, Platform, StyleProp, Text, TextStyle, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { font } from "@/src/theme";

export const APP_NAME = "VlBΞ";

// Liquid-glass holographic gold (same in light and dark themes): deep gold → champagne → iridescent pink/teal glints.
const GOLD = ["#8C6A1F", "#E8C35A", "#FFF4C8", "#F7D774", "#C9A2FF", "#9FF2E3", "#F2C14E", "#8C6A1F"] as const;

const WEB_GOLD = {
  backgroundImage: `linear-gradient(110deg, ${GOLD.join(", ")})`, backgroundSize: "300% 100%", WebkitBackgroundClip: "text", backgroundClip: "text",
  color: "transparent", WebkitTextFillColor: "transparent", animationDuration: "3.6s", animationIterationCount: "infinite", animationDirection: "alternate",
  animationKeyframes: [{ "0%": { backgroundPosition: "0% 50%" }, "100%": { backgroundPosition: "100% 50%" } }],
};

function Word({ style }: { style?: StyleProp<TextStyle> }) {
  return (
    <Text style={style}>
      V<Text style={{ fontFamily: font, fontWeight: "900" }}>l</Text>BΞ
    </Text>
  );
}

// The graffiti logo font only has capitals, so the lowercase "l" is drawn in the regular font.
// A slow shimmer sweeps the holographic gradient across the letters (static when Reduce Motion is on).
export function BrandName({ style, testID }: { style?: StyleProp<TextStyle>; testID?: string }) {
  const x = useSharedValue(0);
  useEffect(() => {
    let on = true;
    AccessibilityInfo.isReduceMotionEnabled().then((r) => {
      if (on && !r) x.value = withRepeat(withTiming(1, { duration: 3600, easing: Easing.inOut(Easing.quad) }), -1, true);
    }).catch(() => {});
    return () => { on = false; };
  }, [x]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ translateX: -120 + x.value * 120 }] }));
  if (Platform.OS === "web") { // browsers: gradient-clipped text with a CSS shimmer
    return (
      <Text testID={testID} accessibilityLabel={APP_NAME} style={[style, WEB_GOLD as any]}>
        V<Text style={[{ fontFamily: font, fontWeight: "900" }, WEB_GOLD as any]}>l</Text>BΞ
      </Text>
    );
  }
  return (
    <MaskedView testID={testID} accessibilityLabel={APP_NAME} maskElement={<Word style={[style, { color: "#000" }]} />}>
      <Word style={[style, { opacity: 0 }]} />
      <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, overflow: "hidden" }} pointerEvents="none">
        <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: "300%" }, sweep]}>
          <LinearGradient colors={GOLD} start={{ x: 0, y: 0.2 }} end={{ x: 1, y: 0.8 }} style={{ flex: 1 }} />
        </Animated.View>
        {/* glassy top highlight */}
        <LinearGradient colors={["rgba(255,255,255,0.55)", "rgba(255,255,255,0)"]} style={{ position: "absolute", left: 0, right: 0, top: 0, height: "45%" }} />
      </View>
    </MaskedView>
  );
}
