import { useQuery } from "@tanstack/react-query";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";

// Admins only: how many people are waiting for a reply from VlBΞ Admin, rechecked every minute.
export function useSupportWaiting(): number {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: ["support-waiting"],
    queryFn: () => api<any>("/auth/me"),
    enabled: user?.role === "admin",
    refetchInterval: 60000,
  });
  if (user?.role !== "admin") return 0;
  return q.data?.support_waiting ?? (user as any)?.support_waiting ?? 0;
}
