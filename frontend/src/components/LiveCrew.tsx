import { FamilyBadge } from "@/src/components/FamilyEmblem";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView } from "expo-camera";
import { Image } from "expo-image";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, authHeader, BASE, guestFrameUrl, imgSrc, LiveState } from "@/src/api";
import { Avatar, Button, Icon, toast } from "@/src/components/ui";
import { useAuth } from "@/src/auth";
import type { ReportTarget } from "@/src/components/ReportSheet";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";
import { setTileRect, useTiles } from "@/src/liveTiles";
import { uploadForm } from "@/src/utils/upload";


type Guest = NonNullable<LiveState["guests"]>[number];
const act = async (path: string, body?: any, ok?: string) => {
  try { await api(path, { method: "POST", body: body ?? {} }); if (ok) toast(ok); return true; } catch (e: any) { toast(e.message); return false; }
};

// SmartSync box: when the live is on LiveKit, the box is transparent and the room draws this guest's real-time
// video track exactly here (see LiveRoom). The JPEG snapshot path below only runs if live video isn't available.
export function LiveTileSpot({ uid, audioOnly, radius }: { uid: string; audioOnly?: boolean; radius?: number }) {
  const ref = useRef<any>(null);
  const measure = () => ref.current?.measureInWindow?.((x: number, y: number, w: number, h: number) => { if (w > 0 && !audioOnly) setTileRect(uid, { x, y, w, h, r: radius }); });
  useEffect(() => () => setTileRect(uid, null), [uid]);
  useEffect(() => { if (audioOnly) setTileRect(uid, null); }, [audioOnly, uid]);
  return <View ref={ref} collapsable={false} onLayout={measure} style={{ flex: 1 }} />;
}

function MyGuestCam({ sid, granted, onAsk }: { sid: string; granted: boolean; onAsk: () => void }) {
  const { colors } = useTheme();
  const ref = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let busy = false;
    const t = setInterval(async () => {
      if (busy || !ref.current) return;
      busy = true;
      try {
        const pic = await ref.current.takePictureAsync({ quality: 0.3, shutterSound: false, skipProcessing: true });
        let uri = pic.uri;
        try { uri = (await manipulateAsync(pic.uri, [{ resize: { width: 240 } }], { compress: 0.5, format: SaveFormat.JPEG })).uri; } catch {}
        await uploadForm(`${BASE}/api/streams/${sid}/guest-frame`, { headers: authHeader(), files: { file: { uri, name: "g.jpg", mimeType: "image/jpeg" } } });
      } catch {}
      busy = false;
    }, 1500);
    return () => clearInterval(t);
  }, [ready, sid]);
  if (!granted) return <Pressable testID="guest-enable-camera" style={{ flex: 1, alignItems: "center", justifyContent: "center" }} onPress={onAsk}><Icon name="videocam" size={20} color={colors.onSurface} /></Pressable>;
  return <CameraView ref={ref} style={{ flex: 1 }} facing="front" onCameraReady={() => setReady(true)} animateShutter={false} />;
}

