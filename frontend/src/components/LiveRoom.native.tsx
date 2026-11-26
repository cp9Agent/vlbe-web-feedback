import { useEffect, useState } from "react";
import { View } from "react-native";

import { api } from "@/src/api";
import { setLiveAudio } from "@/src/giftSound";
import { loadVideoQuality, qualityOptions, VideoQuality } from "@/src/videoQuality";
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

export function LiveRoom({ roomType, id, video, muted, cameraOff, front = true, screenShare, hostId, style, onStatus }: LiveRoomProps) {
  const [auth, setAuth] = useState<{ server_url: string; token: string; publish: boolean } | null>(null);
  const [quality, setQuality] = useState<VideoQuality>("best");
  useEffect(() => { loadVideoQuality().then(setQuality); }, []);
  const k = loadKit();

  useEffect(() => {
    if (!k) return onStatus?.("unavailable");
    let alive = true;
    onStatus?.("connecting");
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
    api<{ server_url: string; token: string; publish: boolean }>("/livekit/token", { method: "POST", body: { room_type: roomType, id } })
      .then((a) => alive && setAuth(a))
      .catch(() => alive && onStatus?.("unavailable"));
    return () => { alive = false; setLiveAudio(false); k.AudioSession.stopAudioSession().catch(() => {}); };
  }, [roomType, id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!k || !auth) return null;
  const { LiveKitRoom } = k;
  return (
    <LiveKitRoom serverUrl={auth.server_url} token={auth.token} connect audio={auth.publish} video={auth.publish && video}
      options={qualityOptions(quality, lkClient.VideoPresets) as any} onConnected={() => onStatus?.("connected")} onError={() => onStatus?.("unavailable")}>
      <Tracks style={style} publish={auth.publish} video={video} muted={!!muted} cameraOff={!!cameraOff} front={front} screenShare={screenShare} hostId={hostId} />
    </LiveKitRoom>
  );
}

function Tracks({ style, publish, video, muted, cameraOff, front, screenShare, hostId }: { style: any; publish: boolean; video: boolean; muted: boolean; cameraOff: boolean; front: boolean; screenShare?: boolean; hostId?: string }) {
  const { useTracks, VideoTrack, isTrackReference, useLocalParticipant } = kit;
  const { localParticipant } = useLocalParticipant();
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
    localParticipant.setCameraEnabled(!cameraOff, { facingMode: front ? "user" : "environment" }).catch(() => {});
  }, [cameraOff, front, publish, video, localParticipant]);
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
