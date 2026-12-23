import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { api } from "@/src/api";
import { setLiveAudio } from "@/src/giftSound";
import { autoGuard, qualityName } from "@/src/smartStream";
import { loadVideoQuality, qualityOptions, readSenderStats, StreamStats, VideoQuality } from "@/src/videoQuality";
import type { LiveRoomProps } from "@/src/components/LiveRoom";

let kit: any = null;
let lkClient: any = null;
// Guarded load: Expo Go has no native WebRTC, so we fall back instead of crashing.
function loadKit() {
  if (kit) return kit;
  try {
    kit = require("@livekit/react-native");
    lkClient = require("livekit-client");
    kit.registerGlobals();
  } catch {
    kit = null;
  }
  return kit;
}

export function LiveRoom({ roomType, id, video, muted, cameraOff, front = true, screenShare, hostId, style, onStatus, onStats, secondary }: LiveRoomProps) {
  const [auth, setAuth] = useState<{ server_url: string; token: string; publish: boolean } | null>(null);
  const [quality, setQuality] = useState<VideoQuality | null>(null);
  useEffect(() => { loadVideoQuality().then(setQuality); }, []);
  const k = loadKit();

  useEffect(() => {
    if (!k) return onStatus?.("unavailable");
    let alive = true;
    onStatus?.("connecting");
    api<{ server_url: string; token: string; publish: boolean }>("/livekit/token", { method: "POST", body: { room_type: roomType, id } })
      .then((a) => alive && setAuth(a))
      .catch(() => alive && onStatus?.("unavailable"));
    if (secondary) return () => { alive = false; };
    setLiveAudio(true);
    (async () => {
      // Voice-chat audio mode turns on the phone's echo cancellation + noise suppression,
      // which stops feedback/echo and the crackly, distorted sound on lives and calls.
      try {
        await k.AudioSession.configureAudio({
          android: { preferredOutputList: ["speaker"], audioTypeOptions: k.AndroidAudioTypePresets.communication },
          ios: { defaultOutput: "speaker" },
        });
        await k.AudioSession.setAppleAudioConfiguration?.({
          audioCategory: "playAndRecord", audioCategoryOptions: ["allowBluetooth", "defaultToSpeaker", "mixWithOthers"], audioMode: "videoChat",
        });
      } catch {}
      k.AudioSession.startAudioSession().catch(() => {});
    })();
    return () => { alive = false; setLiveAudio(false); k.AudioSession.stopAudioSession().catch(() => {}); };
  }, [roomType, id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!k || !auth || !quality) return null;
  const { LiveKitRoom } = k;
  return (
    <LiveKitRoom serverUrl={auth.server_url} token={auth.token} connect audio={auth.publish} video={auth.publish && video && quality !== "audio"}
      options={qualityOptions(quality, lkClient.VideoPresets) as any} onConnected={() => onStatus?.("connected")} onError={() => onStatus?.("unavailable")}>
      <Tracks style={style} publish={auth.publish} video={video} muted={!!muted} cameraOff={!!cameraOff} front={front} screenShare={screenShare} hostId={hostId} mode={quality} onStats={onStats} />
    </LiveKitRoom>
  );
}

function Tracks({ style, publish, video, muted, cameraOff, front, screenShare, hostId, mode, onStats }: { style: any; publish: boolean; video: boolean; muted: boolean; cameraOff: boolean; front: boolean; screenShare?: boolean; hostId?: string; mode: VideoQuality; onStats?: (s: StreamStats) => void }) {
  const { useTracks, VideoTrack, isTrackReference, useLocalParticipant, useRoomContext } = kit;
  const { localParticipant } = useLocalParticipant();
  const room = useRoomContext();
  const [audioOnly, setAudioOnly] = useState(mode === "audio");
  const statRef = useRef<StreamStats>({ quality: "unknown", audioOnly: mode === "audio" });
  useEffect(() => { // SmartStream: connection quality, reconnects and live sender stats for the streamer dashboard
    if (!publish || !room) return;
    const guard = autoGuard(mode, setAudioOnly);
    const push = (p: Partial<StreamStats>) => { statRef.current = { ...statRef.current, ...p }; onStats?.(statRef.current); };
    const E = lkClient.RoomEvent;
    const onQ = (q: any, p: any) => { if (p?.isLocal) push({ quality: qualityName(q), audioOnly: guard(qualityName(q)) }); };
    const onRec = () => push({ reconnecting: true });
    const onBack = () => push({ reconnecting: false });
    room.on(E.ConnectionQualityChanged, onQ).on(E.Reconnecting, onRec).on(E.SignalReconnecting, onRec).on(E.Reconnected, onBack);
    let mark: { bytes: number; at: number } | null = null;
    const t = setInterval(async () => {
      try {
        const r = await readSenderStats(room.localParticipant, lkClient, mark);
        mark = r.mark;
        const q = qualityName(room.localParticipant?.connectionQuality);
        push({ ...r.out, quality: q, audioOnly: guard(q) });
      } catch {}
    }, 2000);
    return () => { clearInterval(t); room.off(E.ConnectionQualityChanged, onQ).off(E.Reconnecting, onRec).off(E.SignalReconnecting, onRec).off(E.Reconnected, onBack); };
  }, [publish, room, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const tracks = useTracks([lkClient.Track.Source.Camera, lkClient.Track.Source.ScreenShare]);
  useEffect(() => { // Android: share the whole screen (games, apps). iOS needs a broadcast extension in the build.
    if (!publish || !localParticipant || screenShare === undefined) return;
    localParticipant.setScreenShareEnabled(!!screenShare).catch(() => {});
  }, [screenShare, publish, localParticipant]);
  useEffect(() => {
    if (!publish || !localParticipant) return;
    localParticipant.setMicrophoneEnabled(!muted).catch(() => {});
  }, [muted, publish, localParticipant]);
  useEffect(() => {
    if (!publish || !video || !localParticipant) return;
    localParticipant.setCameraEnabled(!cameraOff && !audioOnly, { facingMode: front ? "user" : "environment" }).catch(() => {});
  }, [cameraOff, audioOnly, front, publish, video, localParticipant]);
  if (!video) return null;
  const all = tracks.filter((t: any) => isTrackReference(t) && !t.participant.isLocal);
  // main picture: screen share / game feed first, then the streamer's camera
  const remote = [...all.filter((t: any) => t.source === lkClient.Track.Source.ScreenShare || t.participant.identity.endsWith("_game")),
    ...all.filter((t: any) => t.source === lkClient.Track.Source.Camera && (!hostId || t.participant.identity === hostId)), ...all];
  const local = tracks.find((t: any) => isTrackReference(t) && t.participant.isLocal);
  return (
    <View style={style} pointerEvents="none">
      {remote[0] && <VideoTrack trackRef={remote[0]} style={{ flex: 1 }} objectFit="cover" />}
      {local && remote.length > 0 && (
        <View style={{ position: "absolute", top: 70, right: 16, width: 110, height: 160, borderRadius: 16, overflow: "hidden" }}>
          <VideoTrack trackRef={local} style={{ flex: 1 }} objectFit="cover" mirror={front} />
        </View>
      )}
      {local && remote.length === 0 && <VideoTrack trackRef={local} style={{ flex: 1 }} objectFit="cover" mirror={front} />}
    </View>
  );
}
