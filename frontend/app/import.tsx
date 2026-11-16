import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Button, Header, Icon, IconButton, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Status = { configured: boolean; connected: boolean; instagram: boolean; name?: string | null; ig_username?: string | null };
type Remote = { remote_id: string; source: string; media_type: string; is_reel: boolean; thumb: string; caption: string; imported: boolean };

export default function ImportScreen() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["meta-status"], queryFn: () => api<Status>("/meta/status") });
  const media = useQuery({ queryKey: ["meta-media"], queryFn: () => api<Remote[]>("/meta/media"), enabled: !!status.data?.connected });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    try {
      const { url } = await api<{ url: string }>("/meta/start", { method: "POST" });
      await WebBrowser.openAuthSessionAsync(url);
      await status.refetch();
    } catch (e: any) {
      toast(e.message);
    }
  };
  const disconnect = async () => {
    await api("/meta/connection", { method: "DELETE" });
    status.refetch();
  };
  const doImport = async () => {
    setBusy(true);
    try {
      const r = await api<{ imported: number }>("/meta/import", { method: "POST", body: { remote_ids: [...sel] } });
      toast(`Brought over ${r.imported} post${r.imported === 1 ? "" : "s"}`);
      setSel(new Set());
      media.refetch();
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["user-posts"] });
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  const header = (
    <View style={{ gap: spacing.lg, padding: spacing.lg }}>
      <Text style={s.section}>From your phone</Text>
      <Text style={s.sub}>Pick photos, videos or reels you saved from Instagram or Facebook. They'll show a "via" tag on your page.</Text>
      <View style={{ flexDirection: "row", gap: spacing.sm }}>
        <Button testID="import-phone-instagram" title="Instagram" icon="logo-instagram" variant="secondary" style={{ flex: 1 }} onPress={() => router.push("/post/new?source=instagram" as any)} />
        <Button testID="import-phone-facebook" title="Facebook" icon="logo-facebook" variant="secondary" style={{ flex: 1 }} onPress={() => router.push("/post/new?source=facebook" as any)} />
      </View>

      <Text style={s.section}>Linked accounts</Text>
      <View testID="meta-link-card" style={s.card}>
        {status.data?.connected ? (
          <>
            <Text style={s.title}>Connected as {status.data.name ?? "you"}{status.data.ig_username ? ` · @${status.data.ig_username}` : ""}</Text>
            <Text style={s.sub}>Select posts below and bring them over to TapIn.</Text>
            <Button testID="meta-disconnect" title="Disconnect" variant="secondary" icon="unlink-outline" onPress={disconnect} />
          </>
        ) : (
          <>
            <Text style={s.title}>Link Instagram & Facebook</Text>
            <Text style={s.sub}>{status.data?.configured === false
              ? "Account linking is being set up. You can bring media over from your phone in the meantime."
              : "Import your posts automatically. Instagram needs a Creator or Business account linked to a Facebook Page."}</Text>
            <Button testID="meta-connect" title="Link accounts" icon="link-outline" disabled={status.data?.configured === false} onPress={connect} />
          </>
        )}
      </View>
    </View>
  );

  return (
    <View style={s.root}>
      <Header title="Bring over posts" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <FlatList
        testID="meta-media-grid"
        data={status.data?.connected ? media.data ?? [] : []}
        numColumns={3}
        keyExtractor={(m) => m.remote_id}
        ListHeaderComponent={header}
        columnWrapperStyle={{ gap: 2, paddingHorizontal: spacing.lg }}
        contentContainerStyle={{ gap: 2, paddingBottom: insets.bottom + 100 }}
        renderItem={({ item }) => {
          const on = sel.has(item.remote_id);
          return (
            <Pressable testID={`meta-item-${item.remote_id}`} disabled={item.imported} style={s.tile}
              onPress={() => setSel((p) => { const n = new Set(p); if (n.has(item.remote_id)) n.delete(item.remote_id); else n.add(item.remote_id); return n; })}>
              <Image source={{ uri: item.thumb }} style={{ width: "100%", height: "100%", opacity: item.imported ? 0.4 : 1 }} contentFit="cover" />
              <View style={s.tag}><Icon name={item.source === "instagram" ? "logo-instagram" : "logo-facebook"} size={12} color={colors.onSurface} />
                {item.media_type === "video" && <Icon name={item.is_reel ? "film-outline" : "videocam-outline"} size={12} color={colors.onSurface} />}</View>
              {(on || item.imported) && <View style={s.check}><Icon name="checkmark-circle" size={22} color={colors.success} /></View>}
            </Pressable>
          );
        }}
      />
      {sel.size > 0 && (
        <View style={[s.footer, { paddingBottom: insets.bottom + spacing.md }]}>
          <Button testID="meta-import-button" title={`Bring over ${sel.size}`} icon="download-outline" loading={busy} onPress={doImport} />
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  section: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  sub: { fontFamily: font, fontSize: 13, color: c.onSurfaceSecondary, lineHeight: 18 },
  title: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  tile: { flex: 1 / 3, aspectRatio: 1, backgroundColor: c.surfaceTertiary },
  tag: { position: "absolute", left: 4, top: 4, flexDirection: "row", gap: 2, backgroundColor: c.surface, borderRadius: 8, padding: 3 },
  check: { position: "absolute", right: 4, bottom: 4, backgroundColor: c.surface, borderRadius: 12 },
  footer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: c.surface, borderTopWidth: 0.5, borderTopColor: c.border },
}));
