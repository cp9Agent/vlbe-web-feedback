import { BrandName } from "@/src/components/BrandName";
import { LanguagePicker } from "@/src/components/LanguagePicker";
import { deviceLanguage, setLanguage, useLang } from "@/src/i18n";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useRouter } from "expo-router";

import { useAuth } from "@/src/auth";
import { AGE_RULES, BirthdayField } from "@/src/components/Birthday";
import { AppleSignInButton } from "@/src/components/AppleSignIn";
import { Button, Icon } from "@/src/components/ui";
import { font, graffiti, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export default function Login() {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { login, register, googleLogin } = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [bd, setBd] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const lang = useLang();
  const [langOpen, setLangOpen] = useState(false);
  const detected = deviceLanguage();

  const submit = async () => {
    setErr("");
    if (!email || !password || (mode === "signup" && !name)) return setErr("Please fill in all fields");
    if (mode === "signup" && !/^\d{4}-\d{2}-\d{2}$/.test(bd)) return setErr("Enter your birthday as YYYY-MM-DD");
    setBusy(true);
    try {
      if (mode === "login") await login(email.trim(), password);
      else await register(name.trim(), email.trim(), password, bd, lang);
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };

  return (
    <>
    <LanguagePicker visible={langOpen} value={lang} onClose={() => setLangOpen(false)} onPick={(l) => { setLanguage(l); setLangOpen(false); }} />
    <KeyboardAwareScrollView bottomOffset={24} style={s.root} contentContainerStyle={[s.content, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.xl }]} keyboardShouldPersistTaps="handled">
      <Animated.View entering={FadeInDown.duration(500)} style={s.brand}>
        <View style={s.logo}><Icon name="chatbubbles" size={30} color={colors.onBrandPrimary} /></View>
        <BrandName style={s.graffiti} />
        <Text style={s.subtitle}>Chat. Share. Go live. Your buddies, all in one place.</Text>
      </Animated.View>

      <Animated.View entering={FadeInDown.delay(120).duration(500)} style={s.form}>
        {mode === "signup" && (
          <TextInput testID="signup-name-input" style={s.input} placeholder="Full name" placeholderTextColor={colors.muted} value={name} onChangeText={setName} />
        )}
        <TextInput testID="auth-email-input" style={s.input} placeholder="Email" placeholderTextColor={colors.muted} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
        <TextInput testID="auth-password-input" style={s.input} placeholder="Password" placeholderTextColor={colors.muted} secureTextEntry value={password} onChangeText={setPassword} onSubmitEditing={submit} />
        {mode === "signup" && <BirthdayField testID="signup-birthday-input" value={bd} onChange={setBd} />}
        {mode === "signup" && (
          <Pressable testID="signup-language-button" onPress={() => setLangOpen(true)} style={s.langRow}>
            <Icon name="language" size={22} color={colors.onSurface} />
            <View style={{ flex: 1 }}>
              <Text style={s.langLabel}>What language would you like the app in?</Text>
              <Text testID="signup-language-value" style={s.langValue}>{lang}{lang === detected ? " · from your phone" : ""}</Text>
            </View>
            <Text style={s.langChange}>Change</Text>
          </Pressable>
        )}
        {mode === "signup" && <Text testID="signup-age-rules" style={s.subtitle}>{AGE_RULES}</Text>}
        {!!err && <Text testID="auth-error" style={s.err}>{err}</Text>}
        <Button testID="auth-submit-button" title={mode === "login" ? "Log in" : "Create account"} loading={busy} onPress={submit} />
        <View style={s.orRow}><View style={s.line} /><Text style={s.or}>or</Text><View style={s.line} /></View>
        {mode === "login" && <Text testID="forgot-password-link" style={s.toggleLink} onPress={() => router.push("/forgot" as any)}>Forgot password?</Text>}
        <AppleSignInButton />
        <Button testID="google-login-button" title="Continue with Google" variant="secondary" icon="logo-google" onPress={googleLogin} />
      </Animated.View>

      <Pressable testID="auth-toggle-mode" onPress={() => { setMode(mode === "login" ? "signup" : "login"); setErr(""); }} style={s.toggle}>
        <Text style={s.toggleText}>
          {mode === "login" ? "New here? " : "Already have an account? "}
          <Text style={s.toggleLink}>{mode === "login" ? "Sign up" : "Log in"}</Text>
        </Text>
      </Pressable>
    </KeyboardAwareScrollView>
    </>
  );
}

const useStyles = makeStyles((c) => ({
  graffiti: { fontFamily: graffiti, fontSize: 56, color: c.logo, textShadowColor: c.onSurface, textShadowOffset: { width: 4, height: 4 }, textShadowRadius: 1, transform: [{ rotate: "-4deg" }], marginVertical: spacing.sm },
  root: { flex: 1, backgroundColor: c.surface },
  content: { flexGrow: 1, paddingHorizontal: spacing.xl, justifyContent: "center" },
  brand: { marginBottom: spacing.xxl },
  logo: { width: 60, height: 60, borderRadius: radius.lg, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center", marginBottom: spacing.lg },
  title: { fontFamily: font, fontWeight: "800", fontSize: 34, color: c.onSurface, letterSpacing: -1 },
  subtitle: { fontFamily: font, fontSize: 16, color: c.muted, marginTop: spacing.sm, lineHeight: 22 },
  form: { gap: spacing.md },
  input: { height: 52, borderRadius: radius.md, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface },
  err: { color: c.error, fontFamily: font, fontSize: 13 },
  orRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, marginVertical: spacing.xs },
  line: { flex: 1, height: 1, backgroundColor: c.border },
  or: { fontFamily: font, color: c.muted, fontSize: 13 },
  toggle: { alignItems: "center", paddingVertical: spacing.xl },
  toggleText: { fontFamily: font, color: c.muted, fontSize: 14 },
  toggleLink: { color: c.onSurface, fontWeight: "700" },
  langRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 60, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary },
  langLabel: { fontFamily: font, fontSize: 13, color: c.muted },
  langValue: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onSurface },
  langChange: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface, textDecorationLine: "underline" },
}));
