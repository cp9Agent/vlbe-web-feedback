import { StyleSheet, View } from "react-native";

import { Icon } from "@/src/components/ui";

// Gold stays gold in light and dark mode.
const SHADOW = "#7A5A12";
const GOLD = "#E2B04A";
const SHINE = "#FFF0B3";

// 3D gold ribbon shown next to a live's security members (when they join and when they comment).
export function GoldRibbon({ size = 14, testID }: { size?: number; testID?: string }) {
  return (
    <View testID={testID} style={{ width: size + 2, height: size + 2 }}>
      <View style={[StyleSheet.absoluteFill, { left: 1.5, top: 1.5 }]}><Icon name="ribbon" size={size} color={SHADOW} /></View>
      <View style={StyleSheet.absoluteFill}><Icon name="ribbon" size={size} color={GOLD} /></View>
      <View style={[StyleSheet.absoluteFill, { opacity: 0.55, left: -0.5, top: -0.5 }]}><Icon name="ribbon-outline" size={size} color={SHINE} /></View>
    </View>
  );
}
