import { BrandName } from "@/src/components/BrandName";
import { Ionicons, IoniconsIconName } from "@react-native-vector-icons/ionicons";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleProp, Text, TextStyle, View, ViewStyle } from "react-native";
import Animated, { FadeInDown, FadeOutUp } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { imgSrc } from "@/src/api";
import { presenceOf } from "@/src/presence";
import { font, graffiti, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export function Icon({ name, size = 24, color }: { name: IoniconsIconName; size?: number; color?: string }) {
  const { colors } = useTheme();
  return <Ionicons name={name} size={size} color={color ?? colors.onSurface} />;
}

export function Avatar({ uri, name, size = 40, online, status, ring, testID }: { uri?: string | null; name?: string; size?: number; online?: boolean; status?: string | null; ring?: boolean; testID?: string }) {
  const s = useStyles();
  const src = imgSrc(uri);
  const pc = status ? presenceOf(status).color : null;
  return (
    <View testID={testID} style={[ring && s.ring, ring && { borderRadius: (size + 8) / 2, padding: 2 }]}>
      {src ? (
        <Image source={src} style={{ width: size, height: size, borderRadius: size / 2 }} contentFit="cover" transition={150} />
      ) : (
        <View style={[s.initials, { width: size, height: size, borderRadius: size / 2 }]}>
          <Text style={[s.initialsText, { fontSize: size * 0.4 }]}>{(name || "?").slice(0, 1).toUpperCase()}</Text>
        </View>
      )}
      {(online !== undefined || !!pc) && <View testID={testID ? `${testID}-status` : undefined} accessibilityLabel={pc ? presenceOf(status).label : online ? "Online" : "Offline"}
        style={[s.dot, { width: size * 0.3, height: size * 0.3, borderRadius: size }, pc ? { backgroundColor: pc, boxShadow: status !== "offline" ? `0px 0px 6px ${pc}` : undefined } as any : online ? s.dotOn : s.dotOff]} />}
    </View>
  );
}

export function Button({ title, onPress, variant = "primary", loading, disabled, icon, testID, style }: {
  title: string; onPress: () => void; variant?: "primary" | "secondary" | "ghost"; loading?: boolean; disabled?: boolean;
  icon?: IoniconsIconName; testID?: string; style?: StyleProp<ViewStyle>;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const fg = variant === "primary" ? colors.onAccent : colors.onSurface;
  return (
    <Pressable testID={testID} onPress={onPress} disabled={disabled || loading}
      style={({ pressed }) => [s.btn, variant === "primary" ? s.btnPrimary : variant === "secondary" ? s.btnSecondary : null,
        { opacity: disabled ? 0.5 : pressed ? 0.85 : 1, transform: [{ scale: pressed && variant !== "ghost" ? 0.97 : 1 }] }, style]}>
      {loading ? <ActivityIndicator color={fg} /> : (
        <>
          {icon && <Ionicons name={icon} size={18} color={fg} />}
          <Text style={[s.btnText, { color: fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function IconButton({ name, onPress, testID, color, size = 24 }: { name: IoniconsIconName; onPress: () => void; testID?: string; color?: string; size?: number }) {
  return (
    <Pressable testID={testID} onPress={onPress} hitSlop={8} style={({ pressed }) => ({ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
      <Icon name={name} color={color} size={size} />
    </Pressable>
  );
}

export function Header({ title, left, right, large, titleStyle }: { title: string; left?: React.ReactNode; right?: React.ReactNode; large?: boolean; titleStyle?: TextStyle }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.header, { paddingTop: insets.top + spacing.xs }]}>
      {left}
      {large && title === "VlBΞ"
        ? <View style={{ flex: 1, marginLeft: left ? spacing.xs : spacing.lg }}><BrandName testID="header-brand" style={s.headerLarge} /></View>
        : <Text testID="header-title" numberOfLines={1} style={[large ? s.headerLarge : s.headerTitle, { flex: 1, marginLeft: left ? spacing.xs : spacing.lg }, titleStyle]}>{title}</Text>}
      <View style={s.row}>{right}</View>
    </View>
  );
}

export function Empty({ icon, title, subtitle, action, testID }: { icon: IoniconsIconName; title: string; subtitle?: string; action?: React.ReactNode; testID?: string }) {
  const s = useStyles();
  const { colors } = useTheme();
  return (
    <View testID={testID} style={s.empty}>
      <View style={s.emptyIcon}><Ionicons name={icon} size={32} color={colors.onBrandSecondary} /></View>
      <Text style={s.emptyTitle}>{title}</Text>
      {subtitle && <Text style={s.emptySub}>{subtitle}</Text>}
      {action}
    </View>
  );
}

export function Loading() {
  const { colors } = useTheme();
  return <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xxl }}><ActivityIndicator color={colors.onSurface} /></View>;
}

export function timeAgo(iso: string) {
  const d = new Date(/Z|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");
  const sec = Math.max(1, (Date.now() - d.getTime()) / 1000);
  if (sec < 60) return "now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86400)}d`;
}

// ---- Toast ----
let pushToast: (m: string) => void = () => {};
export const toast = (m: string) => pushToast(m);
export function ToastHost() {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: any;
    pushToast = (m) => { setMsg(m); clearTimeout(t); t = setTimeout(() => setMsg(null), 2600); };
  }, []);
  if (!msg) return null;
  return (
    <Animated.View entering={FadeInDown} exiting={FadeOutUp} pointerEvents="none" style={[s.toast, { top: insets.top + spacing.sm }]}>
      <Text testID="toast-message" style={s.toastText}>{msg}</Text>
    </Animated.View>
  );
}

// ---- Image picking with permission handling ----
export type PickResult = { asset?: ImagePicker.ImagePickerAsset; blocked?: boolean };
export async function pickImage(aspect?: [number, number], kinds: ImagePicker.MediaType[] = ["images"], edit = true): Promise<PickResult> {
  let perm = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (!perm.granted && perm.canAskAgain) perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { blocked: !perm.canAskAgain };
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: kinds, allowsEditing: edit && !kinds.includes("videos"), aspect, quality: 0.7, videoMaxDuration: 180 });
  return r.canceled ? {} : { asset: r.assets[0] };
}

const useStyles = makeStyles((c) => ({
  ring: { borderWidth: 2, borderColor: c.onSurface },
  initials: { backgroundColor: c.brandSecondary, alignItems: "center", justifyContent: "center" },
  initialsText: { color: c.onBrandSecondary, fontFamily: font, fontWeight: "700" },
  dot: { position: "absolute", right: 0, bottom: 0, borderWidth: 2, borderColor: c.surface },
  dotOn: { backgroundColor: c.success },
  dotOff: { backgroundColor: c.borderStrong },
  btn: { height: 50, borderRadius: radius.pill, paddingHorizontal: spacing.xl, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm },
  btnPrimary: { backgroundColor: c.accent1, borderWidth: 2, borderColor: c.onSurface },
  btnSecondary: { backgroundColor: c.surface, borderWidth: 2, borderColor: c.onSurface },
  btnText: { fontFamily: font, fontWeight: "700", fontSize: 15 },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.sm, paddingBottom: spacing.sm, backgroundColor: c.surface, borderBottomWidth: 3, borderBottomColor: c.onSurface },
  headerTitle: { fontFamily: font, fontWeight: "700", fontSize: 17, color: c.onSurface },
  headerLarge: { fontFamily: graffiti, fontSize: 34, color: c.logo, letterSpacing: 1, textShadowColor: c.onSurface, textShadowOffset: { width: 3, height: 3 }, textShadowRadius: 1, transform: [{ rotate: "-3deg" }] },
  row: { flexDirection: "row", alignItems: "center" },
  empty: { alignItems: "center", padding: spacing.xxl, gap: spacing.sm },
  emptyIcon: { width: 72, height: 72, borderRadius: 36, backgroundColor: c.brandSecondary, alignItems: "center", justifyContent: "center", marginBottom: spacing.sm },
  emptyTitle: { fontFamily: font, fontWeight: "700", fontSize: 17, color: c.onSurface, textAlign: "center" },
  emptySub: { fontFamily: font, fontSize: 14, color: c.muted, textAlign: "center", marginBottom: spacing.sm },
  toast: { position: "absolute", left: spacing.lg, right: spacing.lg, backgroundColor: c.surfaceInverse + "EE", borderRadius: radius.lg, borderWidth: 1, borderColor: "rgba(212,175,55,0.45)", padding: spacing.lg, zIndex: 999 },
  toastText: { color: c.onSurfaceInverse, fontFamily: font, fontWeight: "600", fontSize: 14 },
}));
