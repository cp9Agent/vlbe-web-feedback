import { useSyncExternalStore } from "react";

// Which live this device is hosting or watching. A live keeps going while you browse other
// screens; it only ends when the streamer taps End or the app is fully closed.
type LiveSession = { hosting: string | null; watching: { id: string; host: string } | null; onScreen: string | null };
let state: LiveSession = { hosting: null, watching: null, onScreen: null };
const subs = new Set<() => void>();

export function setLive(p: Partial<LiveSession>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
}
export const getLive = () => state;
export function useLive() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => state, () => state);
}
