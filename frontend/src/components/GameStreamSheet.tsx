import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Icon, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

// Streamer: share the screen, or get a stream link for PC / capture card / console Remote Play.
export function GameStreamSheet({ sid, visible, onClose, sharing, onToggleShare, mediaReady }: {
  sid: string; visible: boolean; onClose: () => void; sharing: boolean; onToggleShare: () => void; mediaReady: boolean;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [link, setLink] = useState<{ url: string; stream_key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const getLink = async () => {
    setBusy(true);
    try { setLink(await api(`/streams/${sid}/ingress`, { method: "POST" })); } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  const copy = async (t: string, what: string) => { await Clipboard.setStringAsync(t); toast(`${what} copied`); };
  const canShare = mediaReady && Platform.OS !== "ios";
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: colors.scrim }} onPress={onClose} />
      <View testID="game-stream-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <ScrollView contentContainerStyle={{ gap: spacing.md }}>
          <Text style={s.title}>Stream your game or screen</Text>
          {canShare && <Pressable testID="screen-share-toggle" onPress={onToggleShare} style={[s.btn, sharing && { backgroundColor: colors.error }, !canShare && { opacity: 0.5 }]}>
            <Icon name={sharing ? "stop-circle" : "phone-portrait-outline"} size={18} color={sharing ? colors.onError : colors.onBrandPrimary} />
            <Text style={[s.btnText, sharing && { color: colors.onError }]}>{sharing ? "Stop sharing my screen" : "Share my screen"}</Text>
          </Pressable>}

          <Text style={s.h}>OBS, any camera, capture card or Remote Play</Text>
          <Text style={s.note}>Connect OBS Studio (free), Streamlabs or your capture software: Settings › Stream › Service "Custom", then paste the link and key below. Any camera works this way — webcams, DSLR/mirrorless or action cameras through a capture card. On VlBΞ in a browser (Mac/PC) you can also pick any connected camera in your browser's camera setting. Plug your PS5/PS4/Xbox into a capture card, or open PS Remote Play / the Xbox app on your PC and capture that window. Paste the link and key below into the software and press Start streaming.</Text>
          {link ? (
            <View style={{ gap: spacing.sm }}>
              <Pressable testID="ingress-url" style={s.field} onPress={() => copy(link.url, "Stream URL")}><Text style={s.label}>Stream URL (tap to copy)</Text><Text selectable style={s.value}>{link.url}</Text></Pressable>
              <Pressable testID="ingress-key" style={s.field} onPress={() => copy(link.stream_key, "Stream key")}><Text style={s.label}>Stream key (tap to copy, keep it secret)</Text><Text selectable style={s.value}>{link.stream_key}</Text></Pressable>
            </View>
          ) : (
            <Pressable testID="get-ingress-button" disabled={busy} onPress={getLink} style={[s.btn, { backgroundColor: colors.brandPrimary }]}>
              {busy ? <ActivityIndicator color={colors.onBrandPrimary} /> : <Icon name="link" size={18} color={colors.onBrandPrimary} />}
              <Text style={s.btnText}>Get my stream link</Text>
            </Pressable>
          )}
          {canShare && <><Text style={s.h}>Meta smart glasses</Text>
          <Text style={s.note}>Meta Ray-Ban glasses can only livestream straight to Instagram and Facebook today. To show their view on VlBΞ, open the Meta AI app's camera view on an Android phone and tap Share my screen above.</Text></>}
          <Text style={s.h}>Discord</Text>
          <Text style={s.note}>Connect a Discord channel in Settings › Connect Discord, and VlBΞ posts there every time you go live.</Text>
          <Text style={s.h}>Console tips</Text>
          <Text style={s.note}>PlayStation and Xbox can only broadcast straight to Twitch or YouTube, so use a capture card or Remote Play to bring your game to VlBΞ.{"\n"}• PS5: Settings › System › Remote Play › Enable. PS4: Settings › Remote Play Connection Settings.{"\n"}• Xbox: Settings › Devices & connections › Remote features › Enable, then open the Xbox app on your PC.</Text>
          <Text style={s.note}>Video goes out at the best quality your device and connection allow (up to 4K from a PC or capture card), with about half a second of delay.</Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, maxHeight: "85%", borderTopWidth: 1, borderColor: c.border },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  h: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface, marginTop: spacing.sm },
  note: { fontFamily: font, fontSize: 13, lineHeight: 19, color: c.muted },
  btn: { flexDirection: "row", gap: spacing.sm, minHeight: 48, borderRadius: radius.pill, backgroundColor: c.brandPrimary, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onBrandPrimary },
  field: { borderRadius: radius.md, backgroundColor: c.surfaceTertiary, padding: spacing.md, gap: 2 },
  label: { fontFamily: font, fontSize: 11, fontWeight: "700", color: c.muted },
  value: { fontFamily: font, fontSize: 13, color: c.onSurface },
}));
