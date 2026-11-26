import { BrandName } from "@/src/components/BrandName";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Button } from "@/src/components/ui";
import { font, graffiti, makeStyles, spacing, useTheme } from "@/src/theme";

// Formats typing into YYYY-MM-DD.
export function BirthdayField({ value, onChange, testID = "birthday-input" }: { value: string; onChange: (v: string) => void; testID?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  const fmt = (v: string) => {
    const d = v.replace(/\D/g, "").slice(0, 8);
    return [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)].filter(Boolean).join("-");
  };
  return (
    <TextInput testID={testID} style={s.input} value={value} onChangeText={(v) => onChange(fmt(v))} placeholder="Birthday (YYYY-MM-DD)"
      placeholderTextColor={colors.muted} keyboardType="number-pad" maxLength={10} />
  );
}

export const AGE_RULES = "You must be 13 or older. 18+ members only see 18+ members; members 13–17 only see other teens. Anyone caught pretending to be a child or an adult is permanently banned and reported to the authorities.";

// Shown once to existing members who haven't told us their birthday yet.
export function BirthdayGate() {
  const s = useStyles();
  const { refresh, logout } = useAuth();
  const [bd, setBd] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bd)) return setErr("Enter your birthday as YYYY-MM-DD");
    setBusy(true);
    setErr("");
    try {
      await api("/me/birthday", { method: "POST", body: { birthdate: bd } });
      await refresh();
    } catch (e: any) {
      setErr(e.message);
    }
    setBusy(false);
  };
  return (
    <View testID="birthday-gate" style={s.root}>
      <BrandName style={s.brand} />
      <Text style={s.title}>When's your birthday?</Text>
      <Text style={s.body}>{AGE_RULES} You can't change it later.</Text>
      <BirthdayField value={bd} onChange={setBd} />
      {!!err && <Text testID="birthday-error" style={s.err}>{err}</Text>}
      <Button testID="birthday-save" title="Continue" loading={busy} onPress={save} />
      <Button testID="birthday-logout" title="Log out" variant="ghost" onPress={logout} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, padding: spacing.xl, justifyContent: "center", gap: spacing.md },
  brand: { fontFamily: graffiti, fontSize: 44, color: c.logo, textAlign: "center" },
  title: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onSurface },
  body: { fontFamily: font, fontSize: 14, lineHeight: 20, color: c.onSurfaceSecondary },
  input: { height: 52, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 16, color: c.onSurface, backgroundColor: c.surface },
  err: { fontFamily: font, fontSize: 13, color: c.live },
}));
