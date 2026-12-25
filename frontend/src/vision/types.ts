// VlBΞ Vision: one settings object drives all three camera engines (web WebGL, iOS Core Image, Android OpenGL).
// Every effect is applied to the real outgoing camera track, so viewers and guests see exactly what you see.
import type { IoniconsIconName } from "@react-native-vector-icons/ionicons";

export type LightKind = "none" | "ring" | "studio" | "rgb" | "cinematic";
export type BgMode = "none" | "blur" | "image" | "color";
export type FxKind = "none" | "aura" | "fire" | "lightning" | "smoke" | "sparkle";

export type Vision = {
  on: boolean; // master switch: off = the untouched camera feed
  grade: string; gradeAmt: number; // cinematic colour grade (3D LUT) + strength 0-100
  exposure: number; contrast: number; saturation: number; warmth: number; // -100..100
  sharpen: number; denoise: number; vignette: number; hdr: number; // 0..100
  autoLow: boolean; // automatic low-light / exposure correction
  // appearance-changing (all 0 = off by default)
  smooth: number; blemish: number; eyes: number; teeth: number; lips: number; lipColor: string; blush: number;
  light: LightKind; lightAmt: number; lightAngle: number; lightColor: string; lightColor2: string; shadows: number;
  bg: BgMode; bgAmt: number; bgUrl: string | null; bgColor: string; bgMatch: number; depth: number;
  fx: FxKind; fxAmt: number; fxColor: string;
};

export const DEFAULT_VISION: Vision = {
  on: true, grade: "none", gradeAmt: 70,
  exposure: 0, contrast: 0, saturation: 0, warmth: 0, sharpen: 0, denoise: 0, vignette: 0, hdr: 0, autoLow: false,
  smooth: 0, blemish: 0, eyes: 0, teeth: 0, lips: 0, lipColor: "#B4234A", blush: 0,
  light: "none", lightAmt: 60, lightAngle: 315, lightColor: "#FFE8C2", lightColor2: "#3AA0FF", shadows: 30,
  bg: "none", bgAmt: 70, bgUrl: null, bgColor: "#0B0B0F", bgMatch: 40, depth: 0,
  fx: "none", fxAmt: 60, fxColor: "#F5C451",
};

/** Colour grades: split-tone shadows/highlights, contrast, saturation, warmth, fade. Each engine turns this into a 3D LUT. */
export type Grade = { id: string; name: string; sh: [number, number, number]; hi: [number, number, number]; con: number; sat: number; warm: number; fade: number; swatch: [string, string] };
export const GRADES: Grade[] = [
  { id: "none", name: "Original", sh: [0, 0, 0], hi: [0, 0, 0], con: 1, sat: 1, warm: 0, fade: 0, swatch: ["#3F3F46", "#18181B"] },
  { id: "obsidian", name: "Obsidian Gold", sh: [-0.02, -0.01, 0.02], hi: [0.07, 0.04, -0.04], con: 1.18, sat: 0.85, warm: 0.2, fade: 0.02, swatch: ["#0B0B0F", "#D4AF37"] },
  { id: "blockbuster", name: "Blockbuster", sh: [-0.04, 0.03, 0.07], hi: [0.08, 0.03, -0.05], con: 1.15, sat: 1.05, warm: 0.1, fade: 0, swatch: ["#0E7490", "#F97316"] },
  { id: "film", name: "Film 35", sh: [0.02, 0.01, 0.03], hi: [0.05, 0.03, -0.02], con: 0.95, sat: 0.9, warm: 0.25, fade: 0.07, swatch: ["#A16207", "#FDE68A"] },
  { id: "noir", name: "Noir", sh: [0, 0, 0], hi: [0, 0, 0], con: 1.3, sat: 0, warm: 0, fade: 0.03, swatch: ["#111111", "#E5E5E5"] },
  { id: "crystal", name: "Crystal", sh: [0, 0.01, 0.04], hi: [-0.01, 0.01, 0.03], con: 1.05, sat: 1.05, warm: -0.2, fade: 0, swatch: ["#E0F2FE", "#93C5FD"] },
  { id: "velvet", name: "Velvet Rose", sh: [0.03, -0.01, 0.02], hi: [0.06, 0.01, 0.02], con: 1.02, sat: 0.95, warm: 0.1, fade: 0.04, swatch: ["#9F1239", "#FBCFE8"] },
  { id: "neon", name: "Neon Night", sh: [0.03, -0.02, 0.09], hi: [-0.03, 0.06, 0.07], con: 1.2, sat: 1.25, warm: -0.15, fade: 0, swatch: ["#7E22CE", "#22D3EE"] },
  { id: "moon", name: "Moonlight", sh: [-0.02, 0.0, 0.06], hi: [-0.02, 0.01, 0.05], con: 1.08, sat: 0.7, warm: -0.35, fade: 0.03, swatch: ["#1E3A8A", "#CBD5E1"] },
  { id: "golden", name: "Golden Hour", sh: [0.03, 0.0, -0.03], hi: [0.09, 0.05, -0.04], con: 1.05, sat: 1.1, warm: 0.45, fade: 0.02, swatch: ["#F59E0B", "#F472B6"] },
  { id: "holo", name: "Holo Prism", sh: [0.04, -0.02, 0.07], hi: [-0.02, 0.05, 0.06], con: 1.1, sat: 1.3, warm: 0, fade: 0.02, swatch: ["#F0ABFC", "#67E8F9"] },
];
export const gradeById = (id: string) => GRADES.find((g) => g.id === id) ?? GRADES[0];

