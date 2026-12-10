import { useQuery } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";

import { api } from "@/src/api";
import { Button, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";

type LK = { ready: boolean; configured: boolean; message: string; rooms?: number };
type History = { days: { date: string; checks: number; failed: number }[]; outages: { start: string; end: string | null; message: string }[]; last_check: string | null };
type Reviewer = { email: string; exists: boolean; posts: number };

// Admin › Setup: live video key check + the App Store reviewer demo login.
export function AdminSetup({ bottom }: { bottom: number }) {
  const s = useStyles();
  const lk = useQuery({ queryKey: ["livekit-status"], queryFn: () => api<LK>("/admin/livekit-status") });
  const hist = useQuery({ queryKey: ["livekit-history"], queryFn: () => api<History>("/admin/livekit-history") });
  const rev = useQuery({ queryKey: ["reviewer-account"], queryFn: () => api<Reviewer>("/admin/reviewer-account") });
  const [creds, setCreds] = useState<{ email: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const makeReviewer = async () => {
    setBusy(true);
    try {
      setCreds(await api("/admin/reviewer-account", { method: "POST" }));
      rev.refetch();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!creds) return;
    await Clipboard.setStringAsync(`Email: ${creds.email}\nPassword: ${creds.password}`);
    toast("Copied — paste it into App Store Connect › App Review");
  };

  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: bottom + spacing.xl }}>
      <View testID="livekit-status-card" style={s.card}>
        <Text style={s.title}>🎥 Live video</Text>
        {lk.isLoading ? <Text style={s.muted}>Checking your LiveKit keys…</Text> : (
          <>
            <Text testID="livekit-status" style={[s.status, { color: lk.data?.ready ? s.ok.color : s.bad.color }]}>
              {lk.data?.ready ? "✅ Live video ready" : "⚠️ Live video not ready"}
            </Text>
            <Text style={s.muted}>{lk.data?.message ?? "Couldn't check right now."}</Text>
            <Text style={s.muted}>This checks the server you&apos;re using now — the published app checks its own keys.</Text>
          </>
        )}
        <Button testID="livekit-recheck" title="Check again" variant="secondary" icon="refresh" onPress={() => { lk.refetch(); hist.refetch(); }} />
      </View>

      <View testID="livekit-history-card" style={s.card}>
        <Text style={s.title}>📈 Last 7 days</Text>
        <Text style={s.muted}>Live video is checked automatically every 10 minutes.{hist.data?.last_check ? ` Last check ${fmt(hist.data.last_check)}.` : ""}</Text>
        {hist.data?.days.map((d) => (
          <View key={d.date} testID={`livekit-day-${d.date}`} style={s.dayRow}>
            <Text style={s.mono}>{new Date(d.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</Text>
            <Text style={[s.mono, { color: !d.checks ? s.muted.color : d.failed ? s.bad.color : s.ok.color }]}>
              {!d.checks ? "No checks" : d.failed ? `⚠️ ${d.failed} of ${d.checks} failed` : `✅ All ${d.checks} OK`}
            </Text>
          </View>
        ))}
        <Text style={[s.mono, { marginTop: spacing.sm }]}>Outages</Text>
        {!hist.data?.outages.length && <Text testID="livekit-no-outages" style={s.muted}>No outages in the last 7 days.</Text>}
        {hist.data?.outages.map((o) => (
          <Text key={o.start} testID="livekit-outage" style={s.muted}>🔴 {fmt(o.start)} → {o.end ? fmt(o.end) : "still down"}</Text>
        ))}
      </View>

      <View testID="reviewer-card" style={s.card}>
        <Text style={s.title}>🍎 App Store reviewer login</Text>
        <Text style={s.muted}>
          A ready-made adult account with sample posts and an upcoming live, for Apple&apos;s reviewers. Put the email and password in
          App Store Connect › App Review › Sign-in information.
        </Text>
        <Text testID="reviewer-email" style={s.mono}>{rev.data?.email}</Text>
        <Text style={s.muted}>{rev.data?.exists ? `Account ready · ${rev.data.posts} sample posts` : "Not created yet"}</Text>
        {creds && (
          <View testID="reviewer-creds" style={s.creds}>
            <Text style={s.mono}>Email: {creds.email}</Text>
            <Text testID="reviewer-password" style={s.mono}>Password: {creds.password}</Text>
            <Text style={s.muted}>Shown only now — copy it before leaving this screen.</Text>
            <Button testID="reviewer-copy" title="Copy login" icon="copy-outline" onPress={copy} />
          </View>
        )}
        <Button testID="reviewer-make" title={rev.data?.exists ? "Reset password" : "Create reviewer login"} loading={busy} onPress={makeReviewer} />
      </View>
    </ScrollView>
  );
}

const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const useStyles = makeStyles((c) => ({
  card: { borderWidth: 2, borderColor: c.onSurface, borderRadius: radius.md, padding: spacing.lg, gap: spacing.sm, backgroundColor: c.surfaceSecondary },
  title: { fontFamily: font, fontSize: 18, fontWeight: "900", color: c.onSurface },
  status: { fontFamily: font, fontSize: 16, fontWeight: "900" },
  ok: { color: c.success },
  bad: { color: c.error },
  muted: { fontFamily: font, fontSize: 13, color: c.muted },
  mono: { fontFamily: font, fontSize: 14, fontWeight: "800", color: c.onSurface },
  dayRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 28 },
  creds: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
}));
