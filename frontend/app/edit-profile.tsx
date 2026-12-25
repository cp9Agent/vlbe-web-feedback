import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, Switch, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { AIWriteButton } from "@/src/components/AI";
import { ColorField } from "@/src/components/ColorWheel";
import { handleTextStyle } from "@/src/components/NameText";
import { PrivateAccountCard } from "@/src/components/PrivateAccountCard";
import { Avatar, Button, Header, IconButton, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export default function EditProfile() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const { user, refresh } = useAuth();
  const [name, setName] = useState(user?.name ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [bio, setBio] = useState(user?.bio ?? "");
  const [away, setAway] = useState(user?.away_message ?? "");
  const [avatar, setAvatar] = useState<any>(null);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [nameColor, setNameColor] = useState<string | undefined>(user?.style?.name_color);
  const [handleColor, setHandleColor] = useState<string | undefined>(user?.style?.handle_color);
  const [handleGlow, setHandleGlow] = useState(!!user?.style?.handle_glow);

  const choose = async () => {
    const r = await pickImage([1, 1]);
    setBlocked(!!r.blocked);
    if (r.asset) setAvatar(r.asset);
  };

  const save = async () => {
    if (!name.trim()) return toast("Name can't be empty");
    setBusy(true);
    try {
      const body: any = { name: name.trim(), username: username.trim().replace(/^@/, ""), bio: bio.trim(), away_message: away.trim() };
      if (avatar) body.avatar = await uploadImage(avatar);
      await api("/me", { method: "PATCH", body });
      await api("/me/name-colors", { method: "PUT", body: { name_color: nameColor ?? "", handle_color: handleColor ?? "", handle_glow: handleGlow } });
      await refresh();
      qc.invalidateQueries();
      toast("Profile updated");
      router.back();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };

  return (
    <View style={s.root}>
      <Header title="Edit profile" left={<IconButton testID="close-button" name="close" onPress={() => router.back()} />} />
      <KeyboardAwareScrollView bottomOffset={24} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
        <Pressable testID="change-avatar-button" onPress={choose} style={s.avatarWrap}>
          {avatar ? <Avatar uri={avatar.uri} size={96} /> : <Avatar uri={user?.avatar} name={user?.name} size={96} />}
          <Text style={s.change}>Change photo</Text>
        </Pressable>
        {blocked && <Button testID="open-settings-button" title="Enable photo access in Settings" variant="secondary" onPress={() => Linking.openSettings()} />}
        <Text style={s.label}>Name</Text>
        <TextInput testID="edit-name-input" style={s.input} value={name} onChangeText={setName} placeholderTextColor={colors.muted} />
        <Text style={s.label}>Username</Text>
        <View style={s.atRow}>
          <Text style={s.at}>@</Text>
          <TextInput testID="edit-username-input" style={[s.input, { flex: 1, paddingLeft: 0, backgroundColor: "transparent" }]} value={username}
            onChangeText={(v) => setUsername(v.toLowerCase().replace(/[^a-z0-9_.]/g, ""))} autoCapitalize="none" maxLength={20} placeholder="yourname" placeholderTextColor={colors.muted} />
        </View>
        <ColorField testID="edit-name-color" label="Name color" value={nameColor} onChange={setNameColor} />
        <ColorField testID="edit-username-color" label="@username color" value={handleColor} onChange={setHandleColor} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 44 }}>
          <Text style={[s.label, { flex: 1 }]}>Neon glow on my @username</Text>
          <Switch testID="edit-username-glow-switch" value={handleGlow} onValueChange={setHandleGlow} />
        </View>
        <View style={s.colorPreview}>
          <Text style={[s.previewName, !!nameColor && { color: nameColor }]}>{name || "Your name"}</Text>
          <Text testID="edit-username-preview" style={[s.previewHandle, handleTextStyle({ handle_color: handleColor, handle_glow: handleGlow })]}>@{username || "yourname"}</Text>
        </View>
        <View style={s.aiRow}>
          <Text style={s.label}>Bio</Text>
          <AIWriteButton kind="bio" current={bio} onText={(t) => setBio(t.slice(0, 160))} />
        </View>
        <TextInput testID="edit-bio-input" style={[s.input, { height: 90, paddingTop: spacing.md, textAlignVertical: "top" }]} value={bio} onChangeText={setBio} multiline maxLength={160} placeholder="Tell people about you" placeholderTextColor={colors.muted} />
        <Text style={s.label}>Away message</Text>
        <TextInput testID="edit-away-input" style={s.input} value={away} onChangeText={setAway} maxLength={80} placeholder="brb…" placeholderTextColor={colors.muted} />
        <PrivateAccountCard />
        <Button testID="save-profile-button" title="Save" loading={busy} onPress={save} style={{ marginTop: spacing.md }} />
      </KeyboardAwareScrollView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  colorPreview: { padding: spacing.md, borderRadius: 12, backgroundColor: c.surfaceSecondary, gap: 2 },
  previewName: { fontFamily: font, fontWeight: "800", fontSize: 17, color: c.onSurface },
  previewHandle: { fontFamily: font, fontSize: 14, color: c.muted },
  root: { flex: 1, backgroundColor: c.surface },
  avatarWrap: { alignItems: "center", gap: spacing.sm, marginBottom: spacing.md },
  change: { fontFamily: font, fontWeight: "700", color: c.onBrandSecondary, fontSize: 14 },
  label: { fontFamily: font, fontWeight: "700", fontSize: 13, color: c.muted },
  aiRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  atRow: { flexDirection: "row", alignItems: "center", height: 50, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingLeft: spacing.lg },
  at: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface, marginRight: 2 },
  input: { height: 50, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface },
}));
