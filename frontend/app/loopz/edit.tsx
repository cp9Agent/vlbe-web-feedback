import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { fmtTime, MusicEditor, MusicSelection } from "@/src/components/MusicEditor";
import { LibrarySong, SongLibrary } from "@/src/components/SongLibrary";
import { LoopzBottomNav } from "@/src/components/LoopzBottomNav";
import { Icon, toast } from "@/src/components/ui";
import { LOOPZ_CATEGORIES, type LoopzPost } from "@/src/loopz";
import { floatingTabBarSpace } from "@/src/navigation";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Edit a published LOOPZ: caption, hashtags, audience, permissions, tags and schedule; pin, archive or delete.
export default function LoopzEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user } = useAuth();
  const st = useStyles();
  const { colors } = useTheme();
  const q = useQuery<LoopzPost>({ queryKey: ["loopz-edit", id], queryFn: () => api(`/loopz/${id}`), enabled: !!id });
  const post = q.data;
  const lz = post?.loopz;
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [category, setCategory] = useState("lifestyle");
  const [audience, setAudience] = useState<"all" | "followers" | "close" | "private">("all");
  const [location, setLocation] = useState("");
  const [tagged, setTagged] = useState("");
  const [comments, setComments] = useState(true);
  const [remix, setRemix] = useState(true);
  const [cont, setCont] = useState(true);
  const [download, setDownload] = useState(true);
  const [reuse, setReuse] = useState(true);
  const [gifts, setGifts] = useState(true);
  const [sensitive, setSensitive] = useState(false);
  const [ai, setAi] = useState(false);
  const [paid, setPaid] = useState(false);
  const [scheduled, setScheduled] = useState("");
  const [busy, setBusy] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [music, setMusic] = useState<MusicSelection | null>(null);
  const [musicDirty, setMusicDirty] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [musicEdit, setMusicEdit] = useState(false);

  useEffect(() => {
    if (!post || !lz || hydrated) return;
    // Hydrate the edit form once when the published LOOPZ arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCaption(post.caption || "");
    setHashtags((lz.hashtags || []).join(" "));
    setCategory(lz.category || "lifestyle");
    setAudience(lz.audience || "all");
    setLocation(lz.location || "");
    setTagged((lz.tagged_users || []).join(", "));
    const p = lz.permissions || ({} as any);
    setComments(p.comments !== false); setRemix(p.remix !== false); setCont(p.continue !== false);
    setDownload(p.download !== false); setReuse(p.sound_reuse !== false); setGifts(p.gifts !== false);
    const d = lz.disclosures || [];
    setSensitive(d.includes("sensitive")); setAi(d.includes("ai_generated")); setPaid(d.includes("paid_partnership"));
    setScheduled(lz.scheduled_at ? String(lz.scheduled_at).slice(0, 16) : "");
    setMusic(((post as any).music as MusicSelection | null) ?? null);
    setHydrated(true);
  }, [post, lz, hydrated]);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["loopz-feed"] });
    qc.invalidateQueries({ queryKey: ["loopz-edit", id] });
    qc.invalidateQueries({ queryKey: ["loopz-start", id] });
    qc.invalidateQueries({ queryKey: ["user-posts"] });
  };

  const save = async () => {
    if (!post || busy) return;
    if (post.author?.user_id && user?.user_id && post.author.user_id !== user.user_id && user.role !== "admin") {
      toast("You can only edit your own LOOPZ"); return;
    }
    setBusy("save");
    try {
      const disclosures = [sensitive ? "sensitive" : null, ai ? "ai_generated" : null, paid ? "paid_partnership" : null].filter(Boolean);
      const tags = hashtags.split(/[\s,]+/).map((x) => x.replace(/^#+/, "").trim()).filter(Boolean);
      const taggedUsers = tagged.split(/[,\s]+/).map((x) => x.replace(/^@+/, "").trim()).filter(Boolean);
      const body: any = {
        caption,
        ...(musicDirty ? { music: music ?? null } : {}),
        loopz: {
          hashtags: tags, category, audience, location: location.trim() || null, tagged_users: taggedUsers,
          permissions: { comments, remix, continue: cont, download, sound_reuse: reuse, gifts },
          disclosures: disclosures.length ? disclosures : ["none"],
          scheduled_at: scheduled.trim() ? new Date(scheduled.trim()).toISOString() : null,
        },
      };
      await api(`/loopz/${id}`, { method: "PATCH", body });
      invalidate();
      toast("LOOPZ updated");
      router.back();
    } catch (e: any) { toast(e?.message || "Couldn't save changes"); }
    finally { setBusy(""); }
  };

  const action = async (kind: "pin" | "archive" | "delete") => {
    if (busy) return;
    setBusy(kind);
    try {
      if (kind === "delete") {
        if (Platform.OS === "web" && typeof window !== "undefined" && !window.confirm("Delete this LOOPZ? This can't be undone.")) { setBusy(""); return; }
        await api(`/loopz/${id}`, { method: "DELETE" });
        toast("LOOPZ deleted");
      } else {
        const r = await api<{ pinned?: boolean; archived?: boolean }>(`/loopz/${id}/${kind}`, { method: "POST", body: {} });
        toast(kind === "pin" ? (r.pinned ? "Pinned to your profile" : "Unpinned") : (r.archived ? "Archived — only you can see it" : "Restored to your profile"));
      }
      invalidate();
      router.back();
    } catch (e: any) { toast(e?.message || "Couldn't update this LOOPZ"); }
    finally { setBusy(""); }
  };

  const mine = !!post && !!user && post.author?.user_id === user.user_id;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={[st.header, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="loopz-edit-back" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/create" as any))} style={st.hIcon}><Icon name="chevron-back" size={24} color={colors.onSurface} /></Pressable>
        <Text style={st.title}>Edit LOOPZ</Text>
        <Pressable testID="loopz-edit-save" accessibilityLabel="Save changes" disabled={!post || !!busy || !mine} onPress={save} style={[st.saveBtn, (!post || !!busy || !mine) && { opacity: 0.45 }]}>
          {busy === "save" ? <ActivityIndicator color={colors.onBrandPrimary} size="small" /> : <Text style={st.saveText}>Save</Text>}
        </Pressable>
      </View>
      {q.isLoading ? (
        <View style={st.center}><ActivityIndicator color={colors.accent4} /><Text style={st.dim}>Loading your LOOPZ…</Text></View>
      ) : !post || !lz ? (
        <View style={st.center}><Icon name="alert-circle-outline" size={44} color={colors.accent4} /><Text style={st.title}>LOOPZ not found</Text><Pressable onPress={() => router.back()} style={st.ghostBtn}><Text style={st.ghostText}>Go back</Text></Pressable></View>
      ) : !mine ? (
        <View style={st.center}><Icon name="lock-closed-outline" size={44} color={colors.accent4} /><Text style={st.title}>Only the creator can edit this LOOPZ</Text></View>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: floatingTabBarSpace(insets.bottom) + spacing.xl }}>
          <View style={st.card}>
            <Text style={st.label}>Caption</Text>
            <TextInput testID="loopz-edit-caption" style={[st.input, { minHeight: 92, textAlignVertical: "top" }]} multiline maxLength={2200} value={caption} onChangeText={setCaption} placeholder="Write a caption…" placeholderTextColor={colors.muted} />
            <Text style={st.label}>Hashtags</Text>
            <TextInput testID="loopz-edit-hashtags" style={st.input} value={hashtags} onChangeText={setHashtags} placeholder="loopz dance gold" placeholderTextColor={colors.muted} autoCapitalize="none" />
            <Text style={st.label}>Tagged creators</Text>
            <TextInput testID="loopz-edit-tagged" style={st.input} value={tagged} onChangeText={setTagged} placeholder="@friend, @creator" placeholderTextColor={colors.muted} autoCapitalize="none" />
            <Text style={st.label}>Location (optional)</Text>
            <TextInput testID="loopz-edit-location" style={st.input} value={location} onChangeText={setLocation} placeholder="City or place" placeholderTextColor={colors.muted} />
          </View>
          <View style={st.card}>
            <Text style={st.label}>Category</Text>
            <View style={st.wrap}>{LOOPZ_CATEGORIES.map((c) => (
              <Pressable key={c} testID={`loopz-edit-cat-${c}`} onPress={() => setCategory(c)} style={[st.chip, category === c && st.chipOn]}>
                <Text style={[st.chipText, category === c && st.chipTextOn]}>{c[0].toUpperCase() + c.slice(1)}</Text>
              </Pressable>
            ))}</View>
            <Text style={st.label}>Audience</Text>
            <View style={st.wrap}>{([["all", "Everyone"], ["followers", "Followers"], ["close", "Close friends"], ["private", "Only me"]] as const).map(([k, label]) => (
              <Pressable key={k} testID={`loopz-edit-aud-${k}`} onPress={() => setAudience(k)} style={[st.chip, audience === k && st.chipOn]}>
                <Text style={[st.chipText, audience === k && st.chipTextOn]}>{label}</Text>
              </Pressable>
            ))}</View>
            <Text style={st.label}>Schedule (optional)</Text>
            <TextInput testID="loopz-edit-schedule" style={st.input} value={scheduled} onChangeText={setScheduled} placeholder="YYYY-MM-DDTHH:MM (future time)" placeholderTextColor={colors.muted} autoCapitalize="none" />
            <Text style={st.hint}>Leave empty to publish now. Scheduled LOOPZ stay hidden from feeds until that time.</Text>
          </View>
          <View style={st.card}>
            <Text style={st.section}>Permissions</Text>
            {([
              ["Comments", comments, setComments], ["Remix", remix, setRemix], ["Continue", cont, setCont],
              ["Download", download, setDownload], ["Reuse original sound", reuse, setReuse], ["Gifts eligible", gifts, setGifts],
            ] as [string, boolean, (v: boolean) => void][]).map(([label, val, set]) => (
              <View key={label} style={st.row}><Text style={st.rowLabel}>{label}</Text><Switch value={val} onValueChange={set} trackColor={{ false: colors.borderStrong, true: colors.accent4 }} thumbColor={val ? colors.onSurface : colors.surface} /></View>
            ))}
          </View>
          <View style={st.card}>
            <Text style={st.section}>Content disclosures</Text>
            {([
              ["Sensitive content warning", sensitive, setSensitive],
              ["AI-generated content", ai, setAi],
              ["Paid partnership", paid, setPaid],
            ] as [string, boolean, (v: boolean) => void][]).map(([label, val, set]) => (
              <View key={label} style={st.row}><Text style={st.rowLabel}>{label}</Text><Switch value={val} onValueChange={set} trackColor={{ false: colors.borderStrong, true: colors.accent4 }} thumbColor={val ? colors.onSurface : colors.surface} /></View>
            ))}
          </View>
          <View style={st.card}>
            <Text style={st.section}>Music</Text>
            {music ? (
              <>
                <Text style={st.rowLabel} numberOfLines={1}>{music.title}</Text>
                <Text style={st.hint} numberOfLines={1}>{music.artist || "VlBΞ library"} · clip {fmtTime(Number(music.start_sec ?? 0), true)} – {fmtTime(Number(music.end_sec ?? 0), true)} · up to {Math.round(Number(music.duration ?? 30))}s</Text>
                <View style={{ flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" }}>
                  <Pressable testID="loopz-edit-music-edit" onPress={() => setMusicEdit(true)} style={st.ghostBtn}><Icon name="cut-outline" size={16} color={colors.onSurface} /><Text style={st.ghostText}>Edit clip</Text></Pressable>
                  <Pressable testID="loopz-edit-music-change" onPress={() => setLibOpen(true)} style={st.ghostBtn}><Icon name="swap-horizontal-outline" size={16} color={colors.onSurface} /><Text style={st.ghostText}>Replace</Text></Pressable>
                  <Pressable testID="loopz-edit-music-remove" onPress={() => { setMusic(null); setMusicDirty(true); }} style={[st.ghostBtn, { borderColor: colors.error }]}><Icon name="trash-outline" size={16} color={colors.error} /><Text style={[st.ghostText, { color: colors.error }]}>Remove</Text></Pressable>
                </View>
              </>
            ) : (
              <Pressable testID="loopz-edit-music-add" onPress={() => setLibOpen(true)} style={st.ghostBtn}><Icon name="musical-notes-outline" size={16} color={colors.onSurface} /><Text style={st.ghostText}>Add music</Text></Pressable>
            )}
            <Text style={st.hint}>Music clips are capped at 30 seconds and can be replaced or removed before you save.</Text>
          </View>
          <View style={st.card}>
            <Text style={st.section}>Manage</Text>
            <View style={{ flexDirection: "row", gap: spacing.sm, flexWrap: "wrap" }}>
              <Pressable testID="loopz-edit-pin" disabled={!!busy} onPress={() => action("pin")} style={[st.ghostBtn, !!busy && { opacity: 0.45 }]}><Icon name="pin-outline" size={16} color={colors.onSurface} /><Text style={st.ghostText}>{lz.pinned ? "Unpin" : "Pin to profile"}</Text></Pressable>
              <Pressable testID="loopz-edit-archive" disabled={!!busy} onPress={() => action("archive")} style={[st.ghostBtn, !!busy && { opacity: 0.45 }]}><Icon name={lz.archived ? "arrow-undo-outline" : "archive-outline"} size={16} color={colors.onSurface} /><Text style={st.ghostText}>{lz.archived ? "Restore" : "Archive"}</Text></Pressable>
              <Pressable testID="loopz-edit-delete" disabled={!!busy} onPress={() => action("delete")} style={[st.ghostBtn, { borderColor: colors.error }, !!busy && { opacity: 0.45 }]}><Icon name="trash-outline" size={16} color={colors.error} /><Text style={[st.ghostText, { color: colors.error }]}>Delete</Text></Pressable>
            </View>
            <Text style={st.hint}>Archiving hides the LOOPZ from your profile and feeds. Pinned LOOPZ appear first on your profile.</Text>
          </View>
        </ScrollView>
      )}
      <SongLibrary visible={libOpen} onClose={() => setLibOpen(false)} context="loopz" initial={music}
        onPick={(sel: LibrarySong) => { setMusic(sel); setMusicDirty(true); setLibOpen(false); toast(`Music updated: ${sel.title}`); }} />
      <MusicEditor visible={musicEdit && !!music} context="loopz" track={music} initial={music}
        onClose={() => setMusicEdit(false)}
        onConfirm={(sel) => { setMusic((m) => ({ ...(m ?? {}), ...sel } as MusicSelection)); setMusicDirty(true); setMusicEdit(false); toast("Music clip updated"); }} />
      <LoopzBottomNav />
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.md, paddingBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
  hIcon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 18, textAlign: "center", flex: 1 },
  saveBtn: { minWidth: 74, minHeight: 40, borderRadius: 20, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  saveText: { color: c.onBrandPrimary, fontFamily: font, fontWeight: "900", fontSize: 14 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.xl },
  dim: { color: c.muted, fontFamily: font, fontSize: 13 },
  card: { backgroundColor: c.surfaceSecondary, borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm },
  label: { color: c.muted, fontFamily: font, fontWeight: "800", fontSize: 11, textTransform: "uppercase", letterSpacing: 0.7 },
  section: { color: c.onSurface, fontFamily: font, fontWeight: "900", fontSize: 13, textTransform: "uppercase", letterSpacing: 0.8 },
  input: { minHeight: 46, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.md, paddingVertical: 10, color: c.onSurface, fontFamily: font, fontSize: 14 },
  hint: { color: c.muted, fontFamily: font, fontSize: 12, lineHeight: 17 },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: { minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceSecondary },
  chipOn: { backgroundColor: c.brandPrimary, borderColor: c.brandPrimary },
  chipText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12, textTransform: "capitalize" },
  chipTextOn: { color: c.onBrandPrimary },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, gap: spacing.md },
  rowLabel: { color: c.onSurface, fontFamily: font, fontWeight: "700", fontSize: 14, flex: 1 },
  ghostBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 42, paddingHorizontal: 14, borderRadius: 21, borderWidth: 1, borderColor: c.border, backgroundColor: c.surfaceSecondary },
  ghostText: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 13 },
}));
