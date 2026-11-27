import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { applyPalette } from "@/src/components/Appearance";
import { SchemePreviewModal } from "@/src/components/SchemePreview";
import { Avatar, toast } from "@/src/components/ui";
import { accentsFrom, font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Item = { user: User; scheme: { label: string; colors: string[] }; uses: number; crowned?: boolean };
type Contest = { month: string; ends_at: string; votes: Record<string, number>; my_vote: string | null; prize: number;
  winner: { user: User; scheme: { label: string; colors: string[] } | null; votes: number; month: string } | null };

const monthName = (k: string) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, 1).toLocaleDateString(undefined, { month: "long" });

// Explore: most-used shared colour schemes — preview and apply in one tap, plus the monthly "Scheme of the month" vote.
export function SchemeGallery() {
  const s = useStyles();
  const { colors } = useTheme();
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["scheme-gallery"], queryFn: () => api<Item[]>("/schemes/gallery") });
  const contest = useQuery({ queryKey: ["scheme-contest"], queryFn: () => api<Contest>("/schemes/contest") });
  const [open, setOpen] = useState<Item | null>(null);
  const qc = useQueryClient();
  if (!q.data?.length) return null;
  const c = contest.data;
  const daysLeft = c ? Math.max(0, Math.ceil((new Date(c.ends_at).getTime() - Date.now()) / 86400000)) : 0;
  const apply = async () => {
    const it = open!;
    setOpen(null);
    await applyPalette("custom", it.scheme.colors, it.scheme.label);
    api(`/users/${it.user.user_id}/scheme/applied`, { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["scheme-gallery"] })).catch(() => {});
    toast(`Applied “${it.scheme.label}”`);
  };
  const vote = async (it: Item) => {
    try {
      await api("/schemes/contest/vote", { method: "POST", body: { owner_id: it.user.user_id } });
      toast(`Voted for “${it.scheme.label}” 🗳️`);
      qc.invalidateQueries({ queryKey: ["scheme-contest"] });
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <View testID="scheme-gallery" style={{ gap: spacing.sm }}>
      <Text style={s.title}>🎨 Colour scheme gallery</Text>
      {!!c && (
        <View testID="scheme-contest" style={s.contest}>
          <Text style={s.label}>🏆 Scheme of the month · {monthName(c.month)}</Text>
          <Text style={s.muted}>
            {c.my_vote ? "Thanks for voting! " : "Vote for your favourite — one vote a month. "}
            {daysLeft} day{daysLeft === 1 ? "" : "s"} left · winner gets 👑 + {c.prize} coins
          </Text>
          {!!c.winner && (
            <Text testID="scheme-contest-winner" style={s.muted}>
              👑 {monthName(c.winner.month)} winner: @{c.winner.user.username}{c.winner.scheme ? ` · “${c.winner.scheme.label}”` : ""} ({c.winner.votes} vote{c.winner.votes === 1 ? "" : "s"})
            </Text>
          )}
        </View>
      )}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {q.data.map((it) => {
          const mine = it.user.user_id === user?.user_id;
          const voted = c?.my_vote === it.user.user_id;
          const n = c?.votes[it.user.user_id] ?? 0;
          return (
            <View key={it.user.user_id} style={[s.card, it.crowned && { borderColor: colors.accent4, borderWidth: 3 }]}>
              <Pressable testID={`scheme-gallery-${it.user.user_id}`} onPress={() => setOpen(it)} style={{ gap: 6 }}>
                <View style={{ flexDirection: "row", height: 36, borderRadius: radius.sm, overflow: "hidden" }}>
                  {it.scheme.colors.map((col, i) => <View key={i} style={{ flex: 1, backgroundColor: col }} />)}
                </View>
                <Text numberOfLines={1} style={s.label}>{it.crowned ? "👑 " : ""}{it.scheme.label}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Avatar uri={it.user.avatar} name={it.user.name} size={18} />
                  <Text numberOfLines={1} style={s.muted}>@{it.user.username}</Text>
                </View>
                <Text style={s.muted}>{it.uses} use{it.uses === 1 ? "" : "s"} · {n} vote{n === 1 ? "" : "s"}</Text>
              </Pressable>
              {!!c && !mine && (
                <Pressable testID={`scheme-vote-${it.user.user_id}`} disabled={!!c.my_vote} onPress={() => vote(it)}
                  style={[s.vote, voted && { backgroundColor: colors.accent1 }, !!c.my_vote && !voted && { opacity: 0.4 }]}>
                  <Text style={[s.voteText, voted && { color: colors.onAccent }]}>{voted ? "✓ Your vote" : "🗳️ Vote"}</Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </ScrollView>
      <SchemePreviewModal accents={open ? accentsFrom(open.scheme.colors) : null} title={open?.scheme.label ?? ""} subtitle={open ? `By @${open.user.username} · replaces your custom scheme` : ""}
        onClose={() => setOpen(null)} onApply={apply} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  title: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface },
  contest: { padding: spacing.sm, gap: 4, borderRadius: radius.md, borderWidth: 2, borderColor: c.accent4, backgroundColor: c.surfaceSecondary },
  card: { width: 150, padding: spacing.sm, gap: 6, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  label: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface },
  muted: { fontFamily: font, fontSize: 11, color: c.muted, flexShrink: 1 },
  vote: { minHeight: 44, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, alignItems: "center", justifyContent: "center" },
  voteText: { fontFamily: font, fontWeight: "900", fontSize: 13, color: c.onSurface },
}));
