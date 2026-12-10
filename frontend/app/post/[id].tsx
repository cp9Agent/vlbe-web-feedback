import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Pressable, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, Comment, imgSrc, Post, uploadImage } from "@/src/api";
import { useAuth } from "@/src/auth";
import { ReportSheet, ReportTarget } from "@/src/components/ReportSheet";
import { GifPicker } from "@/src/components/GifPicker";
import { PostCard } from "@/src/components/PostCard";
import { StyledName } from "@/src/components/NameText";
import { Avatar, Header, Icon, IconButton, Loading, pickImage, timeAgo, toast } from "@/src/components/ui";
import { Recording, VoiceBubble, VoiceRecorder } from "@/src/components/VoiceNote";
import { font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Attach = { kind: "photo"; asset: any } | { kind: "gif"; url: string } | { kind: "gifLocal"; asset: any } | { kind: "voice"; rec: Recording };

export default function PostDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [att, setAtt] = useState<Attach | null>(null);
  const [gifOpen, setGifOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const { user } = useAuth();
  const [report, setReport] = useState<ReportTarget | null>(null);
  const post = useQuery({ queryKey: ["post", id], queryFn: () => api<Post>(`/posts/${id}`) });
  const [sort, setSort] = useState<"best" | "new">("best");
  const comments = useQuery({ queryKey: ["comments", id, sort], queryFn: () => api<Comment[]>(`/posts/${id}/comments?sort=${sort}`), refetchInterval: 8000 });
  const opts = post.data?.comment_opts ?? { comments: true, photo: true, gif: true, voice: true };

  const attachPhoto = async () => {
    const r = await pickImage();
    if (r.blocked) toast("Photo access is off. Enable it in Settings.");
    if (r.asset) setAtt({ kind: "photo", asset: r.asset });
  };

  const send = async () => {
    const t = text.trim();
    if (!t && !att) return;
    setSending(true);
    try {
      const body: any = { text: t };
      if (att?.kind === "photo") body.image = await uploadImage(att.asset);
      if (att?.kind === "gif") body.gif = att.url;
      if (att?.kind === "gifLocal") body.gif = await uploadImage({ ...att.asset, mimeType: "image/gif", fileName: att.asset.fileName ?? "clip.gif" });
      if (att?.kind === "voice") { body.audio = await uploadImage(att.rec); body.audio_ms = Math.round(att.rec.ms); }
      const c = await api<Comment>(`/posts/${id}/comments`, { method: "POST", body });
      setText("");
      setAtt(null);
      qc.setQueryData<Comment[]>(["comments", id, sort], (o) => (sort === "new" ? [...(o ?? []), c] : [c, ...(o ?? [])]));
      if (c.audio) setTimeout(() => qc.invalidateQueries({ queryKey: ["comments", id] }), 6000); // transcript arrives shortly
      qc.invalidateQueries({ queryKey: ["feed"] });
    } catch (e: any) {
      toast(e.message);
    }
    setSending(false);
  };

  const preview = att && (
    <View testID="comment-attachment" style={s.preview}>
      {att.kind === "voice" ? <VoiceBubble src={att.rec.uri} ms={att.rec.ms} testID="voice-preview" />
        : <Image source={att.kind === "gif" ? { uri: att.url } : { uri: att.asset.uri }} style={s.pImg} contentFit="cover" autoplay />}
      <Text style={s.pHint}>{att.kind === "voice" ? "Voice note ready" : "Add a caption below"}</Text>
      <IconButton testID="comment-remove-attachment" name="close-circle" onPress={() => setAtt(null)} />
    </View>
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={s.root}>
      <Header title="Post" left={<IconButton testID="back-button" name="chevron-back" onPress={() => router.back()} />} />
      {post.isLoading ? <Loading /> : (
        <FlatList
          testID="comments-list"
          data={comments.data ?? []}
          keyExtractor={(c) => c.comment_id}
          ListHeaderComponent={post.data ? (
            <View>
              <PostCard post={post.data} onDeleted={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
              {(comments.data ?? []).length > 1 && (
                <View style={s.sortRow}>
                  {(["best", "new"] as const).map((k) => (
                    <Pressable key={k} testID={`comments-sort-${k}`} onPress={() => setSort(k)} style={[s.sortChip, sort === k && { backgroundColor: colors.accent4 }]}>
                      <Text style={[s.sortText, sort === k && { color: colors.onAccent }]}>{k === "best" ? "★ Best first" : "Newest"}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ) : undefined}
          contentContainerStyle={{ paddingBottom: spacing.lg }}
          ListEmptyComponent={<Text style={s.none}>{opts.comments ? "No comments yet. Start the conversation." : "Comments are turned off for this post."}</Text>}
          renderItem={({ item }) => (
            <View testID={`comment-${item.comment_id}`} style={s.comment}>
              <Pressable onPress={() => router.push(`/user/${item.author.user_id}` as any)}>
                <Avatar uri={item.author.avatar} name={item.author.name} size={32} />
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={s.text}><StyledName st={item.author.style} style={s.bold}>{item.author.username} </StyledName>{item.text}</Text>
                {!!item.best && sort === "best" && <Text testID={`comment-best-${item.comment_id}`} style={s.best}>★ TOP COMMENT</Text>}
                {!!item.image && <Image testID={`comment-image-${item.comment_id}`} source={imgSrc(item.image)} style={s.cImg} contentFit="cover" />}
                {!!item.gif && <Image testID={`comment-gif-${item.comment_id}`} source={imgSrc(item.gif)} style={s.cImg} contentFit="cover" autoplay />}
                {!!item.audio && <VoiceBubble testID={`comment-voice-${item.comment_id}`} src={item.audio} ms={item.audio_ms} />}
                {!!item.transcript && <Text testID={`comment-transcript-${item.comment_id}`} style={s.transcript}>“{item.transcript}”</Text>}
                <Text style={s.time}>{timeAgo(item.created_at)}</Text>
              </View>
              {item.author.user_id !== user?.user_id && (
                <Pressable testID={`comment-report-${item.comment_id}`} hitSlop={12} onPress={() => setReport({ kind: "comment", id: item.comment_id, label: "this comment" })} style={{ padding: 4 }}>
                  <Icon name="flag-outline" size={16} color={colors.muted} />
                </Pressable>
              )}
            </View>
          )}
        />
      )}
      <ReportSheet target={report} onClose={() => setReport(null)} />
      {opts.comments && (
        <View style={[s.barWrap, { paddingBottom: insets.bottom + spacing.sm }]}>
          {preview}
          <View style={s.bar}>
            {opts.photo && (
              <Pressable testID="comment-attach-photo" onPress={attachPhoto} hitSlop={8} style={s.tool}>
                <Icon name="image-outline" size={24} color={colors.onSurface} />
              </Pressable>
            )}
            {opts.gif && (
              <Pressable testID="comment-gif-button" onPress={() => setGifOpen(true)} hitSlop={8} style={s.tool}>
                <Text style={s.gifTag}>GIF</Text>
              </Pressable>
            )}
            {opts.voice && <VoiceRecorder onDone={(rec) => setAtt({ kind: "voice", rec })} />}
            <TextInput testID="comment-input" style={s.input} placeholder={att ? "Add a caption…" : "Add a comment…"} placeholderTextColor={colors.muted}
              value={text} onChangeText={setText} onSubmitEditing={send} />
            <Pressable testID="comment-send-button" onPress={send} hitSlop={8} disabled={sending} style={{ opacity: text.trim() || att ? 1 : 0.4, padding: spacing.sm }}>
              <Icon name="send" size={22} color={colors.onSurface} />
            </Pressable>
          </View>
        </View>
      )}
      <GifPicker visible={gifOpen} onClose={() => setGifOpen(false)}
        onPick={(url) => { setAtt({ kind: "gif", url }); setGifOpen(false); }}
        onPickLocal={(asset) => { setAtt({ kind: "gifLocal", asset }); setGifOpen(false); }} />
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface },
  cImg: { width: 180, height: 180, borderRadius: 12, marginTop: 6, backgroundColor: c.surfaceTertiary },
  none: { fontFamily: font, color: c.muted, fontSize: 14, paddingHorizontal: spacing.lg },
  comment: { flexDirection: "row", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  text: { fontFamily: font, fontSize: 14, color: c.onSurface, lineHeight: 20 },
  bold: { fontWeight: "700" },
  best: { fontFamily: font, fontWeight: "900", fontSize: 10, color: c.onSurfaceSecondary, marginTop: 2 },
  transcript: { fontFamily: font, fontStyle: "italic", fontSize: 13, color: c.onSurfaceSecondary, marginTop: 4, lineHeight: 18 },
  sortRow: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  sortChip: { minHeight: 36, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: 18 },
  sortText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  time: { fontFamily: font, fontSize: 12, color: c.muted, marginTop: 2 },
  barWrap: { borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surface, paddingTop: spacing.sm },
  bar: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: spacing.md },
  tool: { padding: 6, minWidth: 36, alignItems: "center" },
  gifTag: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onSurface, borderWidth: 1.5, borderColor: c.onSurface, borderRadius: 5, paddingHorizontal: 4, paddingVertical: 1 },
  input: { flex: 1, minWidth: 0, height: 44, borderRadius: 22, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface, marginLeft: 4 },
  preview: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  pImg: { width: 56, height: 56, borderRadius: radius.sm, backgroundColor: c.surfaceTertiary },
  pHint: { flex: 1, fontFamily: font, fontSize: 13, color: c.muted },
}));
