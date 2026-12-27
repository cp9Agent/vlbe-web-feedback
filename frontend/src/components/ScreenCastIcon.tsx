import { View } from "react-native";

import { Icon } from "@/src/components/ui";

/** VlBΞ ScreenCast icon: a display with broadcasting waves. */
export function ScreenCastIcon({ size = 24, color = "#F5C24A" }: { size?: number; color?: string }) {
  const display = Math.round(size * 0.82);
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View style={{ position: "absolute", left: 0, bottom: size * 0.12, transform: [{ rotate: "-90deg" }] }}>
        <Icon name="wifi-outline" size={size * 0.58} color={color} />
      </View>
      <View style={{ position: "absolute", right: 0, top: 0, borderRadius: size, padding: size * 0.08, backgroundColor: "rgba(245,194,74,0.14)" }}>
        <Icon name="radio-outline" size={size * 0.42} color={color} />
      </View>
      <View style={{ position: "absolute", right: size * 0.06, bottom: 0, borderRadius: 3, width: size * 0.42, height: size * 0.08, backgroundColor: color }} />
      <View style={{ position: "absolute", right: 0, bottom: 0, borderRadius: 3, width: size * 0.56, height: size * 0.52, borderWidth: Math.max(1.4, size * 0.08), borderColor: color, backgroundColor: "rgba(10,8,4,0.65)", alignItems: "center", justifyContent: "center" }}>
        <View style={{ width: size * 0.26, height: Math.max(1.4, size * 0.07), borderRadius: 2, backgroundColor: color }} />
      </View>
    </View>
  );
}
