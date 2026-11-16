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
  accent1: "#7CC400",
  accent2: "#E85D00",
  accent3: "#E0207F",
  accent4: "#F2C200",
  accent5: "#00A6DB",
  onAccent: "#000000",
  offsetShadow: "#111827",
  gradientA: "#C6FF00",
  gradientB: "#FF2E93",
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
  accent1: "#9FD600",
  accent2: "#E8650F",
  accent3: "#E0207F",
  accent4: "#E6C800",
  accent5: "#00BCD9",
  onAccent: "#000000",
  offsetShadow: "#9FD600",
  gradientA: "#C6FF00",
  gradientB: "#FF2E93",
};

export const defaultScheme = "light" satisfies ColorScheme;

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
  const pick = forced ?? system;
  const scheme: ColorScheme = (pick === "light" || pick === "dark") && themes[pick] ? pick : defaultScheme;
  return { scheme, colors: themes[scheme] ?? themes.light };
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
