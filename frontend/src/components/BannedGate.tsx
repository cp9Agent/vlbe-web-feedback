import { usePathname } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Banned accounts can sign in and look around only. This pops up on sign-in and stays as a
// "Contact admin" button so they can message the VlBΞ admin directly to appeal.
export function BannedGate() {
  const { user } = useAuth();
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const banned = user?.banned;
  const path = usePathname();
  useEffect(() => { if (banned) setOpen(true); }, [banned]);
  if (!banned) return null;
  const onLive = path.startsWith("/stream/") || path.startsWith("/call/") || path.startsWith("/chat/");
  const send = async () => {
    setBusy(true);
    try {
      await api("/appeal", { method: "POST", body: { text } });
      toast("Sent to the VlBΞ admin. You'll get a reply in your messages.");
      setText("");
      setOpen(false);
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <>
      {!onLive && <View pointerEvents="box-none" style={[s.pillWrap, { bottom: insets.bottom + 132 }]}>
        <Pressable testID="contact-admin-button" style={s.pill} onPress={() => setOpen(true)}>
          <Icon name="alert-circle" size={16} color={colors.onError} />
          <Text style={s.pillText}>Contact admin</Text>
        </Pressable>
      </View>}
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={s.back}>
          <View testID="banned-popup" style={s.card}>
            <Text style={s.h}>Your account is banned</Text>
            <Text style={s.body}>{banned}</Text>
            <Text style={s.body}>You can still look around VlBΞ, but you can't use any features. If you think this is a mistake, message the admin to appeal.</Text>
            <TextInput testID="appeal-input" style={s.input} value={text} onChangeText={setText} multiline maxLength={1500}
              placeholder="Tell the admin why your account should be unbanned" placeholderTextColor={colors.muted} />
            <Button testID="appeal-send" title="Contact admin" icon="send" loading={busy} disabled={!text.trim()} onPress={send} />
            <Button testID="banned-popup-close" title="Just look around" variant="secondary" onPress={() => setOpen(false)} />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  pillWrap: { position: "absolute", left: spacing.lg },
  pill: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: c.error, borderRadius: radius.pill, paddingHorizontal: spacing.lg, minHeight: 44 },
  pillText: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onError },
  back: { flex: 1, backgroundColor: c.scrim, justifyContent: "center", padding: spacing.xl },
  card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  h: { fontFamily: font, fontWeight: "900", fontSize: 20, color: c.onSurface },
  body: { fontFamily: font, fontSize: 14, lineHeight: 20, color: c.onSurface },
  input: { minHeight: 96, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, padding: spacing.md, fontFamily: font, color: c.onSurface, textAlignVertical: "top" },
}));
