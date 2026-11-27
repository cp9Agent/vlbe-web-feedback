// Design tokens (keys match the "color" block of /app/design_guidelines.json).
// Plain key = background, `on` key = text/icon on top of it.
import { useMemo, useSyncExternalStore } from "react";
import { Appearance, Platform, StyleSheet, useColorScheme } from "react-native";

export type ColorScheme = "light" | "dark";

const light = {
  surface: "#FFFFFF",
  onSurface: "#111827",
  surfaceSecondary: "#F9FAFB",
  onSurfaceSecondary: "#374151",
  surfaceTertiary: "#F3F4F6",
  onSurfaceTertiary: "#4B5563",
  surfaceInverse: "#0D0D12",
  onSurfaceInverse: "#FFFFFF",
  muted: "#6B7280",
  brand: "#000000",
  onBrand: "#FFFFFF",
  brandPrimary: "#000000",
  onBrandPrimary: "#FFFFFF",
  brandSecondary: "#F3F4F6",
  onBrandSecondary: "#111827",
  brandTertiary: "#F3F4F6",
  onBrandTertiary: "#111827",
  success: "#15803D",
  onSuccess: "#FFFFFF",
  warning: "#B45309",
  onWarning: "#FFFFFF",
  error: "#B91C1C",
  onError: "#FFFFFF",
  info: "#1D4ED8",
  onInfo: "#FFFFFF",
  border: "#E5E7EB",
  borderStrong: "#D1D5DB",
  divider: "#F3F4F6",
  live: "#EF4444",
  onLive: "#FFFFFF",
  scrim: "rgba(0,0,0,0.55)",
  accent1: "#7FAF6A",
  accent2: "#D9804F",
  accent3: "#CC6685",
  accent4: "#D9AE45",
  accent5: "#4F9AB3",
  onAccent: "#000000",
  offsetShadow: "#111827",
  gradientA: "#A9C99A",
  gradientB: "#D98AA2",
  logo: "#FF5F1F",
};

export type ThemeColors = typeof light;

const dark: ThemeColors = {
  surface: "#0D0D12",
  onSurface: "#F9FAFB",
  surfaceSecondary: "#1C1C24",
  onSurfaceSecondary: "#D1D5DB",
  surfaceTertiary: "#282833",
  onSurfaceTertiary: "#9CA3AF",
  surfaceInverse: "#FFFFFF",
  onSurfaceInverse: "#111827",
  muted: "#6B7280",
  brand: "#000000",
  onBrand: "#FFFFFF",
  brandPrimary: "#2A2A33",
  onBrandPrimary: "#FFFFFF",
  brandSecondary: "#1C1C24",
  onBrandSecondary: "#FFFFFF",
  brandTertiary: "#1C1C24",
  onBrandTertiary: "#E5E7EB",
  success: "#22C55E",
  onSuccess: "#000000",
  warning: "#F59E0B",
  onWarning: "#000000",
  error: "#EF4444",
  onError: "#FFFFFF",
  info: "#3B82F6",
  onInfo: "#FFFFFF",
  border: "#282833",
  borderStrong: "#3F3F46",
  divider: "#1F1F2E",
  live: "#EF4444",
  onLive: "#FFFFFF",
  scrim: "rgba(0,0,0,0.55)",
  accent1: "#8DBB78",
  accent2: "#E08D5E",
  accent3: "#D77593",
  accent4: "#E2B957",
  accent5: "#5FAAC2",
  onAccent: "#000000",
  offsetShadow: "#8DBB78",
  gradientA: "#A9C99A",
  gradientB: "#D98AA2",
  logo: "#FF5F1F",
};

export const defaultScheme = "light" satisfies ColorScheme;

