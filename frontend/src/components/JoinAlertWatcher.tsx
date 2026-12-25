import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";

type JoinAlert = { alert_id: string; kind: "join" | "reminder" | "shoutout" | "nudge" | "gamer_match" | "squad" | "game_night" | "support_overdue" | "livekit_down" | "livekit_ok" | "versus" | "glimpse_mention" | "glimpse_gift" | "glimpse_thanks" | "follow_request" | "follow_approved"; post_id?: string | null; tag?: string | null; stream_id: string | null; title: string; host: User; starts_at?: string | null; created_at: string };

// Fixed colors: this banner floats over any screen.
const WHITE = "#FFFFFF";
const BG = "#17151C";
const RED = "#EF4444";

// In-app join alert: a streamer you follow asked you to join their live.
export function JoinAlertWatcher() {
  const router = useRouter();
  const path = usePathname();
  const me = useAuth().user?.user_id;
  const insets = useSafeAreaInsets();
  const [gone, setGone] = useState<Set<string>>(new Set());
  const q = useQuery({ queryKey: ["join-alerts"], queryFn: () => api<JoinAlert[]>("/me/join-alerts"), refetchInterval: 15000 });
  const a = (q.data ?? []).find((x) => !gone.has(x.alert_id) && !(x.stream_id && path.startsWith(`/stream/${x.stream_id}`)));
  const close = (x = a) => {
    if (!x) return;
    setGone((g) => new Set(g).add(x.alert_id));
    api(`/me/join-alerts/${x.alert_id}/seen`, { method: "POST" }).catch(() => {});
  };
  // Info-only banners (matches, shoutouts) slide away on their own so they don't cover screen headers
  useEffect(() => {
    if (!a || !["gamer_match", "shoutout"].includes(a.kind)) return;
    const t = setTimeout(() => close(a), 8000);
    return () => clearTimeout(t);
  }, [a?.alert_id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!a) return null;
  return (
    <View testID="join-alert-banner" style={[s.box, { top: insets.top + spacing.sm }]}>
      <Avatar uri={a.host.avatar} name={a.host.name} size={40} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={3} style={s.title}>{a.kind === "reminder"
          ? `@${a.host.username} goes live in ${Math.max(1, Math.round((new Date(a.starts_at ?? a.created_at).getTime() - Date.now()) / 60000))} min`
          : a.kind === "shoutout" ? `@${a.host.username} gave you a shoutout! 🏆`
          : a.kind === "nudge" ? `🔥 Keep your ${a.title}-week streak alive`
          : a.kind === "gamer_match" ? `🎮 You matched with @${a.host.username}!`
          : a.kind === "game_night" ? `🎮 #${a.tag} game night starts in ${Math.max(1, Math.round((new Date(a.starts_at ?? a.created_at).getTime() - Date.now()) / 60000))} min`
          : a.kind === "squad" ? `🎮 @${a.host.username} wants you to squad up in their live!`
          : a.kind === "support_overdue" ? `⏰ @${a.host.username} has waited over 2 hours for help`
          : a.kind === "glimpse_mention" ? `✨ @${a.host.username} mentioned you in their Glimpse`
          : a.kind === "glimpse_gift" ? `🎁 @${a.host.username} sent you a gift on your Glimpse`
          : a.kind === "glimpse_thanks" ? `💖 @${a.host.username} thanked you for your gift`
          : a.kind === "follow_request" ? `🔒 @${a.host.username} asked to follow you`
          : a.kind === "follow_approved" ? `✅ @${a.host.username} accepted your follow request`
          : a.kind === "versus" ? "⚔️ Vibe Versus"
          : a.kind === "livekit_down" ? "🔴 Live video stopped working"
          : a.kind === "livekit_ok" ? "✅ Live video is working again"
          : `@${a.host.username} wants you to join their live`}</Text>
        {!!a.title && a.kind !== "nudge" && <Text numberOfLines={1} style={s.sub}>{a.title}</Text>}
        {a.kind === "nudge" && <Text numberOfLines={2} style={s.sub}>Go live on schedule before the week ends</Text>}
      </View>
      <Pressable testID="join-alert-dismiss" hitSlop={8} style={s.later} onPress={() => close()}><Text style={s.laterText}>Later</Text></Pressable>
      <Pressable testID="join-alert-join" style={s.join} onPress={() => { close(); router.push((a.kind === "follow_request" ? "/follow-requests" : a.kind === "glimpse_thanks" ? `/chat/${a.host.user_id}` : a.kind === "glimpse_gift" && me ? `/glimpse/${me}` : a.kind === "glimpse_mention" ? `/glimpse/${a.host.user_id}` : a.kind === "versus" && a.post_id ? `/post/${a.post_id}` : a.kind === "support_overdue" ? "/admin?tab=Support" : a.kind.startsWith("livekit") ? "/admin?tab=Setup" : a.stream_id ? `/stream/${a.stream_id}` : a.kind === "nudge" ? "/stream/new" : a.kind === "gamer_match" ? `/chat/${a.host.user_id}` : a.kind === "game_night" ? `/tribe/${a.tag}` : a.post_id ? `/post/${a.post_id}` : `/user/${a.host.user_id}`) as any); }}>
        <Text style={s.joinText}>{a.kind === "versus" ? "View" : a.kind === "support_overdue" ? "Reply" : a.kind.startsWith("livekit") ? "Check" : a.stream_id ? "Join" : a.kind === "nudge" ? "Go live" : a.kind === "gamer_match" ? "Chat" : a.kind === "game_night" ? "Open" : "View"}</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  box: { position: "absolute", left: spacing.md, right: spacing.md, zIndex: 100, flexDirection: "row", alignItems: "center", gap: spacing.sm,
    backgroundColor: BG, borderRadius: radius.lg, padding: spacing.md, borderWidth: 2, borderColor: RED, elevation: 8 },
  title: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 14 },
  sub: { color: "rgba(255,255,255,0.7)", fontFamily: font, fontSize: 12 },
  later: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs },
  laterText: { color: "rgba(255,255,255,0.7)", fontFamily: font, fontWeight: "700" },
  join: { backgroundColor: RED, borderRadius: radius.pill, minHeight: 44, paddingHorizontal: spacing.lg, justifyContent: "center" },
  joinText: { color: WHITE, fontFamily: font, fontWeight: "900" },
});
