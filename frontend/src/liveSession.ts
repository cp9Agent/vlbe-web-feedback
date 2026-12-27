import { useSyncExternalStore } from "react";

import { authHeader, BASE } from "@/src/api";
import { storage } from "@/src/utils/storage";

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

// ---- Offline-safe stream termination ----
// Ending a live must never depend on the network: the UI releases local resources at once and
// the server end request is fired in the background. If it can't be delivered, it is queued and
// retried when connectivity comes back. (The server also expires abandoned lives by heartbeat.)
const PENDING_ENDS = "vibe_pending_stream_ends";
let flushing = false;

async function pendingEnds(): Promise<string[]> {
  const raw = await storage.getItem<string>(PENDING_ENDS, "[]");
  try {
    const v = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function savePendingEnds(list: string[]) {
  if (list.length) await storage.setItem(PENDING_ENDS, JSON.stringify(list));
  else await storage.removeItem(PENDING_ENDS);
}

export async function queueStreamEnd(id: string) {
  const list = await pendingEnds();
  if (!list.includes(id)) await savePendingEnds([...list, id]);
}

async function tryEnd(id: string, timeoutMs: number): Promise<boolean> {
  const req = fetch(`${BASE}/api/streams/${id}/end`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeader() },
    body: "{}",
  }).then((r) => r.ok || r.status === 404).catch(() => false);
  const ok = await Promise.race([req, new Promise<boolean>((res) => setTimeout(() => res(false), timeoutMs))]);
  return !!ok;
}

/** Fire-and-forget end: returns true if the server confirmed it, otherwise queues it for retry. */
export async function endStreamOfflineSafe(id: string, timeoutMs = 3500): Promise<boolean> {
  const ok = await tryEnd(id, timeoutMs);
  if (!ok) await queueStreamEnd(id);
  return ok;
}

/** Retry queued stream ends (called on app start, when returning to the app, and by LiveDock). */
export async function flushPendingStreamEnds() {
  if (flushing) return;
  flushing = true;
  try {
    const list = await pendingEnds();
    if (!list.length) return;
    const left: string[] = [];
    for (const id of list) {
      if (!(await tryEnd(id, 4000))) left.push(id);
    }
    await savePendingEnds(left);
  } finally {
    flushing = false;
  }
}