/** Studio categories in the order the streamer sees them. */
export const CATEGORIES = ["Beauty", "Facial Enhancement", "Makeup", "Cinematic", "Virtual Lighting", "3D AR Effects", "Green Screen", "Animated Backgrounds", "Favorites", "Custom Filters"] as const;
export type Category = (typeof CATEGORIES)[number];

/** A one-tap look. `patch` is merged into the current settings, so looks from different categories stack (VlBΞ Fusion). */
export type Look = { id: string; name: string; cat: Category; icon: IoniconsIconName; swatch: [string, string]; patch: Partial<Vision>; needs?: "face" | "person" };

export const LOOKS: Look[] = [
  { id: "b_natural", name: "Natural", cat: "Beauty", icon: "leaf-outline", swatch: ["#FBCFE8", "#FDE68A"], patch: { smooth: 30, blemish: 20 } },
  { id: "b_soft", name: "Soft Skin", cat: "Beauty", icon: "water-outline", swatch: ["#FECDD3", "#E0E7FF"], patch: { smooth: 55, blemish: 40 } },
  { id: "b_studio", name: "Studio", cat: "Beauty", icon: "sparkles-outline", swatch: ["#FFF1F2", "#FDE68A"], patch: { smooth: 45, blemish: 45, sharpen: 15, denoise: 20 } },
  { id: "f_eyes", name: "Bright Eyes", cat: "Facial Enhancement", icon: "eye-outline", swatch: ["#E0F2FE", "#A5F3FC"], patch: { eyes: 55 }, needs: "face" },
  { id: "f_teeth", name: "White Smile", cat: "Facial Enhancement", icon: "happy-outline", swatch: ["#F8FAFC", "#E2E8F0"], patch: { teeth: 50 }, needs: "face" },
  { id: "f_clear", name: "Clear Skin", cat: "Facial Enhancement", icon: "shield-checkmark-outline", swatch: ["#FDF2F8", "#FCE7F3"], patch: { blemish: 70 } },
  { id: "m_rose", name: "Rose Lips", cat: "Makeup", icon: "heart-outline", swatch: ["#E11D48", "#FDA4AF"], patch: { lips: 45, lipColor: "#C2185B" }, needs: "face" },
  { id: "m_berry", name: "Berry", cat: "Makeup", icon: "heart", swatch: ["#7F1D1D", "#BE185D"], patch: { lips: 55, lipColor: "#7B1E3A" }, needs: "face" },
  { id: "m_nude", name: "Nude Glow", cat: "Makeup", icon: "flower-outline", swatch: ["#D6A28A", "#F5D0C5"], patch: { lips: 35, lipColor: "#B5735E", blush: 25 }, needs: "face" },
  { id: "m_blush", name: "Blush", cat: "Makeup", icon: "rose-outline", swatch: ["#FDA4AF", "#FECDD3"], patch: { blush: 40 }, needs: "face" },
  ...GRADES.filter((g) => g.id !== "none").map((g): Look => ({ id: `c_${g.id}`, name: g.name, cat: "Cinematic", icon: "film-outline", swatch: g.swatch, patch: { grade: g.id } })),
  { id: "c_hdr", name: "HDR Pop", cat: "Cinematic", icon: "contrast-outline", swatch: ["#0F172A", "#FDE68A"], patch: { hdr: 55, sharpen: 20 } },
  { id: "c_night", name: "Low-light Fix", cat: "Cinematic", icon: "moon-outline", swatch: ["#1E1B4B", "#FDE68A"], patch: { autoLow: true, denoise: 45 } },
  { id: "c_dof", name: "Depth of Field", cat: "Cinematic", icon: "aperture-outline", swatch: ["#334155", "#E2E8F0"], patch: { depth: 55 }, needs: "person" },
  { id: "l_ring", name: "Ring Light", cat: "Virtual Lighting", icon: "radio-button-on-outline", swatch: ["#FFFFFF", "#FFE8C2"], patch: { light: "ring", lightColor: "#FFF4E0" } },
  { id: "l_studio", name: "Studio Key", cat: "Virtual Lighting", icon: "bulb-outline", swatch: ["#FDE68A", "#1F2937"], patch: { light: "studio", lightColor: "#FFE8C2", shadows: 40 } },
  { id: "l_rgb", name: "RGB Neon", cat: "Virtual Lighting", icon: "color-palette-outline", swatch: ["#EC4899", "#3B82F6"], patch: { light: "rgb", lightColor: "#FF3EA5", lightColor2: "#2F7BFF" } },
  { id: "l_cine", name: "Cinematic", cat: "Virtual Lighting", icon: "videocam-outline", swatch: ["#F59E0B", "#0E7490"], patch: { light: "cinematic", lightColor: "#FFB36B", lightColor2: "#3AA0FF", shadows: 55 } },
  { id: "x_aura", name: "Gold Aura", cat: "3D AR Effects", icon: "sunny-outline", swatch: ["#F5C451", "#7C2D12"], patch: { fx: "aura", fxColor: "#F5C451" }, needs: "person" },
  { id: "x_fire", name: "Fire", cat: "3D AR Effects", icon: "flame-outline", swatch: ["#F97316", "#DC2626"], patch: { fx: "fire", fxColor: "#FF7A1A" }, needs: "person" },
  { id: "x_bolt", name: "Lightning", cat: "3D AR Effects", icon: "flash-outline", swatch: ["#93C5FD", "#6366F1"], patch: { fx: "lightning", fxColor: "#9CC8FF" }, needs: "person" },
  { id: "x_smoke", name: "Smoke", cat: "3D AR Effects", icon: "cloud-outline", swatch: ["#9CA3AF", "#1F2937"], patch: { fx: "smoke", fxColor: "#C9CED6" }, needs: "person" },
  { id: "x_energy", name: "Energy", cat: "3D AR Effects", icon: "nuclear-outline", swatch: ["#A855F7", "#22D3EE"], patch: { fx: "aura", fxColor: "#B14CFF" }, needs: "person" },
  { id: "x_stars", name: "Stardust", cat: "3D AR Effects", icon: "star-outline", swatch: ["#FDE047", "#312E81"], patch: { fx: "sparkle", fxColor: "#FFF1A8" }, needs: "person" },
  { id: "g_blur", name: "Blur Room", cat: "Green Screen", icon: "eye-off-outline", swatch: ["#64748B", "#CBD5E1"], patch: { bg: "blur", bgAmt: 70 }, needs: "person" },
  { id: "g_black", name: "Obsidian", cat: "Green Screen", icon: "moon-outline", swatch: ["#0B0B0F", "#27272A"], patch: { bg: "color", bgColor: "#0B0B0F" }, needs: "person" },
  { id: "g_gold", name: "Gold Studio", cat: "Green Screen", icon: "square-outline", swatch: ["#3B2A10", "#D4AF37"], patch: { bg: "color", bgColor: "#3B2A10" }, needs: "person" },
  { id: "g_photo", name: "Your Photo", cat: "Green Screen", icon: "image-outline", swatch: ["#1E293B", "#F5C451"], patch: { bg: "image" }, needs: "person" },
];

