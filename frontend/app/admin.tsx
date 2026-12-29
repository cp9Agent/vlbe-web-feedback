import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, FlatList, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, Stream, User } from "@/src/api";
import { SupportInbox } from "@/src/components/SupportInbox";
import { AdminSetup } from "@/src/components/AdminSetup";
import { AdminPerfDashboard } from "@/src/components/AdminPerfDashboard";
import { useAuth } from "@/src/auth";
import { AdminWalletCard } from "@/src/components/AdminWalletCard";
import { OwnerEarningsCard } from "@/src/components/OwnerEarningsCard";
import { Avatar, Button, Header, Icon, IconButton, toast } from "@/src/components/ui";
import { useGlassCard } from "@/src/glass/Surface";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type AdminUser = User & { suspended: boolean; suspended_reason?: string | null; coins: number; diamonds_balance: number };
type Payout = { payout_id: string; username?: string; diamonds: number; usd: number; platform_fee_usd: number; destination: string; status: string };
const TABS = ["Users", "Setup", "Reports", "Support", "Live", "Performance", "Payouts", "Age", "Appeals"] as const;
type Appeal = { user: User; banned: boolean; text: string; count: number; created_at: string };

const confirm = (msg: string, go: () => void) => {
  if (Platform.OS === "web") return window.confirm(msg) && go();
  Alert.alert("Are you sure?", msg, [{ text: "Cancel", style: "cancel" }, { text: "Yes", style: "destructive", onPress: go }]);
};