// Colour schemes users can pick in Settings. They swap the accent colours; light/dark still applies.
type Accents = Pick<ThemeColors, "accent1" | "accent2" | "accent3" | "accent4" | "accent5" | "logo" | "gradientA" | "gradientB">;
export const PALETTES: { id: string; label: string; colors: Accents }[] = [
  { id: "jewel", label: "Muted jewel", colors: { accent1: "#7FAF6A", accent2: "#D9804F", accent3: "#CC6685", accent4: "#D9AE45", accent5: "#4F9AB3", logo: "#FF5F1F", gradientA: "#A9C99A", gradientB: "#D98AA2" } },
  { id: "ocean", label: "Ocean", colors: { accent1: "#5BA4A4", accent2: "#6F8FCF", accent3: "#8C7BC9", accent4: "#9CC6D9", accent5: "#3F7FA8", logo: "#FF5F1F", gradientA: "#9CC6D9", gradientB: "#8C7BC9" } },
  { id: "sunset", label: "Sunset", colors: { accent1: "#E39A5B", accent2: "#D9695F", accent3: "#C9608F", accent4: "#E8C26A", accent5: "#9A6FB0", logo: "#FF5F1F", gradientA: "#E8C26A", gradientB: "#C9608F" } },
  { id: "forest", label: "Forest", colors: { accent1: "#6E9A5C", accent2: "#B5835A", accent3: "#A86B6B", accent4: "#C9B66A", accent5: "#5E8C7D", logo: "#FF5F1F", gradientA: "#A9C18F", gradientB: "#C9B66A" } },
  { id: "berry", label: "Berry", colors: { accent1: "#B2668F", accent2: "#D07A7A", accent3: "#8E5FA8", accent4: "#D9A3B8", accent5: "#6A79B5", logo: "#FF5F1F", gradientA: "#D9A3B8", gradientB: "#8E5FA8" } },
  { id: "neon", label: "Classic neon", colors: { accent1: "#9FD600", accent2: "#E8650F", accent3: "#E0207F", accent4: "#E6C800", accent5: "#00BCD9", logo: "#FF5F1F", gradientA: "#C6FF00", gradientB: "#FF2E93" } },
  // Bolder, darker-toned schemes (still light enough for black text on accent buttons)
  { id: "gunmetal", label: "Gunmetal", colors: { accent1: "#8A99A8", accent2: "#B0703C", accent3: "#6F7F8F", accent4: "#C2A15A", accent5: "#5C88A8", logo: "#FF5F1F", gradientA: "#9AA7B4", gradientB: "#4E5A66" } },
  { id: "navy", label: "Midnight navy", colors: { accent1: "#5D86C4", accent2: "#C9A04A", accent3: "#7A8FB8", accent4: "#9FB4D6", accent5: "#3E6FB0", logo: "#FF5F1F", gradientA: "#6E93CC", gradientB: "#22345A" } },
  { id: "tactical", label: "Tactical olive", colors: { accent1: "#8C9A5B", accent2: "#B08B57", accent3: "#7D7A55", accent4: "#C4B27A", accent5: "#6F8A6A", logo: "#FF5F1F", gradientA: "#A3AE76", gradientB: "#4B5233" } },
  { id: "carbon", label: "Racing carbon", colors: { accent1: "#E0473C", accent2: "#A9AEB5", accent3: "#C9372C", accent4: "#F2B134", accent5: "#7D8590", logo: "#FF5F1F", gradientA: "#E25A4F", gradientB: "#2A2D31" } },
  { id: "bourbon", label: "Leather & bourbon", colors: { accent1: "#C08A4E", accent2: "#A0634A", accent3: "#8E6B4F", accent4: "#D9B26F", accent5: "#7F8C6A", logo: "#FF5F1F", gradientA: "#CB9A61", gradientB: "#5A3A25" } },
  { id: "arctic", label: "Arctic steel", colors: { accent1: "#6FA8C9", accent2: "#9BB3C4", accent3: "#5E86A3", accent4: "#B8D3E3", accent5: "#4A7C9E", logo: "#FF5F1F", gradientA: "#8FBCD6", gradientB: "#2F4A5E" } },
];
let palette = "jewel";
let custom: Accents | null = null;
let customLabel = "My custom";
export const getCustomLabel = () => customLabel;
// Five picked colours -> a full accent set (gradient from the 1st and 3rd; the logo stays neon orange).
export const accentsFrom = (five: string[]): Accents => ({ accent1: five[0], accent2: five[1], accent3: five[2], accent4: five[3], accent5: five[4],
  logo: "#FF5F1F", gradientA: five[0], gradientB: five[2] });
export const fiveOf = (a: Accents) => [a.accent1, a.accent2, a.accent3, a.accent4, a.accent5];
export const getCustomPalette = () => custom;
export function paletteColors(id: string): Accents | null {
  if (id === "custom") return custom;
  return PALETTES.find((p) => p.id === id)?.colors ?? null;
}
export const getPalette = () => palette;
export const subscribePalette = (fn: () => void) => subscribe(fn);
export function setPalette(id: string) {
  palette = id === "custom" ? (custom ? "custom" : "jewel") : PALETTES.some((p) => p.id === id) ? id : "jewel";
  listeners.forEach((fn) => fn());
}
export function setCustomPalette(five: string[] | null, label?: string) {
  custom = five ? accentsFrom(five) : null;
  if (label?.trim()) customLabel = label.trim().slice(0, 30);
  if (!custom && palette === "custom") palette = "jewel";
  listeners.forEach((fn) => fn());
}
// Theme colours for a given accent set (used by scheme previews without applying them).
export function themedWith(base: ThemeColors, p: Accents | null, scheme: ColorScheme): ThemeColors {
  if (!p) return base;
  // Text on accent buttons: white on dark accents (custom/shared schemes), black otherwise
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(p.accent1.slice(i, i + 2), 16) / 255);
  const onAccent = 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.42 ? "#FFFFFF" : base.onAccent;
  return { ...base, ...p, onAccent, ...(scheme === "dark" ? { offsetShadow: p.accent1 } : {}) };
}

export const themes: { light: ThemeColors; dark?: ThemeColors } = { light, dark };

// In-app override (Settings > Appearance). Works on web too, where Appearance.setColorScheme is a no-op.
let override: ColorScheme | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

export function setColorScheme(scheme: ColorScheme | null) {
  override = scheme;
  listeners.forEach((fn) => fn());
  Appearance.setColorScheme?.(scheme ?? "unspecified");
}

export function useTheme(): { scheme: ColorScheme; colors: ThemeColors } {
  const system = useColorScheme();
  const forced = useSyncExternalStore(subscribe, () => override, () => override);
  const pal = useSyncExternalStore(subscribe, getPalette, getPalette);
  const cust = useSyncExternalStore(subscribe, getCustomPalette, getCustomPalette);
  const pick = forced ?? system;
  const scheme: ColorScheme = (pick === "light" || pick === "dark") && themes[pick] ? pick : defaultScheme;
  const colors = useMemo(() => {
    const base = themes[scheme] ?? themes.light;
    return pal === "jewel" ? base : themedWith(base, paletteColors(pal), scheme);
  }, [scheme, pal, cust]);
  return { scheme, colors };
}

export function makeStyles<T extends StyleSheet.NamedStyles<T> | StyleSheet.NamedStyles<any>>(
  factory: (colors: ThemeColors) => T & StyleSheet.NamedStyles<any>,
): () => T {
  return function useStyles(): T {
    const { colors } = useTheme();
    return useMemo(() => StyleSheet.create(factory(colors)), [colors]);
  };
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 6, md: 12, lg: 20, pill: 999 };
export const font = "PJS";
export const graffiti = "Graffiti";
export const mono = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, Consolas, monospace" });