// Up to 8 guest boxes on the stream.
export function GuestBoxes({ sid, lv, myId, camGranted, askCam, width, big }: { sid: string; lv?: LiveState; myId?: string; camGranted: boolean; askCam: () => void; width: number; big?: boolean }) {
  const s = useStyles();
  const { colors } = useTheme();
  const [pick, setPick] = useState<Guest | null>(null);
  const guests = lv?.guests ?? [];
  const tiles = useTiles();
  const canMod = lv?.my_role === "host" || lv?.my_role === "security";
  if (!guests.length) return null;
  // Responsive grid: 1-4 guests in one row, 5-8 in two rows of four; Guest Mode makes the boxes bigger.
  const cols = Math.min(guests.length, 4);
  const tw = Math.floor(Math.min(big ? 150 : 104, (width - 6 * (cols - 1)) / cols));
  return (
    <>
      <View style={[s.row, { width }]} testID="guest-boxes" pointerEvents="box-none">
        {guests.map((g) => {
          const mine = g.user_id === myId;
          return (
            <Pressable key={g.user_id} testID={`guest-box-${g.user_id}`} style={[s.box, tiles.connected && !g.audio_only && { backgroundColor: "transparent" },
              { width: tw, height: Math.round(tw * 4 / 3) },
              tiles.speaking.includes(g.user_id) && s.speaking]} onPress={() => (canMod || mine) && setPick(g)}>
              {g.audio_only ? <View testID={`guest-speaker-${g.user_id}`} style={s.empty}><Avatar uri={g.avatar} name={g.name} size={40} /><Icon name="mic" size={12} color={colors.onSurface} /></View>
                : tiles.connected ? <LiveTileSpot uid={g.user_id} />
                : mine ? <MyGuestCam sid={sid} granted={camGranted} onAsk={askCam} />
                : g.frame_seq ? <Image source={{ uri: guestFrameUrl(sid, g.user_id, g.frame_seq) }} style={{ flex: 1 }} contentFit="cover" transition={0} cachePolicy="none" />
                : <View style={s.empty}><Avatar uri={g.avatar} name={g.name} size={36} /></View>}
              <View style={s.label}>
                <Icon name={g.muted ? "mic-off" : "mic"} size={11} color={g.muted ? colors.error : colors.onSurface} />
                <Text numberOfLines={1} style={s.labelText}>@{g.username}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      <GuestActions sid={sid} pick={pick} myId={myId} onClose={() => setPick(null)} />
    </>
  );
}

// Mute / kick a guest (streamer & security), or mute yourself / leave (the guest). Used by guest boxes and the split screen.
export function GuestActions({ sid, pick, myId, onClose }: { sid: string; pick: Guest | null; myId?: string; onClose: () => void }) {
  const { colors } = useTheme();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["live", sid] });
  const setPick = (_: null) => onClose();
  return (
    <>
      <Sheet visible={!!pick} onClose={onClose} title={pick ? `@${pick.username}` : ""}>
        {pick && pick.user_id === myId ? (
          <>
          <Button testID="guest-self-mute" title={pick.muted ? "Unmute myself" : "Mute myself"} icon={pick.muted ? "mic" : "mic-off"} variant="secondary"
            onPress={async () => { await act(`/streams/${sid}/guests/me/mute`, { muted: !pick.muted }, pick.muted ? "You're unmuted" : "You're muted"); setPick(null); refresh(); }} />
          {pick.muted && pick.muted_by === "host" && <Text style={{ color: colors.onSurface, fontFamily: font, fontSize: 12 }}>The streamer muted you — only they can unmute you.</Text>}
          <Button testID="guest-leave" title="Leave the guest box" variant="secondary" icon="exit-outline" onPress={async () => { await act(`/streams/${sid}/guests/leave`); setPick(null); refresh(); }} />
          </>
        ) : pick && (
          <>
            <Button testID="guest-mute" title={pick.muted ? "Unmute guest" : "Mute guest"} icon={pick.muted ? "mic" : "mic-off"} variant="secondary"
              onPress={async () => { await act(`/streams/${sid}/guests/${pick.user_id}/mute`, { muted: !pick.muted }, pick.muted ? "Guest unmuted" : "Guest muted"); setPick(null); refresh(); }} />
            <Button testID="guest-kick" title="Kick from guest box" icon="remove-circle-outline"
              onPress={async () => { await act(`/streams/${sid}/guests/${pick.user_id}/kick`, {}, "Removed from the guest box"); setPick(null); refresh(); }} />
          </>
        )}
      </Sheet>
    </>
  );
}

// Viewer "join" button / invite banner, and the host's list of requests.
export function GuestPanel({ sid, lv, isMinor }: { sid: string; lv?: LiveState; isMinor?: boolean }) {
  const s = useStyles();
  const { colors } = useTheme();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["live", sid] });
  if (!lv?.is_live) return null;
  const full = (lv.guests ?? []).length >= 8; // matches backend MAX_GUESTS
  if (lv.my_role === "host" && (lv.guest_requests ?? []).length) {
    return (
      <View testID="guest-requests" style={s.panel}>
        <Text style={s.panelTitle}>Want to join your guest boxes ({(lv.guests ?? []).length}/8)</Text>
        {(lv.guest_requests ?? []).map((r) => (
          <View key={r.user_id} style={s.reqRow}>
            <Avatar uri={r.avatar} name={r.name} size={28} />
            <Text numberOfLines={1} style={s.reqName}>@{r.username}{(r as any).mode === "audio" ? " · 🎙️ voice only" : " · 📹 video"}</Text>
            <Pressable testID={`guest-decline-${r.user_id}`} style={s.small} onPress={async () => { await act(`/streams/${sid}/guests/decline`, { user_id: r.user_id }); refresh(); }}><Text style={s.smallText}>No</Text></Pressable>
            <Pressable testID={`guest-accept-${r.user_id}`} style={[s.small, s.yes]} onPress={async () => { await act(`/streams/${sid}/guests/accept`, { user_id: r.user_id }, "Guest added"); refresh(); }}><Text style={[s.smallText, { color: colors.onGold }]}>Accept</Text></Pressable>
          </View>
        ))}
      </View>
    );
  }
  if (lv.my_role !== "viewer" && lv.my_role !== "security") return null;
  if (isMinor) return null;
  if (lv.invited) {
    return (
      <Pressable testID="guest-join-invite" style={[s.joinBtn, s.yes]} onPress={async () => { await act(`/streams/${sid}/guests/join`, {}, "You're in a guest box!"); refresh(); }}>
        <Icon name="videocam" size={16} color={colors.onGold} /><Text style={[s.joinText, { color: colors.onGold }]}>You're invited — join the guest box</Text>
      </Pressable>
    );
  }
  if (full) return null;
  if (!lv.requested) {
    return (
      <View style={{ flexDirection: "row", gap: 8, alignSelf: "flex-start" }}>
        <Pressable testID="guest-request-button" style={s.joinBtn} onPress={async () => { await act(`/streams/${sid}/guests/request`, {}, "Request sent to the streamer"); refresh(); }}>
          <Icon name="people" size={16} color={colors.onSurface} /><Text style={s.joinText}>Ask to join</Text>
        </Pressable>
        <Pressable testID="guest-request-voice-button" style={s.joinBtn} onPress={async () => { await act(`/streams/${sid}/guests/request`, { audio_only: true }, "Request to speak sent. Your camera stays off"); refresh(); }}>
          <Icon name="mic" size={16} color={colors.onSurface} /><Text style={s.joinText}>Ask to speak</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <Pressable testID={lv.requested ? "guest-cancel-request-button" : "guest-request-button"} style={[s.joinBtn, lv.requested && { opacity: 0.85 }]}
      onPress={async () => {
        if (lv.requested) await act(`/streams/${sid}/guests/cancel`, {}, "Request canceled");
        else await act(`/streams/${sid}/guests/request`, {}, "Request sent to the streamer");
        refresh();
      }}>
      <Icon name={lv.requested ? "close-circle" : "people"} size={16} color={colors.onSurface} />
      <Text style={s.joinText}>{lv.requested ? "Waiting for the streamer… tap to cancel" : "Ask to join as a guest"}</Text>
    </Pressable>
  );
}

// Tap a name in live chat: profile, security team, guest invite, kick.
export function ChatUserSheet({ sid, target, lv, hostId, onClose, onReport, myRole, targetIsSecurity, targetIsOpposing }: { sid: string; target: { user_id: string; name: string; msg_id?: string } | null; lv?: LiveState; hostId?: string; onClose: () => void; onReport?: (t: ReportTarget) => void; myRole?: "host" | "security" | "viewer" | "admin" | null; targetIsSecurity?: boolean; targetIsOpposing?: boolean }) {
  const { colors } = useTheme();
  const router = useRouter();
  const qc = useQueryClient();
  // In battle chat each host's side has its own role: the opposing host / RΞF ship viewer-only controls.
  const role = myRole !== undefined ? myRole : lv?.my_role;
  const isHost = role === "host";
  const isAdmin = role === "admin";
  const myId = useAuth().user?.user_id;
  const canMod = isHost || role === "security" || isAdmin;
  const prof = useQuery({ queryKey: ["user-live", target?.user_id, hostId], queryFn: () => api<any>(`/users/${target!.user_id}?family_of=${hostId ?? ""}`), enabled: !!target });
  const p = prof.data;
  // Match the server: nobody kicks the streamer or a platform admin; RΞF crew cannot kick
  // fellow security crew or the opposing host/team/RΞF. Admins can moderate all of those except the streamer.
  const targetIsStreamer = !!hostId && target?.user_id === hostId;
  const canKick = canMod && !p?.vybe_security && !targetIsStreamer && (isHost || isAdmin || (!targetIsSecurity && !targetIsOpposing));
  const inBox = (lv?.guests ?? []).some((g) => g.user_id === target?.user_id);
  const close = () => { onClose(); qc.invalidateQueries({ queryKey: ["live", sid] }); };
  return (
    <Sheet visible={!!target} onClose={onClose} title={target ? `@${target.name}` : ""}>
      {p && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <Avatar uri={p.avatar} name={p.name} size={48} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: font, fontWeight: "900", fontSize: 16, color: colors.onSurface }}>{p.name}</Text>
            {!!(p.family || p.family_badge) && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                {p.family_badge ? <FamilyBadge testID="chat-user-family-badge" fb={p.family_badge} size={16} /> : <Text>👪</Text>}
                {!!p.family && <Text testID="chat-user-family" style={{ fontFamily: font, fontWeight: "900", fontSize: 12, color: colors.onSurface }}>{p.family} family</Text>}
              </View>
            )}
            <Text style={{ fontFamily: font, fontSize: 12, color: colors.muted }}>{p.followers} followers{p.can_security ? " · 🛡 Security" : ""}</Text>
          </View>
        </View>
      )}
      <Button testID="chat-user-profile" title="View profile" variant="secondary" icon="person-outline" onPress={() => { onClose(); router.push(`/user/${target!.user_id}` as any); }} />
      {isHost && p && (
        <Button testID="chat-user-security" title={p.can_security ? "Remove from security" : "Make security"} variant="secondary" icon="shield-checkmark-outline"
          onPress={async () => { const r = await api<{ security: boolean }>(`/users/${target!.user_id}/security`, { method: "POST" }).catch((e) => { toast(e.message); return null; }); if (r) toast(r.security ? "Added to your security team" : "Removed from your security team"); prof.refetch(); }} />
      )}
      {isHost && !inBox && (
        <Button testID="chat-user-invite" title="Invite to a guest box" variant="secondary" icon="videocam-outline" onPress={async () => { await act(`/streams/${sid}/guests/invite`, { user_id: target!.user_id }, "Invite sent"); close(); }} />
      )}
      {canKick && (
        <Button testID="chat-user-kick" title="Kick from this live" icon="exit-outline" onPress={async () => { await act(`/streams/${sid}/kick`, { user_id: target!.user_id }, "Removed from your live"); close(); }} />
      )}
      {!!onReport && target?.msg_id && target.user_id !== myId && (
        <Button testID="chat-user-report-msg" title="Report this message" variant="secondary" icon="flag-outline" onPress={() => onReport({ kind: "stream_chat", id: target.msg_id!, label: "this message" })} />
      )}
      {!!onReport && target && target.user_id === hostId && !isHost && (
        <Button testID="chat-user-report-live" title="Report this live" variant="secondary" icon="flag-outline" onPress={() => onReport({ kind: "stream", id: sid, label: "this live" })} />
      )}
      {!!onReport && target && target.user_id !== myId && (
        <Button testID="chat-user-report-user" title={`Report @${target.name}`} variant="secondary" icon="flag-outline" onPress={() => onReport({ kind: "user", id: target.user_id, label: `@${target.name}` })} />
      )}
    </Sheet>
  );
}

