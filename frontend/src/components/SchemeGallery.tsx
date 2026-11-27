import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { applyPalette } from "@/src/components/Appearance";
import { SchemePreviewModal } from "@/src/components/SchemePreview";
import { Avatar, toast } from "@/src/components/ui";
import { accentsFrom, font, makeStyles, radius, spacing } from "@/src/theme";

type Item = { user: User; scheme: { label: string; colors: string[] }; uses: number };

// Explore: most-used shared colour schemes — preview and apply in one tap.
export function SchemeGallery() {
  const s = useStyles();
  const q = useQuery({ queryKey: ["scheme-gallery"], queryFn: () => api<Item[]>("/schemes/gallery") });
  const [open, setOpen] = useState<Item | null>(null);
  const qc = useQueryClient();
  if (!q.data?.length) return null;
  const apply = async () => {
    const it = open!;
    setOpen(null);
    await applyPalette("custom", it.scheme.colors, it.scheme.label);
    api(`/users/${it.user.user_id}/scheme/applied`, { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["scheme-gallery"] })).catch(() => {});
    toast(`Applied “${it.scheme.label}”`);
  };
  return (
    <View testID="scheme-gallery" style={{ gap: spacing.sm }}>
      <Text style={s.title}>🎨 Colour scheme gallery</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {q.data.map((it) => (
          <Pressable key={it.user.user_id} testID={`scheme-gallery-${it.user.user_id}`} onPress={() => setOpen(it)} style={s.card}>
            <View style={{ flexDirection: "row", height: 36, borderRadius: radius.sm, overflow: "hidden" }}>
              {it.scheme.colors.map((c, i) => <View key={i} style={{ flex: 1, backgroundColor: c }} />)}
            </View>
            <Text numberOfLines={1} style={s.label}>{it.scheme.label}</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Avatar uri={it.user.avatar} name={it.user.name} size={18} />
              <Text numberOfLines={1} style={s.muted}>@{it.user.username}</Text>
            </View>
            <Text style={s.muted}>{it.uses} use{it.uses === 1 ? "" : "s"}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <SchemePreviewModal accents={open ? accentsFrom(open.scheme.colors) : null} title={open?.scheme.label ?? ""} subtitle={open ? `By @${open.user.username} · replaces your custom scheme` : ""}
        onClose={() => setOpen(null)} onApply={apply} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  title: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface },
  card: { width: 150, padding: spacing.sm, gap: 6, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  label: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 11, color: c.muted, flexShrink: 1 },
}));
