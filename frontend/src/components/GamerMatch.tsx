import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { interpolate, runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Image } from "expo-image";

import { api, imgSrc, User } from "@/src/api";
import { StyledName } from "@/src/components/NameText";
import { TrophyShelf, type Trophy } from "@/src/components/TrophyShelf";
import { Avatar, Button, Empty, Icon, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type Clip = { post_id: string; media_type: string; image: string; thumb?: string | null; caption: string; title?: string | null };
type GamerProfile = { games: string[]; platforms: string[]; styles: string[]; bio: string; looking_for: string; clip?: Clip | null };

export function ClipTile({ clip, size = 96, testID, onPress, on }: { clip: Clip; size?: number; testID: string; onPress: () => void; on?: boolean }) {
  const s = useStyles();
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} onPress={onPress} style={[s.clipTile, { width: size * 0.75, height: size }, on && s.clipOn]}>
      {clip.thumb ? <Image source={imgSrc(clip.thumb)} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
      <View style={[s.clipPlay, { backgroundColor: colors.surface + "D9" }]}><Icon name="play" size={20} color={colors.onSurface} /></View>
      {on && <View style={[s.clipPin, { backgroundColor: colors.brandPrimary }]}><Icon name="pin" size={12} color={colors.onBrandPrimary} /></View>}
    </Pressable>
  );
}
type Card = Omit<GamerProfile, "clip"> & { clip?: Clip | null; tribe_badges?: { tag: string; rank: number }[]; user: User; tribes: string[]; shared_games: string[]; shared_tribes: string[]; live_stream_id?: string | null };
type Tribe = { tag: string; description: string; game: string; members: number; joined: boolean; is_owner?: boolean; member_list?: User[];
  rank?: number; active_members?: number; game_nights?: number; trophies?: Trophy[]; trophy_counts?: Record<string, number> };
const MEDALS = ["🥇", "🥈", "🥉"];
const REACTIONS = ["🔥", "😂", "😮", "👏", "❤️", "🎯"];

