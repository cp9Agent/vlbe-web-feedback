import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { api } from "@/src/api";
import { IconButton } from "@/src/components/ui";
import { font, useTheme } from "@/src/theme";

export type AppAlert = { alert_id: string; kind: "update" | "event"; title: string; body: string; created_at: string; unread: boolean };
export const useAlerts = () => useQuery({ queryKey: ["alerts"], queryFn: () => api<{ alerts: AppAlert[]; unread: number }>("/alerts"), refetchInterval: 60000 });

// Top-right bell: VYBE news — new features and events — with an unread count.
export function AlertsBell() {
  const router = useRouter();
  const { colors } = useTheme();
  const q = useAlerts();
  const n = q.data?.unread ?? 0;
  return (
    <View>
      <IconButton testID="header-alerts-button" name={n ? "notifications" : "notifications-outline"} onPress={() => router.push("/alerts" as any)} />
      {n > 0 && (
        <View pointerEvents="none" style={[s.badge, { backgroundColor: colors.live }]}>
          <Text testID="alerts-unread-count" style={[s.badgeText, { color: colors.onLive }]}>{n > 9 ? "9+" : n}</Text>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  badge: { position: "absolute", top: 4, right: 2, minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  badgeText: { fontFamily: font, fontWeight: "900", fontSize: 10 },
});
