import Slider from "@react-native-community/slider";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, uploadImage } from "@/src/api";
import { GlassButton } from "@/src/components/live/Glass";
import { Icon, toast } from "@/src/components/ui";
import { GlassSurface } from "@/src/glass";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";
import { visionStats, visionSupport } from "@/src/vision/engine";
import { getVision, replaceVision, setCompare, setVision, useVision } from "@/src/vision/store";
import { ALL_LOOKS, CATEGORIES, changesAppearance, DEFAULT_VISION, isActive, lookOff, lookOn, type Category, type Look, type Vision } from "@/src/vision/types";

type Custom = { id: string; name: string; settings: Vision };
type LivePreset = { custom_id: string | null; filter: string | null } | null;
type Prefs = { settings: Vision | null; signature: boolean; favorites: string[]; recent: string[]; custom: Custom[]; live_preset?: LivePreset };
type MarketItem = { filter_id: string; name: string; settings: Vision; uses: number; mine: boolean; owner: { username: string } };

type Knob = { k: keyof Vision; label: string; min?: number; max?: number };
const KNOBS: Partial<Record<Category, Knob[]>> = {
  Beauty: [{ k: "smooth", label: "Skin smoothing" }, { k: "blemish", label: "Blemish removal" }],
  "Facial Enhancement": [{ k: "eyes", label: "Eye enhancement" }, { k: "teeth", label: "Teeth whitening" }, { k: "blemish", label: "Clear skin" }],
  Makeup: [{ k: "lips", label: "Lip colour" }, { k: "blush", label: "Blush" }],
  Cinematic: [{ k: "gradeAmt", label: "Grade strength" }, { k: "exposure", label: "Exposure", min: -100 }, { k: "contrast", label: "Contrast", min: -100 }, { k: "saturation", label: "Saturation", min: -100 },
    { k: "warmth", label: "White balance (cool ↔ warm)", min: -100 }, { k: "hdr", label: "HDR" }, { k: "sharpen", label: "Sharpen" }, { k: "denoise", label: "Noise reduction" }, { k: "vignette", label: "Vignette" }, { k: "depth", label: "Background depth blur" }],
  "Virtual Lighting": [{ k: "lightAmt", label: "Light intensity" }, { k: "lightAngle", label: "Light direction", max: 360 }, { k: "shadows", label: "Shadows" }],
  "3D AR Effects": [{ k: "fxAmt", label: "Effect intensity" }],
  "Green Screen": [{ k: "bgAmt", label: "Blur amount" }, { k: "bgMatch", label: "Match lighting to background" }],
};
const SWATCHES = ["#FFF4E0", "#FFFFFF", "#FFB36B", "#FF3EA5", "#2F7BFF", "#22D3EE", "#A855F7", "#22C55E", "#F5C451", "#E5484D"];

/** Animated look preview: the selected tile shimmers with a holographic gold sweep. */
function useVisionTheme() {
  const st = useStyles();
  const { colors } = useTheme();
  return { st, colors, LUX: { obsidian: colors.onAccent, gold: colors.accent4, muted: colors.muted, pearl: colors.onSurface, live: colors.error, line: colors.border, lineSoft: colors.border, glass: colors.surfaceSecondary } };
}

function LookTile({ l, on, fav, disabled, onPress, onLong, idPrefix = "vision-look" }: { idPrefix?: string; l: Look | { id: string; name: string; swatch: [string, string]; icon: any }; on: boolean; fav?: boolean; disabled?: boolean; onPress: () => void; onLong?: () => void }) {
  const t = useSharedValue(0);
  const { st, LUX } = useVisionTheme();
  useEffect(() => { t.value = on ? withRepeat(withTiming(1, { duration: 1800 }), -1, true) : withTiming(0); }, [on, t]);
  const sweep = useAnimatedStyle(() => ({ opacity: 0.15 + t.value * 0.45, transform: [{ translateX: -40 + t.value * 80 }] }));
  return (
    <Pressable testID={`${idPrefix}-${l.id}`} accessibilityLabel={`${l.name}${on ? ", on" : ""}`} onPress={onPress} onLongPress={onLong} disabled={disabled} style={[st.look, disabled && { opacity: 0.4 }]}>
      <View style={[st.lookTile, on && st.lookOn]}>
        <LinearGradient colors={l.swatch} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <Animated.View pointerEvents="none" style={[st.sweep, sweep]} />
        <Icon name={l.icon} size={22} color={LUX.pearl} />
        {fav && <View style={st.fav}><Icon name="star" size={10} color={LUX.gold} /></View>}
      </View>
      <Text numberOfLines={1} style={[st.lookName, on && { color: LUX.pearl }]}>{l.name}</Text>
    </Pressable>
  );
}

