import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { LoopzBottomNav } from "@/src/components/LoopzBottomNav";
import { getPlaybackBudget, useFeedPlayback } from "@/src/media/FeedPlayback";
import { LoopzPlayer } from "@/src/components/loopz/LoopzPlayer";
import { GlassSurface } from "@/src/glass";
import { Icon, toast } from "@/src/components/ui";
import { LUX } from "@/src/liveUI";
import { LOOPZ_CATEGORIES, LOOPZ_TABS, type LoopzPost } from "@/src/loopz";
import { contrastInk, font, makeStyles, radius, readableAccent, spacing, useTheme } from "@/src/theme";

type LoopzFeedResponse = { items: LoopzPost[] };
type VisibleToken = { item: LoopzPost; index?: number | null; key: string; isViewable: boolean };
type LoopzPrefs = {
  interests?: string[]; autoplay?: boolean; data_saver?: boolean; reset_at?: string | null;
  hidden_creators?: string[]; not_interested_count?: number;
};

const tabs = LOOPZ_TABS as readonly { id: string; label: string }[];

function useLoopzFeedTheme() {
  const s = useStyles();
  const { colors, scheme } = useTheme();
  return { s, colors, LUX: { obsidian: contrastInk(colors.accent4), gold: colors.accent4, goldInk: readableAccent(colors.accent4, scheme), muted: colors.muted, pearl: colors.onSurface } };
}