export default function Admin() {
  const card = useGlassCard(16);
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS.find((t) => t === params.tab) ?? "Users");
  const [q, setQ] = useState("");
  const { user } = useAuth();
  useEffect(() => { if (user && user.role !== "admin") router.replace("/"); }, [user, router]);
  const users = useQuery({ queryKey: ["admin-users", q], queryFn: () => api<AdminUser[]>(`/admin/users?q=${encodeURIComponent(q)}`), enabled: tab === "Users" });
  const streams = useQuery({ queryKey: ["streams"], queryFn: () => api<Stream[]>("/streams"), enabled: tab === "Live" });
  const payouts = useQuery({ queryKey: ["admin-payouts"], queryFn: () => api<Payout[]>("/admin/payouts"), enabled: tab === "Payouts" });
  const appeals = useQuery({ queryKey: ["admin-appeals"], queryFn: () => api<Appeal[]>("/admin/appeals"), enabled: tab === "Appeals" });
  const ageReports = useQuery({ queryKey: ["admin-age"], queryFn: () => api<any[]>("/admin/age-reports"), enabled: tab === "Age" });
  const reports = useQuery({ queryKey: ["admin-reports"], queryFn: () => api<any[]>("/admin/reports"), enabled: tab === "Reports" });
  const reportStats = useQuery({ queryKey: ["admin-report-stats"], queryFn: () => api<{ total: number; prev_total: number; reasons: { reason: string; label: string; count: number; prev: number }[] }>("/admin/report-stats"), enabled: tab === "Reports" });
  const maxReason = Math.max(1, ...(reportStats.data?.reasons ?? []).map((r) => r.count));
  const board = useQuery({ queryKey: ["admin-review-board"], queryFn: () => api<{ user_id: string; username: string; reviews: number; removed: number; avg_hours: number }[]>("/admin/review-leaderboard"), enabled: tab === "Reports" });
  const claims = useQuery({ queryKey: ["admin-coin-claims"], queryFn: () => api<{ txn: string; username: string; product_id: string; coins: number; purchase_date: string }[]>("/admin/coin-claims"), enabled: tab === "Reports" });

  const run = async (path: string, done: string, refetch: () => void) => {
    try {
      await api(path, { method: "POST" });
      toast(done);
      refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };

  return (
    <View style={s.root}>
      <Header title="Admin control" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <View style={{ flexGrow: 0 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.segment}>
        {TABS.map((t) => (
          <Pressable key={t} testID={`admin-tab-${t.toLowerCase()}`} onPress={() => setTab(t)} style={[s.seg, { paddingHorizontal: spacing.md }, tab === t && s.segOn]}>
            <Text numberOfLines={1} style={[s.segText, tab === t && { color: colors.onBrandPrimary }]}>{t}</Text>
          </Pressable>
        ))}
      </ScrollView>
      </View>
      {tab === "Users" && (
        <FlatList
          testID="admin-user-list"
          data={users.data ?? []}
          keyExtractor={(u) => u.user_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={
            <View style={s.search}>
              <Icon name="search" size={18} color={colors.muted} />
              <TextInput testID="admin-user-search" style={s.input} placeholder="Search name, @username or email" placeholderTextColor={colors.muted} value={q} onChangeText={setQ} autoCapitalize="none" />
            </View>
          }
          renderItem={({ item }) => (
            <View testID={`admin-user-${item.user_id}`} style={s.row}>
              <Avatar uri={item.avatar} name={item.name} size={40} />
              <View style={{ flex: 1 }}>
                <Text style={s.name}>{item.name} <Text style={s.muted}>@{item.username}</Text></Text>
                <Text style={s.muted}>{item.email} · {item.coins} coins · {item.diamonds_balance} diamonds</Text>
                {item.suspended && <Text style={[s.muted, { color: colors.error }]}>Banned{item.suspended_reason ? ` (${item.suspended_reason})` : ""}</Text>}
              </View>
              {item.suspended ? (
                <Pressable testID={`admin-unban-${item.user_id}`} style={s.btn} onPress={() => run(`/admin/users/${item.user_id}/unban`, "Account restored", users.refetch)}>
                  <Text style={s.btnText}>Unban</Text>
                </Pressable>
              ) : (
                <Pressable testID={`admin-ban-${item.user_id}`} style={[s.btn, { borderColor: colors.error }]}
                  onPress={() => confirm(`Permanently ban ${item.name}?`, () => run(`/admin/users/${item.user_id}/ban`, "Account permanently banned", users.refetch))}>
                  <Text style={[s.btnText, { color: colors.error }]}>Ban</Text>
                </Pressable>
              )}
            </View>
          )}
        />
      )}
      {tab === "Live" && (
        <FlatList
          testID="admin-live-list"
          data={streams.data ?? []}
          keyExtractor={(x) => x.stream_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
          ListEmptyComponent={<Text style={s.muted}>No one is live right now.</Text>}
          renderItem={({ item }) => (
            <View style={s.row}>
              <Avatar uri={item.host.avatar} name={item.host.name} size={40} />
              <Pressable style={{ flex: 1 }} onPress={() => router.push(`/stream/${item.stream_id}` as any)}>
                <Text style={s.name}>{item.title}</Text>
                <Text style={s.muted}>@{item.host.username} · {item.viewers} watching</Text>
              </Pressable>
              <Pressable testID={`admin-end-${item.stream_id}`} style={[s.btn, { borderColor: colors.error }]}
                onPress={() => confirm(`End "${item.title}" now?`, () => run(`/admin/streams/${item.stream_id}/end`, "Stream ended", streams.refetch))}>
                <Text style={[s.btnText, { color: colors.error }]}>End</Text>
              </Pressable>
            </View>
          )}
        />
      )}
      <Pressable testID="admin-perf-lab" onPress={() => router.push("/perf-lab" as any)} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 16, marginHorizontal: 16, marginVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: "#D4AF37" }}>
                    <Text style={{ fontWeight: "800", color: colors.onSurface }}>⚡ Vibe Performance Lab · device tests, overlay, crash log</Text>
      </Pressable>
      {tab === "Performance" && <AdminPerfDashboard />}
      {tab === "Payouts" && (
        <FlatList
          testID="admin-payout-list"
          data={payouts.data ?? []}
          keyExtractor={(p) => p.payout_id}
          ListHeaderComponent={<View>
            <OwnerEarningsCard /><AdminWalletCard /></View>}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}
          ListEmptyComponent={<Text style={s.muted}>No cash-out requests yet.</Text>}
          renderItem={({ item }) => (
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.name}>@{item.username} · ${item.usd.toFixed(2)}</Text>
                <Text style={s.muted}>{item.diamonds.toLocaleString("en-US")} diamonds · fee ${item.platform_fee_usd?.toFixed(2)} · {item.destination}</Text>
                <Text style={s.muted}>{item.status}</Text>
              </View>
              {item.status === "pending" && (
                <View style={{ gap: 6 }}>
                  <Pressable testID={`admin-paid-${item.payout_id}`} style={s.btn} onPress={() => run(`/admin/payouts/${item.payout_id}/paid`, "Marked as paid", payouts.refetch)}>
                    <Text style={s.btnText}>Paid</Text>
                  </Pressable>
                  <Pressable testID={`admin-reject-${item.payout_id}`} style={[s.btn, { borderColor: colors.error }]} onPress={() => run(`/admin/payouts/${item.payout_id}/rejected`, "Rejected and refunded", payouts.refetch)}>
                    <Text style={[s.btnText, { color: colors.error }]}>Reject</Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
        />
      )}
      {tab === "Support" && <SupportInbox bottom={insets.bottom} />}
      {tab === "Setup" && <Button testID="open-gift-studio" title="🎁 Gift Studio" variant="secondary" style={{ marginHorizontal: spacing.lg, marginBottom: spacing.sm }} onPress={() => router.push("/gift-studio" as any)} />}
      {tab === "Setup" && <AdminSetup bottom={insets.bottom} />}
      {tab === "Appeals" && (
        <FlatList
          testID="admin-appeals-list"
          data={appeals.data ?? []}
          keyExtractor={(a) => a.user.user_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
          ListEmptyComponent={<Text style={s.muted}>No ban appeals.</Text>}
          renderItem={({ item }) => (
            <View testID={`admin-appeal-${item.user.user_id}`} style={[s.row, { flexDirection: "column", alignItems: "stretch", gap: spacing.sm }]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
                <Avatar uri={item.user.avatar} name={item.user.name} size={36} />
                <View style={{ flex: 1 }}>
                  <Text style={s.name}>{item.user.name} · @{item.user.username}</Text>
                  <Text style={s.muted}>{item.banned ? "Banned" : "Unbanned"} · {item.count} message{item.count === 1 ? "" : "s"}</Text>
                </View>
              </View>
              <Text style={s.name} numberOfLines={4}>“{item.text.replace("[Ban appeal] ", "")}”</Text>
              <View style={{ flexDirection: "row", gap: spacing.sm }}>
                {item.banned && (
                  <Pressable testID={`admin-appeal-unban-${item.user.user_id}`} style={s.btn} onPress={() => run(`/admin/users/${item.user.user_id}/unban`, `${item.user.name} is unbanned`, appeals.refetch)}>
                    <Text style={s.btnText}>Unban</Text>
                  </Pressable>
                )}
                <Pressable testID={`admin-appeal-reply-${item.user.user_id}`} style={s.btn} onPress={() => router.push(`/chat/${item.user.user_id}` as any)}>
                  <Text style={s.btnText}>Reply</Text>
                </Pressable>
              </View>
            </View>
          )}
        />
      )}
      {tab === "Reports" && (
        <FlatList
          testID="admin-report-list"
          data={reports.data ?? []}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={
            <View style={{ gap: spacing.md }}>
              {!!reports.data?.some((r) => r.overdue) && (
                <Text testID="admin-reports-overdue" style={[s.name, { color: colors.error }]}>
                  ⏰ {reports.data.filter((r) => r.overdue).length} second-look request{reports.data.filter((r) => r.overdue).length === 1 ? " is" : "s are"} overdue (waiting 24h+)
                </Text>
              )}
              {!!board.data?.length && (
                <Pressable testID="admin-send-digest" style={s.btn} onPress={() => run("/admin/safety-digest", "Safety digest emailed to admins", () => {})}>
                  <Text style={s.btnText}>📧 Email this week's safety digest now</Text>
                </Pressable>
              )}
              {!!board.data?.length && (
                <View testID="admin-review-board" style={[card, { gap: 6, padding: spacing.md }]}>
                  <Text style={s.name}>🏅 Reviews this week</Text>
                  {board.data.map((b, i) => (
                    <View key={b.user_id} testID={`admin-review-board-${b.user_id}`} style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                      <Text style={[s.name, { width: 24 }]}>{i + 1}.</Text>
                      <Text numberOfLines={1} style={[s.name, { flex: 1 }]}>@{b.username}</Text>
                      <Text style={s.muted}>{b.reviews} reviewed · {b.removed} removed · avg {b.avg_hours < 1 ? `${Math.round(b.avg_hours * 60)}m` : `${b.avg_hours}h`}</Text>
                    </View>
                  ))}
                </View>
              )}
              {!!claims.data?.length && (
                <View testID="admin-coin-claims" style={{ gap: 6, borderWidth: 2, borderColor: colors.accent4, padding: spacing.md }}>
                  <Text style={s.name}>🪙 Missing-coin claims — check each transaction in RevenueCat first</Text>
                  {claims.data.map((c) => (
                    <View key={c.txn} style={{ gap: 4 }}>
                      <Text style={s.muted}>@{c.username} · {c.product_id} ({c.coins} coins) · txn {c.txn}</Text>
                      <View style={{ flexDirection: "row", gap: spacing.sm }}>
                        <Pressable testID={`admin-claim-approve-${c.txn}`} style={s.btn} onPress={() => confirm(`Add ${c.coins} coins to @${c.username}?`, () => run(`/admin/coin-claims/${c.txn}/approve`, "Coins added", claims.refetch))}><Text style={s.btnText}>Approve</Text></Pressable>
                        <Pressable testID={`admin-claim-reject-${c.txn}`} style={s.btn} onPress={() => run(`/admin/coin-claims/${c.txn}/reject`, "Rejected", claims.refetch)}><Text style={s.btnText}>Reject</Text></Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              )}
              {!!reportStats.data && (
                <View testID="admin-report-stats" style={[card, { gap: 6, padding: spacing.md }]}>
                  <Text style={s.name}>This week: {reportStats.data.total} report{reportStats.data.total === 1 ? "" : "s"} <Text style={s.muted}>(last week {reportStats.data.prev_total})</Text></Text>
                  {reportStats.data.reasons.map((r) => (
                    <View key={r.reason} testID={`admin-report-stat-${r.reason}`} style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                      <Text numberOfLines={1} style={[s.muted, { width: 120 }]}>{r.label}</Text>
                      <View style={{ flex: 1, height: 14, backgroundColor: colors.surfaceSecondary }}>
                        <View style={{ width: `${(r.count / maxReason) * 100}%`, height: 14, backgroundColor: r.reason === "child_safety" ? colors.error : colors.accent1 }} />
                      </View>
                      <Text style={[s.name, { width: 56, textAlign: "right" }]}>{r.count}{r.count !== r.prev ? (r.count > r.prev ? " ▲" : " ▼") : ""}</Text>
                    </View>
                  ))}
                </View>
              )}
              <Text style={s.muted}>Reports from users about posts, comments, live chat, messages, profiles and lives. "Remove" takes the content down; "Ban" also bans whoever posted it. Posts reported by 5+ people (and comments or live chat by 3+) are hidden until you review them.</Text>
            </View>
          }
          ListEmptyComponent={<Text style={s.muted}>No open reports.</Text>}
          renderItem={({ item }) => (
            <View testID={`admin-report-${item.id}`} style={{ gap: 6, borderWidth: item.repeat ? 3 : 2, borderColor: item.repeat ? colors.error : colors.onSurface, padding: spacing.md }}>
              {item.repeat && <Text testID={`admin-report-repeat-${item.id}`} style={[s.name, { color: colors.error }]}>⚠️ Repeat offender · @{item.owner.username} reported by {item.owner_reporters} different people</Text>}
              <Text style={s.name}>{({ post: "Post", comment: "Comment", stream_chat: "Live chat", message: "Message", user: "Profile", stream: "Live" } as any)[item.kind]} · {item.reports} report{item.reports === 1 ? "" : "s"}</Text>
              <View testID={`admin-report-reasons-${item.id}`} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {(item.reasons ?? []).map((r: { label: string; count: number }) => (
                  <Text key={r.label} style={[s.muted, { borderWidth: 1, borderColor: colors.onSurface, paddingHorizontal: 8, paddingVertical: 2 }]}>{r.label}{r.count > 1 ? ` ×${r.count}` : ""}</Text>
                ))}
              </View>
              {item.review_requested && (
                <Text testID={`admin-report-second-look-${item.id}`} style={[s.name, { color: colors.error }]}>
                  {item.overdue ? `⏰ Overdue — the poster asked for a second look ${item.waiting_hours}h ago` : `📨 The poster asked for a second look${item.waiting_hours != null ? ` · ${item.waiting_hours}h ago` : ""}`}
                </Text>
              )}
              {item.auto_hidden && <Text testID={`admin-report-autohidden-${item.id}`} style={[s.muted, { color: colors.error }]}>🙈 Hidden until reviewed (Dismiss puts it back)</Text>}
              <Text style={s.muted}>@{item.owner.username} · reported by {(item.reporters ?? [item.reporter]).slice(0, 3).map((u: string) => `@${u}`).join(", ")}{(item.reporters?.length ?? 1) > 3 ? ` +${item.reporters.length - 3} more` : ""}</Text>
              {!!item.text && <Text testID={`admin-report-text-${item.id}`} style={s.name} numberOfLines={4}>“{item.text}”</Text>}
              {!!item.image && <Image source={imgSrc(item.image)} style={{ width: 120, height: 120, borderRadius: radius.sm }} contentFit="cover" />}
              {(item.notes ?? (item.note ? [item.note] : [])).map((n: string, i: number) => <Text key={i} style={s.muted}>Note: {n}</Text>)}
              <View style={{ flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" }}>
                <Pressable testID={`admin-report-remove-${item.id}`} style={s.btn} onPress={() => confirm("Take this content down?", () => run(`/admin/reports/${item.id}/remove`, "Removed", reports.refetch))}>
                  <Text style={s.btnText}>Remove</Text>
                </Pressable>
                <Pressable testID={`admin-report-ban-${item.id}`} style={[s.btn, { borderColor: colors.error }]} onPress={() => confirm(`Remove it and ban @${item.owner.username}?`, () => run(`/admin/reports/${item.id}/ban`, "Removed and banned", reports.refetch))}>
                  <Text style={[s.btnText, { color: colors.error }]}>Ban</Text>
                </Pressable>
                <Pressable testID={`admin-report-dismiss-${item.id}`} style={s.btn} onPress={() => run(`/admin/reports/${item.id}/dismiss`, "Dismissed", reports.refetch)}>
                  <Text style={s.btnText}>Dismiss</Text>
                </Pressable>
              </View>
            </View>
          )}
        />
      )}
      {tab === "Age" && (
        <FlatList
          testID="admin-age-list"
          data={ageReports.data ?? []}
          keyExtractor={(r) => r.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={<Text style={s.muted}>Reports of people pretending to be a child or an adult. "Ban & report" permanently bans them and saves an evidence record (email, username, birthday) for you to file with the authorities, e.g. the NCMEC CyberTipline or local police.</Text>}
          ListEmptyComponent={<Text style={s.muted}>No age reports.</Text>}
          renderItem={({ item }) => (
            <View testID={`admin-age-${item.id}`} style={[card, { gap: 6, padding: spacing.md }]}>
              <Text style={s.name}>@{item.target.username} · born {item.target.birthdate ?? "?"}</Text>
              <Text style={s.muted}>{item.target.email} · reported by @{item.reporter} · {item.status}</Text>
              {!!item.note && <Text style={s.muted}>“{item.note}”</Text>}
              {item.status === "open" && (
                <View style={{ flexDirection: "row", gap: spacing.sm }}>
                  <Pressable testID={`admin-age-ban-${item.id}`} style={[s.btn, { borderColor: colors.error }]} onPress={() => run(`/admin/age-reports/${item.id}/ban`, "Banned. Evidence saved for the authorities.", ageReports.refetch)}>
                    <Text style={[s.btnText, { color: colors.error }]}>Ban & report</Text>
                  </Pressable>
                  <Pressable testID={`admin-age-dismiss-${item.id}`} style={s.btn} onPress={() => run(`/admin/age-reports/${item.id}/dismiss`, "Dismissed", ageReports.refetch)}>
                    <Text style={s.btnText}>Dismiss</Text>
                  </Pressable>
                </View>
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  segment: { flexDirection: "row", backgroundColor: c.surfaceTertiary, borderRadius: radius.pill, padding: 4, marginHorizontal: spacing.lg },
  seg: { height: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: c.brandPrimary },
  segText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.onSurface },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, marginBottom: spacing.sm },
  input: { flex: 1, minWidth: 0, fontFamily: font, fontSize: 15, color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, backgroundColor: c.surfaceSecondary, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: c.border },
  name: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 12, color: c.muted, fontWeight: "400" },
  btn: { height: 44, minWidth: 64, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.borderStrong, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
}));
