import { useState } from "react";
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type ReportKind = "post" | "comment" | "stream_chat" | "message" | "user" | "stream" | "glimpse";
export type ReportTarget = { kind: ReportKind; id: string; label: string };

const REASONS = [
  ["spam", "Spam"], ["harassment", "Harassment or bullying"], ["hate", "Hate speech"], ["nudity", "Nudity or sexual content"],
  ["violence", "Violence or threats"], ["child_safety", "Child safety"], ["scam", "Scam or fraud"], ["copyright", "Copyright infringement"], ["other", "Something else"],
] as const;

// Report anything to the VlBΞ team; it lands in the admin panel's Reports tab.
export function ReportSheet({ target, onClose }: { target: ReportTarget | null; onClose: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { setReason(null); setNote(""); onClose(); };
  const send = async () => {
    if (!target || !reason) return;
    setBusy(true);
    try {
      await api("/reports", { method: "POST", body: { kind: target.kind, target_id: target.id, reason, note } });
      toast("Thanks — our team will review it");
      close();
    } catch (e: any) {
      toast(e.message);
    }
    setBusy(false);
  };
  return (
    <Modal visible={!!target} transparent animationType="slide" onRequestClose={close}>
      <Pressable style={s.backdrop} onPress={close} />
      <KeyboardAvoidingView behavior="padding">
        <View testID="report-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Text style={s.title}>Report {target?.label}</Text>
          <Text style={s.hint}>Reports are private. The person won't know it was you.</Text>
          <ScrollView style={{ maxHeight: 320 }} contentContainerStyle={{ gap: spacing.xs }}>
            {REASONS.map(([id, label]) => (
              <Pressable key={id} testID={`report-reason-${id}`} onPress={() => setReason(id)} style={[s.row, reason === id && { backgroundColor: colors.onSurface }]}>
                <Text style={[s.label, reason === id && { color: colors.surface }]}>{label}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <TextInput testID="report-note" style={s.input} placeholder="Add details (optional)" placeholderTextColor={colors.muted} value={note} onChangeText={setNote} maxLength={300} />
          <Pressable testID="report-submit" disabled={!reason || busy} onPress={send} style={[s.submit, (!reason || busy) && { opacity: 0.4 }]}>
            <Text style={s.submitText}>{busy ? "Sending…" : "Send report"}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  sheet: { backgroundColor: c.surface, padding: spacing.lg, gap: spacing.sm, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  title: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
  hint: { fontFamily: font, fontSize: 13, color: c.muted },
  row: { minHeight: 48, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface },
  label: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface },
  input: { minHeight: 48, borderRadius: radius.md, borderWidth: 2, borderColor: c.onSurface, paddingHorizontal: spacing.md, fontFamily: font, color: c.onSurface },
  submit: { minHeight: 52, borderRadius: radius.pill, backgroundColor: c.error, alignItems: "center", justifyContent: "center" },
  submitText: { fontFamily: font, fontWeight: "900", fontSize: 15, color: "#FFFFFF" },
}));
