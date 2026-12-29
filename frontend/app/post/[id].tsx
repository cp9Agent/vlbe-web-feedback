import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { FlatList, Modal, Pressable, Text, TextInput, View } from "react-native";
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
import { contrastInk, font, makeStyles, radius, spacing, useTheme } from "@/src/theme";

type Attach = { kind: "photo"; asset: any } | { kind: "gif"; url: string } | { kind: "gifLocal"; asset: any } | { kind: "voice"; rec: Recording };

function MenuAction({ icon, label, onPress, testID, danger }: { icon: string; label: string; onPress: () => void; testID: string; danger?: boolean }) {
  const { colors } = useTheme();
  const tint = danger ? colors.live : colors.onSurface;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: pressed ? colors.surfaceTertiary : "transparent" }]}>
      <Icon name={icon as any} size={18} color={tint} />
      <Text style={{ fontFamily: font, fontWeight: "700", fontSize: 14, color: tint }}>{label}</Text>
    </Pressable>
  );
}

export default function PostDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const focused = useIsFocused();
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
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [savingAction, setSavingAction] = useState(false);
  const [confirmDel, setConfirmDel] = useState<Comment | null>(null);
  const isPostOwner = !!post.data && (post.data.author.user_id === user?.user_id || user?.role === "admin");
  // Threads: each reply sits right under its parent comment; a pinned comment sits at the top.
  const all = comments.data ?? [];
  const ids = new Set(all.map((c) => c.comment_id));
  const ranked = ["caption_this", "wrong_answers"].includes(post.data?.interactive?.kind ?? "") ? [...all].sort((a, b) => (b.game_votes ?? 0) - (a.game_votes ?? 0)) : all;
  const groups = ranked.filter((c) => !c.parent_id || !ids.has(c.parent_id))
    .map((c) => [c, ...ranked.filter((r) => r.parent_id === c.comment_id).sort((a, b) => a.created_at.localeCompare(b.created_at))]);
  const pinnedGroups = groups.filter((g) => g[0].pinned && !g[0].deleted && !g[0].hidden && !g[0].parent_id);
  const thread = [...pinnedGroups, ...groups.filter((g) => !pinnedGroups.includes(g))].flat();
  const game = ["caption_this", "wrong_answers", "guess_song"].includes(post.data?.interactive?.kind ?? "");

  const patchComment = (cid: string, patch: Partial<Comment>) =>
    qc.setQueryData<Comment[]>(["comments", id, sort], (o) => o?.map((c) => (c.comment_id === cid ? { ...c, ...patch } : c)));
  const bumpCount = (commentCount?: number) => {
    if (typeof commentCount === "number") qc.setQueryData<Post>(["post", id], (p) => (p ? { ...p, comment_count: commentCount } : p));
    qc.invalidateQueries({ queryKey: ["comments", id] });
    qc.invalidateQueries({ queryKey: ["feed"] });
  };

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

  const startEdit = (c: Comment) => { setMenuFor(null); setEditId(c.comment_id); setEditText(c.text); };
  const saveEdit = async (c: Comment) => {
    const t = editText.trim();
    if (!t) return toast("Comment can't be empty");
    if (t === c.text) { setEditId(null); return; }
    if (savingAction) return;
    setSavingAction(true);
    try {
      const updated = await api<Comment>(`/comments/${c.comment_id}`, { method: "PATCH", body: { text: t } });
      patchComment(c.comment_id, { ...updated, author: c.author }); // reactions and replies are untouched
      setEditId(null);
      toast("Comment updated");
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    } catch (e: any) { toast(e.message); }
    setSavingAction(false);
  };
  const removeComment = async (c: Comment) => {
    if (savingAction) return;
    setSavingAction(true);
    try {
      const r = await api<{ comment_count?: number }>(`/comments/${c.comment_id}`, { method: "DELETE" });
      const hasReplies = all.some((x) => x.parent_id === c.comment_id && !x.deleted);
      if (hasReplies) patchComment(c.comment_id, { deleted: true, text: "", image: null, gif: null, audio: null, transcript: null, pinned: false, reactions: {}, my_reactions: [] });
      else qc.setQueryData<Comment[]>(["comments", id, sort], (o) => o?.filter((x) => x.comment_id !== c.comment_id));
      bumpCount(r.comment_count);
      setConfirmDel(null);
      toast("Comment deleted");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch (e: any) {
      toast(e.message);
      qc.invalidateQueries({ queryKey: ["comments", id] });
      setConfirmDel(null);
    }
    setSavingAction(false);
  };
  const togglePin = async (c: Comment) => {
    setMenuFor(null);
    try {
      const r = await api<{ pinned: boolean }>(`/comments/${c.comment_id}/pin`, { method: "POST", body: {} });
      qc.invalidateQueries({ queryKey: ["comments", id] });
      toast(r.pinned ? "Comment pinned" : "Comment unpinned");
    } catch (e: any) { toast(e.message); }
  };
  const toggleHide = async (c: Comment) => {
    setMenuFor(null);
    try {
      const r = await api<{ hidden: boolean; comment_count?: number }>(`/comments/${c.comment_id}/hide`, { method: "POST", body: { hidden: !c.hidden } });
      bumpCount(r.comment_count);
      toast(r.hidden ? "Comment hidden from others" : "Comment is visible again");
    } catch (e: any) { toast(e.message); }
  };
  const togglePostComments = async () => {
    const next = !opts.comments;
    try {
      await api(`/posts/${id}/comments-enabled`, { method: "POST", body: { enabled: next } });
      qc.setQueryData<Post>(["post", id], (p) => (p ? { ...p, comment_opts: { ...(p.comment_opts ?? opts), comments: next } } : p));
      if (!next) { setReplyTo(null); setAtt(null); }
      toast(next ? "Comments are on" : "Comments are off for this post");
      Haptics.selectionAsync().catch(() => {});
    } catch (e: any) { toast(e.message); }
  };

  const attachPhoto = async () => {
    const r = await pickImage();
    if (r.blocked) toast("Photo access is off. Enable it in Settings.");
    if (r.asset) setAtt({ kind: "photo", asset: r.asset });
  };

  const send = async () => {
    if (sending) return;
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
      qc.setQueryData<Post>(["post", id], (p) => (p ? { ...p, comment_count: (p.comment_count ?? 0) + 1 } : p));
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

  const renderComment = ({ item }: { item: Comment }) => {
    if (item.deleted) {
      return (
        <View testID={`comment-${item.comment_id}`} style={[s.comment, !!item.parent_id && ids.has(item.parent_id) && s.reply]}>
          <View style={s.deletedIcon}><Icon name="chatbubble-ellipses-outline" size={16} color={colors.muted} /></View>
          <View style={{ flex: 1 }}>
            <Text testID={`comment-deleted-${item.comment_id}`} style={s.deletedText}>Comment deleted</Text>
          </View>
        </View>
      );
    }
    const mine = item.author.user_id === user?.user_id;
    const editing = editId === item.comment_id;
    const menuOpen = menuFor === item.comment_id;
    const canEdit = mine;
    const canDelete = mine || isPostOwner;
    return (
      <View testID={`comment-${item.comment_id}`} style={[s.comment, !!item.parent_id && ids.has(item.parent_id) && s.reply, item.hidden && { opacity: 0.62 }]}>
        <Pressable onPress={() => router.push(`/user/${item.author.user_id}` as any)}>
          <Avatar uri={item.author.avatar} name={item.author.name} size={32} status={item.author.status} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.text}><StyledName st={item.author.style} style={s.bold}>{item.author.username} </StyledName>{item.text}</Text>
          {!!item.best && sort === "best" && <Text testID={`comment-best-${item.comment_id}`} style={s.best}>★ TOP COMMENT</Text>}
          {!!item.pinned && <Text testID={`comment-pinned-${item.comment_id}`} style={s.pinBadge}>📌 PINNED</Text>}
          {!!item.hidden && <Text testID={`comment-hidden-${item.comment_id}`} style={s.hiddenBadge}>HIDDEN · ONLY YOU CAN SEE THIS</Text>}
          {!!item.image && <Image testID={`comment-image-${item.comment_id}`} source={imgSrc(item.image)} style={s.cImg} contentFit="cover" />}
          {!!item.gif && <Image testID={`comment-gif-${item.comment_id}`} source={imgSrc(item.gif)} style={s.cImg} contentFit="cover" autoplay />}
          {!!item.audio && <VoiceBubble testID={`comment-voice-${item.comment_id}`} src={item.audio} ms={item.audio_ms} />}
          {!!item.transcript && <Text testID={`comment-transcript-${item.comment_id}`} style={s.transcript}>“{item.transcript}”</Text>}
          {editing ? (
            <View testID={`comment-edit-box-${item.comment_id}`} style={[s.editBox, { borderColor: colors.brandPrimary, backgroundColor: colors.surfaceSecondary }]}>
              <TextInput testID={`comment-edit-input-${item.comment_id}`} style={[s.editInput, { color: colors.onSurface }]} value={editText} onChangeText={setEditText}
                multiline maxLength={500} autoFocus placeholder="Edit your comment…" placeholderTextColor={colors.muted} />
              <View style={s.editRow}>
                <Text style={[s.editCount, { color: colors.muted }]}>{editText.length}/500</Text>
                <Pressable testID={`comment-edit-cancel-${item.comment_id}`} accessibilityRole="button" disabled={savingAction} onPress={() => setEditId(null)}
                  style={[s.editBtnGhost, { borderColor: colors.border }]}>
                  <Text style={[s.editBtnGhostText, { color: colors.onSurface }]}>Cancel</Text>
                </Pressable>
                <Pressable testID={`comment-edit-save-${item.comment_id}`} accessibilityRole="button" disabled={savingAction || !editText.trim()} onPress={() => saveEdit(item)}
                  style={[s.editBtn, { backgroundColor: colors.brandPrimary, opacity: savingAction || !editText.trim() ? 0.45 : 1 }]}>
                  <Text style={[s.editBtnText, { color: colors.onBrandPrimary }]}>{savingAction ? "Saving…" : "Save"}</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={s.actions}>
              <Text style={s.time}>{timeAgo(item.created_at)}</Text>
              {!!item.edited && <Text testID={`comment-edited-${item.comment_id}`} style={[s.editedTag, { color: colors.muted }]}>Edited</Text>}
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
          )}
          {!editing && rxOpen === item.comment_id && (
            <View testID={`comment-rx-picker-${item.comment_id}`} style={s.rxPick}>
              {["❤️", "😂", "🔥", "😮", "👏", "💯"].map((e) => (
                <Pressable key={e} testID={`comment-rx-pick-${item.comment_id}-${e}`} onPress={() => react(item, e)} style={s.rxBtn}><Text style={{ fontSize: 22 }}>{e}</Text></Pressable>
              ))}
            </View>
          )}
          {menuOpen && (
            <View testID={`comment-menu-panel-${item.comment_id}`} style={[s.menu, { backgroundColor: colors.surfaceSecondary, borderColor: colors.brandPrimary }]}>
              {canEdit && <MenuAction testID={`comment-edit-${item.comment_id}`} icon="create-outline" label="Edit" onPress={() => startEdit(item)} />}
              {isPostOwner && !item.parent_id && !item.hidden && <MenuAction testID={`comment-pin-${item.comment_id}`} icon={item.pinned ? "pin-outline" : "pin"} label={item.pinned ? "Unpin" : "Pin to top"} onPress={() => togglePin(item)} />}
              {isPostOwner && <MenuAction testID={`comment-hide-${item.comment_id}`} icon={item.hidden ? "eye-outline" : "eye-off-outline"} label={item.hidden ? "Show comment" : "Hide comment"} onPress={() => toggleHide(item)} />}
              {canDelete && <MenuAction testID={`comment-delete-${item.comment_id}`} icon="trash-outline" label="Delete" danger onPress={() => { setMenuFor(null); setConfirmDel(item); }} />}
              {!mine && <MenuAction testID={`comment-report-${item.comment_id}`} icon="flag-outline" label="Report" onPress={() => { setMenuFor(null); setReport({ kind: "comment", id: item.comment_id, label: "this comment" }); }} />}
              <MenuAction testID={`comment-menu-close-${item.comment_id}`} icon="close-outline" label="Close" onPress={() => setMenuFor(null)} />
            </View>
          )}
        </View>
        {!editing && (
          <Pressable testID={`comment-menu-${item.comment_id}`} accessibilityRole="button" accessibilityLabel="Comment options" hitSlop={10}
            onPress={() => { setRxOpen(null); setMenuFor(menuOpen ? null : item.comment_id); }} style={s.moreBtn}>
            <Icon name="ellipsis-horizontal" size={18} color={colors.muted} />
          </Pressable>
        )}
      </View>
    );
  };

  const hasReplies = !!confirmDel && all.some((x) => x.parent_id === confirmDel.comment_id && !x.deleted);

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
              <PostCard post={post.data} active={focused} detail onDeleted={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
              {isPostOwner && (
                <View testID="post-comments-owner-bar" style={s.ownerBar}>
                  <Text style={[s.ownerHint, { color: colors.muted }]}>{opts.comments ? "Commenting is on" : "Commenting is off"}</Text>
                  <Pressable testID="post-comments-toggle" accessibilityRole="button" onPress={togglePostComments}
                    style={[s.ownerBtn, { borderColor: colors.brandPrimary, backgroundColor: colors.surfaceSecondary }]}>
                    <Text style={[s.ownerBtnText, { color: colors.onSurface }]}>{opts.comments ? "Turn off comments" : "Turn on comments"}</Text>
                  </Pressable>
                </View>
              )}
              {(comments.data ?? []).length > 1 && (
                <View style={s.sortRow}>
                  {(["best", "new"] as const).map((k) => (
                    <Pressable key={k} testID={`comments-sort-${k}`} onPress={() => setSort(k)} style={[s.sortChip, sort === k && { backgroundColor: colors.accent4 }]}>
                      <Text style={[s.sortText, sort === k && { color: contrastInk(colors.accent4) }]}>{k === "best" ? "★ Best first" : "Newest"}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          ) : undefined}
          contentContainerStyle={{ paddingBottom: spacing.lg }}
          ListEmptyComponent={<Text style={s.none}>{opts.comments ? "No comments yet. Start the conversation." : "Comments are turned off for this post."}</Text>}
          renderItem={renderComment}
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
      <Modal visible={!!confirmDel} transparent animationType="fade" onRequestClose={() => { if (!savingAction) setConfirmDel(null); }} supportedOrientations={["portrait", "landscape"]}>
        <View style={s.dim}>
          <View testID="delete-comment-confirm" accessibilityViewIsModal style={[s.confirmCard, { backgroundColor: colors.surface, borderColor: colors.brandPrimary }]}>
            <Text style={[s.confirmTitle, { color: colors.onSurface }]}>Delete this comment?</Text>
            <Text style={[s.confirmBody, { color: colors.muted }]}>
              This can&apos;t be undone.{hasReplies ? " Replies will stay, with a “Comment deleted” placeholder." : ""}
            </Text>
            <View style={s.confirmRow}>
              <Pressable testID="delete-comment-cancel" accessibilityRole="button" disabled={savingAction} onPress={() => setConfirmDel(null)}
                style={[s.confirmBtn, { borderColor: colors.border }]}>
                <Text style={[s.confirmBtnText, { color: colors.onSurface }]}>Cancel</Text>
              </Pressable>
              <Pressable testID="delete-comment-confirm-button" accessibilityRole="button" disabled={savingAction} onPress={() => confirmDel && removeComment(confirmDel)}
                style={[s.confirmBtn, { backgroundColor: colors.live, borderColor: colors.live, opacity: savingAction ? 0.6 : 1 }]}>
                <Text style={[s.confirmBtnText, { color: colors.onLive }]}>{savingAction ? "Deleting…" : "Delete"}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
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
  pinBadge: { fontFamily: font, fontWeight: "900", fontSize: 10, color: c.onSurfaceSecondary, marginTop: 2, letterSpacing: 0.4 },
  hiddenBadge: { fontFamily: font, fontWeight: "800", fontSize: 10, color: c.muted, marginTop: 2, letterSpacing: 0.3 },
  transcript: { fontFamily: font, fontStyle: "italic", fontSize: 13, color: c.onSurfaceSecondary, marginTop: 4, lineHeight: 18 },
  sortRow: { flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  sortChip: { minHeight: 36, paddingHorizontal: spacing.md, justifyContent: "center", borderWidth: 2, borderColor: c.onSurface, borderRadius: 18 },
  sortText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  time: { fontFamily: font, fontSize: 12, color: c.muted },
  editedTag: { fontFamily: font, fontSize: 11, fontStyle: "italic" },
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
  ownerBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  ownerHint: { flex: 1, fontFamily: font, fontSize: 12 },
  ownerBtn: { minHeight: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  ownerBtnText: { fontFamily: font, fontWeight: "700", fontSize: 12 },
  moreBtn: { width: 32, height: 36, alignItems: "center", justifyContent: "center", borderRadius: 16 },
  menu: { marginTop: spacing.sm, padding: 6, borderRadius: 16, borderWidth: 1, alignSelf: "stretch", gap: 2,
    shadowColor: "#000000", shadowOpacity: 0.22, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 5 },
  deletedIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(128,128,128,0.14)" },
  deletedText: { fontFamily: font, fontSize: 13, fontStyle: "italic", color: c.muted, paddingVertical: 6 },
  editBox: { marginTop: 6, borderRadius: 16, borderWidth: 1, padding: spacing.sm, gap: spacing.xs },
  editInput: { minHeight: 56, maxHeight: 140, fontFamily: font, fontSize: 14, lineHeight: 20, paddingHorizontal: spacing.sm, paddingVertical: 6 },
  editRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: spacing.sm },
  editCount: { flex: 1, fontFamily: font, fontSize: 11 },
  editBtn: { minHeight: 40, paddingHorizontal: 16, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  editBtnText: { fontFamily: font, fontWeight: "800", fontSize: 13 },
  editBtnGhost: { minHeight: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  editBtnGhostText: { fontFamily: font, fontWeight: "700", fontSize: 13 },
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center", padding: spacing.xl },
  confirmCard: { width: "100%", maxWidth: 380, borderRadius: 22, borderWidth: 1, padding: spacing.lg, gap: spacing.sm,
    shadowColor: "#000000", shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 10 },
  confirmTitle: { fontFamily: font, fontWeight: "800", fontSize: 18 },
  confirmBody: { fontFamily: font, fontSize: 13, lineHeight: 19 },
  confirmRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: spacing.sm, marginTop: spacing.sm },
  confirmBtn: { minHeight: 44, paddingHorizontal: 18, borderRadius: 22, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  confirmBtnText: { fontFamily: font, fontWeight: "800", fontSize: 14 },
}));
