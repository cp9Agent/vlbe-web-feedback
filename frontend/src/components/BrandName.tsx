import { StyleProp, Text, TextStyle } from "react-native";

import { font } from "@/src/theme";

export const APP_NAME = "VlBΞ";

// The graffiti logo font only has capitals, so the lowercase "l" is drawn in the regular font.
export function BrandName({ style, testID }: { style?: StyleProp<TextStyle>; testID?: string }) {
  return (
    <Text style={style} testID={testID}>
      V<Text style={{ fontFamily: font, fontWeight: "900" }}>l</Text>BΞ
    </Text>
  );
}