export default function LoopzScreen() {
  const router = useRouter();
  const qc = useQueryClient();
  const { s, colors, LUX } = useLoopzFeedTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const compact = width < 430;
  const params = useLocalSearchParams<{ start?: string; video?: string; tab?: string; sound?: string }>();
  const startId = params.start || params.video || "";
  const initialTab = tabs.some((t) => t.id === params.tab) ? String(params.tab) : "foryou";
  const [tab, setTab] = useState(initialTab);
  const [soundFilter, setSoundFilter] = useState<string | null>(params.sound || null);
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [focused, setFocused] = useState(true);
  const playback = useFeedPlayback();
  const budget = getPlaybackBudget(playback.dataSaver, playback.pressure);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [prefInterests, setPrefInterests] = useState<string[]>([]);
  const [prefAutoplay, setPrefAutoplay] = useState(true);
  const [prefDataSaver, setPrefDataSaver] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- feed tab follows the deep-link parameter
    if (params.tab && tabs.some((t) => t.id === params.tab)) setTab(String(params.tab));
  }, [params.tab]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- sound deep link selects the music tab
  useEffect(() => { if (params.sound) { setSoundFilter(params.sound); if (!params.tab) setTab("music"); } }, [params.sound, params.tab]);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 350);
    return () => clearTimeout(t);
  }, [q]);

  const soundKey = soundFilter ?? "";
  const feed = useQuery<LoopzFeedResponse>({
    queryKey: ["loopz-feed", tab, debouncedQ, soundKey],
    queryFn: () => {
      const qs = new URLSearchParams();
      qs.set("tab", tab);
      if (debouncedQ) qs.set("q", debouncedQ);
      if (soundKey) qs.set("sound", soundKey);
      return api<LoopzFeedResponse>(`/loopz/feed?${qs.toString()}`);
    },
    staleTime: 15_000,
  });

  const startPost = useQuery<LoopzPost>({
    queryKey: ["loopz-start", startId],
    queryFn: () => api<LoopzPost>(`/loopz/${startId}`),
    enabled: !!startId,
    staleTime: 20_000,
  });

  const items = useMemo(() => {
    const base = feed.data?.items ?? [];
    const pinned = startPost.data;
    if (!pinned) return base;
    return [pinned, ...base.filter((x) => x.post_id !== pinned.post_id)];
  }, [feed.data, startPost.data]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- new feed starts at the first loop
  useEffect(() => { setActiveIndex(0); }, [tab, debouncedQ, soundKey, startId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- keep the active card inside the feed
  useEffect(() => { if (activeIndex >= items.length) setActiveIndex(Math.max(0, items.length - 1)); }, [items.length, activeIndex]);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    qc.invalidateQueries({ queryKey: ["loopz-feed"] });
    return () => setFocused(false);
  }, [qc]));

  const prefs = useQuery<LoopzPrefs>({
    queryKey: ["loopz-preferences"],
    queryFn: () => api<LoopzPrefs>("/loopz/preferences"),
    enabled: prefsOpen,
    staleTime: 10_000,
  });
  useEffect(() => {
    if (!prefsOpen || !prefs.data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the preference sheet from the server
    setPrefInterests(prefs.data.interests ?? []);
    setPrefAutoplay(prefs.data.autoplay !== false);
    setPrefDataSaver(!!prefs.data.data_saver);
  }, [prefsOpen, prefs.data]);

  const openPrefs = () => { setPrefsOpen(true); qc.invalidateQueries({ queryKey: ["loopz-preferences"] }); };
  const savePrefs = async (reset = false) => {
    if (savingPrefs) return;
    setSavingPrefs(true);
    try {
      if (reset) {
        await api("/loopz/reset-recommendations", { method: "POST", body: {} });
        setPrefInterests([]);
        toast("Your recommendations were reset");
      } else {
        await api("/loopz/preferences", { method: "PUT", body: { interests: prefInterests, autoplay: prefAutoplay, data_saver: prefDataSaver } });
        toast("Your LOOPZ preferences are saved");
      }
      qc.invalidateQueries({ queryKey: ["loopz-feed"] });
      qc.invalidateQueries({ queryKey: ["loopz-preferences"] });
      setPrefsOpen(false);
    } catch (e: any) { toast(e?.message || "Couldn't save preferences"); }
    finally { setSavingPrefs(false); }
  };

  // eslint-disable-next-line react-hooks/refs -- stable FlatList viewability config
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60, minimumViewTime: 120 }).current;
  // eslint-disable-next-line react-hooks/refs -- stable FlatList callback across renders
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: VisibleToken[] }) => {
    const first = viewableItems.find((v) => typeof v.index === "number");
    if (first && typeof first.index === "number") setActiveIndex(first.index);
  }).current;

  const removeFromFeed = useCallback((pid: string) => {
    qc.setQueryData<LoopzFeedResponse>(["loopz-feed", tab, debouncedQ, soundKey], (old) => old ? { ...old, items: old.items.filter((x) => x.post_id !== pid) } : old);
  }, [qc, tab, debouncedQ, soundKey]);

  const clearSound = () => {
    setSoundFilter(null);
    if (tab === "music") setTab("foryou");
  };

  const feedKey = `${tab}|${debouncedQ}|${soundKey}|${startId}`;
  const waitingStart = !!startId && startPost.isLoading && !startPost.data;
  const headerH = insets.top + 42 + 38 + (searchOpen ? 46 : 0) + (soundKey ? 36 : 0) + 8;

  const topButton = (icon: any, label: string, onPress: () => void, testID: string, gold = false) => (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [{ opacity: pressed ? 0.65 : 1 }]}>
      <GlassSurface radius={compact ? 17 : 19} noBlur style={[s.topBtn, compact && s.topBtnCompact, gold && { backgroundColor: colors.accent4, borderColor: colors.accent4 }]}>
        <Icon name={icon} size={19} color={gold ? contrastInk(colors.accent4) : colors.onSurface} />
      </GlassSurface>
    </Pressable>
  );

  return (
    <View testID="loopz-screen" style={s.root}>
      {waitingStart || (feed.isLoading && !items.length) ? (
        <View style={[s.center, { paddingTop: insets.top + 140 }]}>
          <ActivityIndicator color={LUX.goldInk} size="large" />
          <Text style={s.loadingText}>Loading your LOOPZ feed…</Text>
        </View>
      ) : (
        <FlatList
          key={feedKey}
          testID="loopz-feed"
          data={items}
          keyExtractor={(item) => item.post_id}
          renderItem={({ item, index }) => (
            <View style={{ height, width: "100%" }}>
              {Math.abs(index - activeIndex) <= budget.preloadNeighbors ? (
                <LoopzPlayer post={item} active={index === activeIndex && focused} topInset={headerH} onRemove={removeFromFeed} />
              ) : (
                <View style={s.placeholder}><Icon name="play-circle-outline" size={44} color={colors.borderStrong} /></View>
              )}
            </View>
          )}
          pagingEnabled
          snapToInterval={height}
          snapToAlignment="start"
          decelerationRate="fast"
          disableIntervalMomentum
          showsVerticalScrollIndicator={false}
          getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          removeClippedSubviews
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          refreshing={feed.isRefetching && !!items.length}
          onRefresh={() => { feed.refetch(); if (startId) startPost.refetch(); }}
          ListEmptyComponent={(
            <View style={[s.center, { height, paddingTop: insets.top + 120, paddingHorizontal: spacing.xl }]}>
              <View style={s.emptyIcon}><Icon name="film-outline" size={38} color={LUX.goldInk} /></View>
              <Text style={s.emptyTitle}>{feed.isError ? "Couldn't load LOOPZ" : debouncedQ ? "No LOOPZ matches that search" : "No LOOPZ here yet"}</Text>
              <Text style={s.emptySub}>
                {feed.isError ? (feed.error as any)?.message || "Check your connection and try again."
                  : debouncedQ ? "Try a different creator, sound or keyword."
                    : "Be the first to post a loop to this feed. Record a Quick Loop or upload from your gallery."}
              </Text>
              <View style={{ flexDirection: "row", gap: spacing.sm, flexWrap: "wrap", justifyContent: "center" }}>
                <Pressable testID="loopz-empty-create" style={s.emptyBtn} onPress={() => router.push("/loopz/create" as any)}>
                  <Icon name="add" size={18} color={LUX.obsidian} /><Text style={s.emptyBtnText}>Create a LOOPZ</Text>
                </Pressable>
                {(debouncedQ || soundKey || tab !== "foryou") && (
                  <Pressable testID="loopz-empty-clear" style={s.emptyBtnGhost} onPress={() => { setQ(""); setSoundFilter(null); setTab("foryou"); }}>
                    <Text style={s.emptyBtnGhostText}>Show For You</Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
        />
      )}

      {/* Top liquid-glass header: LOOPZ brand, tools, discovery tabs and search */}
      <View pointerEvents="box-none" style={[s.header, { paddingTop: insets.top + 2 }]}>
        <LinearGradient pointerEvents="none" colors={[colors.surface + "E6", colors.surface + "8C", colors.surface + "00"]} style={[StyleSheet.absoluteFill, { height: headerH + 44 }]} />
        <View style={[s.topRow, compact && s.topRowCompact]}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: compact ? 5 : 7 }}>
            <View style={[s.logoMark, compact && { width: 25, height: 25, borderRadius: 8 }]}><Icon name="infinite" size={15} color={LUX.obsidian} /></View>
            <View>
              <Text style={[s.brand, compact && { fontSize: 14 }]}>LOOPZ</Text>
              {!compact && <Text style={s.brandSub}>VlBΞ short loops</Text>}
            </View>
          </View>
          <View style={{ flex: 1 }} />
          {topButton("search-outline", searchOpen ? "Close search" : "Search LOOPZ", () => { setSearchOpen((v) => !v); if (searchOpen) setQ(""); }, "loopz-search-toggle")}
          {topButton("musical-notes-outline", "Sound library", () => router.push("/loopz/sounds" as any), "loopz-sounds-button")}
          {topButton("stats-chart-outline", "Creator analytics", () => router.push("/loopz/analytics" as any), "loopz-analytics-button")}
          {topButton("school-outline", "LOOPZ Academy", () => router.push("/loopz/academy" as any), "loopz-academy-button")}
          {topButton("options-outline", "Recommendation preferences", openPrefs, "loopz-preferences-button")}
          {topButton("add", "Create LOOPZ", () => router.push("/loopz/create" as any), "loopz-create-button", true)}
        </View>

        <View style={s.tabsLine}>
          <Pressable testID="loopz-back" accessibilityRole="button" accessibilityLabel="Back to Create" onPress={() => (router.canGoBack() ? router.back() : router.replace("/create" as any))} style={({ pressed }) => [s.backBtn, pressed && { opacity: 0.65 }]}>
            <GlassSurface radius={17} noBlur style={s.backBtnGlass}>
              <Icon name="chevron-back" size={20} color={colors.onSurface} />
            </GlassSurface>
          </Pressable>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabsRow} style={s.tabsScroll}>
          {tabs.map((t) => {
            const on = tab === t.id;
            return (
              <Pressable key={t.id} testID={`loopz-tab-${t.id}`} accessibilityRole="button" accessibilityLabel={`${t.label} feed`} accessibilityState={{ selected: on }}
                onPress={() => { setTab(t.id); setDebouncedQ(""); if (t.id !== "music" && soundKey) setSoundFilter(null); }}
                style={[s.tab, on && s.tabOn]}>
                <Text style={[s.tabText, on && s.tabTextOn]}>{t.label}</Text>
              </Pressable>
            );
          })}
          </ScrollView>
        </View>

        {searchOpen && (
          <View style={s.searchWrap}>
            <Icon name="search-outline" size={16} color={colors.muted} />
            <TextInput
              testID="loopz-search-input" style={s.searchInput} value={q} onChangeText={setQ} autoFocus
              placeholder="Search LOOPZ, creators, sounds…" placeholderTextColor={colors.muted} returnKeyType="search"
            />
            {!!q && (
              <Pressable testID="loopz-search-clear" onPress={() => setQ("")} hitSlop={10}><Icon name="close-circle" size={17} color={colors.muted} /></Pressable>
            )}
          </View>
        )}

        {!!soundKey && (
          <View style={s.filterPillWrap}>
            <View style={s.filterPill}>
              <Icon name="musical-notes" size={12} color={LUX.goldInk} />
              <Text testID="loopz-sound-filter" style={s.filterPillText} numberOfLines={1}>Videos using this sound</Text>
              <Pressable testID="loopz-sound-filter-clear" onPress={clearSound} hitSlop={8} style={{ marginLeft: 4 }}><Icon name="close" size={14} color={colors.onSurface} /></Pressable>
            </View>
          </View>
        )}
      </View>

      {/* Recommendation preferences */}
      <Modal visible={prefsOpen} transparent animationType="slide" onRequestClose={() => setPrefsOpen(false)}>
        <Pressable style={s.backdrop} onPress={() => setPrefsOpen(false)} />
        <View testID="loopz-preferences-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.sheetHandle} />
          <Text style={s.sheetTitle}>Your LOOPZ recommendations</Text>
          <Text style={s.sheetHint}>You are in control. Pick the topics you enjoy, tune playback, or reset what the feed has learned. Ranking considers relevance, follows, saves and your feedback — not watch time alone.</Text>
          <ScrollView style={{ maxHeight: 470 }} contentContainerStyle={{ gap: spacing.sm }}>
            {prefs.isLoading && <ActivityIndicator color={LUX.goldInk} style={{ marginVertical: spacing.lg }} />}
            <Text style={s.sectionLabel}>Interests</Text>
            <View style={s.chipsWrap}>
              {LOOPZ_CATEGORIES.map((c) => {
                const on = prefInterests.includes(c);
                return (
                  <Pressable key={c} testID={`loopz-interest-${c}`} onPress={() => setPrefInterests((list) => on ? list.filter((x) => x !== c) : [...list, c])}
                    style={[s.chip, on && s.chipOn]}>
                    <Text style={[s.chipText, on && { color: LUX.obsidian }]}>{c[0].toUpperCase() + c.slice(1)}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={s.toggleRow}>
              <View style={{ flex: 1 }}><Text style={s.toggleLabel}>Autoplay next LOOPZ</Text><Text style={s.toggleHint}>Start the next loop when one finishes</Text></View>
              <Switch testID="loopz-pref-autoplay" value={prefAutoplay} onValueChange={setPrefAutoplay} trackColor={{ true: colors.accent4, false: colors.borderStrong }} thumbColor={colors.surface} />
            </View>
            <View style={s.toggleRow}>
              <View style={{ flex: 1 }}><Text style={s.toggleLabel}>Data Saver</Text><Text style={s.toggleHint}>Prefer lighter streams and fewer preloaded videos</Text></View>
              <Switch testID="loopz-pref-datasaver" value={prefDataSaver} onValueChange={setPrefDataSaver} trackColor={{ true: colors.accent4, false: colors.borderStrong }} thumbColor={colors.surface} />
            </View>
            {!!prefs.data?.hidden_creators?.length && (
              <Text style={s.prefMeta}>{prefs.data.hidden_creators.length} hidden creator{prefs.data.hidden_creators.length === 1 ? "" : "s"} · {prefs.data.not_interested_count ?? 0} “not interested” marks</Text>
            )}
            <Pressable testID="loopz-prefs-save" disabled={savingPrefs} onPress={() => savePrefs(false)} style={[s.primaryBtn, savingPrefs && { opacity: 0.6 }]}>
              {savingPrefs ? <ActivityIndicator color={LUX.obsidian} /> : <><Icon name="checkmark" size={17} color={LUX.obsidian} /><Text style={s.primaryBtnText}>Save preferences</Text></>}
            </Pressable>
            <Pressable testID="loopz-reset-recommendations" disabled={savingPrefs} onPress={() => savePrefs(true)} style={s.softBtn}>
              <Icon name="refresh-outline" size={16} color={LUX.goldInk} /><Text style={s.softBtnText}>Reset recommendations</Text>
            </Pressable>
          </ScrollView>
        </View>
      </Modal>
      <LoopzBottomNav />
    </View>
  );
}

const useStyles = makeStyles((c) => {
  const LUX = { obsidian: contrastInk(c.accent4), gold: c.accent4, muted: c.muted, pearl: c.onSurface };
  return {
  root: { flex: 1, backgroundColor: c.surface },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  loadingText: { color: c.muted, fontFamily: font, fontWeight: "700", fontSize: 13, marginTop: spacing.sm },
  placeholder: { flex: 1, backgroundColor: c.surfaceSecondary, alignItems: "center", justifyContent: "center" },
  header: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 20 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: spacing.md, height: 42 },
  topRowCompact: { gap: 3, paddingHorizontal: spacing.sm },
  topBtnCompact: { width: 33, height: 33 },
  logoMark: { width: 28, height: 28, borderRadius: 9, backgroundColor: LUX.gold, alignItems: "center", justifyContent: "center" },
  brand: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 15, letterSpacing: 1.2 },
  brandSub: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 9, marginTop: -1 },
  topBtn: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  tabsLine: { flexDirection: "row", alignItems: "center", gap: 4, paddingLeft: spacing.md, paddingRight: spacing.sm, height: 38 },
  backBtn: { width: 34, height: 34 },
  backBtnGlass: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  tabsScroll: { height: 38, flex: 1 },
  tabsRow: { alignItems: "center", gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 3 },
  tab: { minHeight: 31, paddingHorizontal: 12, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: "transparent" },
  tabOn: { backgroundColor: c.accent4, borderColor: c.accent4 },
  tabText: { color: c.muted, fontFamily: font, fontWeight: "700", fontSize: 12.5 },
  tabTextOn: { color: contrastInk(c.accent4), fontWeight: "900" },
  searchWrap: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginHorizontal: spacing.md, marginTop: 3, height: 38, borderRadius: radius.pill, paddingHorizontal: spacing.md, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  searchInput: { flex: 1, color: c.onSurface, fontFamily: font, fontWeight: "600", fontSize: 13, paddingVertical: 0 },
  filterPillWrap: { paddingHorizontal: spacing.md, paddingTop: 5, alignItems: "flex-start" },
  filterPill: { flexDirection: "row", alignItems: "center", gap: 5, maxWidth: 280, minHeight: 28, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  filterPillText: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 11, flexShrink: 1 },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  sheetHandle: { alignSelf: "center", width: 42, height: 4, borderRadius: 2, backgroundColor: c.border, marginBottom: 4 },
  sheetTitle: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 18 },
  sheetHint: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 12, lineHeight: 18 },
  sectionLabel: { color: c.muted, fontFamily: font, fontWeight: "800", fontSize: 11, textTransform: "uppercase", letterSpacing: 0.6, marginTop: 4 },
  chipsWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: { minHeight: 36, paddingHorizontal: 13, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border },
  chipOn: { backgroundColor: LUX.gold, borderColor: LUX.gold },
  chipText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  toggleLabel: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13 },
  toggleHint: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 11, marginTop: 1 },
  prefMeta: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 11, marginTop: 2 },
  primaryBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 48, borderRadius: radius.pill, backgroundColor: LUX.gold, marginTop: 4 },
  primaryBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 14 },
  softBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 46, borderRadius: radius.pill, backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  softBtnText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13 },
  emptyIcon: { width: 78, height: 78, borderRadius: 39, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(226,176,74,0.12)", borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, marginBottom: spacing.sm },
  emptyTitle: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 20, textAlign: "center" },
  emptySub: { color: c.muted, fontFamily: font, fontWeight: "600", fontSize: 13, lineHeight: 19, textAlign: "center", maxWidth: 340, marginBottom: spacing.md },
  emptyBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 46, paddingHorizontal: 20, borderRadius: radius.pill, backgroundColor: LUX.gold },
  emptyBtnText: { color: LUX.obsidian, fontFamily: font, fontWeight: "900", fontSize: 13 },
  emptyBtnGhost: { minHeight: 46, paddingHorizontal: 18, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border },
  emptyBtnGhostText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13 },
  };
});
