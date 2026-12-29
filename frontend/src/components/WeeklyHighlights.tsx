import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { api, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { ShoutoutButton } from "@/src/components/ShoutoutButton";
import { Icon } from "@/src/components/ui";
import { shareImage } from "@/src/shareImage";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Week = { week_start: string; week_end: string; lives: number; minutes: number; peak_viewers: number; best_live?: string | null;
  gifts: number; diamonds: number; new_fans: number; top_gifter: User | null; streak: number };

// Interactions tab: last week's highlights for streamers. Appears each Monday-week until dismissed.
export function WeeklyHighlights() {
  const s = useStyles();
  const { colors } = useTheme();
  const q = useQuery({ queryKey: ["weekly-highlights"], queryFn: () => api<Week>("/me/weekly-highlights") });
  const [hidden, setHidden] = useState(true);
  const { user } = useAuth();
  const key = q.data && user ? `weekly-highlights-${user.user_id}-${q.data.week_start}` : null;
  useEffect(() => {
    if (key) AsyncStorage.getItem(key).then((v) => setHidden(v === "1"));
  }, [key]);
  const w = q.data;
  if (!w || hidden || (!w.lives && !w.new_fans)) return null;
  const stats = [
    { k: "lives", label: "Lives", v: w.lives },
    { k: "minutes", label: "Minutes", v: w.minutes },
    { k: "peak", label: "Best crowd", v: w.peak_viewers },
    { k: "diamonds", label: "💎 Earned", v: w.diamonds },
    { k: "gifts", label: "Gifts", v: w.gifts },
    { k: "fans", label: "New fans", v: w.new_fans },
  ];
  return (
    <View testID="weekly-highlights" style={s.box}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[s.title, { flex: 1 }]}>Your week · {w.week_start.slice(5).replace("-", "/")} – {w.week_end.slice(5).replace("-", "/")}</Text>
        <Pressable testID="weekly-highlights-dismiss" hitSlop={10} style={s.x} onPress={() => { setHidden(true); if (key) AsyncStorage.setItem(key, "1"); }}>
          <Icon name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>
      <View style={s.grid}>
        {stats.map((x) => (
          <View key={x.k} style={s.cell}>
            <Text testID={`weekly-${x.k}`} style={s.num}>{x.v.toLocaleString("en-US")}</Text>
            <Text style={s.lbl}>{x.label}</Text>
          </View>
        ))}
      </View>
      {!!w.top_gifter && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <Text style={[s.sub, { flex: 1 }]}>🏆 Top gifter: {w.top_gifter.name}</Text>
          <ShoutoutButton fan={w.top_gifter} />
        </View>
      )}
      {!!w.best_live && <Text numberOfLines={1} style={s.sub}>🔥 Best live: {w.best_live}</Text>}
      {w.streak > 0 && <Text style={s.sub}>📅 On-schedule streak: {w.streak} week{w.streak === 1 ? "" : "s"}</Text>}
      <Pressable testID="weekly-share-image" style={s.share} onPress={() => shareImage("/api/me/weekly-highlights.png", "my-week.png", "My week on VlBΞ")}>
        <Icon name="image" size={16} color={colors.onBrandPrimary} /><Text style={s.shareText}>Share as picture</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  box: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.lg, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surface },
  title: { fontFamily: font, fontWeight: "900", fontSize: 15, color: c.onSurface },
  x: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: spacing.sm },
  cell: { width: "33.33%", alignItems: "center" },
  num: { fontFamily: font, fontWeight: "900", fontSize: 20, color: c.onSurface },
  lbl: { fontFamily: font, fontSize: 11, color: c.muted },
  share: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, borderRadius: radius.pill, backgroundColor: c.brandPrimary },
  shareText: { fontFamily: font, fontWeight: "800", color: c.onBrandPrimary },
  sub: { fontFamily: font, fontSize: 13, color: c.onSurface },
}));
