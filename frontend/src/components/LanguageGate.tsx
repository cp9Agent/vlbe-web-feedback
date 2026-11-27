import { useState } from "react";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { LanguagePicker } from "@/src/components/LanguagePicker";
import { Button, Icon, toast } from "@/src/components/ui";
import { deviceLanguage, getLang, setLanguage, useLang } from "@/src/i18n";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

// Asked once after sign up (also for Google sign ups): the phone's language is pre-selected.
export function LanguageGate() {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { refresh } = useAuth();
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const detected = deviceLanguage();
  const save = async () => {
    setBusy(true);
    try {
      await api("/me", { method: "PATCH", body: { language: getLang() } });
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <View testID="language-gate" style={[s.root, { paddingTop: insets.top + spacing.xxl, paddingBottom: insets.bottom + spacing.xl }]}>
      <Icon name="language" size={56} color={colors.onSurface} />
      <Text style={s.title}>Choose your app language</Text>
      <Text style={s.sub}>We picked {detected} from your phone. You can change it any time in Settings.</Text>
      <View style={s.current}><Text testID="language-gate-value" style={s.value}>{lang}</Text></View>
      <Button testID="language-gate-change" title="Pick another language" variant="secondary" icon="search" onPress={() => setOpen(true)} />
      <Button testID="language-gate-continue" title="Continue" loading={busy} onPress={save} />
      <LanguagePicker visible={open} value={lang} onClose={() => setOpen(false)} onPick={(l) => { setLanguage(l); setOpen(false); }} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, paddingHorizontal: spacing.xl, justifyContent: "center", gap: spacing.lg },
  title: { fontFamily: font, fontWeight: "900", fontSize: 28, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 15, color: c.muted, lineHeight: 21 },
  current: { borderWidth: 2, borderColor: c.onSurface, borderRadius: 16, padding: spacing.lg, backgroundColor: c.surfaceSecondary },
  value: { fontFamily: font, fontWeight: "900", fontSize: 20, color: c.onSurface },
}));
