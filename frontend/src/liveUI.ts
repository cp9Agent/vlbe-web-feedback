import { useSyncExternalStore } from "react";

// VlBΞ live design system: black-and-gold liquid glass. These sit over camera video, so they stay
// identical in light and dark themes (the video background decides contrast, not the app theme).
export const LUX = {
  gold: "#D4AF37",
  obsidian: "#0A0A0A",
  pearl: "#F5F5F5",
  glass: "rgba(10,10,10,0.46)",
  glassStrong: "rgba(10,10,10,0.78)",
  glassOn: "rgba(212,175,55,0.22)",
  line: "rgba(212,175,55,0.42)",
  lineSoft: "rgba(245,245,245,0.16)",
  muted: "rgba(245,245,245,0.72)",
  live: "#E5484D",
};

export type LiveMode = "creator" | "minimal" | "guest" | "battle" | "cinematic" | "clean";
export const MODES: { id: LiveMode; label: string; icon: string; hint: string }[] = [
  { id: "creator", label: "Creator", icon: "grid-outline", hint: "Every tool and the full chat" },
  { id: "minimal", label: "Minimal", icon: "remove-outline", hint: "Short chat, fewer labels" },
  { id: "guest", label: "Guest", icon: "people-outline", hint: "Bigger guest boxes" },
  { id: "battle", label: "Battle", icon: "flash-outline", hint: "Battle panes up front" },
  { id: "cinematic", label: "Cinematic", icon: "film-outline", hint: "Video and gifts only, chat hidden" },
  { id: "clean", label: "Clean", icon: "eye-off-outline", hint: "Just the video. Tap to come back" },
];

export type ModeFlags = { header: "full" | "compact" | "none"; chat: "open" | "collapsed" | "none"; extras: boolean; bar: boolean; rail: "full" | "essential" | "none"; bigGuests: boolean };
export const FLAGS: Record<LiveMode, ModeFlags> = {
  creator: { header: "full", chat: "open", extras: true, bar: true, rail: "full", bigGuests: false },
  minimal: { header: "compact", chat: "collapsed", extras: true, bar: true, rail: "full", bigGuests: false },
  guest: { header: "compact", chat: "collapsed", extras: false, bar: true, rail: "full", bigGuests: true },
  battle: { header: "compact", chat: "collapsed", extras: false, bar: true, rail: "full", bigGuests: false },
  cinematic: { header: "compact", chat: "none", extras: false, bar: false, rail: "essential", bigGuests: false },
  clean: { header: "none", chat: "none", extras: false, bar: false, rail: "none", bigGuests: false },
};

type State = { pref: LiveMode | null; giftFocus: boolean; chatHidden: boolean; chatCollapsed: boolean | null; chatSize: 0 | 1 | 2 };
let state: State = { pref: null, giftFocus: false, chatHidden: false, chatCollapsed: null, chatSize: 1 };
const subs = new Set<() => void>();
export const setLiveUI = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const resetLiveUI = () => setLiveUI({ pref: null, giftFocus: false, chatHidden: false, chatCollapsed: null });
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useLiveUI() { return useSyncExternalStore(sub, () => state, () => state); }

// "Auto" (no pick): Battle Mode during a battle, Guest Mode when guests are on, otherwise Creator Mode.
export const resolveMode = (pref: LiveMode | null, battle: boolean, guests: number): LiveMode =>
  pref ?? (battle ? "battle" : guests > 0 ? "guest" : "creator");

export const cycleMode = (cur: LiveMode, dir: 1 | -1): LiveMode => {
  const i = MODES.findIndex((m) => m.id === cur);
  return MODES[(i + dir + MODES.length) % MODES.length].id;
};

// Legendary and above dim the chat and toolbar while they play (mute, end and report stay).
export const FOCUS_RARITIES = ["legendary", "mythical", "celestial", "primordial"];
