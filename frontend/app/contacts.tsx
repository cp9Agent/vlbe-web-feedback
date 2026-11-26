import * as Contacts from "expo-contacts";
import { useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Linking, Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, User } from "@/src/api";
import { Avatar, Button, Empty, Header, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Match = User & { is_following: boolean; via: string };
type Row = { key: string; name: string; phone?: string; user?: Match };

const digits = (p: string) => p.replace(/[^\d]/g, "");
const norm = (p: string) => (p.trim().startsWith("+") ? "+" + digits(p) : digits(p).length === 10 ? "+1" + digits(p) : "+" + digits(p));
const APP_LINK = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";

// Sync contacts: find friends already on VlBΞ and text an invite to the rest. Contacts are only compared, never saved.
export default function ContactsScreen() {
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<"intro" | "loading" | "blocked" | "done">("intro");
  const [rows, setRows] = useState<Row[]>([]);

  const sync = async () => {
    let perm = await Contacts.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Contacts.requestPermissionsAsync();
    if (!perm.granted) {
      setState("blocked");
      return;
    }
    setState("loading");
    try {
      const { data } = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Emails, Contacts.Fields.Name] });
      const phones = data.flatMap((c) => (c.phoneNumbers ?? []).map((p) => p.number ?? "")).filter((p) => digits(p).length >= 7);
      const emails = data.flatMap((c) => (c.emails ?? []).map((e) => (e.email ?? "").toLowerCase())).filter(Boolean);
      const found = await api<Match[]>("/contacts/match", { method: "POST", body: { phones, emails } });
      const byKey = new Map(found.map((m) => [m.via, m]));
      const seen = new Set<string>();
      const out: Row[] = [];
      for (const c of data) {
        const ph = (c.phoneNumbers ?? []).map((p) => p.number ?? "").filter((p) => digits(p).length >= 7);
        const em = (c.emails ?? []).map((e) => (e.email ?? "").toLowerCase());
        const user = [...ph.map(norm), ...em].map((k) => byKey.get(k)).find(Boolean);
        const key = user ? user.user_id : `${c.id}`;
        if (seen.has(key) || (!user && !ph.length)) continue;
        seen.add(key);
        out.push({ key, name: c.name || ph[0] || "Contact", phone: ph[0], user });
      }
      out.sort((a, b) => Number(!!b.user) - Number(!!a.user) || a.name.localeCompare(b.name));
      setRows(out);
      setState("done");
    } catch (e: any) {
      toast(e.message ?? "Couldn't read your contacts");
      setState("intro");
    }
  };

  const follow = async (r: Row) => {
    if (!r.user) return;
    try {
      await api(`/users/${r.user.user_id}/follow`, { method: "POST" });
      setRows((rs) => rs.map((x) => (x.key === r.key && x.user ? { ...x, user: { ...x.user, is_following: !x.user.is_following } } : x)));
    } catch (e: any) {
      toast(e.message);
    }
  };

  const invite = (r: Row) => {
    const body = encodeURIComponent(`Come hang out with me on VlBΞ! ${APP_LINK}`);
    Linking.openURL(`sms:${r.phone}${Platform.OS === "ios" ? "&" : "?"}body=${body}`).catch(() => toast("Couldn't open your messages app"));
  };

  const found = rows.filter((r) => r.user).length;
  return (
    <View testID="contacts-screen" style={s.root}>
      <Header title="Find friends" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      {Platform.OS === "web" ? (
        <Empty testID="contacts-web" icon="phone-portrait-outline" title="Use the VlBΞ phone app" subtitle="Contact sync works on iPhone and Android, where your contacts live." />
      ) : state === "intro" || state === "blocked" ? (
        <View style={s.intro}>
          <View style={s.iconWrap}><Icon name="people" size={40} color={colors.onSurface} /></View>
          <Text style={s.h}>Find your friends on VlBΞ</Text>
          <Text style={s.p}>We check your contacts' numbers and emails against VlBΞ accounts so you can follow them, and you can text an invite to everyone else. Your contacts are never saved or shared.</Text>
          {state === "blocked" ? (
            <>
              <Text testID="contacts-denied" style={s.p}>Contacts access is off. Turn it on in Settings to find friends.</Text>
              <Button testID="contacts-open-settings" title="Open Settings" icon="settings-outline" onPress={() => Linking.openSettings()} />
              <Button title="Try again" variant="secondary" onPress={sync} />
            </>
          ) : <Button testID="contacts-sync" title="Sync my contacts" icon="sync" onPress={sync} />}
        </View>
      ) : state === "loading" ? <Loading /> : (
        <FlatList
          testID="contacts-list"
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: insets.bottom + spacing.xl }}
          ListHeaderComponent={<Text style={s.count}>{found} {found === 1 ? "friend is" : "friends are"} on VlBΞ</Text>}
          ListEmptyComponent={<Empty icon="people-outline" title="No contacts found" />}
          renderItem={({ item }) => (
            <View testID={`contact-row-${item.key}`} style={s.row}>
              <Avatar uri={item.user?.avatar} name={item.user?.name ?? item.name} size={44} />
              <Pressable style={{ flex: 1 }} disabled={!item.user} onPress={() => item.user && router.push(`/user/${item.user.user_id}` as any)}>
                <Text numberOfLines={1} style={s.name}>{item.name}</Text>
                <Text numberOfLines={1} style={s.sub}>{item.user ? `@${item.user.username} on VlBΞ` : "Not on VlBΞ yet"}</Text>
              </Pressable>
              {item.user ? (
                <Button testID={`contact-follow-${item.key}`} title={item.user.is_following ? "Following" : "Follow"} variant={item.user.is_following ? "secondary" : "primary"}
                  style={s.btn} onPress={() => follow(item)} />
              ) : (
                <Button testID={`contact-invite-${item.key}`} title="Invite" variant="secondary" icon="chatbubble-outline" style={s.btn} onPress={() => invite(item)} />
              )}
            </View>
          )}
        />
      )}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  intro: { padding: spacing.xl, gap: spacing.md, alignItems: "stretch" },
  iconWrap: { alignSelf: "center", width: 80, height: 80, borderRadius: 40, alignItems: "center", justifyContent: "center", backgroundColor: c.surfaceTertiary },
  h: { fontFamily: font, fontWeight: "900", fontSize: 22, color: c.onSurface, textAlign: "center" },
  p: { fontFamily: font, fontSize: 14, color: c.muted, textAlign: "center" },
  count: { fontFamily: font, fontWeight: "800", fontSize: 14, color: c.onSurface, marginBottom: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderRadius: radius.md, paddingVertical: spacing.xs },
  name: { fontFamily: font, fontWeight: "800", fontSize: 15, color: c.onSurface },
  sub: { fontFamily: font, fontSize: 12, color: c.muted },
  btn: { height: 44, paddingHorizontal: spacing.md },
}));
