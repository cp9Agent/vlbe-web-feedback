import { IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { PermissionResponse } from "expo-camera";
import { useState } from "react";
import { Linking, Text, View } from "react-native";

import { Button, Icon } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Explains why we need a permission before showing the system prompt.
// After one denial we explain and ask once more; after that we send the user to Settings.
export function PermissionCard({ icon, title, reason, perm, request, testID }: {
  icon: IoniconsIconName; title: string; reason: string; perm: PermissionResponse | null;
  request: () => Promise<PermissionResponse>; testID: string;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const [denials, setDenials] = useState(0);
  if (!perm || perm.granted) return null;

  const denied = perm.status === "denied";
  const blocked = denied && (!perm.canAskAgain || denials >= 2);
  const ask = async () => {
    const r = await request();
    if (!r.granted) setDenials((d) => d + 1);
  };

  return (
    <View testID={testID} style={s.card}>
      <View style={s.row}>
        <View style={s.icon}><Icon name={icon} size={22} color={colors.onBrandPrimary} /></View>
        <View style={{ flex: 1 }}>
          <Text style={s.title}>{title}</Text>
          <Text style={s.reason}>
            {blocked ? `Access is turned off. Turn it on in Settings to use this.` : denied ? `${reason} You can allow it now or keep going without it.` : reason}
          </Text>
        </View>
      </View>
      {blocked ? (
        <Button testID={`${testID}-open-settings`} title="Open Settings" variant="secondary" icon="settings-outline" onPress={() => Linking.openSettings()} />
      ) : (
        <Button testID={`${testID}-allow`} title={denied ? "Try again" : "Allow access"} onPress={ask} />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  card: { backgroundColor: c.surfaceSecondary, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  row: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  icon: { width: 40, height: 40, borderRadius: 20, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: font, fontWeight: "700", fontSize: 15, color: c.onSurface },
  reason: { fontFamily: font, fontSize: 13, color: c.muted, marginTop: 2, lineHeight: 18 },
}));
