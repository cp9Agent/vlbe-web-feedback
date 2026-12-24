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
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [rxOpen, setRxOpen] = useState<string | null>(null);
  // Threads: each reply sits right under its parent comment.
  const all = comments.data ?? [];
  const ids = new Set(all.map((c) => c.comment_id));
  const ranked = ["caption_this", "wrong_answers"].includes(post.data?.interactive?.kind ?? "") ? [...all].sort((a, b) => (b.game_votes ?? 0) - (a.game_votes ?? 0)) : all;
  const thread = ranked.filter((c) => !c.parent_id || !ids.has(c.parent_id)).flatMap((c) => [c, ...ranked.filter((r) => r.parent_id === c.comment_id).sort((a, b) => a.created_at.localeCompare(b.created_at))]);
  const game = ["caption_this", "wrong_answers", "guess_song"].includes(post.data?.interactive?.kind ?? "");
  const pick = async (c: Comment) => {
    try {
      await api(`/posts/${id}/game-pick`, { method: "POST", body: { comment_id: c.comment_id } });
      qc.invalidateQueries({ queryKey: ["comments", id] });
      qc.invalidateQueries({ queryKey: ["post", id] });
    } catch (e: any) { toast(e.message); }
  };
  const react = async (c: Comment, e: string) => {
    setRxOpen(null);
    const key = ["comments", id, sort];
    const mine = (c.my_reactions ?? []).includes(e);
    const patch = (x: Comment) => x.comment_id !== c.comment_id ? x : { ...x, my_reactions: mine ? (x.my_reactions ?? []).filter((m) => m !== e) : [...(x.my_reactions ?? []), e],
      reactions: { ...(x.reactions ?? {}), [e]: Math.max(0, ((x.reactions ?? {})[e] ?? 0) + (mine ? -1 : 1)) } };
    qc.setQueryData<Comment[]>(key, (o) => o?.map(patch)); // optimistic
    try {
      const r = await api<{ reactions: Record<string, number>; my_reactions: string[] }>(`/comments/${c.comment_id}/react`, { method: "POST", body: { emoji: e } });
      qc.setQueryData<Comment[]>(key, (o) => o?.map((x) => (x.comment_id === c.comment_id ? { ...x, ...r } : x)));
    } catch (err: any) {
      qc.invalidateQueries({ queryKey: ["comments", id] });
      toast(err.message);
    }
  };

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
      const body: any = { text: t, parent_id: replyTo?.comment_id ?? null };
      if (att?.kind === "photo") body.image = await uploadImage(att.asset);
      if (att?.kind === "gif") body.gif = att.url;
      if (att?.kind === "gifLocal") body.gif = await uploadImage({ ...att.asset, mimeType: "image/gif", fileName: att.asset.fileName ?? "clip.gif" });
      if (att?.kind === "voice") { body.audio = await uploadImage(att.rec); body.audio_ms = Math.round(att.rec.ms); }
      const c = await api<Comment>(`/posts/${id}/comments`, { method: "POST", body });
      setText("");
      setAtt(null);
      setReplyTo(null);
      qc.setQueryData<Comment[]>(["comments", id, sort], (o) => (sort === "new" ? [...(o ?? []), c] : [c, ...(o ?? [])]));
      if (c.audio) setTimeout(() => qc.invalidateQueries({ queryKey: ["comments", id] }), 6000); // transcript arrives shortly
      qc.invalidateQueries({ queryKey: ["feed"] });
      qc.invalidateQueries({ queryKey: ["post", id] });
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
          data={thread}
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
            <View testID={`comment-${item.comment_id}`} style={[s.comment, !!item.parent_id && ids.has(item.parent_id) && s.reply]}>
              <Pressable onPress={() => router.push(`/user/${item.author.user_id}` as any)}>
                <Avatar uri={item.author.avatar} name={item.author.name} size={32} status={item.author.status} />
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={s.text}><StyledName st={item.author.style} style={s.bold}>{item.author.username} </StyledName>{item.text}</Text>
                {!!item.best && sort === "best" && <Text testID={`comment-best-${item.comment_id}`} style={s.best}>★ TOP COMMENT</Text>}
                {!!item.image && <Image testID={`comment-image-${item.comment_id}`} source={imgSrc(item.image)} style={s.cImg} contentFit="cover" />}
                {!!item.gif && <Image testID={`comment-gif-${item.comment_id}`} source={imgSrc(item.gif)} style={s.cImg} contentFit="cover" autoplay />}
                {!!item.audio && <VoiceBubble testID={`comment-voice-${item.comment_id}`} src={item.audio} ms={item.audio_ms} />}
                {!!item.transcript && <Text testID={`comment-transcript-${item.comment_id}`} style={s.transcript}>“{item.transcript}”</Text>}
                <View style={s.actions}>
                  <Text style={s.time}>{timeAgo(item.created_at)}</Text>
                  {opts.comments && (
                    <Pressable testID={`comment-reply-${item.comment_id}`} hitSlop={10} onPress={() => setReplyTo(item)}>
                      <Text style={s.act}>Reply</Text>
                    </Pressable>
                  )}
                  {Object.entries(item.reactions ?? {}).filter(([, n]) => n > 0).map(([e, n]) => (
                    <Pressable key={e} testID={`comment-rx-${item.comment_id}-${e}`} hitSlop={6} onPress={() => react(item, e)}
                      style={[s.rx, (item.my_reactions ?? []).includes(e) && { borderColor: colors.brandPrimary, backgroundColor: colors.brandTertiary }]}>
                      <Text style={s.rxText}>{e} {n}</Text>
                    </Pressable>
                  ))}
                  {item.correct && <Text testID={`comment-correct-${item.comment_id}`} style={s.act}>✅ Correct</Text>}
                  {game && (
                    <Pressable testID={`comment-crown-${item.comment_id}`} accessibilityLabel="Vote best entry" hitSlop={12} onPress={() => pick(item)}
                      style={[s.rx, item.my_pick && { borderColor: colors.brandPrimary, backgroundColor: colors.brandTertiary }]}>
                      <Text style={s.rxText}>👑 {item.game_votes ?? 0}</Text>
                    </Pressable>
                  )}
                  <Pressable testID={`comment-react-${item.comment_id}`} accessibilityLabel="Add a reaction" hitSlop={10} onPress={() => setRxOpen(rxOpen === item.comment_id ? null : item.comment_id)}>
                    <Icon name="happy-outline" size={18} color={colors.muted} />
                  </Pressable>
                </View>
                {rxOpen === item.comment_id && (
                  <View testID={`comment-rx-picker-${item.comment_id}`} style={s.rxPick}>
                    {["❤️", "😂", "🔥", "😮", "👏", "💯"].map((e) => (
                      <Pressable key={e} testID={`comment-rx-pick-${item.comment_id}-${e}`} onPress={() => react(item, e)} style={s.rxBtn}><Text style={{ fontSize: 22 }}>{e}</Text></Pressable>
                    ))}
                  </View>
                )}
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
          {!!replyTo && (
            <View testID="replying-to" style={s.preview}>
              <Text style={s.pHint} numberOfLines={1}>↪ Replying to @{replyTo.author.username}</Text>
              <IconButton testID="cancel-reply" name="close-circle" onPress={() => setReplyTo(null)} />
            </View>
          )}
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
  time: { fontFamily: font, fontSize: 12, color: c.muted },
  reply: { paddingLeft: spacing.lg + 40 },
  actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.md, marginTop: 4, minHeight: 28 },
  act: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurfaceSecondary },
  rx: { borderWidth: 1, borderColor: c.border, borderRadius: 12, paddingHorizontal: 8, minHeight: 26, justifyContent: "center" },
  rxText: { fontFamily: font, fontSize: 12, color: c.onSurface },
  rxPick: { flexDirection: "row", gap: 4, marginTop: 6, padding: 4, borderRadius: 24, backgroundColor: c.surfaceSecondary, alignSelf: "flex-start" },
  rxBtn: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  barWrap: { borderTopWidth: 0.5, borderTopColor: c.border, backgroundColor: c.surface, paddingTop: spacing.sm },
  bar: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: spacing.md },
  tool: { padding: 6, minWidth: 36, alignItems: "center" },
  gifTag: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onSurface, borderWidth: 1.5, borderColor: c.onSurface, borderRadius: 5, paddingHorizontal: 4, paddingVertical: 1 },
  input: { flex: 1, minWidth: 0, height: 44, borderRadius: 22, backgroundColor: c.surfaceTertiary, paddingHorizontal: spacing.lg, fontFamily: font, fontSize: 15, color: c.onSurface, marginLeft: 4 },
  preview: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  pImg: { width: 56, height: 56, borderRadius: radius.sm, backgroundColor: c.surfaceTertiary },
  pHint: { flex: 1, fontFamily: font, fontSize: 13, color: c.muted },
}));