function TribeBadges({ badges, testID }: { badges?: { tag: string; rank: number }[]; testID: string }) {
  const s = useStyles();
  if (!badges?.length) return null;
  return (
    <View testID={testID} style={s.wrap}>
      {badges.map((b) => <View key={b.tag} style={s.champ}><Text style={s.champText}>{MEDALS[b.rank - 1]} Top tribe #{b.tag}</Text></View>)}
    </View>
  );
}

const PLATFORMS = ["PC", "PlayStation", "Xbox", "Switch", "Mobile", "VR", "Retro"];
const STYLES = ["Casual", "Competitive", "Chill", "Streamer", "Pro", "Co-op"];
const POPULAR = ["Fortnite", "Call of Duty", "Valorant", "Minecraft", "League of Legends", "Apex Legends", "GTA V", "Roblox", "EA FC", "Overwatch 2", "Rocket League", "Elden Ring", "Genshin Impact", "Counter-Strike 2", "Pokémon"];

function Chips({ items, on, toggle, testID }: { items: string[]; on: string[]; toggle: (v: string) => void; testID: string }) {
  const s = useStyles();
  return (
    <View style={s.wrap}>
      {items.map((v) => {
        const sel = on.includes(v);
        return (
          <Pressable key={v} testID={`${testID}-${v.replace(/\W/g, "")}`} onPress={() => toggle(v)} style={[s.chip, sel && s.chipOn]}>
            <Text style={[s.chipText, sel && s.chipTextOn]}>{v}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function SetupSheet({ visible, onClose, initial }: { visible: boolean; onClose: () => void; initial: GamerProfile | null }) {
  const s = useStyles();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const [games, setGames] = useState<string[]>(initial?.games ?? []);
  const [plats, setPlats] = useState<string[]>(initial?.platforms ?? []);
  const [styles, setStyles] = useState<string[]>(initial?.styles ?? []);
  const [bio, setBio] = useState(initial?.bio ?? "");
  const [lf, setLf] = useState(initial?.looking_for ?? "");
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [pinned, setPinned] = useState<string | null>(initial?.clip?.post_id ?? null);
  const clips = useQuery({ queryKey: ["gamer", "my-clips"], queryFn: () => api<Clip[]>("/gamer/my-clips"), enabled: !!initial });
  const pin = async (id: string | null) => {
    try {
      await api("/gamer/me/clip", { method: "PUT", body: { post_id: id } });
      setPinned(id);
      qc.invalidateQueries({ queryKey: ["gamer", "me"] });
      toast(id ? "Clip pinned to your gamer card" : "Clip unpinned");
    } catch (e: any) {
      toast(e.message);
    }
  };
  const tog = (set: (f: (a: string[]) => string[]) => void) => (v: string) => set((a) => (a.includes(v) ? a.filter((x) => x !== v) : [...a, v]));
  const addGame = () => {
    const g = custom.trim();
    if (g && !games.some((x) => x.toLowerCase() === g.toLowerCase())) setGames([...games, g]);
    setCustom("");
  };
  const save = async () => {
    setBusy(true);
    try {
      await api("/gamer/me", { method: "PUT", body: { games, platforms: plats, styles, bio, looking_for: lf } });
      qc.invalidateQueries({ queryKey: ["gamer"] });
      toast("Gamer card saved");
      onClose();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[s.full, { paddingTop: insets.top }]}>
        <View style={s.sheetHead}>
          <Text style={s.sheetTitle}>My gamer card</Text>
          <Pressable testID="gamer-setup-close" hitSlop={10} onPress={onClose}><Icon name="close" size={26} color={colors.onSurface} /></Pressable>
        </View>
        <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
          <Text style={s.label}>Games I play</Text>
          <Chips testID="gamer-game" items={[...new Set([...games, ...POPULAR])]} on={games} toggle={tog(setGames)} />
          <View style={s.addRow}>
            <TextInput testID="gamer-custom-game-input" style={[s.input, { flex: 1 }]} value={custom} onChangeText={setCustom} onSubmitEditing={addGame}
              placeholder="Add any game…" placeholderTextColor={colors.muted} maxLength={40} returnKeyType="done" />
            <Button testID="gamer-add-game" title="Add" variant="secondary" onPress={addGame} style={{ height: 44 }} />
          </View>
          <Text style={s.label}>Platforms</Text>
          <Chips testID="gamer-platform" items={PLATFORMS} on={plats} toggle={tog(setPlats)} />
          <Text style={s.label}>How I play</Text>
          <Chips testID="gamer-style" items={STYLES} on={styles} toggle={tog(setStyles)} />
          <Text style={s.label}>About me</Text>
          <TextInput testID="gamer-bio-input" style={[s.input, { height: 80, paddingTop: spacing.sm, textAlignVertical: "top" }]} multiline value={bio} onChangeText={setBio} maxLength={200}
            placeholder="Main, rank, favorite modes…" placeholderTextColor={colors.muted} />
          <TextInput testID="gamer-looking-input" style={s.input} value={lf} onChangeText={setLf} maxLength={100}
            placeholder="Looking for (e.g. duo for ranked tonight)" placeholderTextColor={colors.muted} />
          {!!initial && (
            <View testID="gamer-clip-picker" style={{ gap: spacing.sm }}>
              <Text style={s.label}>Pinned clip</Text>
              {clips.data?.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
                  {clips.data.map((c) => <ClipTile key={c.post_id} testID={`gamer-clip-option-${c.post_id}`} clip={c} on={pinned === c.post_id} onPress={() => pin(pinned === c.post_id ? null : c.post_id)} />)}
                </ScrollView>
              ) : <Text style={s.muted}>Clip a moment from your live or post a video, then pin it here so matches can see you play.</Text>}
            </View>
          )}
          <Button testID="gamer-setup-save" title="Save gamer card" loading={busy} disabled={!games.length} onPress={save} />
        </KeyboardAwareScrollView>
      </View>
    </Modal>
  );
}

function SwipeCard({ card, onSwipe }: { card: Card; onSwipe: (like: boolean) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const x = useSharedValue(0);
  const fling = (like: boolean) => {
    x.value = withTiming(like ? 600 : -600, { duration: 220 }, () => runOnJS(onSwipe)(like));
  };
  const pan = Gesture.Pan().activeOffsetX([-12, 12]).onUpdate((e) => { x.value = e.translationX; }).onEnd((e) => {
    if (Math.abs(e.translationX) > 110 || Math.abs(e.velocityX) > 800) {
      const like = e.translationX > 0;
      x.value = withTiming(like ? 600 : -600, { duration: 200 }, () => runOnJS(onSwipe)(like));
    } else x.value = withSpring(0);
  });
  const st = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { rotate: `${interpolate(x.value, [-300, 300], [-14, 14])}deg` }] }));
  const likeSt = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, 100], [0, 1], "clamp") }));
  const passSt = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [-100, 0], [1, 0], "clamp") }));
  return (
    <View style={{ flex: 1, gap: spacing.md }}>
      <GestureDetector gesture={pan}>
        <Animated.View testID={`gamer-card-${card.user.user_id}`} style={[s.card, st]}>
          <Animated.Text style={[s.stamp, s.stampLike, likeSt]}>MATCH</Animated.Text>
          <Animated.Text style={[s.stamp, s.stampPass, passSt]}>PASS</Animated.Text>
          <ScrollView contentContainerStyle={{ gap: spacing.md, padding: spacing.lg }}>
            <View style={{ alignItems: "center", gap: spacing.sm }}>
              <Avatar uri={card.user.avatar} name={card.user.name} size={110} online={card.user.online} status={card.user.status} />
              <StyledName st={card.user.style} style={s.cardName}>{card.user.name}</StyledName>
              <Text style={s.muted}>@{card.user.username}</Text>
              {!!card.looking_for && <Text style={s.looking}>🎯 {card.looking_for}</Text>}
            </View>
            {!!card.clip && (
              <View style={{ alignItems: "center", gap: 4 }}>
                <ClipTile testID={`gamer-card-clip-${card.user.user_id}`} clip={card.clip} size={180} onPress={() => router.push(`/post/${card.clip!.post_id}` as any)} />
                <Text numberOfLines={1} style={s.muted}>📌 {card.clip.title || card.clip.caption || "Pinned clip"}</Text>
              </View>
            )}
            <TribeBadges testID={`gamer-card-tribe-badges-${card.user.user_id}`} badges={card.tribe_badges} />
            {!!card.shared_games.length && <Text testID="gamer-shared" style={s.shared}>🔥 You both play {card.shared_games.join(", ")}</Text>}
            {!!card.bio && <Text style={s.body}>{card.bio}</Text>}
            <View style={s.wrap}>{card.games.map((g) => <View key={g} style={[s.tag, card.shared_games.includes(g) && s.tagShared]}><Text style={s.tagText}>🎮 {g}</Text></View>)}</View>
            <View style={s.wrap}>{[...card.platforms, ...card.styles].map((g) => <View key={g} style={s.tag}><Text style={s.tagText}>{g}</Text></View>)}</View>
            {!!card.tribes.length && <View style={s.wrap}>{card.tribes.map((t) => <View key={t} style={[s.tag, card.shared_tribes.includes(t) && s.tagShared]}><Text style={s.tagText}>#{t}</Text></View>)}</View>}
          </ScrollView>
        </Animated.View>
      </GestureDetector>
      <View style={s.actions}>
        <Pressable testID="gamer-pass-button" accessibilityLabel="Pass" onPress={() => fling(false)} style={[s.round, s.roundPass]}><Icon name="close" size={34} color={colors.onLive} /></Pressable>
        <Pressable testID="gamer-like-button" accessibilityLabel="Match" onPress={() => fling(true)} style={[s.round, s.roundLike]}><Icon name="game-controller" size={32} color={colors.onSuccess} /></Pressable>
      </View>
    </View>
  );
}

function FilterRow({ label, items, value, onChange, testID }: { label: string; items: string[]; value: string; onChange: (v: string) => void; testID: string }) {
  const s = useStyles();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.xs, alignItems: "center", paddingHorizontal: spacing.lg }}>
      <Text style={s.filterLabel}>{label}</Text>
      {items.map((v) => {
        const on = value === v;
        return (
          <Pressable key={v} testID={`${testID}-${v.replace(/\W/g, "")}`} onPress={() => onChange(on ? "" : v)} style={[s.fchip, on && s.chipOn]}>
            <Text style={[s.fchipText, on && s.chipTextOn]}>{v}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function Deck({ filter, myGames }: { filter: string; myGames: string[] }) {
  const s = useStyles();
  const router = useRouter();
  const qc = useQueryClient();
  const [showFilters, setShowFilters] = useState(false);
  const [game, setGame] = useState("");
  const [platform, setPlatform] = useState("");
  const [style, setStyle] = useState("");
  const qs = new URLSearchParams({ ...(filter ? { tribe: filter } : {}), ...(game ? { game } : {}), ...(platform ? { platform } : {}), ...(style ? { style } : {}) }).toString();
  const deck = useQuery({ queryKey: ["gamer", "deck", qs], queryFn: () => api<Card[]>(`/gamer/deck${qs ? `?${qs}` : ""}`) });
  const active = [game, platform, style].filter(Boolean).length;
  const [i, setI] = useState(0);
  const setF = (f: (v: string) => void) => (v: string) => { f(v); setI(0); };
  const [matched, setMatched] = useState<User | null>(null);
  const cards = deck.data ?? [];
  const card = cards[i];
  const swipe = async (like: boolean) => {
    const c = cards[i];
    setI((n) => n + 1);
    try {
      const r = await api<{ match: boolean; user: User }>("/gamer/swipe", { method: "POST", body: { user_id: c.user.user_id, like } });
      if (r.match) { setMatched(r.user); qc.invalidateQueries({ queryKey: ["gamer", "matches"] }); }
    } catch (e: any) {
      toast(e.message);
    }
  };
  const reset = async () => {
    await api("/gamer/reset-passes", { method: "POST" }).catch(() => null);
    setI(0);
    deck.refetch();
  };
  const filters = (
    <View style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: "row", paddingHorizontal: spacing.lg }}>
        <Pressable testID="gamer-filters-toggle" onPress={() => setShowFilters((v) => !v)} style={[s.fchip, active > 0 && s.chipOn]}>
          <Icon name="options" size={14} color={(active > 0 ? s.chipTextOn.color : s.rowName.color) as string} />
          <Text style={[s.fchipText, active > 0 && s.chipTextOn]}>{active ? `Filters · ${active}` : "Filters"}</Text>
        </Pressable>
        {active > 0 && <Pressable testID="gamer-filters-clear" onPress={() => { setGame(""); setPlatform(""); setStyle(""); setI(0); }} style={[s.fchip, { borderWidth: 0 }]}><Text style={s.fchipText}>Clear</Text></Pressable>}
      </View>
      {showFilters && (
        <View testID="gamer-filters" style={{ gap: spacing.xs }}>
          <FilterRow testID="gamer-filter-game" label="Game" items={[...new Set([...myGames, ...POPULAR])]} value={game} onChange={setF(setGame)} />
          <FilterRow testID="gamer-filter-platform" label="Platform" items={PLATFORMS} value={platform} onChange={setF(setPlatform)} />
          <FilterRow testID="gamer-filter-style" label="Style" items={STYLES} value={style} onChange={setF(setStyle)} />
        </View>
      )}
    </View>
  );
  if (deck.isLoading) return <View style={{ flex: 1 }}>{filters}<Loading /></View>;
  return (
    <View style={{ flex: 1 }}>
    {filters}
    <View style={{ flex: 1, padding: spacing.lg }}>
      {card ? <SwipeCard key={card.user.user_id} card={card} onSwipe={swipe} /> : (
        <View style={{ flex: 1, justifyContent: "center", gap: spacing.md }}>
          <Empty icon="game-controller-outline" title={active ? "No gamers match these filters" : filter ? `No more gamers in #${filter}` : "You've seen every gamer for now"} />
          <Button testID="gamer-reset-passes" title="See passed gamers again" variant="secondary" onPress={reset} />
          <Button testID="gamer-refresh-deck" title="Refresh" variant="secondary" onPress={() => { setI(0); deck.refetch(); }} />
        </View>
      )}
      <Modal visible={!!matched} transparent animationType="fade" onRequestClose={() => setMatched(null)}>
        <View style={s.matchWrap}>
          <View testID="gamer-match-modal" style={s.matchBox}>
            <Text style={s.matchTitle}>It&apos;s a match! 🎮</Text>
            {matched && <Avatar uri={matched.avatar} name={matched.name} size={90} />}
            <Text style={s.body}>You and {matched?.name} both want to squad up.</Text>
            <Button testID="gamer-match-chat" title="Say hi" icon="chatbubble" onPress={() => { const u = matched!; setMatched(null); router.push(`/chat/${u.user_id}` as any); }} />
            <Button testID="gamer-match-keep" title="Keep swiping" variant="secondary" onPress={() => setMatched(null)} />
          </View>
        </View>
      </Modal>
    </View>
    </View>
  );
}

function Matches() {
  const s = useStyles();
  const router = useRouter();
  const q = useQuery({ queryKey: ["gamer", "matches"], queryFn: () => api<Card[]>("/gamer/matches"), refetchInterval: 15000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [reacting, setReacting] = useState<Card | null>(null);
  const react = async (emoji: string) => {
    const c = reacting!;
    setReacting(null);
    try {
      await api("/gamer/clip-react", { method: "POST", body: { user_id: c.user.user_id, emoji } });
      router.push(`/chat/${c.user.user_id}` as any);
    } catch (e: any) {
      toast(e.message);
    }
  };
  const squad = async (c: Card) => {
    setBusy(c.user.user_id);
    try {
      const r = await api<{ joined?: boolean; invited?: boolean; stream_id: string }>(`/gamer/squad/${c.user.user_id}`, { method: "POST" });
      if (r.joined) { toast(`You're in ${c.user.name}'s guest box!`); router.push(`/stream/${r.stream_id}` as any); }
      else toast(`Invited ${c.user.name} into your live`);
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(null);
  };
  if (q.isLoading) return <Loading />;
  return (
    <FlatList testID="gamer-matches-list" data={q.data ?? []} keyExtractor={(c) => c.user.user_id}
      refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} />}
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
      ListEmptyComponent={<Empty icon="heart-outline" title="No matches yet — swipe right on gamers you'd play with" />}
      renderItem={({ item }) => (
        <Pressable testID={`gamer-match-${item.user.user_id}`} style={s.row} onPress={() => router.push(`/chat/${item.user.user_id}` as any)}>
          <Avatar uri={item.user.avatar} name={item.user.name} size={48} online={item.user.online} status={item.user.status} />
          <View style={{ flex: 1 }}>
            <StyledName st={item.user.style} style={s.rowName}>{item.user.name}</StyledName>
            <Text numberOfLines={1} style={s.muted}>🎮 {(item.shared_games.length ? item.shared_games : item.games).join(", ")}</Text>
            {!!item.tribe_badges?.length && <Text testID={`gamer-match-tribe-badge-${item.user.user_id}`} numberOfLines={1} style={s.champText}>{MEDALS[item.tribe_badges[0].rank - 1]} #{item.tribe_badges[0].tag}</Text>}
          </View>
          {!!item.clip && <ClipTile testID={`gamer-match-clip-${item.user.user_id}`} clip={item.clip} size={60} onPress={() => setReacting(item)} />}
          {!!item.live_stream_id && <View testID={`gamer-match-live-${item.user.user_id}`} style={s.liveTag}><Text style={s.liveText}>LIVE</Text></View>}
          <Button testID={`gamer-squad-${item.user.user_id}`} title={item.live_stream_id ? "Join live" : "Squad up"} icon="game-controller" loading={busy === item.user.user_id}
            style={{ height: 44, paddingHorizontal: spacing.md }} onPress={() => squad(item)} />
        </Pressable>
      )}
      ListFooterComponent={
        <Modal visible={!!reacting} transparent animationType="fade" onRequestClose={() => setReacting(null)}>
          <View style={s.matchWrap}>
            <View testID="clip-react-sheet" style={s.matchBox}>
              <Text style={s.sheetTitle}>{reacting?.user.name}&apos;s clip</Text>
              {reacting?.clip && <ClipTile testID="clip-react-preview" clip={reacting.clip} size={200} onPress={() => { const c = reacting!; setReacting(null); router.push(`/post/${c.clip!.post_id}` as any); }} />}
              <Text style={s.muted}>Tap the clip to watch it, or react to start a chat</Text>
              <View style={[s.wrap, { justifyContent: "center" }]}>
                {REACTIONS.map((e) => (
                  <Pressable key={e} testID={`clip-react-${REACTIONS.indexOf(e)}`} onPress={() => react(e)} style={s.reactBtn}><Text style={{ fontSize: 26 }}>{e}</Text></Pressable>
                ))}
              </View>
              <Button testID="clip-react-close" title="Close" variant="secondary" onPress={() => setReacting(null)} />
            </View>
          </View>
        </Modal>
      } />
  );
}

function Tribes({ onBrowse }: { onBrowse: (tag: string) => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [tag, setTag] = useState("");
  const [desc, setDesc] = useState("");
  const [lively, setLively] = useState(false);
  const list = useQuery({ queryKey: ["gamer", "tribes", q, lively], queryFn: () => api<Tribe[]>(lively ? "/tribes-leaderboard" : `/tribes?q=${encodeURIComponent(q)}`) });
  const detail = useQuery({ queryKey: ["gamer", "tribe", open], queryFn: () => api<Tribe>(`/tribes/${open}`), enabled: !!open });
  const insets = useSafeAreaInsets();
  const act = async (path: string, body?: any) => {
    try {
      await api(path, { method: "POST", body });
      list.refetch();
      if (open) detail.refetch();
      return true;
    } catch (e: any) {
      toast(e.message);
      return false;
    }
  };
  const create = async () => {
    if (await act("/tribes", { tag, description: desc })) { toast(`#${tag.replace(/^#/, "")} created`); setCreating(false); setTag(""); setDesc(""); }
  };
  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
        <View style={s.addRow}>
          <View style={[s.search, { flex: 1 }, lively && { opacity: 0.4 }]} pointerEvents={lively ? "none" : "auto"}>
            <Text style={s.hash}>#</Text>
            <TextInput testID="tribe-search-input" style={s.searchInput} value={q} onChangeText={setQ} autoCapitalize="none" placeholder="Find a tribe" placeholderTextColor={colors.muted} />
          </View>
          <Button testID="tribe-create-open" title="New" icon="add" onPress={() => setCreating(true)} style={{ height: 44 }} />
        </View>
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <Pressable testID="tribe-view-all" onPress={() => setLively(false)} style={[s.fchip, !lively && s.chipOn]}><Text style={[s.fchipText, !lively && s.chipTextOn]}>All tribes</Text></Pressable>
          <Pressable testID="tribe-view-leaderboard" onPress={() => setLively(true)} style={[s.fchip, lively && s.chipOn]}><Text style={[s.fchipText, lively && s.chipTextOn]}>🔥 Liveliest</Text></Pressable>
        </View>
      </View>
      <FlatList testID="tribe-list" data={list.data ?? []} keyExtractor={(t) => t.tag} contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
        refreshControl={<RefreshControl refreshing={list.isRefetching} onRefresh={() => { list.refetch(); }} />}
        ListEmptyComponent={list.isLoading ? <Loading /> : <Empty icon="people-outline" title="No tribes yet — create the first hashtag" />}
        renderItem={({ item }) => (
          <Pressable testID={`tribe-${item.tag}`} style={s.row} onPress={() => setOpen(item.tag)}>
            <View style={s.tribeIcon}><Text style={s.tribeHash}>{lively && item.rank ? (MEDALS[item.rank - 1] ?? item.rank) : "#"}</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={s.rowName}>#{item.tag}</Text>
              {lively ? (
                <Text testID={`tribe-rank-stats-${item.tag}`} numberOfLines={2} style={s.muted}>{item.active_members} active this week · {item.game_nights} game night{item.game_nights === 1 ? "" : "s"} · {item.members} members</Text>
              ) : <Text numberOfLines={1} style={s.muted}>{item.members} member{item.members === 1 ? "" : "s"}{item.description ? ` · ${item.description}` : ""}</Text>}
            </View>
            <Button testID={`tribe-join-${item.tag}`} title={item.joined ? "Joined" : "Join"} variant={item.joined ? "secondary" : "primary"} style={{ height: 40, paddingHorizontal: spacing.md }}
              onPress={() => act(`/tribes/${item.tag}/${item.joined ? "leave" : "join"}`)} />
          </Pressable>
        )} />

      <Modal visible={creating} transparent animationType="slide" onRequestClose={() => setCreating(false)}>
        <Pressable style={s.backdrop} onPress={() => setCreating(false)} />
        <View style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Text style={s.sheetTitle}>Start a tribe</Text>
          <View style={s.search}>
            <Text style={s.hash}>#</Text>
            <TextInput testID="tribe-tag-input" style={s.searchInput} value={tag} onChangeText={(t) => setTag(t.replace(/[^A-Za-z0-9_]/g, ""))} autoCapitalize="none" maxLength={30} placeholder="SquadGoals" placeholderTextColor={colors.muted} />
          </View>
          <TextInput testID="tribe-desc-input" style={s.input} value={desc} onChangeText={setDesc} maxLength={160} placeholder="What's your tribe about?" placeholderTextColor={colors.muted} />
          <Button testID="tribe-create-submit" title="Create tribe" disabled={tag.length < 2} onPress={create} />
        </View>
      </Modal>

      <Modal visible={!!open} animationType="slide" onRequestClose={() => setOpen(null)}>
        <View style={[s.full, { paddingTop: insets.top }]}>
          <View style={s.sheetHead}>
            <Text style={s.sheetTitle}>#{open}</Text>
            <Pressable testID="tribe-detail-close" hitSlop={10} onPress={() => setOpen(null)}><Icon name="close" size={26} color={colors.onSurface} /></Pressable>
          </View>
          {!detail.data ? <Loading /> : (
            <FlatList data={detail.data.member_list ?? []} keyExtractor={(u) => u.user_id} contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}
              ListHeaderComponent={
                <View style={{ gap: spacing.md, marginBottom: spacing.md }}>
                  {!!detail.data.description && <Text style={s.body}>{detail.data.description}</Text>}
                  <TrophyShelf trophies={detail.data.trophies ?? []} counts={detail.data.trophy_counts} />
                  <Text style={s.muted}>{detail.data.members} member{detail.data.members === 1 ? "" : "s"}</Text>
                  <Button testID="tribe-detail-join" title={detail.data.joined ? "Leave tribe" : "Join tribe"} variant={detail.data.joined ? "secondary" : "primary"}
                    onPress={() => act(`/tribes/${open}/${detail.data!.joined ? "leave" : "join"}`)} />
                  {detail.data.joined && <Button testID="tribe-detail-chat" title="Group chat" icon="chatbubbles" onPress={() => { const t = open!; setOpen(null); router.push(`/tribe/${t}` as any); }} />}
                  <Button testID="tribe-detail-swipe" title={`Swipe gamers in #${open}`} icon="game-controller" variant="secondary" onPress={() => { const t = open!; setOpen(null); onBrowse(t); }} />
                </View>}
              renderItem={({ item }) => (
                <Pressable testID={`tribe-member-${item.user_id}`} style={s.row} onPress={() => { setOpen(null); router.push(`/user/${item.user_id}` as any); }}>
                  <Avatar uri={item.avatar} name={item.name} size={40} online={item.online} status={item.status} />
                  <StyledName st={item.style} style={[s.rowName, { flex: 1 }]}>{item.name}</StyledName>
                </Pressable>
              )} />
          )}
        </View>
      </Modal>
    </View>
  );
}

// Worlds › Gamer Match: swipe left to pass, right to match; hashtag tribes for every game and community.
export function GamerMatch() {
  const s = useStyles();
  const me = useQuery({ queryKey: ["gamer", "me"], queryFn: () => api<{ profile: GamerProfile | null; tribes: string[] }>("/gamer/me") });
  const [tab, setTab] = useState<"swipe" | "matches" | "tribes">("swipe");
  const [setup, setSetup] = useState(false);
  const [filter, setFilter] = useState("");
  if (me.isLoading) return <Loading />;
  const profile = me.data?.profile ?? null;
  return (
    <View style={{ flex: 1 }}>
      {!profile ? (
        <View style={{ flex: 1, justifyContent: "center", padding: spacing.xl, gap: spacing.md }}>
          <Empty icon="game-controller-outline" title="Meet gamers who play what you play" />
          <Text style={[s.muted, { textAlign: "center" }]}>Make a gamer card with your games and platforms, then swipe right to match or left to pass.</Text>
          <Button testID="gamer-setup-open" title="Create my gamer card" icon="game-controller" onPress={() => setSetup(true)} />
        </View>
      ) : (
        <>
          <View style={s.subTabs}>
            {(["swipe", "matches", "tribes"] as const).map((t) => (
              <Pressable key={t} testID={`gamer-tab-${t}`} onPress={() => setTab(t)} style={[s.subTab, tab === t && s.subTabOn]}>
                <Text style={[s.subTabText, tab === t && s.chipTextOn]}>{t === "swipe" ? "Swipe" : t === "matches" ? "Matches" : "Tribes"}</Text>
              </Pressable>
            ))}
            <Pressable testID="gamer-edit-card" accessibilityLabel="Edit gamer card" hitSlop={8} onPress={() => setSetup(true)} style={s.editBtn}><Icon name="create-outline" size={20} color={s.rowName.color as string} /></Pressable>
          </View>
          {tab === "swipe" && !!filter && (
            <Pressable testID="gamer-filter-clear" onPress={() => setFilter("")} style={[s.chip, s.chipOn, { alignSelf: "flex-start", marginHorizontal: spacing.lg }]}>
              <Text style={s.chipTextOn}>#{filter}  ✕</Text>
            </Pressable>
          )}
          {tab === "swipe" && <Deck filter={filter} myGames={profile.games} />}
          {tab === "matches" && <Matches />}
          {tab === "tribes" && <Tribes onBrowse={(t) => { setFilter(t); setTab("swipe"); }} />}
        </>
      )}
      {setup && <SetupSheet visible onClose={() => setSetup(false)} initial={profile} />}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  full: { flex: 1, backgroundColor: c.surface },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1.5, borderColor: c.border, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: c.accent1, borderColor: c.onSurface },
  chipText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  chipTextOn: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onAccent },
  label: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6 },
  input: { minHeight: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, fontFamily: font, fontSize: 14, color: c.onSurface },
  addRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  sheetHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  sheetTitle: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onSurface },
  card: { flex: 1, backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 3, borderColor: c.onSurface, overflow: "hidden" },
  cardName: { fontFamily: font, fontWeight: "900", fontSize: 24, color: c.onSurface, textAlign: "center" },
  muted: { fontFamily: font, fontSize: 13, color: c.muted },
  body: { fontFamily: font, fontSize: 15, color: c.onSurface, textAlign: "center" },
  looking: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface, textAlign: "center" },
  shared: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onAccent, backgroundColor: c.accent1, borderRadius: radius.md, padding: spacing.sm, textAlign: "center", overflow: "hidden" },
  tag: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: c.surfaceTertiary },
  tagShared: { borderWidth: 2, borderColor: c.accent1 },
  tagText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.onSurface },
  stamp: { position: "absolute", top: 24, zIndex: 5, fontFamily: font, fontWeight: "900", fontSize: 32, borderWidth: 4, borderRadius: radius.md, paddingHorizontal: spacing.md, overflow: "hidden" },
  stampLike: { left: 20, color: c.success, borderColor: c.success, transform: [{ rotate: "-14deg" }] },
  stampPass: { right: 20, color: c.live, borderColor: c.live, transform: [{ rotate: "14deg" }] },
  actions: { flexDirection: "row", justifyContent: "center", gap: spacing.xl },
  round: { width: 68, height: 68, borderRadius: 34, alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: c.onSurface },
  roundPass: { backgroundColor: c.live },
  roundLike: { backgroundColor: c.success },
  matchWrap: { flex: 1, backgroundColor: c.scrim, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  matchBox: { width: "100%", maxWidth: 360, backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.md, alignItems: "center", borderWidth: 3, borderColor: c.onSurface },
  matchTitle: { fontFamily: font, fontWeight: "900", fontSize: 26, color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 60, padding: spacing.sm, borderRadius: radius.md, backgroundColor: c.surfaceSecondary },
  rowName: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: c.surfaceTertiary, borderRadius: radius.md, paddingHorizontal: spacing.md, height: 44 },
  searchInput: { flex: 1, fontFamily: font, fontSize: 15, color: c.onSurface, height: 44 },
  hash: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.muted },
  tribeIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.accent1, alignItems: "center", justifyContent: "center" },
  tribeHash: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onAccent },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  subTabs: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  subTab: { flex: 1, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary },
  subTabOn: { backgroundColor: c.accent1 },
  subTabText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  liveTag: { backgroundColor: c.live, borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 2 },
  liveText: { fontFamily: font, fontWeight: "900", fontSize: 11, color: c.onLive },
  filterLabel: { fontFamily: font, fontWeight: "800", fontSize: 11, color: c.muted, textTransform: "uppercase", width: 64 },
  fchip: { flexDirection: "row", gap: 4, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1.5, borderColor: c.border, alignItems: "center", justifyContent: "center" },
  fchipText: { fontFamily: font, fontWeight: "700", fontSize: 12, color: c.onSurface },
  clipTile: { borderRadius: radius.md, overflow: "hidden", backgroundColor: c.onSurface, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: c.border },
  clipOn: { borderWidth: 3, borderColor: c.accent1 },
  clipPlay: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  clipPin: { position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  champ: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: c.surfaceTertiary, borderWidth: 2, borderColor: "#F5B301" },
  champText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  reactBtn: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary },
  editBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
}));
