import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { useAlerts } from "@/src/components/AlertsBell";
import { Button, Header, Icon, IconButton, Loading, timeAgo, toast } from "@/src/components/ui";
import { BRAND, font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// VlBΞ news: every app update posts here automatically, plus events the VlBΞ team announces.
export default function Alerts() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const q = useAlerts();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [fresh, setFresh] = useState<Set<string> | null>(null); // keep "new" highlights while the screen is open
  useEffect(() => { if (!fresh && q.data) setFresh(new Set(q.data.alerts.filter((a) => a.unread).map((a) => a.alert_id))); }, [q.data, fresh]);
  useEffect(() => { // opening the screen marks everything read
    if (q.data?.unread) api("/alerts/seen", { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["alerts"] })).catch(() => {});
  }, [q.data?.unread]); // eslint-disable-line react-hooks/exhaustive-deps
  const post = async () => {
    if (sending) return;
    setSending(true);
    try {
      await api("/admin/alerts", { method: "POST", body: { title, body, kind: "event" } });
      setTitle(""); setBody(""); toast("Alert sent to everyone");
      qc.invalidateQueries({ queryKey: ["alerts"] });
    } catch (e: any) { toast(e.message); }
    setSending(false);
  };
  const remove = async (id: string) => {
    try { await api(`/admin/alerts/${id}`, { method: "DELETE" }); qc.invalidateQueries({ queryKey: ["alerts"] }); } catch (e: any) { toast(e.message); }
  };
  return (
    <View style={s.root}>
      <Header title="Alerts" left={<IconButton testID="alerts-back" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />} />
      {q.isLoading ? <Loading /> : (
        <FlatList
          testID="alerts-list"
          data={q.data?.alerts ?? []}
          keyExtractor={(a) => a.alert_id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={user?.role === "admin" ? (
            <View testID="admin-post-alert" style={[s.card, { gap: spacing.sm }]}>
              <Text style={s.title}>Announce an event</Text>
              <TextInput testID="alert-title-input" style={s.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="Title" placeholderTextColor={colors.muted} />
              <TextInput testID="alert-body-input" style={[s.input, { minHeight: 72 }]} value={body} onChangeText={setBody} multiline maxLength={1000} placeholder="What's happening?" placeholderTextColor={colors.muted} />
              <Button testID="alert-send" title="Send to everyone" icon="megaphone-outline" loading={sending} disabled={!title.trim()} onPress={post} />
            </View>
          ) : undefined}
          ListEmptyComponent={<Text style={s.muted}>No alerts yet.</Text>}
          renderItem={({ item }) => (
            <View testID={`alert-${item.alert_id}`} style={[s.card, fresh?.has(item.alert_id) && { borderColor: BRAND.gold, borderWidth: 1.5 }]}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
                <Icon name={item.kind === "event" ? "calendar" : "sparkles"} size={18} color={colors.onSurface} />
                <Text style={[s.tag, { flex: 1 }]}>{item.kind === "event" ? "EVENT" : "NEW FEATURE"} · {timeAgo(item.created_at)}</Text>
                {fresh?.has(item.alert_id) && <View style={[s.dot, { backgroundColor: colors.live }]} />}
                {user?.role === "admin" && <IconButton testID={`alert-delete-${item.alert_id}`} name="trash-outline" size={18} onPress={() => remove(item.alert_id)} />}
              </View>
              <Text style={s.title}>{item.title}</Text>
              <Text style={s.body}>{item.body}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  card: { borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary, padding: spacing.md, gap: spacing.xs },
  tag: { fontFamily: font, fontWeight: "800", fontSize: 11, color: c.muted },
  title: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  body: { fontFamily: font, fontSize: 14, lineHeight: 20, color: c.onSurface },
  muted: { fontFamily: font, color: c.muted, textAlign: "center", marginTop: spacing.xl },
  dot: { width: 8, height: 8, borderRadius: 4 },
  input: { minHeight: 44, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontFamily: font, color: c.onSurface, textAlignVertical: "top" },
}));
