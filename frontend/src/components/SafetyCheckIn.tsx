import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";

import { useAuth } from "@/src/auth";
import { Button, Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

const TIPS = [
  ["lock-closed-outline", "Never share passwords, codes or private photos."],
  ["cash-outline", "Anyone asking for money, gift cards or coins is a scam."],
  ["flag-outline", "Long-press a message to report it, or block from their profile."],
] as const;

// First visit to messages: a short safety tips card, shown once per account.
export function SafetyCheckIn() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const [show, setShow] = useState(false);
  const key = `vibe_safety_checkin_${user?.user_id}`;
  useEffect(() => {
    if (user?.user_id) AsyncStorage.getItem(key).then((v) => setShow(!v));
  }, [key, user?.user_id]);
  const done = () => { setShow(false); AsyncStorage.setItem(key, "1"); };
  return (
    <Modal visible={show} transparent animationType="fade" onRequestClose={done}>
      <View style={s.backdrop}>
        <View testID="safety-checkin" style={s.card}>
          <Icon name="shield-checkmark" size={36} color={colors.success} />
          <Text style={s.title}>Chat safely on VlBΞ</Text>
          {TIPS.map(([i, t]) => (
            <View key={t} style={s.row}><Icon name={i} size={18} color={colors.onSurface} /><Text style={s.text}>{t}</Text></View>
          ))}
          <Button testID="safety-checkin-ok" title="Got it" onPress={done} />
          <Pressable testID="safety-checkin-more" hitSlop={8} style={s.more} onPress={() => { done(); router.push("/safety" as any); }}>
            <Text style={s.moreText}>Open Safety center</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim, justifyContent: "center", padding: spacing.lg },
  card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md, alignItems: "stretch" },
  title: { fontFamily: font, fontWeight: "900", fontSize: 20, color: c.onSurface },
  row: { flexDirection: "row", gap: spacing.md, alignItems: "center" },
  text: { flex: 1, fontFamily: font, fontSize: 14, color: c.onSurface, lineHeight: 20 },
  more: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  moreText: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.muted, textDecorationLine: "underline" },
}));