function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const s = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} />
      <View testID="live-user-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={s.sheetTitle}>{title}</Text>
        {children}
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingVertical: 4 },
  backdrop: { flex: 1, backgroundColor: c.scrim },
  box: { borderRadius: 14, borderWidth: 1, borderColor: c.accent4, overflow: "hidden", backgroundColor: c.surfaceSecondary },
  speaking: { borderColor: c.accent4, borderWidth: 2, shadowColor: c.accent4, shadowOpacity: 0.6, shadowRadius: 8, shadowOffset: { width: 0, height: 0 } },
  empty: { flex: 1, alignItems: "center", justifyContent: "center" },
  label: { position: "absolute", left: 4, right: 4, bottom: 4, flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, backgroundColor: c.surface },
  labelText: { flex: 1, fontFamily: font, fontWeight: "800", fontSize: 10, color: c.onSurface },
  panel: { padding: spacing.sm, borderRadius: 16, backgroundColor: c.surface, borderWidth: 1, borderColor: c.accent4, gap: 6 },
  panelTitle: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onSurface },
  reqRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  reqName: { flex: 1, fontFamily: font, fontWeight: "700", fontSize: 13, color: c.onSurface },
  small: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: 18, borderWidth: 2, borderColor: c.borderStrong, justifyContent: "center" },
  smallText: { fontFamily: font, fontWeight: "900", fontSize: 12, color: c.onSurface },
  yes: { backgroundColor: c.accent4, borderColor: c.accent4 },
  joinBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1, borderColor: c.accent4, backgroundColor: c.surface },
  joinText: { fontFamily: font, fontWeight: "800", fontSize: 12, color: c.onSurface },
  sheet: { backgroundColor: c.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, borderTopWidth: 1, borderColor: c.border, padding: spacing.lg, gap: spacing.md },
  sheetTitle: { fontFamily: font, fontWeight: "900", fontSize: 18, color: c.onSurface },
}));
