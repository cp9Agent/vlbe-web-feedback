import { useState } from "react";
import { Switch, Text, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { toast } from "@/src/components/ui";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

const ROWS = [
  { k: "ai", label: "AI tools", hint: "AI buddy, caption/bio writing and AI images send your text to an AI service" },
  { k: "voice", label: "Voice features", hint: "Voice-to-text and read-aloud send audio or text to a voice service" },
  { k: "alerts", label: "Email summaries & text alerts", hint: "Your email or phone goes to the email/text service" },
] as const;

// Each user decides which optional features may share their data with outside services.
// Safety checks (kids' safety, hate, nudity) always stay on.
export function PrivacyChoices() {
  const s = useStyles();
  const { colors } = useTheme();
  const { user, refresh } = useAuth();
  const p = user?.privacy ?? { share_off: false, ai: true, voice: true, alerts: true };
  const [busy, setBusy] = useState(false);
  const set = async (body: Record<string, boolean>) => {
    setBusy(true);
    try { await api("/me/privacy", { method: "PUT", body }); await refresh(); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <View style={{ gap: spacing.md }}>
      <View style={s.row}>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>Don't share my data with outside services</Text>
          <Text style={s.hint}>Turns off every optional feature below in one tap.</Text>
        </View>
        <Switch testID="privacy-share-off" disabled={busy} value={p.share_off} onValueChange={(v) => set({ share_off: v })}
          trackColor={{ true: colors.brandPrimary, false: colors.border }} />
      </View>
      {ROWS.map((r) => (
        <View key={r.k} style={[s.row, p.share_off && { opacity: 0.45 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>{r.label}</Text>
            <Text style={s.hint}>{r.hint}</Text>
          </View>
          <Switch testID={`privacy-${r.k}`} disabled={busy || p.share_off} value={!p.share_off && p[r.k]} onValueChange={(v) => set({ [r.k]: v })}
            trackColor={{ true: colors.brandPrimary, false: colors.border }} />
        </View>
      ))}
      <Text style={s.hint}>Safety checks that protect kids and block hate, threats and nudity always stay on. VYBE never sells your data.</Text>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  label: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, color: c.muted },
}));
