import { useState } from "react";
import { Pressable, Text, View } from "react-native";

import { api } from "@/src/api";
import { applyPalette } from "@/src/components/Appearance";
import { SchemePreviewModal } from "@/src/components/SchemePreview";
import { toast } from "@/src/components/ui";
import { accentsFrom, font, makeStyles, radius, spacing } from "@/src/theme";

// On a streamer's profile: their shared colour scheme — preview, then apply in one tap.
export function SharedSchemeButton({ uid, name, scheme }: { uid: string; name: string; scheme: { label: string; colors: string[] } }) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const apply = async () => {
    setOpen(false);
    await applyPalette("custom", scheme.colors, scheme.label);
    api(`/users/${uid}/scheme/applied`, { method: "POST" }).catch(() => {});
    toast(`Applied ${name}'s colour scheme`);
  };
  return (
    <>
      <Pressable testID="shared-scheme-button" onPress={() => setOpen(true)} style={s.btn}>
        <View style={{ flexDirection: "row", gap: 3 }}>
          {scheme.colors.map((c, i) => <View key={i} style={[s.dot, { backgroundColor: c }]} />)}
        </View>
        <Text numberOfLines={1} style={s.text}>🎨 Use {name}'s scheme</Text>
      </Pressable>
      <SchemePreviewModal accents={open ? accentsFrom(scheme.colors) : null} title={scheme.label} subtitle={`${name}'s colour scheme · replaces your custom scheme`}
        onClose={() => setOpen(false)} onApply={apply} />
    </>
  );
}

const useStyles = makeStyles((c) => ({
  btn: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 2, borderColor: c.onSurface, backgroundColor: c.surfaceSecondary, alignSelf: "flex-start" },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1, borderColor: c.onSurface },
  text: { fontFamily: font, fontWeight: "800", fontSize: 13, color: c.onSurface, flexShrink: 1 },
}));
