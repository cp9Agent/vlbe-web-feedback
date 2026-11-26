import { useEffect, useRef } from "react";
import { View } from "react-native";

import { api } from "@/src/api";
import type { LiveRoomProps } from "@/src/components/LiveRoom";
import { loadVideoQuality, qualityOptions } from "@/src/videoQuality";

// Web / desktop browser (Mac or PC): real-time video + voice with LiveKit, including screen sharing.
export function LiveRoom({ roomType, id, video, muted, cameraOff, front = true, screenShare, hostId, style, onStatus }: LiveRoomProps) {
  const holder = useRef<any>(null);
  const roomRef = useRef<any>(null);
  const publishRef = useRef(false);

  useEffect(() => {
    let alive = true;
    let room: any = null;
    onStatus?.("connecting");
    (async () => {
      try {
        const lk = await import("livekit-client");
        const auth = await api<{ server_url: string; token: string; publish: boolean }>("/livekit/token", { method: "POST", body: { room_type: roomType, id } });
        if (!alive) return;
        room = new lk.Room(qualityOptions(await loadVideoQuality(), lk.VideoPresets) as any);
        roomRef.current = room;
        publishRef.current = auth.publish;
        const draw = () => render(lk, room, holder.current, video, hostId, front);
        room.on(lk.RoomEvent.TrackSubscribed, draw).on(lk.RoomEvent.TrackUnsubscribed, draw).on(lk.RoomEvent.LocalTrackPublished, draw)
          .on(lk.RoomEvent.LocalTrackUnpublished, draw).on(lk.RoomEvent.Disconnected, () => alive && onStatus?.("unavailable"));
        await room.connect(auth.server_url, auth.token);
        if (!alive) return room.disconnect();
        if (auth.publish) {
          await room.localParticipant.setMicrophoneEnabled(!muted);
          if (video) await room.localParticipant.setCameraEnabled(!cameraOff, { facingMode: front ? "user" : "environment" });
        }
        onStatus?.("connected");
        draw();
      } catch {
        if (alive) onStatus?.("unavailable");
      }
    })();
    return () => { alive = false; room?.disconnect(); roomRef.current = null; };
  }, [roomType, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (publishRef.current) roomRef.current?.localParticipant.setMicrophoneEnabled(!muted).catch(() => {}); }, [muted]);
  useEffect(() => {
    if (publishRef.current && video) roomRef.current?.localParticipant.setCameraEnabled(!cameraOff, { facingMode: front ? "user" : "environment" }).catch(() => {});
  }, [cameraOff, front, video]);
  useEffect(() => {
    if (!publishRef.current || screenShare === undefined) return;
    roomRef.current?.localParticipant.setScreenShareEnabled(!!screenShare, { audio: true, resolution: { width: 1920, height: 1080, frameRate: 30 } }).catch(() => {});
  }, [screenShare]);

  return <View ref={holder} style={style} pointerEvents="none" />;
}

// Show the main picture (screen share / game feed > host camera > my camera) and play everyone's audio.
function render(lk: any, room: any, el: HTMLElement | null, video: boolean, hostId?: string, front?: boolean) {
  if (!el || !room) return;
  el.innerHTML = "";
  const remotes: any[] = Array.from(room.remoteParticipants.values());
  const pubs = remotes.flatMap((p: any) => Array.from(p.trackPublications.values()).map((pub: any) => ({ p, pub })));
  for (const { pub } of pubs) {
    if (pub.track && pub.kind === "audio") { const a = pub.track.attach(); a.style.display = "none"; el.appendChild(a); }
  }
  if (!video) return;
  const vids = pubs.filter(({ pub }) => pub.track && pub.kind === "video");
  const pick = vids.find(({ pub }) => pub.source === lk.Track.Source.ScreenShare)
    ?? vids.find(({ p }) => p.identity.endsWith("_game"))
    ?? vids.find(({ p }) => !hostId || p.identity === hostId) ?? vids[0];
  const localScreen = Array.from(room.localParticipant.trackPublications.values()).find((pub: any) => pub.source === lk.Track.Source.ScreenShare && pub.track) as any;
  const localCam = Array.from(room.localParticipant.trackPublications.values()).find((pub: any) => pub.source === lk.Track.Source.Camera && pub.track) as any;
  const track = pick?.pub.track ?? localScreen?.track ?? localCam?.track;
  if (!track) return;
  const v = track.attach() as HTMLVideoElement;
  Object.assign(v.style, { width: "100%", height: "100%", objectFit: "cover", transform: !pick && !localScreen && front ? "scaleX(-1)" : "none" });
  v.muted = true;
  el.appendChild(v);
}