export function VisionStudio({ visible, onClose, sid, isHost, sync, beautyFilter }: { visible: boolean; onClose: () => void; sid?: string; isHost?: boolean; sync?: { settings: Vision } | null; beautyFilter?: string }) {
  const insets = useSafeAreaInsets();
  const { st, colors, LUX } = useVisionTheme();
  const qc = useQueryClient();
  const v = useVision();
  const sup = useMemo(() => visionSupport(), []);
  const [cat, setCat] = useState<Category>("Beauty");
  const [q, setQ] = useState("");
  const [saveName, setSaveName] = useState("");
  const [stats, setStats] = useState(visionStats());
  const prefs = useQuery({ queryKey: ["vision-prefs"], queryFn: () => api<Prefs>("/me/vision"), enabled: visible });
  const market = useQuery({ queryKey: ["vision-market", q], queryFn: () => api<MarketItem[]>(`/vision/market?q=${encodeURIComponent(q)}`), enabled: visible && cat === "Custom Filters" });
  const p = prefs.data;
  const favs = p?.favorites ?? [];
  const recent = p?.recent ?? [];

  useEffect(() => { if (!visible) return; const t = setInterval(() => setStats(visionStats()), 1000); return () => clearInterval(t); }, [visible]);
  // VlBΞ Signature: your current look is saved (quietly, a moment after you stop adjusting)
  const saveT = useRef<any>(null);
  const first = useRef(true);
  useEffect(() => { if (visible) first.current = true; }, [visible]);
  useEffect(() => {
    if (!visible) return;
    if (first.current) { first.current = false; return; } // only save real changes
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => api("/me/vision", { method: "PUT", body: { settings: v } }).catch(() => {}), 1200);
    return () => clearTimeout(saveT.current);
  }, [v, visible]);

  const putPrefs = (body: Partial<Prefs>) => {
    qc.setQueryData<Prefs>(["vision-prefs"], (o) => (o ? { ...o, ...body } : o));
    api("/me/vision", { method: "PUT", body }).catch((e) => { toast(e.message); qc.invalidateQueries({ queryKey: ["vision-prefs"] }); });
  };
  const blocked = (l: Look) => (l.needs === "face" && !sup.face) || (l.needs === "person" && !sup.person);
  const tap = (l: Look) => {
    if (blocked(l)) return toast(l.needs === "face" ? "Face tracking isn't available on this device yet" : "Background AI isn't available on this device");
    if (lookOn(v, l)) setVision(lookOff(l));
    else {
      if (l.id === "g_photo" && !v.bgUrl?.startsWith("https")) return pickPhoto();
      setVision({ on: true, ...l.patch });
    }
    putPrefs({ recent: [l.id, ...recent.filter((x) => x !== l.id)].slice(0, 12) });
  };
  const toggleFav = (id: string) => { putPrefs({ favorites: favs.includes(id) ? favs.filter((x) => x !== id) : [id, ...favs] }); toast(favs.includes(id) ? "Removed from favorites" : "Added to favorites ⭐"); };
  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
    if (r.canceled || !r.assets?.[0]) return;
    try {
      const path = await uploadImage(r.assets[0]);
      setVision({ on: true, bg: "image", bgUrl: imgSrc(path)?.uri ?? null });
      toast("Your photo is now behind you");
    } catch (e: any) { toast(e.message); }
  };
  // VlBΞ AI Director: reads the scene (brightness, colour cast) and builds a balanced look for it
  const direct = () => {
    const sc = visionStats();
    const dark = sc.luma < 0.32, bright = sc.luma > 0.68;
    setVision({ on: true, autoLow: dark, denoise: dark ? 40 : 10, exposure: bright ? -15 : 0, hdr: dark ? 30 : 45, warmth: Math.round(Math.max(-40, Math.min(40, -(sc.warmth ?? 0) * 120))),
      grade: dark ? "moon" : "obsidian", gradeAmt: 55, sharpen: 15, light: dark ? "ring" : v.light, lightAmt: 55 });
    toast(`AI Director: ${dark ? "low light" : bright ? "bright scene" : "balanced light"} detected, look tuned`);
  };
  const saveCustom = async () => {
    if (!saveName.trim()) return toast("Name your filter");
    if (!isActive(v)) return toast("Turn on at least one effect first, then save");
    try { await api("/me/vision/custom", { method: "POST", body: { name: saveName.trim(), settings: v } }); setSaveName(""); prefs.refetch(); toast("Saved to Custom Filters"); } catch (e: any) { toast(e.message); }
  };
  // Every-live preset: this saved filter (plus the Beauty Studio filter you have on now) starts every live you go on
  const presetId = p?.live_preset?.custom_id ?? null;
  const togglePreset = (c: Custom) => {
    const off = presetId === c.id;
    const flt = beautyFilter && beautyFilter !== "none" ? beautyFilter : null;
    putPrefs({ live_preset: off ? { custom_id: null, filter: null } : { custom_id: c.id, filter: flt } });
    toast(off ? "No preset: your lives start with your last look" : `"${c.name}"${flt ? " + your beauty filter" : ""} will start every live`);
  };
  const publish = async (c: Custom) => {
    try { await api("/vision/market", { method: "POST", body: { custom_id: c.id } }); market.refetch(); toast(`"${c.name}" is now in the Marketplace (free)`); } catch (e: any) { toast(e.message); }
  };
  const applyMarket = async (m: MarketItem) => {
    try { const r = await api<{ settings: Vision }>(`/vision/market/${m.filter_id}/use`, { method: "POST", body: {} }); replaceVision({ ...DEFAULT_VISION, ...r.settings, on: true }); market.refetch(); toast(`Using "${m.name}"`); } catch (e: any) { toast(e.message); }
  };
  const share = async (on: boolean) => {
    if (!sid) return;
    try { await api(`/streams/${sid}/vision-sync`, { method: "POST", body: { settings: on ? getVision() : null } }); qc.invalidateQueries({ queryKey: ["live", sid] }); toast(on ? "Guests can now apply your look" : "Stopped sharing your look"); } catch (e: any) { toast(e.message); }
  };

  const ql = q.trim().toLowerCase();
  const looks = ql ? ALL_LOOKS.filter((l) => l.name.toLowerCase().includes(ql) || l.cat.toLowerCase().includes(ql))
    : cat === "Favorites" ? ALL_LOOKS.filter((l) => favs.includes(l.id)) : ALL_LOOKS.filter((l) => l.cat === cat);
  const recentLooks = recent.map((id) => ALL_LOOKS.find((l) => l.id === id)).filter(Boolean) as Look[];
  const activeLooks = ALL_LOOKS.filter((l) => lookOn(v, l) && Object.keys(l.patch).some((k) => (l.patch as any)[k] !== (DEFAULT_VISION as any)[k]));
  const knobs = KNOBS[cat] ?? [];

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} supportedOrientations={["portrait", "landscape"]}>
      <Pressable testID="vision-dim" accessibilityLabel="Close" style={st.dim} onPress={onClose} />
      <GlassSurface dark noBlur strong radius={28} style={st.sheet}>
        <View testID="vision-studio" style={{ paddingBottom: insets.bottom + spacing.md, gap: spacing.sm }}>
          <View style={st.head}>
            <Text style={st.brand}>VlBΞ <Text style={{ color: LUX.pearl }}>Vision</Text></Text>
            <View style={{ flex: 1 }} />
            <Pressable testID="vision-compare" accessibilityLabel="Hold to compare before and after" onPressIn={() => setCompare(true)} onPressOut={() => setCompare(false)} style={st.pill}>
              <Icon name="git-compare-outline" size={14} color={LUX.pearl} /><Text style={st.pillText}>Hold: before</Text>
            </Pressable>
            <GlassButton testID="vision-reset" icon="refresh" label="Reset all effects" size={44} onPress={() => { replaceVision({ ...DEFAULT_VISION }); toast("Back to your natural camera"); }} />
            <GlassButton testID="vision-close" icon="close" label="Close" size={44} onPress={onClose} />
          </View>
          <View style={st.row}>
            <Switch testID="vision-master" value={v.on} onValueChange={(on) => setVision({ on })} accessibilityLabel="All camera effects" trackColor={{ true: LUX.gold, false: LUX.lineSoft }} />
            <Text style={st.label}>{v.on ? "Effects on" : "All effects off (original camera)"}</Text>
            <View style={{ flex: 1 }} />
            <Text testID="vision-stats" style={st.stat}>{!sup.available ? sup.reason : stats.running ? `${stats.fps} fps · ${stats.ms} ms · level ${stats.level}${(stats as any).thermal ? ` · ${(stats as any).thermal}` : ""}` : isActive(v) ? "starting…" : "idle"}</Text>
          </View>
          {!!stats.error && <Text testID="vision-error" style={[st.stat, { color: LUX.live }]}>Effects paused: sending your original camera. ({stats.error.slice(0, 80)})</Text>}
          <View style={st.row}>
            <View style={st.search}><Icon name="search" size={14} color={LUX.muted} /><TextInput testID="vision-search" value={q} onChangeText={setQ} placeholder="Search filters" placeholderTextColor={LUX.muted} style={st.searchInput} /></View>
            <Pressable testID="vision-director" onPress={direct} style={[st.pill, { borderColor: LUX.gold }]}><Icon name="sparkles" size={14} color={LUX.gold} /><Text style={[st.pillText, { color: LUX.pearl }]}>AI Director</Text></Pressable>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ flexGrow: 0 }}>
            {CATEGORIES.map((c) => (
              <Pressable key={c} testID={`vision-cat-${c.replace(/\s+/g, "-").toLowerCase()}`} onPress={() => { setCat(c); setQ(""); }} style={[st.chip, cat === c && !ql && st.chipOn]}>
                <Text style={[st.chipText, cat === c && !ql && { color: LUX.obsidian }]}>{c}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: spacing.sm }} keyboardShouldPersistTaps="handled">
            {!ql && cat !== "Favorites" && !!recentLooks.length && (
              <>
                <Text style={st.section}>Recently used</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
                  {recentLooks.map((l) => <LookTile key={`r-${l.id}`} idPrefix="vision-recent" l={l} on={lookOn(v, l)} fav={favs.includes(l.id)} disabled={blocked(l)} onPress={() => tap(l)} onLong={() => toggleFav(l.id)} />)}
                </ScrollView>
              </>
            )}
            <Text style={st.section}>{ql ? `Results for “${q}”` : cat}{cat !== "Custom Filters" ? " · long-press to favorite" : ""}</Text>
            {(cat !== "Custom Filters" || ql) && (looks.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
                {looks.map((l) => <LookTile key={l.id} l={l} on={lookOn(v, l)} fav={favs.includes(l.id)} disabled={blocked(l)} onPress={() => tap(l)} onLong={() => toggleFav(l.id)} />)}
              </ScrollView>
            ) : <Text style={st.stat}>{cat === "Favorites" ? "Long-press any filter to add it here." : "Nothing found."}</Text>)}
            {cat === "Makeup" && !ql && (
              <View style={st.colors}>{["#C2185B", "#7B1E3A", "#B5735E", "#E5484D", "#8E3B8E"].map((c) => (
                <Pressable key={c} testID={`vision-lip-${c.slice(1)}`} accessibilityLabel={`Lip colour ${c}`} onPress={() => setVision({ lipColor: c, lips: v.lips || 45 })} style={[st.dot, { backgroundColor: c }, v.lipColor === c && st.dotOn]} />
              ))}</View>
            )}
            {cat === "Virtual Lighting" && !ql && v.light !== "none" && (
              <>
                <Text style={st.label}>Light colour{v.light === "rgb" || v.light === "cinematic" ? "s (key / fill)" : ""}</Text>
                <View style={st.colors}>{SWATCHES.map((c) => (
                  <Pressable key={c} testID={`vision-light-${c.slice(1)}`} accessibilityLabel={`Light colour ${c}`} onPress={() => setVision({ lightColor: c })} onLongPress={() => setVision({ lightColor2: c })} style={[st.dot, { backgroundColor: c }, v.lightColor === c && st.dotOn, v.lightColor2 === c && { borderColor: LUX.muted }]} />
                ))}</View>
              </>
            )}
            {cat === "3D AR Effects" && !ql && (
              <Text style={st.stat}>Effects wrap around your body and flare up automatically when you get a gift.</Text>
            )}
            {(cat === "Green Screen" || cat === "Animated Backgrounds") && !ql && (
              <Pressable testID="vision-pick-photo" onPress={pickPhoto} style={st.pill}><Icon name="image-outline" size={14} color={LUX.pearl} /><Text style={st.pillText}>Use a photo from your gallery</Text></Pressable>
            )}
            {!ql && knobs.map((kn) => (
              <View key={kn.k} style={{ gap: 2 }}>
                <View style={st.row}><Text style={st.label}>{kn.label}</Text><View style={{ flex: 1 }} /><Text style={st.stat}>{Math.round(v[kn.k] as number)}{kn.max === 360 ? "°" : ""}</Text></View>
                <Slider testID={`vision-slider-${kn.k}`} accessibilityLabel={kn.label} minimumValue={kn.min ?? 0} maximumValue={kn.max ?? 100} step={1} value={v[kn.k] as number}
                  onValueChange={(x: number) => setVision({ [kn.k]: x, on: true } as Partial<Vision>)} minimumTrackTintColor={LUX.gold} maximumTrackTintColor={LUX.lineSoft} thumbTintColor={LUX.gold} style={{ height: 36 }} />
              </View>
            ))}
            {cat === "Cinematic" && !ql && (
              <View style={st.row}><Text style={st.label}>Automatic low-light correction</Text><View style={{ flex: 1 }} /><Switch testID="vision-autolow" value={v.autoLow} onValueChange={(autoLow) => setVision({ autoLow, on: true })} trackColor={{ true: LUX.gold, false: LUX.lineSoft }} /></View>
            )}
            {cat === "Custom Filters" && !ql && (
              <>
                <Text style={st.label}>VlBΞ Studio: save everything you have on now as your own filter</Text>
                <View style={st.row}>
                  <View style={st.search}><TextInput testID="vision-save-name" value={saveName} onChangeText={setSaveName} maxLength={30} placeholder="Filter name" placeholderTextColor={LUX.muted} style={st.searchInput} /></View>
                  <Pressable testID="vision-save-custom" onPress={saveCustom} style={[st.pill, { backgroundColor: LUX.gold, borderColor: LUX.gold }]}><Text style={[st.pillText, { color: LUX.obsidian }]}>Save</Text></Pressable>
                </View>
                {(p?.custom ?? []).map((c) => (
                  <View key={c.id} testID={`vision-custom-${c.id}`} style={st.row}>
                    <Pressable style={{ flex: 1, minHeight: 44, justifyContent: "center" }} onPress={() => { replaceVision({ ...DEFAULT_VISION, ...c.settings, on: true }); toast(`Using "${c.name}"`); }}><Text style={st.label}>✦ {c.name}</Text></Pressable>
                    <Pressable testID={`vision-live-preset-${c.id}`} accessibilityLabel={presetId === c.id ? `${c.name} starts every live, tap to stop` : `Use ${c.name} for every live`} onPress={() => togglePreset(c)}
                      style={[st.pill, presetId === c.id && { borderColor: LUX.gold, backgroundColor: "rgba(212,175,55,0.18)" }]}>
                      <Icon name={presetId === c.id ? "star" : "star-outline"} size={14} color={presetId === c.id ? LUX.gold : LUX.pearl} />
                      <Text style={[st.pillText, presetId === c.id && { color: LUX.pearl }]}>Every live</Text>
                    </Pressable>
                    <Pressable testID={`vision-publish-${c.id}`} onPress={() => publish(c)} style={st.pill}><Text style={st.pillText}>Publish</Text></Pressable>
                    <Pressable testID={`vision-remove-${c.id}`} accessibilityLabel={`Delete ${c.name}`} onPress={() => api(`/me/vision/custom/${c.id}/remove`, { method: "POST", body: {} }).then(() => prefs.refetch()).catch((e) => toast(e.message))} style={st.pill}><Icon name="trash-outline" size={14} color={LUX.pearl} /></Pressable>
                  </View>
                ))}
                <Text style={st.section}>VlBΞ Marketplace · free filters from creators</Text>
                {(market.data ?? []).map((m) => (
                  <View key={m.filter_id} testID={`vision-market-${m.filter_id}`} style={st.row}>
                    <View style={{ flex: 1 }}><Text style={st.label}>{m.name}</Text><Text style={st.stat}>by @{m.owner.username} · {m.uses} use{m.uses === 1 ? "" : "s"}</Text></View>
                    <Pressable testID={`vision-market-use-${m.filter_id}`} onPress={() => applyMarket(m)} style={[st.pill, { borderColor: LUX.gold }]}><Text style={[st.pillText, { color: LUX.pearl }]}>Use</Text></Pressable>
                    {m.mine && <Pressable testID={`vision-market-unpublish-${m.filter_id}`} onPress={() => api(`/vision/market/${m.filter_id}/remove`, { method: "POST", body: {} }).then(() => market.refetch())} style={st.pill}><Text style={st.pillText}>Unpublish</Text></Pressable>}
                  </View>
                ))}
                {!market.isLoading && !market.data?.length && <Text style={st.stat}>No published filters yet. Publish yours above.</Text>}
              </>
            )}
            {!!activeLooks.length && (
              <>
                <Text style={st.section}>VlBΞ Fusion · {activeLooks.length} on together (tap to remove)</Text>
                <View style={st.colors}>{activeLooks.map((l) => (
                  <Pressable key={`a-${l.id}`} testID={`vision-active-${l.id}`} onPress={() => setVision(lookOff(l))} style={[st.pill, { borderColor: LUX.gold }]}><Text style={[st.pillText, { color: LUX.pearl }]}>{l.name} ✕</Text></Pressable>
                ))}</View>
              </>
            )}
            <View style={st.row}>
              <Text style={st.label}>VlBΞ Signature: bring back this look every time I go live</Text><View style={{ flex: 1 }} />
              <Switch testID="vision-signature" value={p?.signature ?? true} onValueChange={(signature) => putPrefs({ signature })} trackColor={{ true: LUX.gold, false: LUX.lineSoft }} />
            </View>
            {!!sid && isHost && (
              <View style={st.row}>
                <Text style={st.label}>VlBΞ Sync: offer my look to my guests</Text><View style={{ flex: 1 }} />
                <Switch testID="vision-sync" value={!!sync} onValueChange={share} trackColor={{ true: LUX.gold, false: LUX.lineSoft }} />
              </View>
            )}
            {!!sid && !isHost && !!sync && (
              <Pressable testID="vision-use-sync" onPress={() => { replaceVision({ ...DEFAULT_VISION, ...sync.settings, on: true }); toast("You're matching the streamer's look"); }} style={[st.pill, { borderColor: LUX.gold, alignSelf: "flex-start" }]}>
                <Icon name="link-outline" size={14} color={LUX.gold} /><Text style={[st.pillText, { color: LUX.pearl }]}>Match the streamer&apos;s look</Text>
              </Pressable>
            )}
            <Text style={st.stat}>{changesAppearance(v) ? "Face-changing effects are on. " : "Face-changing effects stay off until you choose them. "}Everything is processed on your device and sent in your live video, so viewers see exactly this. No face data is stored.</Text>
          </ScrollView>
        </View>
      </GlassSurface>
    </Modal>
  );
}

