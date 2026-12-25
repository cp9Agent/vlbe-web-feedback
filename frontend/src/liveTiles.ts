import { useSyncExternalStore } from "react";

// SmartSync: shared state between the guest-box / split-screen layout (where each tile is on screen) and the LiveKit room
// (which draws each person's real-time video track into that spot, so every video is decoded once, at the size shown).
// r = corner radius of the tile (0 for the edge-to-edge split screen).
export type Rect = { x: number; y: number; w: number; h: number; r?: number };
type State = { rects: Record<string, Rect>; speaking: string[]; connected: boolean; quality: Record<string, string> };
let state: State = { rects: {}, speaking: [], connected: false, quality: {} };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const getTiles = () => state;
export function setTileRect(uid: string, r: Rect | null) {
  const cur = state.rects[uid];
  if (r && cur && Math.abs(cur.x - r.x) < 1 && Math.abs(cur.y - r.y) < 1 && cur.w === r.w && cur.h === r.h && cur.r === r.r) return;
  if (!r && !cur) return;
  const rects = { ...state.rects };
  if (r) rects[uid] = r; else delete rects[uid];
  state = { ...state, rects };
  emit();
}
export function setSpeaking(ids: string[]) {
  if (ids.join() === state.speaking.join()) return;
  state = { ...state, speaking: ids };
  emit();
}
export function setMediaConnected(on: boolean) {
  if (on === state.connected) return;
  state = { ...state, connected: on, ...(on ? {} : { quality: {} }) };
  emit();
}
/** Per-person connection quality from LiveKit (excellent / good / poor / lost), shown on each split-screen tile. */
export function setQuality(uid: string, q: string) {
  if (state.quality[uid] === q) return;
  state = { ...state, quality: { ...state.quality, [uid]: q } };
  emit();
}
export const subscribeTiles = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useTiles() {
  return useSyncExternalStore(subscribeTiles, getTiles, getTiles);
}
/** Someone in the live is talking right now (used to duck gift and effect sounds under voices). */
export const someoneSpeaking = () => state.speaking.length > 0;
