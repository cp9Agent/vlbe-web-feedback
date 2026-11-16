import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, imgSrc, Stream } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Avatar, Icon, IconButton, Loading, toast } from "@/src/components/ui";
import { font, makeStyles, radius, spacing } from "@/src/theme";
import { LiveBadge } from "../(tabs)/live";

type ChatMsg = { id: string; name: string; text: string };
const WHITE = "#FFFFFF"; // overlay text on video stays white in both themes

export default function StreamScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const qc = useQueryClient();
  const list = useRef<FlatList>(null);
  const [text, setText] = useState("");
  const joined = useRef(false);
  const stream = useQuery({
    queryKey: ["stream", id],
    queryFn: () => { const j = !joined.current; joined.current = true; return api<Stream>(`/streams/${id}${j ? "?join=true" : ""}`); },
    refetchInterval: 10000,
  });
  const chat = useQuery({ queryKey: ["stream-chat", id], queryFn: () => api<ChatMsg[]>(`/streams/${id}/chat`), refetchInterval: 2000 });

  useEffect(() => () => { api(`/streams/${id}/leave`, { method: "POST" }).catch(() => {}); }, [id]);

  const st = stream.data;
  const isHost = st?.host.user_id === user?.user_id;

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    try {
      const m = await api<ChatMsg>(`/streams/${id}/chat`, { method: "POST", body: { text: t } });
      qc.setQueryData<ChatMsg[]>(["stream-chat", id], (o) => [...(o ?? []), m]);
    } catch (e: any) {
      toast(e.message);
    }
  };

  const end = async () => {
    await api(`/streams/${id}/end`, { method: "POST" }).catch(() => {});
    qc.invalidateQueries({ queryKey: ["streams"] });
    toast("Stream ended");
    router.back();
  };

  if (stream.isLoading) return <View style={s.root}><Loading /></View>;

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      {st?.cover ? <Image source={imgSrc(st.cover)} style={s.video} contentFit="cover" /> : <View style={s.video} />}
      <LinearGradient colors={["rgba(0,0,0,0.55)", "transparent", "transparent", "rgba(0,0,0,0.85)"]} locations={[0, 0.25, 0.45, 1]} style={s.video} />

      <View style={[s.top, { paddingTop: insets.top + spacing.sm }]}>
        <Pressable testID="stream-host" style={s.host} onPress={() => st && router.push(`/user/${st.host.user_id}` as any)}>
          <Avatar uri={st?.host.avatar} name={st?.host.name} size={36} />
          <View style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={s.hostName}>{st?.host.name}</Text>
            <Text numberOfLines={1} style={s.title}>{st?.title}</Text>
          </View>
        </Pressable>
        <IconButton testID="stream-close-button" name="close" color={WHITE} onPress={() => router.back()} />
      </View>
      <View style={s.badges}>
        {st?.is_live ? <LiveBadge viewers={st.viewers} /> : <Text testID="stream-ended" style={s.ended}>Stream ended</Text>}
        <View style={s.cat}><Text style={s.catText}>{st?.category}</Text></View>
        {isHost && st?.is_live && (
          <Pressable testID="end-stream-button" style={s.endBtn} onPress={end}><Text style={s.endText}>End</Text></Pressable>
        )}
      </View>

      <View style={{ flex: 1 }} />
      <FlatList
        ref={list}
        testID="stream-chat-list"
        style={s.chat}
        data={chat.data ?? []}
        keyExtractor={(m) => m.id}
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.xs }}
        ListEmptyComponent={<Text style={s.chatText}>Welcome to the chat! Say hello 👋</Text>}
        renderItem={({ item }) => <Text style={s.chatText}><Text style={s.chatName}>{item.name}: </Text>{item.text}</Text>}
      />
      <View style={[s.bar, { paddingBottom: insets.bottom + spacing.sm }]}>
        <TextInput testID="stream-chat-input" style={s.input} placeholder="Send a message" placeholderTextColor="rgba(255,255,255,0.6)" value={text} onChangeText={setText} onSubmitEditing={send} editable={!!st?.is_live} />
        <Pressable testID="stream-chat-send" onPress={send} style={s.send}><Icon name="send" size={18} color={WHITE} /></Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: "#000000" },
  video: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg },
  host: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexShrink: 1 },
  hostName: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 15 },
  title: { color: "rgba(255,255,255,0.85)", fontFamily: font, fontSize: 12 },
  badges: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.sm },
  ended: { color: WHITE, fontFamily: font, fontWeight: "700", backgroundColor: c.scrim, paddingHorizontal: spacing.sm, borderRadius: radius.sm },
  cat: { backgroundColor: "rgba(255,255,255,0.18)", borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  catText: { color: WHITE, fontFamily: font, fontSize: 11, fontWeight: "600" },
  endBtn: { marginLeft: "auto", backgroundColor: c.live, borderRadius: radius.pill, paddingHorizontal: spacing.lg, height: 32, justifyContent: "center" },
  endText: { color: c.onLive, fontFamily: font, fontWeight: "800" },
  chat: { maxHeight: 240, flexGrow: 0 },
  chatText: { color: WHITE, fontFamily: font, fontSize: 14, lineHeight: 20, textShadowColor: "rgba(0,0,0,0.6)", textShadowRadius: 4 },
  chatName: { color: WHITE, fontWeight: "800" },
  bar: { flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  input: { flex: 1, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.16)", paddingHorizontal: spacing.lg, color: WHITE, fontFamily: font, fontSize: 15 },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: c.brand, borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", alignItems: "center", justifyContent: "center" },
}));
