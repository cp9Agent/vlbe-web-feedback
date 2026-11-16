import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Button, Icon, pickImage, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type GifItem = { id: string; url: string; preview_url: string };

// Bottom sheet: search GIPHY (or a starter pack when search isn't set up) or pick a GIF saved on the phone.
export function GifPicker({ visible, onClose, onPick, onPickLocal }: {
  visible: boolean; onClose: () => void; onPick: (url: string) => void; onPickLocal: (asset: any) => void;
}) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);
  const res = useQuery({ queryKey: ["gifs", term], queryFn: () => api<{ enabled: boolean; data: GifItem[] }>(`/gifs?q=${encodeURIComponent(term)}`), enabled: visible });

  const fromPhone = async () => {
    const r = await pickImage(undefined, ["images"], false);
    if (r.blocked) return toast("Photo access is off. Enable it in Settings.");
    if (!r.asset) return;
    const isGif = (r.asset.mimeType ?? "").includes("gif") || (r.asset.fileName ?? r.asset.uri).toLowerCase().endsWith(".gif");
    if (!isGif) return toast("That isn't a GIF. Use the photo button for pictures.");
    onPickLocal(r.asset);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <KeyboardAvoidingView behavior="padding" style={s.wrap}>
        <View testID="gif-picker" style={[s.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
          <View style={s.search}>
            <Icon name="search" size={18} color={colors.muted} />
            <TextInput testID="gif-search-input" style={s.input} placeholder={res.data?.enabled === false ? "GIF search coming soon — pick below" : "Search GIFs"}
              placeholderTextColor={colors.muted} value={q} onChangeText={setQ} editable={res.data?.enabled !== false} />
          </View>
          {res.isLoading ? <ActivityIndicator color={colors.onSurface} style={{ height: 260 }} /> : (
            <FlatList
              testID="gif-grid"
              data={res.data?.data ?? []}
              numColumns={3}
              style={{ height: 300 }}
              keyExtractor={(g) => g.id}
              columnWrapperStyle={{ gap: 6 }}
              contentContainerStyle={{ gap: 6 }}
              ListEmptyComponent={<Text style={s.empty}>No GIFs found</Text>}
              renderItem={({ item }) => (
                <Pressable testID={`gif-option-${item.id}`} style={s.cell} onPress={() => onPick(item.url)}>
                  <Image source={{ uri: item.preview_url }} style={s.gif} contentFit="cover" autoplay />
                </Pressable>
              )}
            />
          )}
          <Button testID="gif-from-phone" title="Use a GIF from my phone" variant="secondary" icon="phone-portrait-outline" onPress={fromPhone} />
          <Text style={s.powered}>Powered by GIPHY</Text>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  wrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, gap: spacing.md },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 44, borderRadius: radius.pill, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg },
  input: { flex: 1, fontFamily: font, fontSize: 15, color: c.onSurface },
  cell: { flex: 1 / 3, aspectRatio: 1, borderRadius: radius.sm, overflow: "hidden", backgroundColor: c.surfaceTertiary },
  gif: { width: "100%", height: "100%" },
  empty: { fontFamily: font, color: c.muted, textAlign: "center", padding: spacing.xl },
  powered: { fontFamily: font, fontSize: 11, color: c.muted, textAlign: "center", fontWeight: "700" },
}));
