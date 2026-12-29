import { useLogoQuiet } from "@/src/brandMotion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions, useMicrophonePermissions } from "expo-camera";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api } from "@/src/api";
import { Call } from "@/src/components/CallWatcher";
import { PermissionCard } from "@/src/components/PermissionCard";
import { LiquidGoldBorder } from "@/src/components/LiquidGoldBorder";
import { LiveRoom } from "@/src/components/LiveRoom";
import { clearCameraError, resetLiveCamera, toggleFacing, useLiveCamera } from "@/src/liveCamera";
import { Avatar, Icon, toast } from "@/src/components/ui";
import { font, makeStyles, spacing, useTheme } from "@/src/theme";

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const DONE: Record<string, string> = { declined: "Call declined", ended: "Call ended", missed: "No answer" };

export default function CallScreen() {
  useLogoQuiet(); // logo animations pause while a live/call is open
  const { id } = useLocalSearchParams<{ id: string }>();
  const s = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [cam, reqCam] = useCameraPermissions();
  const [mic, reqMic] = useMicrophonePermissions();
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const lens = useLiveCamera();
  const front = lens.want === "front";
  useEffect(() => { resetLiveCamera(); }, [id]);
  useEffect(() => { if (lens.error) { toast(lens.error); clearCameraError(); } }, [lens.error]);
  const [tick, setTick] = useState(0);
  const [media, setMedia] = useState<"connecting" | "connected" | "unavailable">("connecting");
  const call = useQuery({ queryKey: ["call", id], queryFn: () => api<Call>(`/calls/${id}`), refetchInterval: 1500 });
  const c = call.data;
  const video = c?.kind === "video";

  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  // leaving the screen hangs up (caller backing out of a ringing call, or either side mid-call)
  const statusRef = useRef<Call | undefined>(undefined);
  statusRef.current = c;
  useEffect(() => () => {
    const cur = statusRef.current;
    if (cur && cur.mode !== "on" && (cur.status === "accepted" || (cur.status === "ringing" && !cur.incoming))) api(`/calls/${id}/end`, { method: "POST" }).catch(() => {});
  }, [id]);
  useEffect(() => {
    if (c && DONE[c.status]) {
      const t = setTimeout(() => (router.canGoBack() ? router.back() : router.replace("/")), 1600);
      return () => clearTimeout(t);
    }
  }, [c?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (a: "accept" | "decline" | "end", mode?: "on" | "off") => {
    try {
      const r = await api<Call>(`/calls/${id}/${a}${mode ? `?mode=${mode}` : ""}`, { method: "POST" });
      qc.setQueryData(["call", id], r);
      qc.invalidateQueries({ queryKey: ["incoming-call"] });
      if (r.mode === "on" && r.stream_id) router.replace(`/stream/${r.stream_id}` as any);  // lands in a guest box
    } catch (e: any) {
      toast(e.message);
      call.refetch();
    }
  };

  const needMic = c?.status === "accepted" && mic && !mic.granted;
  const needCam = c?.status === "accepted" && video && cam && !cam.granted;
  const showSelf = video && cam?.granted && !camOff && c && !DONE[c.status] && !(c.status === "accepted" && c.media_ready && media !== "unavailable");
  const secs = c?.answered_at ? (Date.now() - new Date(c.answered_at).getTime()) / 1000 : 0;
  void tick;

  const status = !c ? "Connecting…" : DONE[c.status] ?? (c.status === "ringing" ? (c.incoming ? (c.stream_id ? "Calling you from their live" : `Incoming ${c.kind} call`) : "Ringing…") : fmt(secs));

  return (
    <View testID="call-screen" style={[s.root, { paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl }]}>
      {c?.status === "accepted" && c.media_ready && (
        <LiveRoom roomType="call" id={id} video={video} muted={muted} cameraOff={camOff} style={s.full} onStatus={setMedia} />
      )}
      {showSelf && ( // preview mirrors the front lens by itself; undo it when the Mirror setting is off
        <View testID="call-self-view" style={[c.status === "accepted" ? s.pip : s.full, { overflow: "hidden", transform: [{ scaleX: front && !lens.mirrorPreview ? -1 : 1 }] }]}>
          <CameraView style={{ flex: 1 }} facing={front ? "front" : "back"} mute />
          <LiquidGoldBorder radius={16} />
        </View>
      )}
      <View style={s.top}>
        <Avatar uri={c?.other?.avatar} name={c?.other?.name} size={110} />
        <Text testID="call-name" style={s.name}>{c?.other?.name ?? ""}</Text>
        <Text testID="call-status" style={s.status}>{status}</Text>
        {c?.stream_id && c.status === "ringing" && c.incoming && (
          <View testID="call-live-note" style={s.note}>
            <LiquidGoldBorder radius={14} />
            <Icon name="radio" size={18} color={colors.onSurface} />
            <Text style={s.noteText}>{c.live_title ? `"${c.live_title}" · ` : ""}Join on stream to appear in a guest box, or off stream for a private call (viewers only hear the streamer).</Text>
          </View>
        )}
        {c?.status === "accepted" && c.mode === "off" && <Text testID="call-offstream-note" style={s.pending}>Off-stream call · viewers can only hear the streamer</Text>}
        {c?.status === "ringing" && c.incoming && c.first_time && (
          <View testID="call-first-time-note" style={s.note}>
            <LiquidGoldBorder radius={14} />
            <Icon name="shield-checkmark-outline" size={18} color={colors.onSurface} />
            <Text style={s.noteText}>First call from {c.other?.name?.split(" ")[0]}. Answering allows them to call you from now on. You can block calls anytime.</Text>
          </View>
        )}
        {c?.status === "accepted" && (!c.media_ready || media === "unavailable") && (
          <Text testID="call-media-pending" style={s.pending}>{c.media_ready ? "Calls connect in the VlBΞ phone app. On the web, open VlBΞ on your phone to hear and see each other." : "Connecting audio and video… if this takes long, check your connection and try again."}</Text>
        )}
      </View>

      <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg }}>
        {needMic && <PermissionCard testID="call-mic-permission" icon="mic-outline" title="Use your microphone" perm={mic} reason="So the person you're calling can hear you." request={reqMic} />}
        {needCam && <PermissionCard testID="call-camera-permission" icon="videocam-outline" title="Use your camera" perm={cam} reason="So the person you're calling can see you." request={reqCam} />}
      </View>

      {c?.status === "ringing" && c.incoming && c.stream_id ? (
        <View style={s.row}>
          <CallBtn testID="call-decline" icon="close" label="Decline" bg={colors.error} fg={colors.onError} onPress={() => act("decline")} />
          <CallBtn testID="call-accept-offstream" icon="call" label="Off stream" bg={colors.success} fg={colors.onSuccess} onPress={() => act("accept", "off")} />
          <CallBtn testID="call-accept-onstream" icon="videocam" label="On stream" bg={colors.live} fg={colors.onLive} onPress={() => act("accept", "on")} />
        </View>
      ) : c?.status === "ringing" && c.incoming ? (
        <View style={s.row}>
          <CallBtn testID="call-decline" icon="close" label="Decline" bg={colors.error} fg={colors.onError} onPress={() => act("decline")} />
          <CallBtn testID="call-accept" icon={video ? "videocam" : "call"} label={c.first_time ? "Allow & answer" : "Answer"} bg={colors.success} fg={colors.onSuccess} onPress={() => act("accept")} />
        </View>
      ) : c && !DONE[c.status] ? (
        <View style={s.row}>
          <CallBtn testID="call-mute" icon={muted ? "mic-off" : "mic"} label={muted ? "Unmute" : "Mute"} bg={colors.surfaceTertiary} fg={colors.onSurface} onPress={() => setMuted((m) => !m)} />
          {video && <CallBtn testID="call-camera-toggle" icon={camOff ? "videocam-off" : "videocam"} label="Camera" bg={colors.surfaceTertiary} fg={colors.onSurface} onPress={() => setCamOff((v) => !v)} />}
          {video && <CallBtn testID="call-flip" icon="camera-reverse" label="Flip" bg={colors.surfaceTertiary} fg={colors.onSurface} onPress={toggleFacing} />}
          <CallBtn testID="call-end" icon="close-circle" label="End" bg={colors.error} fg={colors.onError} onPress={() => act("end")} />
        </View>
      ) : <View style={{ height: 90 }} />}
    </View>
  );
}

