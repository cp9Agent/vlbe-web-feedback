// Design tokens (keys match the "color" block of /app/design_guidelines.json).
// Plain key = background, `on` key = text/icon on top of it.
import { useMemo, useSyncExternalStore } from "react";
import { Appearance, Platform, StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from "react-native";

import { material, type Material, useGlass } from "@/src/glass/materials";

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

// Color schemes users can pick in Settings. They swap the accent colors; light/dark still applies.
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
// Limited-time holiday schemes: each unlocks for a few weeks a year (month/day windows, may wrap the new year).
export const SEASONAL: { id: string; label: string; from: [number, number]; to: [number, number]; colors: Accents }[] = [
  { id: "lunar", label: "Lunar New Year", from: [1, 15], to: [2, 20], colors: { accent1: "#E5484D", accent2: "#F5B301", accent3: "#C9372C", accent4: "#FFD36B", accent5: "#B8860B", logo: "#FF5F1F", gradientA: "#E5484D", gradientB: "#F5B301" } },
  { id: "valentine", label: "Valentine's", from: [2, 1], to: [2, 21], colors: { accent1: "#F27BA0", accent2: "#E0476E", accent3: "#C2185B", accent4: "#FFC2D4", accent5: "#B05C8A", logo: "#FF5F1F", gradientA: "#F7A1BB", gradientB: "#C2185B" } },
  { id: "spring", label: "Spring bloom", from: [3, 20], to: [4, 25], colors: { accent1: "#9ED49A", accent2: "#F7B2C4", accent3: "#B59CE6", accent4: "#F6E27A", accent5: "#7FC8E0", logo: "#FF5F1F", gradientA: "#B9E3B5", gradientB: "#F7B2C4" } },
  { id: "summer", label: "Summer fireworks", from: [6, 20], to: [7, 15], colors: { accent1: "#5B8DEF", accent2: "#E5484D", accent3: "#9AA7B4", accent4: "#F5D76E", accent5: "#3E6FB0", logo: "#FF5F1F", gradientA: "#5B8DEF", gradientB: "#E5484D" } },
  { id: "halloween", label: "Halloween", from: [10, 10], to: [11, 7], colors: { accent1: "#F28C28", accent2: "#8E5FA8", accent3: "#6BBF59", accent4: "#F5C04A", accent5: "#5A4A78", logo: "#FF5F1F", gradientA: "#F28C28", gradientB: "#5A4A78" } },
  { id: "harvest", label: "Autumn harvest", from: [11, 1], to: [11, 30], colors: { accent1: "#D98B3A", accent2: "#B5562F", accent3: "#9C6B3C", accent4: "#E3B566", accent5: "#7F8C4A", logo: "#FF5F1F", gradientA: "#E0A050", gradientB: "#8C4A2A" } },
  { id: "winter", label: "Winter holidays", from: [12, 1], to: [1, 7], colors: { accent1: "#5FAF6F", accent2: "#D9463E", accent3: "#7FB7D9", accent4: "#F2D16B", accent5: "#2F7A55", logo: "#FF5F1F", gradientA: "#5FAF6F", gradientB: "#D9463E" } },
];
const md = (d: Date) => (d.getMonth() + 1) * 100 + d.getDate();
export function seasonActive(x: { from: [number, number]; to: [number, number] }, d = new Date()) {
  const a = x.from[0] * 100 + x.from[1], b = x.to[0] * 100 + x.to[1], t = md(d);
  return a <= b ? t >= a && t <= b : t >= a || t <= b;
}
// Next date the window opens/closes (for "Unlocks Dec 1" / "Ends Nov 30" labels).
export function seasonDate(x: { from: [number, number]; to: [number, number] }, which: "from" | "to", d = new Date()) {
  const [m, day] = x[which];
  let dt = new Date(d.getFullYear(), m - 1, day);
  if (dt < new Date(d.getFullYear(), d.getMonth(), d.getDate())) dt = new Date(d.getFullYear() + 1, m - 1, day);
  return dt;
}

// Days until a date (0 = today)
export const daysUntil = (dt: Date, d = new Date()) => Math.round((dt.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
// Seasonal schemes fans gifted you stay unlocked all year
let gifted = new Set<string>();
export const isGifted = (id: string) => gifted.has(id);
export const seasonOpen = (x: { id: string; from: [number, number]; to: [number, number] }) => seasonActive(x) || gifted.has(x.id);
let wanted = "jewel";
export function setGiftedSchemes(ids: string[]) {
  gifted = new Set(ids);
  setPalette(wanted);
}

let palette = "jewel";
let custom: Accents | null = null;
let temp: Accents | null = null; // e.g. a streamer's scheme while watching their live (never saved)
export const getTempPalette = () => temp;
export function setTempPalette(p: Accents | null) {
  temp = p;
  listeners.forEach((fn) => fn());
}
let customLabel = "My custom";
export const getCustomLabel = () => customLabel;
// Five picked colors -> a full accent set (gradient from the 1st and 3rd; the logo stays neon orange).
export const accentsFrom = (five: string[]): Accents => ({ accent1: five[0], accent2: five[1], accent3: five[2], accent4: five[3], accent5: five[4],
  logo: "#FF5F1F", gradientA: five[0], gradientB: five[2] });
export const fiveOf = (a: Accents) => [a.accent1, a.accent2, a.accent3, a.accent4, a.accent5];
export const getCustomPalette = () => custom;
export function paletteColors(id: string): Accents | null {
  if (id === "custom") return custom;
  const s = SEASONAL.find((x) => x.id === id);
  if (s) return seasonOpen(s) ? s.colors : null;
  return PALETTES.find((p) => p.id === id)?.colors ?? null;
}
export const getPalette = () => palette;
export const subscribePalette = (fn: () => void) => subscribe(fn);
export function setPalette(id: string) {
  wanted = id;
  const season = SEASONAL.find((x) => x.id === id);
  palette = id === "custom" ? (custom ? "custom" : "jewel") : season ? (seasonOpen(season) ? id : "jewel") : PALETTES.some((p) => p.id === id) ? id : "jewel";
  listeners.forEach((fn) => fn());
}
export function setCustomPalette(five: string[] | null, label?: string) {
  custom = five ? accentsFrom(five) : null;
  if (label?.trim()) customLabel = label.trim().slice(0, 30);
  if (!custom && palette === "custom") palette = "jewel";
  listeners.forEach((fn) => fn());
}
// Theme colors for a given accent set (used by scheme previews without applying them).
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
  const tmp = useSyncExternalStore(subscribe, getTempPalette, getTempPalette);
  const pick = forced ?? system;
  const scheme: ColorScheme = (pick === "light" || pick === "dark") && themes[pick] ? pick : defaultScheme;
  const colors = useMemo(() => {
    const base = themes[scheme] ?? themes.light;
    if (tmp) return themedWith(base, tmp, scheme);
    if (pal === "jewel") return base;
    // Use the subscribed custom palette value directly so color edits recompute while "custom" stays selected.
    return themedWith(base, pal === "custom" ? cust : paletteColors(pal), scheme);
  }, [scheme, pal, cust, tmp]);
  return { scheme, colors };
}

// React Native 0.88 removed the public StyleSheet.NamedStyles type, so keep the local shape.
type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function makeStyles<T extends NamedStyles<T> | NamedStyles<any>>(
  factory: (colors: ThemeColors) => T & NamedStyles<any>,
): () => T {
  return function useStyles(): T {
    const { colors, scheme } = useTheme();
    const g = useGlass();
    return useMemo(() => StyleSheet.create(glassify(factory(colors), colors, material(g.mode, scheme))), [colors, scheme, g.mode]);
  };
}

// Liquid Glass everywhere: every screen's styles pass through here, so the old thick ink borders
// become hairline glass rims, bordered surfaces become tinted glass, and tight corners soften.
function glassify<T>(styles: T, c: ThemeColors, m: Material): T {
  const out: any = {};
  for (const [k, v] of Object.entries(styles as any)) {
    const st: any = v;
    if (!st || typeof st !== "object" || Array.isArray(st)) { out[k] = v; continue; }
    const n = { ...st };
    const ink = (col: any) => col === c.onSurface || col === c.brand || col === "#000" || col === "#000000";
    let bordered = false;
    if ((n.borderWidth ?? 0) >= 2 && ink(n.borderColor)) {
      n.borderWidth = 1; n.borderColor = m.edge; n.borderTopColor = m.edgeHi; bordered = true;
    }
    for (const side of ["Top", "Bottom", "Left", "Right"]) {
      if ((n[`border${side}Width`] ?? 0) >= 2 && ink(n[`border${side}Color`] ?? n.borderColor)) {
        n[`border${side}Width`] = StyleSheet.hairlineWidth; n[`border${side}Color`] = m.edge;
      }
    }
    if (bordered) {
      if (n.backgroundColor === c.surface || n.backgroundColor === c.surfaceSecondary) n.backgroundColor = m.fillSolid;
      if (typeof n.borderRadius === "number" && n.borderRadius < 14) n.borderRadius = 14;
    }
    // hard offset shadows ("3px 3px 0px ink") become soft depth; glows ("0px 0px 12px") stay
    if (typeof n.boxShadow === "string" && /^\s*-?[1-9]\d*px -?\d+px 0px/.test(n.boxShadow)) n.boxShadow = `0px 6px 18px ${m.shadow}`;
    if (n.textShadowRadius === 1 && n.textShadowOffset?.width >= 2) { n.textShadowColor = m.shadow; n.textShadowOffset = { width: 0, height: 2 }; n.textShadowRadius = 8; }
    out[k] = n;
  }
  return out;
}

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
export const radius = { sm: 6, md: 12, lg: 20, pill: 999 };
export const font = "PJS";
export const graffiti = "Graffiti";
export const mono = Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, Consolas, monospace" });

// VlBΞ Liquid Glass brand palette (identical in light and dark: these are material/brand colors).
export const BRAND = {
  obsidian: "#08080C",
  gold: "#D4AF37",
  liquidGold: "#FFD700",
  platinum: "#E5E4E2",
  pearl: "#F8F8FF",
  violet: "#9B7BFF",
  ice: "#B8E8FF",
};
