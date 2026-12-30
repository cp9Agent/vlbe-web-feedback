import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { api } from "@/src/api";
import { useTheme } from "@/src/theme";
import type { LiveRoomProps } from "@/src/components/LiveRoom";
import { setLiveAudio } from "@/src/giftSound";
import { autoGuard, qualityName } from "@/src/smartStream";
import { getMixer, useMixer } from "@/src/liveMixer";
import { getTiles, setMediaConnected, setQuality, setSpeaking, someoneSpeaking, subscribeTiles } from "@/src/liveTiles";
import { attachVision, detachVision } from "@/src/vision/engine";
import { setCamTrack, setLiveStats } from "@/src/perf/monitor";
import { cameraPublished, captureOptions, getLiveCamera, previewMirror, syncLens, useLiveCamera } from "@/src/liveCamera";
import { loadVideoQuality, qualityOptions, readSenderStats, readViewerStats, StreamStats } from "@/src/videoQuality";

// Web / desktop browser (Mac or PC): real-time video + voice with LiveKit, including screen sharing.
export function LiveRoom({ roomType, id, video, muted, cameraOff, screenShare, hostId, screenShareAudio = true, screenLayout, screenSpotlight, keepCamera = true, style, onStatus, onStats, secondary, noMain }: LiveRoomProps) {
  const { colors } = useTheme();
  const [audioBlocked, setAudioBlocked] = useState(false);
  const optsRef = useRef({ layout: screenLayout, spotlight: screenSpotlight ?? null, keepCamera, screenAudio: screenShareAudio });
  optsRef.current = { layout: screenLayout, spotlight: screenSpotlight ?? null, keepCamera, screenAudio: screenShareAudio };
  const noMainRef = useRef(!!noMain);
  noMainRef.current = !!noMain;
  const holder = useRef<any>(null);
  const roomRef = useRef<any>(null);
  const publishRef = useRef(false);
  const audioOnlyRef = useRef(false);
  const drawRef = useRef<() => void>(() => {});
  const camState = useLiveCamera();

  useEffect(() => {
    let alive = true;
    let room: any = null;
    let timer: any = null;
    let sampling = false;
    const cleanups: (() => void)[] = [];
    onStatus?.("connecting");
    // While a live or call room is open, effect sounds stay softer and duck under active speakers.
    if (!secondary) setLiveAudio(true);
    (async () => {
      try {
        const lk = await import("livekit-client");
        const auth = await api<{ server_url: string; token: string; publish: boolean }>("/livekit/token", { method: "POST", body: { room_type: roomType, id } });
        if (!alive) return;
        const mode = await loadVideoQuality();
        if (!alive) return;
        room = new lk.Room(qualityOptions(mode, lk.VideoPresets) as any);
        audioOnlyRef.current = mode === "audio";
        roomRef.current = room;
        publishRef.current = auth.publish;
        const draw = () => render(lk, room, holder.current, video, hostId, noMainRef.current, optsRef.current);
        drawRef.current = draw;
        // redraw on guest-box moves only (speaking changes don't touch the media elements)
        let tileKey = "";
        if (!secondary) cleanups.push(subscribeTiles(() => { const k = JSON.stringify(getTiles().rects); if (k !== tileKey) { tileKey = k; draw(); } }));
        room.on(lk.RoomEvent.TrackSubscribed, draw).on(lk.RoomEvent.TrackUnsubscribed, draw).on(lk.RoomEvent.LocalTrackPublished, draw)
          .on(lk.RoomEvent.LocalTrackUnpublished, draw).on(lk.RoomEvent.Disconnected, () => { if (!secondary) setMediaConnected(false); if (alive) onStatus?.("unavailable"); })
          .on(lk.RoomEvent.ActiveSpeakersChanged, (sp: any[]) => { if (!secondary) { setSpeaking(sp.map((p) => p.identity)); draw(); } }) // re-apply automatic ScreenCast audio ducking
          .on(lk.RoomEvent.ConnectionQualityChanged, (q: any, p: any) => { if (!secondary && p?.identity) setQuality(p.identity, qualityName(q)); })
          // Browsers block sound until the viewer taps: show a "Tap for sound" button instead of silent video
          .on(lk.RoomEvent.AudioPlaybackStatusChanged, () => setAudioBlocked(!room.canPlaybackAudio));
        await room.connect(auth.server_url, auth.token);
        if (!alive) return room.disconnect();
        if (!secondary) setMediaConnected(true);
        setAudioBlocked(!room.canPlaybackAudio);
        if (auth.publish) {
          // VlBΞ Vision: process the real outgoing camera track (set up before the camera is first published)
          if (!secondary) room.on(lk.RoomEvent.LocalTrackPublished, (pub: any) => { if (pub?.source === lk.Track.Source.Camera && pub.track) { attachVision(pub.track); setCamTrack(pub.track); } });
          room.on(lk.RoomEvent.LocalTrackPublished, (pub: any) => { if (pub?.source === lk.Track.Source.Camera && pub.track) { cameraPublished(pub.track); syncLens(pub.track); draw(); } });
          await room.localParticipant.setMicrophoneEnabled(!muted);
          if (!alive) return room.disconnect();
          if (video) await room.localParticipant.setCameraEnabled(!cameraOff && !audioOnlyRef.current, captureOptions());
          if (!alive) return room.disconnect();
          // SmartStream: connection quality, reconnects and sender stats for the streamer dashboard
          let st: StreamStats = { quality: "unknown", audioOnly: audioOnlyRef.current };
          const push = (p: Partial<StreamStats>) => { if (!alive) return; st = { ...st, ...p }; onStats?.(st); if (!secondary) setLiveStats(st as any); };
          const guard = autoGuard(mode, (ao) => {
            audioOnlyRef.current = ao;
            if (video) room.localParticipant.setCameraEnabled(!cameraOff && !ao, captureOptions()).catch(() => {});
          });
          room.on(lk.RoomEvent.ConnectionQualityChanged, (q: any, p: any) => { if (p?.isLocal) push({ quality: qualityName(q), audioOnly: guard(qualityName(q)) }); })
            .on(lk.RoomEvent.Reconnecting, () => push({ reconnecting: true })).on(lk.RoomEvent.Reconnected, () => push({ reconnecting: false }));
          let mark: { bytes: number; at: number } | null = null;
          timer = setInterval(async () => {
            if (!alive || sampling) return;
            sampling = true;
            try {
              const r = await readSenderStats(room.localParticipant, lk, mark);
              if (!alive) return;
              mark = r.mark;
              const q = qualityName(room.localParticipant?.connectionQuality);
              push({ ...r.out, quality: q, audioOnly: guard(q) });
            } catch {} finally { sampling = false; }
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
            if (!alive || sampling) return;
            sampling = true;
            try {
              const parts: any[] = Array.from(room.remoteParticipants.values());
              const host = parts.find((p) => !hostId || p.identity === hostId) ?? parts[0];
              const pubs: any[] = host ? Array.from(host.trackPublications.values()) : [];
              const r = await readViewerStats(pubs.find((x) => x.kind === "video" && x.track)?.track, pubs.find((x) => x.kind === "audio" && x.track)?.track, mark);
              if (!alive) return;
              mark = r.mark;
              st = { ...st, ...r.out, quality: qualityName(room.localParticipant?.connectionQuality) };
              onStats?.(st);
            } catch {} finally { sampling = false; }
          }, 2000);
        }
        if (alive) { onStatus?.("connected"); draw(); }
      } catch {
        if (alive) onStatus?.("unavailable");
      }
    })();
    return () => { alive = false; clearInterval(timer); cleanups.forEach((f) => f()); if (!secondary) { setLiveAudio(false); setMediaConnected(false); setSpeaking([]); detachVision(); setCamTrack(null); } room?.disconnect(); roomRef.current = null; };
  }, [roomType, id, secondary]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (publishRef.current) roomRef.current?.localParticipant.setMicrophoneEnabled(!muted).catch(() => {}); }, [muted]);
  useEffect(() => {
    if (publishRef.current && video) roomRef.current?.localParticipant.setCameraEnabled(!cameraOff && !audioOnlyRef.current, captureOptions())
      .then((pub: any) => { if (pub?.track && !cameraOff) syncLens(pub.track); }).catch(() => {}); // a flip tapped while the camera was off
  }, [cameraOff, video]);
  useEffect(() => { // Lens switch: LiveKit restarts the capture under the same published track (no reconnect, mic untouched)
    const room = roomRef.current;
    if (!publishRef.current || !video || !room) return;
    const cam: any = (Array.from(room.localParticipant.trackPublications.values()) as any[]).find((p: any) => p.source === "camera")?.track;
    if (cam) syncLens(cam);
  }, [camState.want, video]);
  useEffect(() => { drawRef.current(); }, [camState.actual, camState.mirrorPreview]); // preview mirror follows the real lens
  useEffect(() => { drawRef.current(); }, [noMain]); // battle / split screen entered or left: redraw the same tracks in their tiles
  const mix = useMixer();
  useEffect(() => { // viewer mixer: streamer and guest voices at their own volumes
    const room = roomRef.current;
    if (!room || publishRef.current) return;
    room.remoteParticipants.forEach((p: any) => { try { p.setVolume?.(p.identity === hostId ? mix.streamer : mix.guests); } catch {} });
  }, [mix.streamer, mix.guests, hostId]);
  useEffect(() => {
    if (!publishRef.current || screenShare === undefined) return;
    // ScreenCast: up to 1080p capture; LiveKit adapts bitrate/frame rate. Device audio is optional.
    roomRef.current?.localParticipant.setScreenShareEnabled(!!screenShare, { audio: screenShareAudio !== false, resolution: { width: 1920, height: 1080, frameRate: 30 } }).catch(() => {});
  }, [screenShare]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { drawRef.current(); }, [screenLayout, screenSpotlight, keepCamera, screenShareAudio, mix.screen]); // local layout/expand, spotlight and audio mix redraw the same tracks

  return (
    <>
      <View ref={holder} style={style} pointerEvents="none" />
      {audioBlocked && (
        <Pressable testID="live-tap-for-sound" onPress={() => roomRef.current?.startAudio?.().then(() => setAudioBlocked(false)).catch(() => {})}
          style={{ position: "absolute", alignSelf: "center", bottom: "32%", backgroundColor: colors.surface, borderColor: colors.accent4, borderWidth: 1, borderRadius: 22, paddingHorizontal: 18, minHeight: 44, justifyContent: "center", zIndex: 40 }}>
          <Text style={{ color: colors.onSurface, fontWeight: "800" }}>🔊 Tap for sound</Text>
        </Pressable>
      )}
    </>
  );
}

