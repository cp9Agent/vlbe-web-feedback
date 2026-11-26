import { BrandName } from "@/src/components/BrandName";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Switch, Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, toast } from "@/src/components/ui";
import { font, graffiti, makeStyles, spacing, useTheme } from "@/src/theme";

type Notify = { email_digest: boolean; email_live_alerts: boolean; sms_alerts: boolean; phone?: string | null; phone_verified: boolean; email_ready: boolean; sms_ready: boolean; verify_ready: boolean };

// Text a code to a phone number and confirm it (Twilio Verify).
export function PhoneVerify({ onDone }: { onDone: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [phone, setPhone] = useState("+");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await api("/me/phone/start", { method: "POST", body: { phone } }); setSent(true); toast("Code sent by text"); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  const check = async () => {
    setBusy(true);
    try { await api("/me/phone/check", { method: "POST", body: { phone, code } }); toast("Phone verified"); onDone(); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <View style={{ gap: spacing.sm }}>
      <TextInput testID="phone-input" style={s.input} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+15551234567" placeholderTextColor={colors.muted} />
      {sent && <TextInput testID="phone-code-input" style={s.input} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={8} placeholder="6-digit code" placeholderTextColor={colors.muted} />}
      {sent ? <Button testID="phone-check-button" title="Verify" loading={busy} onPress={check} />
        : <Button testID="phone-send-button" title="Text me a code" loading={busy} onPress={send} />}
      {sent && <Button testID="phone-resend-button" title="Send a new code" variant="ghost" onPress={send} />}
    </View>
  );
}

// Shown after sign-up when phone verification is turned on.
export function PhoneGate() {
  const s = useStyles();
  const { refresh, logout } = useAuth();
  return (
    <View testID="phone-gate" style={s.root}>
      <BrandName style={s.brand} />
      <Text style={s.title}>Verify your phone</Text>
      <Text style={s.body}>We'll text you a code to make sure every VlBΞ account belongs to a real person. Standard message rates may apply.</Text>
      <PhoneVerify onDone={refresh} />
      <Button testID="phone-gate-logout" title="Log out" variant="ghost" onPress={logout} />
    </View>
  );
}

// Settings: weekly email summary, live text alerts and phone number.
export function NotifySettings() {
  const s = useStyles();
  const q = useQuery({ queryKey: ["notify"], queryFn: () => api<Notify>("/me/notify") });
  const n = q.data;
  const [verifying, setVerifying] = useState(false);
  if (!n) return null;
  const set = async (body: Partial<Notify>) => {
    try { await api("/me/notify", { method: "PUT", body }); q.refetch(); } catch (e: any) { toast(e.message); }
  };
  return (
    <View testID="notify-settings" style={{ gap: spacing.md }}>
      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Weekly activity email</Text>
          <Text style={s.small}>{n.email_ready ? "New followers, comments and lives from your week" : "Email isn't set up yet"}</Text>
        </View>
        <Switch testID="email-digest-switch" value={n.email_digest} disabled={!n.email_ready} onValueChange={(v) => set({ email_digest: v })} />
      </View>
      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Email me when a streamer invites me to their live</Text>
          <Text style={s.small}>{n.email_ready ? "At most one email per streamer per hour" : "Email isn't set up yet"}</Text>
        </View>
        <Switch testID="email-live-alerts-switch" value={n.email_live_alerts} disabled={!n.email_ready} onValueChange={(v) => set({ email_live_alerts: v })} />
      </View>
      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <Text style={s.rowTitle}>Text me when people I follow go live</Text>
          <Text style={s.small}>{!n.sms_ready ? "Text alerts aren't set up yet" : n.phone_verified ? `Texts go to ${n.phone}` : "Verify your phone first"}</Text>
        </View>
        <Switch testID="sms-alerts-switch" value={n.sms_alerts} disabled={!n.sms_ready || !n.phone_verified} onValueChange={(v) => set({ sms_alerts: v })} />
      </View>
      {n.verify_ready && !verifying && (
        <Button testID="verify-phone-button" title={n.phone_verified ? "Change phone number" : "Verify phone number"} variant="secondary" icon="call-outline" onPress={() => setVerifying(true)} />
      )}
      {verifying && <PhoneVerify onDone={() => { setVerifying(false); q.refetch(); }} />}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, padding: spacing.xl, justifyContent: "center", gap: spacing.md },
  brand: { fontFamily: graffiti, fontSize: 44, color: c.logo, textAlign: "center" },
  title: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onSurface },
  body: { fontFamily: font, fontSize: 14, lineHeight: 20, color: c.onSurfaceSecondary },
  input: { height: 52, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 16, color: c.onSurface, backgroundColor: c.surface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  rowTitle: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  small: { fontFamily: font, fontSize: 12, color: c.muted },
}));
