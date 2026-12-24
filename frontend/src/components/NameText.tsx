import { Text, TextProps, TextStyle } from "react-native";

import type { NameStyle } from "@/src/api";

// Font files loaded in app/_layout.tsx. Ids match the backend's NAME_FONTS.
export const NAME_FONTS: { id: string; label: string; family?: string }[] = [
  { id: "default", label: "Classic" },
  { id: "graffiti", label: "Graffiti", family: "Graffiti" },
  { id: "bungee", label: "Bubble", family: "Bungee" },
  { id: "pacifico", label: "Handwritten", family: "Pacifico" },
  { id: "pixel", label: "Pixel", family: "PressStart" },
  { id: "bangers", label: "Comic", family: "Bangers" },
  { id: "neon", label: "Retro neon", family: "Monoton" },
  { id: "lobster", label: "Retro script", family: "Lobster" },
];

// User-picked colors stay identical in light and dark mode (they're the user's own art).
export function nameTextStyle(st?: NameStyle | null): TextStyle {
  if (!st) return {};
  const fam = NAME_FONTS.find((f) => f.id === st.name_font)?.family;
  const glow = st.name_glow ? st.glow_color || st.name_color || "#E2B957" : undefined;
  return {
    ...(st.name_color ? { color: st.name_color } : {}),
    ...(fam ? { fontFamily: fam, fontWeight: "400" as const } : {}),
    ...(glow ? { textShadowColor: glow, textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } } : {}),
  };
}

export const handleTextStyle = (st?: NameStyle | null): TextStyle => ({
  ...(st?.handle_color ? { color: st.handle_color } : {}),
  ...(st?.handle_glow ? { textShadowColor: st.handle_color || "#FF6A00", textShadowRadius: 10, textShadowOffset: { width: 0, height: 0 } } : {}),
});

export function StyledName({ st, style, children, ...rest }: TextProps & { st?: NameStyle | null }) {
  const medal = (st as any)?.medal as string | undefined;
  return (
    <Text {...rest} style={[style, nameTextStyle(st)]}>
      {children}
      {!!medal && <Text testID="gifter-medal" accessibilityLabel={`Top gifter of @${(st as any)?.medal_host ?? ""} this week`} style={{ textShadowRadius: 0, fontFamily: undefined }}> {medal}</Text>}
    </Text>
  );
}

export function StyledHandle({ st, style, children, ...rest }: TextProps & { st?: NameStyle | null }) {
  return <Text {...rest} style={[style, handleTextStyle(st)]}>{children}</Text>;
}
