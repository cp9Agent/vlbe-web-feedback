import { useRouter } from "expo-router";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Button, Header, IconButton, toast } from "@/src/components/ui";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

// Email a 6-digit code, then set a new password with it.
export default function Forgot() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!email.trim()) return toast("Enter your email");
    setBusy(true);
    try { await api("/auth/forgot", { method: "POST", body: { email: email.trim() } }); setSent(true); toast("If that email has an account, a code is on its way"); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  const reset = async () => {
    setBusy(true);
    try {
      await api("/auth/reset", { method: "POST", body: { email: email.trim(), code, password: pw } });
      toast("Password changed. Log in with your new password.");
      router.replace("/login");
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <Header title="Reset password" left={<IconButton testID="back-button" name="chevron-back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/login"))} />} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
        <Text style={s.body}>{sent ? "Enter the code from your email and choose a new password." : "We'll email you a 6-digit code."}</Text>
        <TextInput testID="forgot-email-input" style={s.input} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" placeholder="Email" placeholderTextColor={colors.muted} />
        {sent && (
          <View style={{ gap: spacing.md }}>
            <TextInput testID="forgot-code-input" style={s.input} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="6-digit code" placeholderTextColor={colors.muted} />
            <TextInput testID="forgot-password-input" style={s.input} value={pw} onChangeText={setPw} secureTextEntry placeholder="New password (6+ characters)" placeholderTextColor={colors.muted} />
            <Button testID="forgot-reset-button" title="Change password" loading={busy} onPress={reset} />
          </View>
        )}
        <Button testID="forgot-send-button" title={sent ? "Send a new code" : "Email me a code"} variant={sent ? "ghost" : "primary"} loading={busy && !sent} onPress={send} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  body: { fontFamily: font, fontSize: 14, color: c.onSurfaceSecondary },
  input: { height: 52, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 16, color: c.onSurface },
}));
