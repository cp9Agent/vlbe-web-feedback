import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Streamers connect a Discord channel; VlBΞ posts "X is live" there every time they go live.
export function DiscordConnect() {
  const s = useStyles();
  const { colors } = useTheme();
  const { user, refresh } = useAuth();
  const [hook, setHook] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (webhook: string | null) => {
    setBusy(true);
    try {
      await api("/me/discord", { method: "PUT", body: { webhook } });
      await refresh();
      setHook("");
      toast(webhook ? "Discord connected — we'll post there when you go live" : "Discord disconnected");
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  if (user?.discord_connected) {
    return (
      <View style={{ gap: spacing.sm }}>
        <Text testID="discord-connected" style={s.label}>✅ Discord connected. VlBΞ posts in your channel each time you go live.</Text>
        <Button testID="discord-disconnect" title="Disconnect Discord" variant="secondary" loading={busy} onPress={() => save(null)} />
      </View>
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={s.hint}>In Discord: Server Settings › Integrations › Webhooks › New Webhook › Copy Webhook URL, then paste it here.</Text>
      <TextInput testID="discord-webhook-input" style={s.input} value={hook} onChangeText={setHook} autoCapitalize="none" autoCorrect={false}
        placeholder="https://discord.com/api/webhooks/…" placeholderTextColor={colors.muted} />
      <Button testID="discord-connect" title="Connect Discord" icon="logo-discord" loading={busy} disabled={!hook.trim()} onPress={() => save(hook.trim())} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  label: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 12, color: c.muted },
  input: { minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, paddingHorizontal: spacing.md, fontFamily: font, color: c.onSurface },
}));
