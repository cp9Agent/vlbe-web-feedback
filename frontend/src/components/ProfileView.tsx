import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Dimensions, FlatList, Platform, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";

import { api, imgSrc, PageStyle, Post, StreamerInfo, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { AdminBanSheet, BlockSheet } from "@/src/components/Contacts";
import { contrastInk, MySpaceSections, pageInk, ThemeBackdrop } from "@/src/components/MySpace";
import { FamilyBadge } from "@/src/components/FamilyEmblem";
import { SharedSchemeButton } from "@/src/components/SharedScheme";
import { ReportSheet, ReportTarget } from "@/src/components/ReportSheet";
import { StyledHandle, StyledName } from "@/src/components/NameText";
import { SubscribeButton, SubscriptionSetup } from "@/src/components/Subscriptions";
import { GifterBoard } from "@/src/components/GifterBoard";
import { AwayMessageSheet, StatusPill, StatusSheet } from "@/src/components/Presence";
import { ProfileAvatar } from "@/src/components/ProfileAvatar";
import { UpcomingLives } from "@/src/components/ScheduleLive";
import { StreakRewards } from "@/src/components/StreakRewards";
import { VibeLevelCard } from "@/src/components/VibeLevel";
import { TopSupporters } from "@/src/components/TopSupporters";
import { Button, Empty, Icon, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Profile = User & StreamerInfo & { page_style?: PageStyle; profile_theme?: string; mood?: string; followers: number; following: number; posts_count: number; is_following: boolean; is_me: boolean; diamonds?: number | null;
  is_private?: boolean; locked?: boolean; follow_requested?: boolean; follow_requests?: number };
const TILE = (Dimensions.get("window").width - 4) / 3;

export function ProfileView({ uid, bottomPad = 0 }: { uid: string; bottomPad?: number }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [blockOpen, setBlockOpen] = useState(false);
  const [report, setReport] = useState<ReportTarget | null>(null);
  const [banOpen, setBanOpen] = useState(false);
  const router = useRouter();
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const [busy, setBusy] = useState(false);
  const prof = useQuery({ queryKey: ["user", uid], queryFn: () => api<Profile>(`/users/${uid}`) });
  const posts = useQuery({ queryKey: ["user-posts", uid], queryFn: () => api<Post[]>(`/users/${uid}/posts`) });
  const [tab, setTab] = useState<"post" | "video" | "live" | "gifters">("post");
  const [awayOpen, setAwayOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const kindOf = (x: Post) => (x.kind ?? (x.media_type === "video" ? "video" : "post"));
  const shown = (posts.data ?? []).filter((x) => (tab === "video" ? x.kind === "loopz" || kindOf(x) === "video" : kindOf(x) === tab))
    .sort((a, b) => Number(!!((b as any).loopz?.pinned ?? (b as any).pinned)) - Number(!!((a as any).loopz?.pinned ?? (a as any).pinned)));

  if (prof.isLoading) return <Loading />;
  if (!prof.data) return <Empty icon="alert-circle-outline" title="Could not load profile" action={<Button title="Retry" onPress={() => prof.refetch()} />} />;
  const p = prof.data;
  const ps = p.page_style ?? {};
  const ink = pageInk(p.profile_theme, ps);
  const bc = ps.border_color ? { borderColor: ps.border_color } : null;
  const btn = ps.button_color ? { backgroundColor: ps.button_color, borderColor: ps.border_color ?? colors.onSurface } : undefined;

  const follow = async () => {
    setBusy(true);
    try {
      await api(`/users/${uid}/follow`, { method: "POST" });
      await prof.refetch();
      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["feed"] });
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  const badgesNode = (
    <View>
      <View testID="streamer-level" style={s.levelRow}>
        <View style={s.levelPill}><Icon name="radio" size={12} color={colors.onBrandPrimary} /><Text style={s.levelText}>Streamer Lv {p.streamer_level}</Text></View>
        <Text style={s.levelSub}>{p.diamonds_earned.toLocaleString("en-US")} / {p.next_level_at.toLocaleString("en-US")} diamonds to next level</Text>
        {p.diamonds != null && <Text testID="profile-diamonds" style={s.levelSub}>💎 {p.diamonds.toLocaleString("en-US")} diamonds</Text>}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.badges} testID="profile-badges">
        {p.badges.map((b) => (
          <View key={b.id} testID={`badge-${b.id}`} style={[s.badge, !b.earned && { opacity: 0.35 }]}>
            <View style={[s.badgeIcon, { backgroundColor: b.earned ? b.color : colors.surfaceTertiary }]}>
              <Icon name={(b.earned ? b.icon : "lock-closed") as any} size={18} color={b.earned ? contrastInk(b.color) : colors.muted} />
            </View>
            <Text numberOfLines={1} style={s.badgeName}>{b.name}</Text>
            <Text style={s.badgeLv}>{b.earned ? "Earned" : `Lv ${b.level}`}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );

  const header = (
    <View style={s.header}>
      <View style={s.heroWrap}>
      <ThemeBackdrop theme={p.profile_theme} ps={ps}>
      {!!(p as any).banner && <Image testID="profile-banner" source={imgSrc((p as any).banner)} style={s.banner} contentFit="cover" />}
      <View style={[s.hero, bc, !!(p as any).banner && { borderTopWidth: 0 }]}>
      <View style={s.top}>
        <ProfileAvatar uri={p.is_me ? me?.avatar ?? p.avatar : p.avatar} name={p.name} online={p.online} status={p.status} mine={!!p.is_me} />
        <View style={s.stats}>
          {[["posts", p.posts_count], ["followers", p.followers], ["following", p.following]].map(([k, v]) => (
            <Pressable key={k} testID={`profile-${k}-button`} style={s.stat} disabled={k === "posts"}
              onPress={() => router.push(`/user/follows?id=${uid}&tab=${k}` as any)}>
              <Text testID={`profile-${k}-count`} style={[s.statNum, { color: ink }]}>{v}</Text>
              <Text style={[s.statLabel, { color: ink, opacity: 0.8 }]}>{k}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <StyledName testID="profile-name" st={{ ...ps, medal: (p as any).style?.medal, medal_host: (p as any).style?.medal_host } as any} style={[s.name, { color: ink }]}>{p.name}</StyledName>
      <Text style={[s.username, { color: ink }]}><StyledHandle testID="profile-handle" st={ps} style={{ opacity: ps.handle_color ? 1 : 0.8 }}>@{p.username}</StyledHandle>{p.mood ? `  ·  mood: ${p.mood}` : ""}</Text>
      {!!((p as any).family_name || (p as any).family_emblem || (p as any).family_emoji) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
          {(p as any).family_emblem || (p as any).family_emoji ? <FamilyBadge testID="profile-family-badge" size={20} fb={{ emblem: (p as any).family_emblem, emoji: (p as any).family_emoji }} /> : <Text style={[s.family, { color: ink }]}>👪</Text>}
          {!!(p as any).family_name && <Text testID="profile-family-name" style={[s.family, { color: ink, marginTop: 0 }]}>{(p as any).family_name} family</Text>}
        </View>
      )}
      {!!p.bio && <Text style={[s.bio, { color: ink }]}>{p.bio}</Text>}
      {(() => {
        const away = p.is_me ? me?.away_message : p.away_message;
        return away ? (
          <Pressable testID="profile-away-message" disabled={!p.is_me} onPress={() => setAwayOpen(true)} style={s.away}>
            <Text style={s.awayText}><Text style={{ fontWeight: "900" }}>Away Message: </Text>{away}</Text>
          </Pressable>
        ) : null;
      })()}
      {(p.is_me || (p.status && p.status !== "offline")) && (
        <View style={{ marginTop: spacing.sm }}>
          <StatusPill testID="profile-status-pill" status={p.is_me ? (me?.status_choice ?? "online") : p.status} onPress={p.is_me ? () => setStatusOpen(true) : undefined} />
        </View>
      )}
      {p.is_me && <AwayMessageSheet visible={awayOpen} onClose={() => setAwayOpen(false)} />}
      {p.is_me && <StatusSheet visible={statusOpen} onClose={() => setStatusOpen(false)} />}
      </View>
      </ThemeBackdrop>
      </View>
      <View style={s.actions}>
        {p.is_me ? (
          <>
            <Button testID="edit-profile-button" title="Edit" icon="create-outline" variant="secondary" style={[{ flex: 1 }, btn]} onPress={() => router.push("/edit-profile")} />
            <Button testID="customize-page-button" title="Page" variant="secondary" icon="color-palette-outline" style={[{ flex: 1 }, btn]} onPress={() => router.push("/edit-page" as any)} />
          </>
        ) : (
          <>
            <Button testID="follow-button" title={p.is_following ? "Following" : p.follow_requested ? "Requested" : p.is_private ? "Request" : "Follow"} variant={p.is_following || p.follow_requested ? "secondary" : "primary"} loading={busy} style={[{ flex: 1 }, btn]} onPress={follow} />
            <Button testID="message-button" title="Message" variant="secondary" icon="chatbubble-ellipses-outline" style={[{ flex: 1 }, btn]} onPress={() => router.push(`/chat/${uid}` as any)} />
            <Button testID="block-button" title="" variant="secondary" icon="ban-outline" onPress={() => (me?.role === "admin" ? setBanOpen(true) : setBlockOpen(true))} />
          </>
        )}
      </View>
      {p.is_me && !!p.follow_requests && (
        <Pressable testID="profile-follow-requests" onPress={() => router.push("/follow-requests" as any)} style={s.reportAge}>
          <Icon name="lock-closed-outline" size={14} color={colors.onSurface} />
          <Text style={[s.reportAgeText, { color: colors.onSurface }]}>{p.follow_requests} follow request{p.follow_requests === 1 ? "" : "s"} waiting</Text>
        </Pressable>
      )}
      <MySpaceSections p={p as any} badges={me?.is_minor ? undefined : badgesNode} />
      <UpcomingLives uid={uid} hostName={p.username} />
      {p.is_me && <VibeLevelCard />}
      {p.is_me && <StreakRewards />}
      <TopSupporters uid={uid} name={p.name} />
      {!!(p as any).scheme_crown && <Text testID="profile-scheme-crown" style={s.levelSub}>👑 Scheme of the month winner</Text>}
      {!!(p as any).game_champ && (
        <Pressable testID="profile-game-champ" onPress={() => router.push("/games" as any)}
          style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", paddingHorizontal: 14, borderRadius: 22, borderWidth: 2, borderColor: colors.accent4, backgroundColor: colors.surfaceSecondary }}>
          <Text style={{ fontSize: 18 }}>🏆</Text>
          <View style={{ flexShrink: 1 }}>
            <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 14, color: colors.onSurface }}>Game Champ</Text>
            <Text style={{ fontFamily: font, fontSize: 12, color: colors.muted }}>Top comment-game player last week</Text>
          </View>
        </Pressable>
      )}
      {!!(p as any).battle_wins && <Text testID="profile-battle-wins" style={s.levelSub}>⚔️ {(p as any).battle_wins} live battle win{(p as any).battle_wins === 1 ? "" : "s"}</Text>}
      {!p.is_me && !!(p as any).shared_scheme && <SharedSchemeButton uid={uid} name={p.name} scheme={(p as any).shared_scheme} />}
      {me?.is_minor ? null : p.is_me ? <SubscriptionSetup info={p as any} uid={uid} /> : <SubscribeButton info={p as any} uid={uid} name={p.name} />}
      {!p.is_me && me?.role !== "admin" && <BlockSheet user={p} visible={blockOpen} onClose={() => setBlockOpen(false)} />}
      {!p.is_me && me?.role === "admin" && <AdminBanSheet user={p} banned={!!(p as any).banned} visible={banOpen} onClose={() => setBanOpen(false)} onDone={() => qc.invalidateQueries({ queryKey: ["user", uid] })} />}
      {!p.is_me && (
        <Pressable testID="report-user-button" style={s.reportAge} onPress={() => setReport({ kind: "user", id: uid, label: `@${p.username || p.name}` })}>
          <Icon name="flag-outline" size={14} color={colors.muted} />
          <Text style={s.reportAgeText}>Report this account</Text>
        </Pressable>
      )}
      <ReportSheet target={report} onClose={() => setReport(null)} />
      {!p.is_me && (
        <Pressable testID="report-age-button" style={s.reportAge} onPress={() => reportAge(uid)}>
          <Icon name="flag-outline" size={14} color={colors.muted} />
          <Text style={s.reportAgeText}>Report: pretending to be a different age</Text>
        </Pressable>
      )}
      <View style={s.tabs}>
        {([["post", "Posts", "grid"], ["video", "LOOPZ", "play-circle"], ["live", "Lives", "radio"], ["gifters", "Gifters", "trophy"]] as const).map(([k, label, icon]) => (
          <Pressable key={k} testID={`profile-tab-${k}`} onPress={() => setTab(k)} style={[s.tabBtn, tab === k && { backgroundColor: ps.button_color || colors.accent4 }]}>
            <Icon name={icon} size={16} color={tab === k ? colors.onAccent : colors.onSurface} />
            <Text style={[s.tabText, tab === k && { color: colors.onAccent }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <FlatList
      testID="profile-posts-grid"
      data={shown}
      numColumns={3}
      keyExtractor={(i) => i.post_id}
      ListHeaderComponent={header}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, paddingBottom: bottomPad + spacing.xl }}
      refreshControl={<RefreshControl refreshing={prof.isRefetching} onRefresh={() => { prof.refetch(); posts.refetch(); }} />}
      ListEmptyComponent={p.locked && tab !== "gifters" ? <Empty testID="profile-private-locked" icon="lock-closed-outline" title="This account is private" subtitle={p.follow_requested ? "Your follow request is waiting for approval." : "Follow this account to see their posts, Glimpses and photos."} />
        : tab === "gifters" ? <View style={{ padding: spacing.lg }}><GifterBoard uid={uid} liveLabel="Last live" /></View>
        : posts.isLoading ? <Loading /> : <Empty icon={tab === "live" ? "radio-outline" : tab === "video" ? "film-outline" : "camera-outline"} title={tab === "live" ? "No saved lives yet" : tab === "video" ? "No LOOPZ yet" : "No posts yet"} />}
      renderItem={({ item }) => (
        <Pressable testID={`grid-post-${item.post_id}`} onPress={() => router.push((item.kind === "loopz" ? `/loopz?start=${item.post_id}` : `/post/${item.post_id}`) as any)}>
          {item.media_type === "video" ? (
            <View testID={`grid-video-${item.post_id}`} style={[s.tile, { alignItems: "center", justifyContent: "center" }]}>
              <Icon name="play-circle" size={36} color={colors.onSurface} />
            </View>
          ) : <Image source={imgSrc(item.thumbnail || item.image)} style={s.tile} contentFit="cover" transition={150} />}
          {!!((item as any).loopz?.pinned ?? (item as any).pinned) && <View testID={`grid-pinned-${item.post_id}`} style={[s.srcDot, { backgroundColor: colors.accent4 }]}><Icon name="pin" size={14} color={colors.onAccent} /></View>}
          {item.kind === "live" && <View testID={`grid-live-${item.post_id}`} style={[s.srcDot, { backgroundColor: colors.live }]}><Icon name="radio" size={14} color={colors.onLive} /></View>}
          {!!item.repost_of && <View style={[s.srcDot, { left: 6, right: undefined }]}><Icon name="repeat" size={14} color={colors.onSurface} /></View>}
          {!!item.source && <View style={s.srcDot}><Icon name={item.source === "instagram" ? "logo-instagram" : "logo-facebook"} size={14} color={colors.onSurface} /></View>}
          {!!(item as any).auto_hidden && (
            <View testID={`grid-hidden-${item.post_id}`} style={[s.srcDot, { left: 6, right: undefined, top: undefined, bottom: 6, backgroundColor: colors.error }]}>
              <Icon name="eye-off" size={14} color={colors.onError} />
            </View>
          )}
        </Pressable>
      )}
    />
  );
}

function reportAge(uid: string) {
  const go = async () => {
    try { await api(`/users/${uid}/report-age`, { method: "POST", body: {} }); toast("Thanks. VlBΞ will review this report."); } catch (e: any) { toast(e.message); }
  };
  if (Platform.OS === "web") return window.confirm("Report this person for pretending to be a child or an adult?") && go();
  Alert.alert("Report age?", "Report this person for pretending to be a child or an adult? VlBΞ reviews every report.", [{ text: "Cancel", style: "cancel" }, { text: "Report", style: "destructive", onPress: go }]);
}

const useStyles = makeStyles((c) => ({
  family: { fontFamily: font, fontWeight: "900", fontSize: 13, marginTop: 2 },
  reportAge: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, marginTop: spacing.sm },
  reportAgeText: { fontFamily: font, fontSize: 12, color: c.muted },
  tabs: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg },
  tabBtn: { flex: 1, height: 44, flexDirection: "row", gap: 4, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: c.onSurface, borderRadius: 14 },
  tabText: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onSurface },
  header: { padding: spacing.lg, gap: spacing.xs, marginBottom: spacing.sm },
  top: { flexDirection: "row", alignItems: "center", gap: spacing.xl, marginBottom: spacing.md },
  stats: { flex: 1, flexDirection: "row", justifyContent: "space-around" },
  stat: { alignItems: "center" },
  statNum: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  statLabel: { fontFamily: font, fontSize: 12, color: c.muted },
  name: { fontFamily: font, fontWeight: "800", fontSize: 18, color: c.onSurface },
  username: { fontFamily: font, fontSize: 14, color: c.muted },
  bio: { fontFamily: font, fontSize: 14, color: c.onSurface, marginTop: spacing.xs, lineHeight: 20 },
  away: { alignSelf: "flex-start", backgroundColor: c.brandTertiary, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, marginTop: spacing.sm },
  awayText: { fontFamily: font, fontStyle: "italic", fontSize: 13, color: c.onBrandTertiary },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  levelRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.sm, flexWrap: "wrap" },
  levelPill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: c.brandPrimary, borderRadius: radius.pill, paddingHorizontal: spacing.md, height: 26 },
  levelText: { color: c.onBrandPrimary, fontFamily: font, fontWeight: "800", fontSize: 12 },
  levelSub: { fontFamily: font, fontSize: 11, color: c.muted },
  badges: { gap: spacing.md, paddingVertical: spacing.sm },
  badge: { alignItems: "center", width: 64, gap: 2, flexShrink: 0 },
  badgeIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  badgeName: { fontFamily: font, fontWeight: "700", fontSize: 10, color: c.onSurface },
  badgeLv: { fontFamily: font, fontSize: 9, color: c.muted },
  banner: { height: 130, borderWidth: 2, borderBottomWidth: 0, borderColor: c.onSurface },
  heroWrap: { marginBottom: spacing.md },
  hero: { padding: spacing.lg, borderWidth: 2, borderColor: c.onSurface, gap: 2 },
  tile: { width: TILE, height: TILE, backgroundColor: c.surfaceTertiary },
  srcDot: { position: "absolute", top: 6, right: 6, backgroundColor: c.surface, borderRadius: 10, padding: 3 },
}));