const useStyles = makeStyles((c) => {
  const LUX = { obsidian: c.onAccent, gold: c.accent4, muted: c.muted, pearl: c.onSurface, live: c.error, line: c.border, lineSoft: c.border, glass: c.surfaceSecondary };
  return {
  dim: { flex: 1 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, padding: spacing.lg, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  brand: { color: LUX.pearl, fontFamily: font, fontWeight: "900", fontSize: 20, letterSpacing: 0.5 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  label: { color: LUX.pearl, fontFamily: font, fontWeight: "700", fontSize: 13, flexShrink: 1 },
  stat: { color: LUX.muted, fontFamily: font, fontSize: 11, flexShrink: 1 },
  section: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 12, letterSpacing: 0.4, marginTop: 4 },
  pill: { minHeight: 44, minWidth: 44, justifyContent: "center", flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: LUX.lineSoft, backgroundColor: LUX.glass },
  pillText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 12 },
  search: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: LUX.glass, borderWidth: 1, borderColor: LUX.lineSoft },
  searchInput: { flex: 1, color: LUX.pearl, fontFamily: font, fontSize: 14, paddingVertical: 8 },
  chip: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, borderRadius: 17, borderWidth: 1, borderColor: LUX.line, backgroundColor: LUX.glass },
  chipOn: { backgroundColor: LUX.gold, borderColor: LUX.gold },
  chipText: { color: LUX.pearl, fontFamily: font, fontWeight: "800", fontSize: 12 },
  look: { width: 70, alignItems: "center", gap: 4 },
  lookTile: { width: 60, height: 60, borderRadius: 18, overflow: "hidden", alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "transparent" },
  lookOn: { borderColor: LUX.gold },
  sweep: { position: "absolute", top: -10, bottom: -10, width: 24, backgroundColor: "rgba(255,240,200,0.8)", transform: [{ rotate: "20deg" }] },
  lookName: { color: LUX.pearl, fontFamily: font, fontSize: 10, fontWeight: "700" },
  fav: { position: "absolute", top: 3, right: 3 },
  colors: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  dot: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: "transparent" },
  dotOn: { borderColor: LUX.gold },
  };
});