function CallBtn({ icon, label, bg, fg, onPress, testID }: { icon: any; label: string; bg: string; fg: string; onPress: () => void; testID: string }) {
  const s = useStyles();
  return (
    <Pressable testID={testID} onPress={onPress} style={s.btnWrap}>
      <View style={[s.btn, { backgroundColor: bg }]}><LiquidGoldBorder radius={34} /><Icon name={icon} size={28} color={fg} /></View>
      <Text style={s.btnLabel}>{label}</Text>
    </Pressable>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surface, justifyContent: "space-between" },
  full: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  pip: { position: "absolute", top: 70, right: spacing.lg, width: 110, height: 160, borderRadius: 16, overflow: "hidden", zIndex: 5 },
  top: { alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.xl, marginTop: spacing.xxl },
  name: { fontFamily: font, fontWeight: "800", fontSize: 26, color: c.onSurface, marginTop: spacing.md },
  status: { fontFamily: font, fontSize: 15, color: c.muted },
  note: { flexDirection: "row", gap: spacing.sm, backgroundColor: c.surfaceSecondary, borderRadius: 14, padding: spacing.md, marginTop: spacing.md, borderWidth: 1, borderColor: c.border },
  noteText: { flex: 1, fontFamily: font, fontSize: 13, color: c.onSurfaceSecondary, lineHeight: 18 },
  pending: { fontFamily: font, fontSize: 12, color: c.muted, textAlign: "center", marginTop: spacing.md },
  row: { flexDirection: "row", justifyContent: "space-evenly", paddingHorizontal: spacing.lg },
  btnWrap: { alignItems: "center", gap: 6, minWidth: 72 },
  btn: { width: 68, height: 68, borderRadius: 34, alignItems: "center", justifyContent: "center" },
  btnLabel: { fontFamily: font, fontSize: 12, fontWeight: "700", color: c.onSurface },
}));
