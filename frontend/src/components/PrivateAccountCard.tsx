import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Private account switch (saves right away) + a shortcut to the people waiting to follow you.
export function PrivateAccountCard() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { user, refresh } = useAuth();
  const [on, setOn] = useState(!!(user as any)?.is_private);
  const [busy, setBusy] = useState(false);
  const reqs = useQuery({ queryKey: ["follow-requests"], queryFn: () => api<unknown[]>("/me/follow-requests"), enabled: on });
  const toggle = async (v: boolean) => {
    setOn(v);
    setBusy(true);
    try {
      await api("/me", { method: "PATCH", body: { is_private: v } });
      await refresh();
      toast(v ? "Your account is private. Only approved followers see your posts, Glimpses and photos." : "Your account is public. Anyone waiting was approved.");
    } catch (e: any) { setOn(!v); toast(e.message); }
    setBusy(false);
  };
  const n = reqs.data?.length ?? 0;
  return (
    <View testID="private-account-card" style={s.card}>
      <View style={s.row}>
        <Icon name="lock-closed-outline" size={20} color={colors.onSurface} />
        <View style={{ flex: 1 }}>
          <Text style={s.title}>Private account</Text>
          <Text style={s.sub}>Only followers you approve see your posts, Glimpses and photos. Everyone else still sees your name, photo and bio.</Text>
        </View>
        <Switch testID="private-account-switch" value={on} disabled={busy} onValueChange={toggle} accessibilityLabel="Private account"
          trackColor={{ true: colors.success, false: colors.borderStrong }} thumbColor={colors.surface} />
      </View>
      {on && (
        <Pressable testID="open-follow-requests" style={s.link} onPress={() => router.push("/follow-requests" as any)}>
          <Text style={s.linkText}>Follow requests{n ? ` (${n})` : ""}</Text>
          <Icon name="chevron-forward" size={16} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { padding: spacing.md, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  title: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  link: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  linkText: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
}));
