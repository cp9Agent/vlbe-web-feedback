import { useSyncExternalStore } from "react";

// SmartSync: shared state between the guest-box layout (where each box is on screen) and the LiveKit room
// (which draws each guest's real-time video track into that spot, so every video is decoded once, at the size shown).
export type Rect = { x: number; y: number; w: number; h: number };
type State = { rects: Record<string, Rect>; speaking: string[]; connected: boolean };
let state: State = { rects: {}, speaking: [], connected: false };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const getTiles = () => state;
export function setTileRect(uid: string, r: Rect | null) {
  const cur = state.rects[uid];
  if (r && cur && Math.abs(cur.x - r.x) < 1 && Math.abs(cur.y - r.y) < 1 && cur.w === r.w && cur.h === r.h) return;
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
  state = { ...state, connected: on };
  emit();
}
export const subscribeTiles = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useTiles() {
  return useSyncExternalStore(subscribeTiles, getTiles, getTiles);
}
/** Someone in the live is talking right now (used to duck gift and effect sounds under voices). */
export const someoneSpeaking = () => state.speaking.length > 0;
