import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { FlatList, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Header, IconButton, Loading, timeAgo } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type MyReport = { id: string; kind_label: string; reason_label: string; snippet: string; status: string; outcome: string; created_at: string; closed_at: string | null; new: boolean };

// Settings › My reports: see when the VlBΞ team reviewed each report and what they did.
export default function MyReports() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["my-reports"], queryFn: () => api<{ unseen: number; items: MyReport[] }>("/me/reports") });
  useEffect(() => { if (q.data) qc.invalidateQueries({ queryKey: ["my-reports-peek"] }); }, [q.data, qc]);
  return (
    <View style={s.root}>
      <Header title="My reports" left={<IconButton testID="back-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/settings" as any))} />} />
      {q.isLoading ? <Loading /> : (
        <FlatList
          testID="my-reports-list"
          data={q.data?.items ?? []}
          keyExtractor={(r) => r.id}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} />}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={<Text style={s.meta}>Reports are private — the people you report never see your name.</Text>}
          ListEmptyComponent={<Text style={s.empty}>{"You haven't reported anything."}</Text>}
          renderItem={({ item }) => {
            const open = item.status === "open";
            const tone = open ? colors.muted : item.status === "dismissed" ? colors.onSurface : colors.success;
            return (
              <View testID={`my-report-${item.id}`} style={[s.card, item.new && { borderColor: colors.success, borderWidth: 2 }]}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                  <Text style={[s.title, { flex: 1 }]}>{item.kind_label} · {item.reason_label}</Text>
                  {item.new && <Text testID={`my-report-new-${item.id}`} style={[s.badge, { backgroundColor: colors.success }]}>NEW</Text>}
                </View>
                {!!item.snippet && <Text numberOfLines={2} style={s.meta}>“{item.snippet}”</Text>}
                <Text testID={`my-report-outcome-${item.id}`} style={[s.outcome, { color: tone }]}>{open ? "⏳ " : "✓ "}{item.outcome}</Text>
                <Text style={s.meta}>Reported {timeAgo(item.created_at)}{item.closed_at ? ` · reviewed ${timeAgo(item.closed_at)}` : ""}</Text>
              </View>
            );
          }}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  card: { borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary, padding: spacing.md, gap: 6 },
  title: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  outcome: { fontFamily: font, fontWeight: "800", fontSize: 13 },
  meta: { fontFamily: font, fontSize: 12, color: c.muted },
  empty: { fontFamily: font, color: c.muted, textAlign: "center", marginTop: spacing.xl },
  badge: { fontFamily: font, fontWeight: "900", fontSize: 10, color: c.onSuccess, paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill, overflow: "hidden" },
}));
