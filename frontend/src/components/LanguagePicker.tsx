import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LANGUAGES } from "@/src/i18n";
import { UT } from "@/src/i18n/patch";
import { Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Pick any language: the list covers the big ones, and anything typed in search can be used too (AI translates it).
export function LanguagePicker({ visible, value, onPick, onClose }: { visible: boolean; value: string; onPick: (lang: string) => void; onClose: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? LANGUAGES.filter((l) => l.name.toLowerCase().includes(t) || l.native.toLowerCase().includes(t)) : LANGUAGES;
  }, [q]);
  const custom = q.trim();
  const exact = LANGUAGES.some((l) => l.name.toLowerCase() === custom.toLowerCase());
  const pick = (l: string) => { setQ(""); onPick(l); };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[s.root, { paddingTop: insets.top }]}>
        <View style={s.head}>
          <Text style={s.title}>App language</Text>
          <Pressable testID="language-picker-close" hitSlop={10} onPress={onClose}><Icon name="close" size={26} color={colors.onSurface} /></Pressable>
        </View>
        <View style={s.search}>
          <Icon name="search" size={18} color={colors.muted} />
          <TextInput testID="language-search-input" style={s.input} value={q} onChangeText={setQ} placeholder="Search or type any language" placeholderTextColor={colors.muted} autoCorrect={false} />
        </View>
        <FlatList data={list} keyExtractor={(l) => l.code} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={custom.length > 1 && !exact ? (
            <Pressable testID="language-use-custom" style={s.row} onPress={() => pick(custom.replace(/^./, (c) => c.toUpperCase()))}>
              <Icon name="sparkles" size={20} color={colors.onSurface} />
              <Text style={[s.name, { flex: 1 }]}>Use “{custom}”</Text>
            </Pressable>
          ) : undefined}
          renderItem={({ item }) => {
            const on = item.name === value;
            return (
              <Pressable testID={`language-option-${item.code}`} style={[s.row, on && s.rowOn]} onPress={() => pick(item.name)}>
                <View style={{ flex: 1 }}>
                  <UT style={s.name}>{item.native}</UT>
                  {item.native !== item.name && <UT style={s.sub}>{item.name}</UT>}
                </View>
                {on && <Icon name="checkmark-circle" size={22} color={colors.onSurface} />}
              </Pressable>
            );
          }} />
        <Text style={[s.sub, { textAlign: "center", padding: spacing.md }]}>Menus and buttons are translated by AI. Posts and chats stay as written, with a Translate button.</Text>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  title: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onSurface },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginHorizontal: spacing.lg, marginBottom: spacing.sm, paddingHorizontal: spacing.md, height: 44, borderRadius: radius.md, backgroundColor: c.surfaceTertiary },
  input: { flex: 1, height: 44, fontFamily: font, fontSize: 15, color: c.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.md, borderRadius: radius.md },
  rowOn: { backgroundColor: c.surfaceTertiary },
  name: { fontFamily: font, fontWeight: "700", fontSize: 16, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 13, color: c.muted },
}));
