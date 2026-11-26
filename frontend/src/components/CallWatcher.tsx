import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "expo-router";
import { useEffect, useRef } from "react";

import { api } from "@/src/api";

export type Call = {
  call_id: string; kind: "audio" | "video"; status: "ringing" | "accepted" | "declined" | "ended" | "missed";
  first_time: boolean; incoming: boolean; other: any; created_at: string; answered_at?: string | null; media_ready: boolean;
  stream_id?: string | null; mode?: "on" | "off" | null; live_title?: string | null;
};

// Polls for incoming calls while signed in and opens the call screen when one rings.
export function CallWatcher() {
  const router = useRouter();
  const path = usePathname();
  const opened = useRef<Set<string>>(new Set());
  const q = useQuery({ queryKey: ["incoming-call"], queryFn: () => api<Call[]>("/calls/incoming"), refetchInterval: 3000 });
  useEffect(() => {
    const c = q.data?.[0];
    if (!c || opened.current.has(c.call_id) || path.startsWith("/call/")) return;
    opened.current.add(c.call_id);
    router.push(`/call/${c.call_id}` as any);
  }, [q.data, path, router]);
  return null;
}

export async function startCall(calleeId: string, kind: "audio" | "video") {
  return api<Call>("/calls", { method: "POST", body: { callee_id: calleeId, kind } });
}