// Show the main picture (screen share / game feed > host camera > my camera), each guest's live video in their box, and play everyone's audio once.
type RenderOpts = { layout?: string; spotlight?: string | null; keepCamera?: boolean; screenAudio?: boolean };
function render(lk: any, room: any, el: HTMLElement | null, video: boolean, hostId?: string, noMain?: boolean, opts: RenderOpts = {}) {
  // Only MY camera preview may be mirrored (front lens + Mirror setting on). Remote video and screen shares never are.
  const mirror = previewMirror(getLiveCamera()) ? "scaleX(-1)" : "none";
  if (!el || !room) return;
  // Reuse one media element per track (no re-creating audio/video on every redraw → no glitches, no leaks)
  const cache: Map<string, HTMLMediaElement> = ((el as any).__lk ??= new Map());
  const tracks: Map<string, any> = ((el as any).__lkt ??= new Map());
  const used = new Set<string>();
  const get = (track: any, key: string) => {
    let e = cache.get(key);
    if (!e) { e = track.attach() as HTMLMediaElement; cache.set(key, e); tracks.set(key, track); }
    used.add(key);
    if (e.parentElement !== el) el.appendChild(e);
    return e;
  };
  const prune = () => cache.forEach((e, k) => { if (!used.has(k)) { tracks.get(k)?.detach?.(e); e.remove(); (e as any).srcObject = null; cache.delete(k); tracks.delete(k); } });
  const remotes: any[] = Array.from(room.remoteParticipants.values());
  const pubs = remotes.flatMap((p: any) => Array.from(p.trackPublications.values()).map((pub: any) => ({ p, pub })));
  for (const { pub } of pubs) {
    if (pub.track && pub.kind === "audio") {
      const a = get(pub.track, `a:${pub.trackSid}`) as HTMLAudioElement;
      a.style.display = "none";
      // Independent ScreenCast device-audio volume + automatic ducking while anyone is speaking.
      if (pub.source === lk.Track.Source.ScreenShareAudio) {
        const base = getMixer().screen ?? 1;
        a.volume = Math.max(0, Math.min(1, base * (someoneSpeaking() ? 0.55 : 1)));
      }
    }
  }
  if (!video) return prune();
  const meHost = !!hostId && room.localParticipant.identity === hostId;
  const vids = pubs.filter(({ pub }) => pub.track && pub.kind === "video");
  const localScreen = Array.from(room.localParticipant.trackPublications.values()).find((pub: any) => pub.source === lk.Track.Source.ScreenShare && pub.track) as any;
  const localCam = Array.from(room.localParticipant.trackPublications.values()).find((pub: any) => pub.source === lk.Track.Source.Camera && pub.track) as any;
  const meId = room.localParticipant.identity;
  const camTracks: { identity: string; track: any; local: boolean }[] = [
    ...(localCam ? [{ identity: meId, track: localCam.track, local: true }] : []),
    ...vids.filter(({ pub }) => pub.source === lk.Track.Source.Camera).map(({ p, pub }) => ({ identity: p.identity, track: pub.track, local: false })),
  ];
  // ScreenCast: every shared screen (remote shares + my own local capture).
  const screenTracks: { identity: string; track: any; local: boolean }[] = [
    ...(localScreen ? [{ identity: meId, track: localScreen.track, local: true }] : []),
    ...vids.filter(({ pub }) => pub.source === lk.Track.Source.ScreenShare).map(({ p, pub }) => ({ identity: p.identity, track: pub.track, local: false })),
  ];
  const screenTrack = opts.spotlight ? screenTracks.find((s) => s.identity === opts.spotlight) ?? screenTracks[0] : screenTracks[0];
  const place = (track: any, key: string, style: Record<string, string>, muted = true, mirrorIt = false) => {
    const v = get(track, key) as HTMLVideoElement;
    Object.assign(v.style, { position: "absolute", objectFit: "cover", borderRadius: "0", transform: mirrorIt ? mirror : "none", ...style });
    v.muted = muted;
    el.appendChild(v);
  };
  if (screenTrack && !noMain) {
    // Resolve Smart Layout from the number of live cameras; a viewer's local expand overrides only their own layout.
    const rawLayout = opts.layout || "smart";
    const layout = rawLayout === "smart" ? (camTracks.length <= 1 ? "pip" : camTracks.length === 2 ? "split" : "guest_grid") : rawLayout;
    const showCams = opts.keepCamera !== false && layout !== "full";
    const hostCam = camTracks.find((c) => hostId && c.identity === hostId) ?? camTracks[0];
    const camBox = (c: { identity: string; track: any; local: boolean }, box: { left: string; top: string; width: string; height: string }, key: string) => {
      place(c.track, `sc-cam:${c.identity}:${c.track.sid}:${key}`, { ...box, borderRadius: "12px", border: "1.5px solid rgba(245,194,74,0.75)", backgroundColor: "#000" }, true, c.local);
    };
    if (layout === "pip") {
      place(screenTrack.track, `sc:${screenTrack.identity}:${screenTrack.track.sid}`, { left: "0", top: "0", width: "100%", height: "100%" });
      if (showCams && hostCam) camBox(hostCam, { left: "70%", top: "60%", width: "26%", height: "30%" }, "pip");
    } else if (layout === "split") {
      place(screenTrack.track, `sc:${screenTrack.identity}:${screenTrack.track.sid}`, { left: "0", top: "0", width: "62%", height: "100%" });
      if (showCams) {
        const cams = camTracks.slice(0, 3);
        const h = `${100 / Math.max(1, cams.length)}%`;
        cams.forEach((c, i) => camBox(c, { left: "62%", top: `${i * (100 / Math.max(1, cams.length))}%`, width: "38%", height: h }, `split-${i}`));
      }
    } else if (layout === "guest_grid") {
      place(screenTrack.track, `sc:${screenTrack.identity}:${screenTrack.track.sid}`, { left: "0", top: "0", width: "100%", height: "62%" });
      if (showCams) {
        const cams = camTracks.slice(0, 6);
        const cols = cams.length <= 2 ? Math.max(1, cams.length) : Math.min(3, cams.length);
        const rows = Math.ceil(cams.length / cols);
        cams.forEach((c, i) => camBox(c, { left: `${(i % cols) * (100 / cols)}%`, top: `${62 + Math.floor(i / cols) * (38 / rows)}%`, width: `${100 / cols}%`, height: `${38 / rows}%` }, `grid-${i}`));
      }
    } else if (layout === "spotlight") {
      place(screenTrack.track, `sc:${screenTrack.identity}:${screenTrack.track.sid}`, { left: "0", top: "0", width: "100%", height: "100%" });
      if (showCams) {
        const cams = camTracks.slice(0, 4);
        cams.forEach((c, i) => camBox(c, { left: `${5 + i * 23}%`, top: "76%", width: "20%", height: "19%" }, `spot-${i}`));
      }
    } else { // full, including a viewer's local expanded view
      place(screenTrack.track, `sc:${screenTrack.identity}:${screenTrack.track.sid}`, { left: "0", top: "0", width: "100%", height: "100%" });
    }
    prune();
    return;
  }
  // No shared screen: the original full-screen camera / battle / guest-box rendering stays unchanged.
  const pick = noMain ? undefined : vids.find(({ p }) => p.identity.endsWith("_game"))
    ?? (meHost ? undefined : vids.find(({ p }) => (!hostId || p.identity === hostId) && !getTiles().rects[p.identity]) ?? vids.find(({ p }) => !getTiles().rects[p.identity]));
  const iAmGuest = !!getTiles().rects[meId]; // in a tile (guest box or split screen): not full screen
  const track = noMain ? undefined : pick?.pub.track ?? (iAmGuest ? undefined : localCam?.track);
  if (track) {
    const v = get(track, `main:${track.sid}`) as HTMLVideoElement;
    Object.assign(v.style, { position: "static", left: "", top: "", borderRadius: "0", width: "100%", height: "100%", objectFit: "cover", transform: !pick ? mirror : "none" });
    v.muted = true;
    el.appendChild(v);
  }
  // guest boxes: real-time WebRTC video drawn exactly where each box sits (adaptive stream picks the small layer)
  const box = el.getBoundingClientRect();
  for (const [uid, r] of Object.entries(getTiles().rects)) {
    const t = uid === meId ? localCam?.track
      : vids.find(({ p, pub }) => p.identity === uid && pub.source === lk.Track.Source.Camera)?.pub.track;
    if (!t) continue;
    const v = get(t, `tile:${uid}:${t.sid}`) as HTMLVideoElement;
    Object.assign(v.style, { position: "absolute", left: `${r.x - box.left}px`, top: `${r.y - box.top}px`, width: `${r.w}px`, height: `${r.h}px`, objectFit: "cover", borderRadius: `${r.r ?? 12}px`,
      transform: uid === meId ? mirror : "none" });
    v.muted = true;
    el.appendChild(v);
  }
  prune();
}