/** Animated backgrounds are looping environments drawn live by the engine behind you (no video file needed). */
export const ANIMATED_BGS: Look[] = [
  { id: "a_aurora", name: "Aurora", cat: "Animated Backgrounds", icon: "color-filter-outline", swatch: ["#34D399", "#8B5CF6"], patch: { bg: "image", bgUrl: "anim:aurora" }, needs: "person" },
  { id: "a_galaxy", name: "Galaxy", cat: "Animated Backgrounds", icon: "planet-outline", swatch: ["#1E1B4B", "#F0ABFC"], patch: { bg: "image", bgUrl: "anim:galaxy" }, needs: "person" },
  { id: "a_gold", name: "Liquid Gold", cat: "Animated Backgrounds", icon: "water-outline", swatch: ["#78350F", "#FDE68A"], patch: { bg: "image", bgUrl: "anim:gold" }, needs: "person" },
  { id: "a_club", name: "Club Lights", cat: "Animated Backgrounds", icon: "musical-notes-outline", swatch: ["#DB2777", "#2563EB"], patch: { bg: "image", bgUrl: "anim:club" }, needs: "person" },
];
export const ALL_LOOKS = [...LOOKS, ...ANIMATED_BGS];

const APPEARANCE: (keyof Vision)[] = ["smooth", "blemish", "eyes", "teeth", "lips", "blush"];
/** Anything that would change how someone's face looks. These start at 0 and only turn on when you choose them. */
export const changesAppearance = (v: Vision) => APPEARANCE.some((k) => (v[k] as number) > 0);
/** Is any effect active? (If not, the camera feed is sent completely untouched.) */
export function isActive(v: Vision) {
  if (!v.on) return false;
  const d = DEFAULT_VISION;
  return v.grade !== "none" || v.autoLow || v.light !== "none" || v.bg !== "none" || v.fx !== "none" || v.depth > 0
    || (["exposure", "contrast", "saturation", "warmth", "sharpen", "denoise", "vignette", "hdr", ...APPEARANCE] as (keyof Vision)[]).some((k) => v[k] !== d[k]);
}
/** Which look in a category is currently applied (its patch matches). */
export const lookOn = (v: Vision, l: Look) => Object.entries(l.patch).every(([k, val]) => (v as any)[k] === val);
/** "Off" patch for a category, so tapping an applied look removes just that look. */
export function lookOff(l: Look): Partial<Vision> {
  const d = DEFAULT_VISION as any;
  return Object.fromEntries(Object.keys(l.patch).map((k) => [k, d[k]]));
}
