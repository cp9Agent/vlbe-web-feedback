import { useEffect, useRef } from "react";
import { View } from "react-native";

import { api } from "@/src/api";
import type { LiveRoomProps } from "@/src/components/LiveRoom";
import { autoGuard, qualityName } from "@/src/smartStream";
import { getMixer, useMixer } from "@/src/liveMixer";
import { loadVideoQuality, qualityOptions, readSenderStats, readViewerStats, StreamStats } from "@/src/videoQuality";

// Web / desktop browser (Mac or PC): real-time video + voice with LiveKit, including screen sharing.
export function LiveRoom({ roomType, id, video, muted, cameraOff, front = true, screenShare, hostId, style, onStatus, onStats }: LiveRoomProps) {
  const holder = useRef<any>(null);
  const roomRef = useRef<any>(null);
  const publishRef = useRef(false);
  const audioOnlyRef = useRef(false);

  useEffect(() => {
    let alive = true;
    let room: any = null;
    let timer: any = null;
    onStatus?.("connecting");
    (async () => {
      try {
        const lk = await import("livekit-client");
        const auth = await api<{ server_url: string; token: string; publish: boolean }>("/livekit/token", { method: "POST", body: { room_type: roomType, id } });
        if (!alive) return;
        const mode = await loadVideoQuality();
        room = new lk.Room(qualityOptions(mode, lk.VideoPresets) as any);
        audioOnlyRef.current = mode === "audio";
        roomRef.current = room;
        publishRef.current = auth.publish;
        const draw = () => render(lk, room, holder.current, video, hostId, front);
        room.on(lk.RoomEvent.TrackSubscribed, draw).on(lk.RoomEvent.TrackUnsubscribed, draw).on(lk.RoomEvent.LocalTrackPublished, draw)
          .on(lk.RoomEvent.LocalTrackUnpublished, draw).on(lk.RoomEvent.Disconnected, () => alive && onStatus?.("unavailable"));
        await room.connect(auth.server_url, auth.token);
        if (!alive) return room.disconnect();
        if (auth.publish) {
          await room.localParticipant.setMicrophoneEnabled(!muted);
          if (video) await room.localParticipant.setCameraEnabled(!cameraOff && !audioOnlyRef.current, { facingMode: front ? "user" : "environment" });
          // SmartStream: connection quality, reconnects and sender stats for the streamer dashboard
          let st: StreamStats = { quality: "unknown", audioOnly: audioOnlyRef.current };
          const push = (p: Partial<StreamStats>) => { st = { ...st, ...p }; onStats?.(st); };
          const guard = autoGuard(mode, (ao) => {
            audioOnlyRef.current = ao;
            if (video) room.localParticipant.setCameraEnabled(!cameraOff && !ao, { facingMode: front ? "user" : "environment" }).catch(() => {});
          });
          room.on(lk.RoomEvent.ConnectionQualityChanged, (q: any, p: any) => { if (p?.isLocal) push({ quality: qualityName(q), audioOnly: guard(qualityName(q)) }); })
            .on(lk.RoomEvent.Reconnecting, () => push({ reconnecting: true })).on(lk.RoomEvent.Reconnected, () => push({ reconnecting: false }));
          let mark: { bytes: number; at: number } | null = null;
          timer = setInterval(async () => {
            try {
              const r = await readSenderStats(room.localParticipant, lk, mark);
              mark = r.mark;
              const q = qualityName(room.localParticipant?.connectionQuality);
              push({ ...r.out, quality: q, audioOnly: guard(q) });
            } catch {}
          }, 2000);
        } else {
          // Viewer: what is actually arriving (delay estimate, playout buffer, A/V offset, jitter, loss)
          let st: StreamStats = { quality: "unknown" };
          let reconnects = 0;
          room.on(lk.RoomEvent.Reconnecting, () => { st = { ...st, reconnecting: true }; onStats?.(st); })
            .on(lk.RoomEvent.Reconnected, () => { reconnects += 1; st = { ...st, reconnecting: false, reconnects }; onStats?.(st); })
            .on(lk.RoomEvent.TrackSubscribed, () => room.remoteParticipants.forEach((p: any) => { try { p.setVolume?.(p.identity === hostId ? getMixer().streamer : getMixer().guests); } catch {} }));
          let mark: any = null;
          timer = setInterval(async () => {
            try {
              const parts: any[] = Array.from(room.remoteParticipants.values());
              const host = parts.find((p) => !hostId || p.identity === hostId) ?? parts[0];
              const pubs: any[] = host ? Array.from(host.trackPublications.values()) : [];
              const r = await readViewerStats(pubs.find((x) => x.kind === "video" && x.track)?.track, pubs.find((x) => x.kind === "audio" && x.track)?.track, mark);
              mark = r.mark;
              st = { ...st, ...r.out, quality: qualityName(room.localParticipant?.connectionQuality) };
              onStats?.(st);
            } catch {}
          }, 2000);
        }
        onStatus?.("connected");
        draw();
      } catch {
        if (alive) onStatus?.("unavailable");
      }
    })();
    return () => { alive = false; clearInterval(timer); room?.disconnect(); roomRef.current = null; };
  }, [roomType, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (publishRef.current) roomRef.current?.localParticipant.setMicrophoneEnabled(!muted).catch(() => {}); }, [muted]);
  useEffect(() => {
    if (publishRef.current && video) roomRef.current?.localParticipant.setCameraEnabled(!cameraOff && !audioOnlyRef.current, { facingMode: front ? "user" : "environment" }).catch(() => {});
  }, [cameraOff, video]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstFace = useRef(true);
  useEffect(() => { // Flip: restart the camera track with the other lens (phones/tablets in a browser)
    if (firstFace.current) { firstFace.current = false; return; }
    const room = roomRef.current;
    if (!publishRef.current || !video || !room) return;
    const cam: any = (Array.from(room.localParticipant.trackPublications.values()) as any[]).find((p: any) => p.source === "camera")?.track;
    cam?.restartTrack?.({ facingMode: front ? "user" : "environment" }).catch(() => {});
  }, [front, video]);
  const mix = useMixer();
  useEffect(() => { // viewer mixer: streamer and guest voices at their own volumes
    const room = roomRef.current;
    if (!room || publishRef.current) return;
    room.remoteParticipants.forEach((p: any) => { try { p.setVolume?.(p.identity === hostId ? mix.streamer : mix.guests); } catch {} });
  }, [mix.streamer, mix.guests, hostId]);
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
