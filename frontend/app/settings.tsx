import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Modal, Platform, Pressable, ScrollView, Share, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE, clearToken, User } from "@/src/api";
import { useAuth } from "@/src/auth";
import { useSupportWaiting } from "@/src/supportBadge";
import { NotifySettings } from "@/src/components/Notify";
import { PalettePicker, WallpaperPicker } from "@/src/components/Appearance";
import { GlassAppearancePicker } from "@/src/glass/AppearancePicker";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { Avatar, Button, Header, Icon, IconButton, toast } from "@/src/components/ui";
import { contrastInk, font, makeStyles, radius, setColorScheme, spacing, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";
import { PrivacyChoices } from "@/src/components/PrivacyChoices";
import { VideoQualityPicker } from "@/src/components/VideoQualityPicker";
import { DiscordConnect } from "@/src/components/DiscordConnect";
import { LanguagePicker } from "@/src/components/LanguagePicker";
import { useFeedPlayback } from "@/src/media/FeedPlayback";
import { nativeName, setLanguage, useLang } from "@/src/i18n";

const MODES = [
  { id: "system", label: "System", icon: "phone-portrait-outline" },
  { id: "light", label: "Light", icon: "sunny-outline" },
  { id: "dark", label: "Dark", icon: "moon-outline" },
] as const;

const PROTECTIONS = [
  ["lock-closed-outline", "Passwords are hashed with Argon2 and never stored in plain text."],
  ["key-outline", "Your sign-in token is kept in your phone's secure keychain."],
  ["chatbubbles-outline", "Private messages are visible only to you and the person you chat with."],
  ["card-outline", "Card and Cash App details are handled by Stripe and never touch VlBΞ servers."],
  ["shield-checkmark-outline", "Sign-in locks for 15 minutes after 5 wrong passwords to stop break-ins."],
  ["eye-outline", "AI safety checks protect kids and block hate, threats, nudity and solicitation."],
  ["download-outline", "You can download or permanently erase your data at any time."],
  ["ban-outline", "VlBΞ never sells your data or shares it for ads. Outside services only get what a feature needs."],
  ["images-outline", "Photos, videos, sounds and lives only open for signed-in VlBΞ users, with links that expire."],
  ["eye-off-outline", "Your email, phone number and birthday are never shown to other users."],
] as const;

export default function Settings() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { logout, user, refresh } = useAuth();
  const feedPlayback = useFeedPlayback();
  const supportWaiting = useSupportWaiting();
  const setPref = async (k: string, v: boolean) => {
    try {
      await api("/me", { method: "PATCH", body: { [k]: v } });
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  };
  const [mode, setMode] = useState<string>("system");
  const qc = useQueryClient();
  const blocks = useQuery({ queryKey: ["blocks"], queryFn: () => api<{ user: User; chat: boolean; call: boolean }[]>("/blocks") });
  const reportsPeek = useQuery({ queryKey: ["my-reports-peek"], queryFn: () => api<{ unseen: number }>("/me/reports?peek=true") });
  const linkedCount = Object.values(((user as any)?.logins ?? {}) as Record<string, boolean>).filter(Boolean).length;
  const changeLogin = (method: string, action: "unlink" | "link", label: string) => {
    const go = async () => {
      try {
        await api(`/me/logins/${method}/${action}`, { method: "POST" });
        await refresh();
        toast(action === "unlink" ? `${label} sign-in removed` : `${label} sign-in allowed — sign in with it once to link`);
      } catch (e: any) {
        toast(e.message);
      }
    };
    if (action === "link") return go();
    if (Platform.OS === "web") { if (window.confirm(`Unlink ${label}? You won't be able to sign in with it.`)) go(); return; }
    Alert.alert(`Unlink ${label}?`, "You won't be able to sign in with it until you allow it again.", [{ text: "Cancel", style: "cancel" }, { text: "Unlink", style: "destructive", onPress: go }]);
  };
  const unblock = async (uid: string) => {
    try {
      await api(`/blocks/${uid}`, { method: "DELETE" });
      blocks.refetch();
      qc.invalidateQueries({ queryKey: ["contact", uid] });
      toast("Unblocked");
    } catch (e: any) {
      toast(e.message);
    }
  };
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const lang = useLang();
  const [langOpen, setLangOpen] = useState(false);
  const pickLang = async (l: string) => {
    setLangOpen(false);
    setLanguage(l);
    try { await api("/me", { method: "PATCH", body: { language: l } }); await refresh(); toast(`App language: ${l}`); } catch (e: any) { toast(e.message); }
  };

  useEffect(() => {
    storage.getItem("theme_pref", "system").then((v) => setMode(String(v ?? "system")));
  }, []);

  const pick = async (m: string) => {
    setMode(m);
    await storage.setItem("theme_pref", m);
    setColorScheme(m === "system" ? null : (m as "light" | "dark"));
  };

  const exportData = async () => {
    try {
      const res = await fetch(`${BASE}/api/me/export`, { headers: authHeader() });
      if (!res.ok) throw new Error("Could not export your data");
      const body = await res.text();
      if (Platform.OS === "web") {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
        a.download = "vybe-my-data.json";
        a.click();
        return toast("Your data was downloaded");
      }
      await Share.share({ message: body, title: "My VlBΞ data" });
    } catch (e: any) {
      toast(e.message);
    }
  };

  const [sureOut, setSureOut] = useState(false);
  const signOutAll = async () => {
    if (!sureOut) { setSureOut(true); toast("Tap again to sign out on every device"); setTimeout(() => setSureOut(false), 4000); return; }
    try { await api("/me/signout-all", { method: "POST" }); toast("Signed out everywhere"); await logout(); } catch (e: any) { toast(e.message); }
  };

  const del = async () => {
    setBusy(true);
    try {
      await api("/me", { method: "DELETE" });
      await clearToken();
      setConfirm(false);
      await logout();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  return (
    <View style={s.root}>
      <Header title="Settings" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={s.section}>Language</Text>
        <Pressable testID="settings-language-button" style={[s.card, s.linkRow]} onPress={() => setLangOpen(true)}>
          <LiquidGoldBorder radius={20} />
          <Icon name="language-outline" size={20} color={colors.onSurface} />
          <View style={{ flex: 1 }}>
            <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700" }]}>App language</Text>
            <Text testID="settings-language-value" style={s.small}>{nativeName(lang)}</Text>
          </View>
          <Icon name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
        <LanguagePicker visible={langOpen} value={lang} onClose={() => setLangOpen(false)} onPick={pickLang} />

        <Text style={s.section}>Appearance</Text>
        <View style={s.segment}>
          {MODES.map((m) => (
            <Pressable key={m.id} testID={`theme-${m.id}`} onPress={() => pick(m.id)} style={[s.seg, mode === m.id && s.segOn]}>
              <Icon name={m.icon} size={18} color={mode === m.id ? contrastInk(colors.accent4) : colors.onSurface} />
              <Text style={[s.segText, mode === m.id && { color: contrastInk(colors.accent4) }]}>{m.label}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={s.section}>Liquid Glass</Text>
        <GlassAppearancePicker />

        <Text style={s.section}>Color scheme</Text>
        <PalettePicker />

        <Text style={s.section}>App wallpaper</Text>
        <View style={s.card}><LiquidGoldBorder radius={20} /><WallpaperPicker /></View>

        <Text style={s.section}>Feed playback</Text>
        <View style={s.card}>
          <LiquidGoldBorder radius={20} />
          <View style={s.toggleRow}>
            <View style={{ flex: 1 }}>
              <Text style={[s.rowText, { flex: 0, color: colors.onSurface }]}>Autoplay videos and music</Text>
              <Text style={s.small}>Starts when at least 60% of a post is on screen and loops until you scroll away</Text>
            </View>
            <Switch testID="setting-feed-autoplay" value={feedPlayback.autoplay} onValueChange={(v) => feedPlayback.setPref("autoplay", v)}
              trackColor={{ true: colors.success, false: colors.borderStrong }} />
          </View>
          <View style={s.toggleRow}>
            <View style={{ flex: 1 }}>
              <Text style={[s.rowText, { flex: 0, color: colors.onSurface }]}>Sound in feed</Text>
              <Text style={s.small}>Your sound choice is remembered across videos, music and LOOPZ</Text>
            </View>
            <Switch testID="setting-feed-sound" value={!feedPlayback.muted} onValueChange={(v) => feedPlayback.setPref("muted", !v)}
              trackColor={{ true: colors.success, false: colors.borderStrong }} />
          </View>
          <View style={s.toggleRow}>
            <View style={{ flex: 1 }}>
              <Text style={[s.rowText, { flex: 0, color: colors.onSurface }]}>Data saver</Text>
              <Text style={s.small}>Uses lighter video quality and downloads fewer upcoming posts</Text>
            </View>
            <Switch testID="setting-feed-data-saver" value={feedPlayback.dataSaver} onValueChange={(v) => feedPlayback.setPref("dataSaver", v)}
              trackColor={{ true: colors.success, false: colors.borderStrong }} />
          </View>
        </View>

        <Text style={s.section}>Comments on my posts</Text>
        <View style={s.card}>
          <LiquidGoldBorder radius={20} />
          {([["comments_enabled", "Allow comments"], ["photo_comments", "Allow picture comments"], ["gif_comments", "Allow GIF comments"],
            ["voice_comments", "Allow voice note comments"]] as const).map(([k, label]) => (
            <View key={k} style={s.toggleRow}>
              <Text style={s.rowText}>{label}</Text>
              <Switch testID={`setting-${k}`} value={(user as any)?.[k] !== false} onValueChange={(v) => setPref(k, v)}
                trackColor={{ true: colors.success, false: colors.borderStrong }} />
            </View>
          ))}
        </View>

        <Text style={s.section}>Comments I see</Text>
        <View style={s.card}>
          <LiquidGoldBorder radius={20} />
          {([["hide_photo_comments", "Show pictures in comments"], ["hide_gif_comments", "Show GIFs in comments"],
            ["hide_voice_comments", "Show voice notes in comments"]] as const).map(([k, label]) => (
            <View key={k} style={s.toggleRow}>
              <Text style={s.rowText}>{label}</Text>
              <Switch testID={`setting-${k}`} value={!(user as any)?.[k]} onValueChange={(v) => setPref(k, !v)}
                trackColor={{ true: colors.success, false: colors.borderStrong }} />
            </View>
          ))}
        </View>

        <Text style={s.section}>Learn VlBΞ</Text>
        <Pressable testID="open-tutorial-button" style={[s.card, s.linkRow]} onPress={() => router.push("/tutorial" as any)}>
          <LiquidGoldBorder radius={20} />
          <Icon name="school-outline" size={20} color={colors.onSurface} />
          <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700", flex: 1 }]}>App tutorial</Text>
          <Icon name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        {!user?.is_minor && (
          <Pressable testID="open-sounds-button" style={[s.card, s.linkRow]} onPress={() => router.push("/sounds" as any)}>
            <LiquidGoldBorder radius={20} />
            <Icon name="musical-notes-outline" size={20} color={colors.onSurface} />
            <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700", flex: 1 }]}>Gift & sound board sounds</Text>
            <Icon name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        )}

        <Text style={s.section}>Live streaming quality</Text>
        <View style={s.card}><LiquidGoldBorder radius={20} /><VideoQualityPicker /></View>

        <Text style={s.section}>Data sharing</Text>
        <View style={s.card}><LiquidGoldBorder radius={20} /><PrivacyChoices /></View>

        {!user?.is_minor && (<>
          <Text style={s.section}>Connect Discord</Text>
          <View style={s.card}><LiquidGoldBorder radius={20} /><DiscordConnect /></View>
        </>)}

        <Text style={s.section}>Email & text alerts</Text>
        <View style={s.card}><LiquidGoldBorder radius={20} /><NotifySettings /></View>

        <Text style={s.section}>Connected apps</Text>
        <Pressable testID="open-import-button" style={[s.card, s.linkRow]} onPress={() => router.push("/import" as any)}>
          <LiquidGoldBorder radius={20} />
          <Icon name="logo-instagram" size={20} color={colors.onSurface} />
          <Icon name="logo-facebook" size={20} color={colors.onSurface} />
          <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700" }]}>Bring over photos, videos & reels</Text>
          <Icon name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <Text style={s.section}>Safety</Text>
        <Pressable testID="open-safety-center" style={[s.card, s.linkRow]} onPress={() => router.push("/safety" as any)}>
          <LiquidGoldBorder radius={20} />
          <Icon name="shield-checkmark-outline" size={20} color={colors.onSurface} />
          <View style={{ flex: 1 }}>
            <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700" }]}>Safety center</Text>
            <Text style={s.small}>Tips, blocking help and how reports work</Text>
          </View>
          <Icon name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
        <Pressable testID="open-my-reports" style={[s.card, s.linkRow]} onPress={() => router.push("/my-reports" as any)}>
          <LiquidGoldBorder radius={20} />
          <Icon name="flag-outline" size={20} color={colors.onSurface} />
          <View style={{ flex: 1 }}>
            <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700" }]}>My reports</Text>
            <Text testID="my-reports-unseen" style={s.small}>{reportsPeek.data?.unseen ? `${reportsPeek.data.unseen} new update${reportsPeek.data.unseen === 1 ? "" : "s"}` : "See what happened with things you reported"}</Text>
          </View>
          {!!reportsPeek.data?.unseen && <View style={[s.dot, { backgroundColor: colors.success }]} />}
          <Icon name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>

        <Text style={s.section}>Blocked</Text>
        <View testID="blocked-list" style={s.card}>
          <LiquidGoldBorder radius={20} />
          {(blocks.data ?? []).length === 0 && <Text style={s.rowText}>You haven&apos;t blocked anyone.</Text>}
          {(blocks.data ?? []).map((b) => (
            <View key={b.user.user_id} testID={`blocked-row-${b.user.user_id}`} style={s.linkRow}>
              <Avatar uri={b.user.avatar} name={b.user.name} size={36} />
              <View style={{ flex: 1 }}>
                <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700" }]}>{b.user.name}</Text>
                <Text style={s.small}>{[b.chat && "Messages", b.call && "Calls"].filter(Boolean).join(" & ")} blocked</Text>
              </View>
              <Pressable testID={`unblock-${b.user.user_id}`} style={s.unblock} onPress={() => unblock(b.user.user_id)}>
                <Text style={s.unblockText}>Unblock</Text>
              </Pressable>
            </View>
          ))}
        </View>

        <Text style={s.section}>Privacy & data protection</Text>
        <View style={s.card}>
          <LiquidGoldBorder radius={20} />
          {PROTECTIONS.map(([icon, text]) => (
            <View key={text} style={s.row}><Icon name={icon} size={18} color={colors.success} /><Text style={s.rowText}>{text}</Text></View>
          ))}
          <Button testID="export-data-button" title="Download my data" variant="secondary" icon="download-outline" onPress={exportData} />
          <Button testID="signout-all-button" title={sureOut ? "Tap again to confirm" : "Sign out on all devices"} variant="secondary" icon="phone-portrait-outline" onPress={signOutAll} />
          <Button testID="open-privacy-policy" title="Privacy policy" variant="secondary" icon="document-text-outline" onPress={() => router.push("/privacy" as any)} />
        </View>

        <Text style={s.section}>Account</Text>
        <View testID="linked-logins" style={[s.card, { gap: spacing.sm }]}>
          <LiquidGoldBorder radius={20} />
          <Text style={[s.rowText, { color: colors.onSurface, fontWeight: "700" }]}>Sign-in methods</Text>
          {([["email", "Email & password", "mail-outline"], ["google", "Google", "logo-google"], ["apple", "Apple", "logo-apple"]] as const).map(([k, label, icon]) => {
            const on = !!(user as any)?.logins?.[k];
            return (
              <View key={k} testID={`linked-login-${k}`} style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 36 }}>
                <Icon name={icon} size={18} color={colors.onSurface} />
                <Text style={[s.rowText, { flex: 1, color: colors.onSurface }]}>{label}</Text>
                <Text style={[s.small, { color: on ? colors.success : colors.muted, fontWeight: "800" }]}>{on ? "✓ Linked" : "Not linked"}</Text>
                {on && linkedCount > 1 && (
                  <Pressable testID={`unlink-login-${k}`} hitSlop={8} style={{ minHeight: 36, justifyContent: "center" }} onPress={() => changeLogin(k, "unlink", label)}>
                    <Text style={[s.small, { color: colors.error, fontWeight: "800" }]}>Unlink</Text>
                  </Pressable>
                )}
                {!on && k !== "email" && !((user as any)?.logins_off ?? []).includes(k) && (
                  <Pressable testID={`block-login-${k}`} hitSlop={8} style={{ minHeight: 36, justifyContent: "center" }} onPress={() => changeLogin(k, "unlink", label)}>
                    <Text style={[s.small, { color: colors.error, fontWeight: "800" }]}>Turn off</Text>
                  </Pressable>
                )}
                {!on && k !== "email" && ((user as any)?.logins_off ?? []).includes(k) && (
                  <Pressable testID={`link-login-${k}`} hitSlop={8} style={{ minHeight: 36, justifyContent: "center" }} onPress={() => changeLogin(k, "link", label)}>
                    <Text style={[s.small, { color: colors.onSurface, fontWeight: "800" }]}>Allow</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
          <Text style={s.small}>Sign in with any linked method to reach this same account. Google or Apple link automatically when they use the same verified email. You can unlink a method as long as one stays.</Text>
        </View>
        {user?.role === "admin" && (
          <View>
            <Button testID="open-admin-button" title="Admin control" icon="shield-half-outline" onPress={() => router.push("/admin" as any)} />
            {supportWaiting > 0 && (
              <View testID="admin-support-badge" style={[s.badge, { backgroundColor: colors.error }]} pointerEvents="none">
                <Text style={s.badgeText}>{supportWaiting > 99 ? "99+" : supportWaiting}</Text>
              </View>
            )}
          </View>
        )}
        <Button testID="logout-button" title="Log out" variant="secondary" icon="log-out-outline" onPress={logout} />
        <Pressable testID="delete-profile-button" onPress={() => { setTyped(""); setConfirm(true); }} style={s.danger}>
          <Icon name="trash-outline" size={18} color={colors.error} />
          <Text style={s.dangerText}>Delete profile</Text>
        </Pressable>
        <Text style={s.small}>Deleting your profile permanently erases your account, posts, messages, streams, coins and earnings from VlBΞ. This cannot be undone.</Text>
      </ScrollView>

      <Modal visible={confirm} transparent animationType="slide" onRequestClose={() => setConfirm(false)}>
        <Pressable style={s.backdrop} onPress={() => setConfirm(false)} />
        <KeyboardAvoidingView behavior="padding" style={s.sheetWrap}>
          <View testID="delete-confirm-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
            <Text style={s.sheetTitle}>Delete your profile?</Text>
            <Text style={s.small}>All your data will be erased for good, including unused coins and diamonds (all sales are final). Type DELETE to confirm.</Text>
            <TextInput testID="delete-confirm-input" style={s.input} value={typed} onChangeText={setTyped} autoCapitalize="characters" placeholder="DELETE" placeholderTextColor={colors.muted} />
            <Pressable testID="delete-confirm-button" disabled={typed !== "DELETE" || busy} onPress={del} style={[s.delBtn, (typed !== "DELETE" || busy) && { opacity: 0.4 }]}>
              <Text style={s.delText}>{busy ? "Deleting…" : "Permanently delete"}</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  section: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.muted, textTransform: "uppercase", letterSpacing: 0.6, marginBottom: -spacing.sm },
  segment: { flexDirection: "row", backgroundColor: c.surfaceTertiary, borderRadius: radius.pill, padding: 4 },
  seg: { flex: 1, height: 44, borderRadius: radius.pill, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: c.accent4 },
  segText: { fontFamily: font, fontWeight: "700", fontSize: 14, color: c.onSurface },
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  row: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  toggleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
  linkRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  unblock: { height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.borderStrong, justifyContent: "center" },
  unblockText: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  rowText: { flex: 1, fontFamily: font, fontSize: 13, color: c.onSurfaceSecondary, lineHeight: 18 },
  danger: { flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", height: 50, borderRadius: radius.pill, borderWidth: 1, borderColor: c.error },
  dangerText: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.error },
  small: { fontFamily: font, fontSize: 12, color: c.muted, lineHeight: 17 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  badge: { position: "absolute", top: -6, right: -4, minWidth: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  badgeText: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onError },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheetWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  sheetTitle: { fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
  input: { height: 50, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface },
  delBtn: { height: 50, borderRadius: radius.pill, backgroundColor: c.error, alignItems: "center", justifyContent: "center" },
  delText: { color: c.onError, fontFamily: font, fontWeight: "800", fontSize: 15 },
}));
