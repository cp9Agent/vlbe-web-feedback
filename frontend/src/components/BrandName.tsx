import { Image, StyleProp, StyleSheet, TextStyle } from "react-native";

import { LOGO, LOGO_ASPECT } from "@/src/components/GoldLogo";
import { useTheme } from "@/src/theme";

export const APP_NAME = "VlBΞ";

// Headers and small spots: the same liquid-gold glass logo as a still, highly legible image (no animation).
// Sized from the text style's fontSize so it drops in wherever the brand name used to be.
export function BrandName({ style, testID }: { style?: StyleProp<TextStyle>; testID?: string }) {
  const { scheme } = useTheme();
  const f = StyleSheet.flatten(style) || {};
  const h = (f.fontSize ?? 28) * 1.25;
  const { fontFamily, fontSize, color, textShadowColor, textShadowOffset, textShadowRadius, fontWeight, letterSpacing, lineHeight, ...layout } = f as any;
  return (
    <Image testID={testID} accessibilityRole="header" accessibilityLabel={APP_NAME} source={scheme === "light" ? LOGO.light : LOGO.dark}
      style={[layout, { height: h, width: h * LOGO_ASPECT, flex: undefined }]} resizeMode="contain" />
  );
}
