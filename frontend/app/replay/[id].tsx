import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { shareLink } from "@/src/share";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Post, shareUrl } from "@/src/api";
import { ClipFrames } from "@/src/components/PostCard";
import { Icon, IconButton, Loading } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Full-screen replay of a live recap or clip. Anyone who can see the post can watch it.

export default function Replay() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [playing, setPlaying] = useState(true);
  const [at, setAt] = useState(0);
  const post = useQuery({ queryKey: ["post", id], queryFn: () => api<Post>(`/posts/${id}`) });
  const lv = post.data?.live;
  const frames = lv?.frames ?? [];
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <View testID="replay-screen" style={s.root}>
      {post.isLoading ? <Loading /> : !lv ? (
        <Text style={s.msg}>{post.error ? (post.error as Error).message : "This replay isn't available."}</Text>
      ) : frames.length ? (
        <Pressable testID="replay-toggle" style={StyleSheet.absoluteFill} onPress={() => setPlaying(!playing)}>
          <ClipFrames frames={frames} style={StyleSheet.absoluteFill} testID="replay-frames" playing={playing} onIndex={setAt} />
          {!playing && <View style={s.pause}><Icon name="play" size={56} color={colors.onSurface} /></View>}
        </Pressable>
      ) : <Text style={s.msg}>This live was saved before replays were recorded, so only its cover and stats are available.</Text>}
      <View style={[s.top, { paddingTop: insets.top + spacing.sm }]}>
        <IconButton testID="replay-back" name="chevron-back" color={colors.onSurface} onPress={back} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={s.title}>{lv?.title || post.data?.caption || "Live replay"}</Text>
          <Text numberOfLines={1} style={s.sub}>{lv?.clip ? (lv.clipped_by?.auto ? `Auto-clip · ${lv.clipped_by?.reason ?? "big moment"}` : `Clipped by: @${lv.clipped_by?.username ?? "a viewer"}`) : `Live recap · ${lv?.minutes ?? 0} min · 👀 ${lv?.peak_viewers ?? 0}`}</Text>
        </View>
        {!!lv && <IconButton testID="replay-share" name="share-social" color={colors.onSurface}
          onPress={() => shareLink(`${lv.clip ? "Clip" : "Live replay"} on VlBΞ: ${lv.title || post.data?.caption || ""}`, shareUrl(id))} />}
      </View>
      {frames.length > 1 && (
        <View style={[s.bar, { bottom: insets.bottom + spacing.lg }]}>
          <View style={[s.fill, { width: `${((at + 1) / frames.length) * 100}%` }]} />
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, justifyContent: "center" },
  msg: { fontFamily: font, color: c.onSurface, textAlign: "center", padding: spacing.xl },
  top: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: c.surface, paddingBottom: spacing.sm },
  title: { fontFamily: font, fontWeight: "900", fontSize: 16, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  pause: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", backgroundColor: c.surface },
  bar: { position: "absolute", left: spacing.lg, right: spacing.lg, height: 4, borderRadius: radius.pill, backgroundColor: c.border, overflow: "hidden" },
  fill: { height: 4, backgroundColor: c.accent4 },
}));
