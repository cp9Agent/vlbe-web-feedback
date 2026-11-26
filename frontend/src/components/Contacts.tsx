import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, Pressable, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Button, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

export type ContactState = {
  chat_in: string | null; chat_out: string | null; call_in: string | null; call_out: string | null;
  blocked: { chat: boolean; call: boolean }; blocked_me: { chat: boolean; call: boolean }; i_follow: boolean;
};

export const useContact = (uid: string, poll = false) =>
  useQuery({ queryKey: ["contact", uid], queryFn: () => api<ContactState>(`/contacts/${uid}`), refetchInterval: poll ? 4000 : false });

// Sheet to block someone from chat and/or calls (unblock lives in Settings > Blocked).
export function BlockSheet({ user, visible, onClose }: { user: User; visible: boolean; onClose: () => void }) {
  const s = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const st = useContact(user.user_id);
  const [chat, setChat] = useState<boolean | null>(null);
  const [call, setCall] = useState<boolean | null>(null);
  const already = !!(st.data?.blocked.chat || st.data?.blocked.call);
  const c = chat ?? (already ? st.data!.blocked.chat : true);
  const k = call ?? (already ? st.data!.blocked.call : true);
  const save = async () => {
    try {
      await api(`/blocks/${user.user_id}`, { method: "POST", body: { chat: c, call: k } });
      qc.invalidateQueries({ queryKey: ["contact", user.user_id] });
      qc.invalidateQueries({ queryKey: ["blocks"] });
      toast(c || k ? `${user.name} is blocked` : `${user.name} is unblocked`);
      onClose();
    } catch (e: any) {
      toast(e.message);
    }
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View testID="block-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>Block {user.name}?</Text>
        <Text style={s.sub}>They won't be told. You can unblock them anytime in Settings › Blocked.</Text>
        {([["chat", "Block messages", c, setChat], ["call", "Block audio & video calls", k, setCall]] as const).map(([id, label, v, set]) => (
          <View key={id} style={s.row}>
            <Text style={s.rowText}>{label}</Text>
            <Switch testID={`block-toggle-${id}`} value={v} onValueChange={(x) => set(x)} trackColor={{ true: colors.error, false: colors.borderStrong }} />
          </View>
        ))}
        <Button testID="block-save" title="Save" onPress={save} />
      </View>
    </Modal>
  );
}

// Admin's block button: permanently ban (or unban) the account.
export function AdminBanSheet({ user, banned, visible, onClose, onDone }: { user: User; banned: boolean; visible: boolean; onClose: () => void; onDone: () => void }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const act = async () => {
    setBusy(true);
    try {
      await api(`/admin/users/${user.user_id}/${banned ? "unban" : "ban"}`, { method: "POST", body: { reason: "Banned by admin from profile" } });
      toast(banned ? `${user.name} is unbanned` : `${user.name} is permanently banned`);
      onDone();
      onClose();
    } catch (e: any) { toast(e.message); }
    setBusy(false);
  };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View testID="admin-ban-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.title}>{banned ? `Unban ${user.name}?` : `Permanently ban ${user.name}?`}</Text>
        <Text style={s.sub}>{banned ? "They'll be able to use every VlBΞ feature again." : "They can still sign in and look around, but can't post, chat, go live, gift or comment. They can only message you to appeal."}</Text>
        {banned ? <Button testID="admin-unban-confirm" title="Unban account" loading={busy} onPress={act} /> : (
          <Pressable testID="admin-ban-confirm" disabled={busy} onPress={act} style={[s.ban, busy && { opacity: 0.6 }]}>
            <Text style={s.banText}>{busy ? "Banning…" : "Ban permanently"}</Text>
          </Pressable>
        )}
        <Button testID="admin-ban-cancel" title="Cancel" variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim },
  ban: { minHeight: 48, borderRadius: radius.md, backgroundColor: c.error, alignItems: "center", justifyContent: "center" },
  banText: { fontFamily: font, fontWeight: "800", fontSize: 16, color: c.onError },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: c.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.xl, gap: spacing.md },
  title: { fontFamily: font, fontWeight: "800", fontSize: 20, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 13, color: c.muted, lineHeight: 18 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 48 },
  rowText: { fontFamily: font, fontSize: 15, fontWeight: "600", color: c.onSurface },
}));
