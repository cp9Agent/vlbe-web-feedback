import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { api } from "@/src/api";
import { acquireLiveAudio } from "@/src/media/AudioSession";
import { setLiveAudio } from "@/src/giftSound";
import { autoGuard, qualityName } from "@/src/smartStream";
import { getMixer, setMixer, useMixer } from "@/src/liveMixer";
import { setMediaConnected, setQuality, setSpeaking, useTiles } from "@/src/liveTiles";
import { attachVision, detachVision } from "@/src/vision/engine";
import { setCamTrack } from "@/src/perf/monitor";
import { cameraPublished, captureOptions, getLiveCamera, previewMirror, syncLens, useLiveCamera } from "@/src/liveCamera";
import { loadVideoQuality, qualityOptions, readSenderStats, readViewerStats, StreamStats, VideoQuality } from "@/src/videoQuality";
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

export function LiveRoom({ roomType, id, video, muted, cameraOff, screenShare, hostId, screenShareAudio = true, screenLayout, screenSpotlight, keepCamera = true, style, onStatus, onStats, secondary, noMain }: LiveRoomProps) {
  const sessionKey = `${roomType}:${id}`;
  const [auth, setAuth] = useState<{ server_url: string; token: string; publish: boolean; key: string } | null>(null);
  const [audioReady, setAudioReady] = useState<string | null>(null);
  const [quality, setQuality] = useState<VideoQuality | null>(null);
  useEffect(() => { let alive = true; loadVideoQuality().then((q) => { if (alive) setQuality(q); }).catch(() => {}); return () => { alive = false; }; }, []);
  const k = loadKit();

  useEffect(() => {
    if (!k) return onStatus?.("unavailable");
    let alive = true;
    onStatus?.("connecting");
    api<{ server_url: string; token: string; publish: boolean }>("/livekit/token", { method: "POST", body: { room_type: roomType, id } })
      .then((a) => alive && setAuth({ ...a, key: sessionKey }))
      .catch(() => alive && onStatus?.("unavailable"));
    if (secondary) return () => { alive = false; };
    setLiveAudio(true);
    const lease = acquireLiveAudio({ start: async () => {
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
      await k.AudioSession.startAudioSession();
    }, stop: () => k.AudioSession.stopAudioSession() });
    lease.ready.then(() => { if (alive) setAudioReady(sessionKey); })
      .catch(() => { if (alive) onStatus?.("unavailable"); });
    return () => { alive = false; setLiveAudio(false); void lease.release().catch(() => {}); };
  }, [roomType, id, secondary]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!k || !auth || auth.key !== sessionKey || !quality || (!secondary && audioReady !== sessionKey)) return null;
  const { LiveKitRoom } = k;
  return (
    <LiveKitRoom serverUrl={auth.server_url} token={auth.token} connect audio={auth.publish && !muted} video={auth.publish && video && !cameraOff && quality !== "audio"}
      options={qualityOptions(quality, lkClient.VideoPresets) as any} onConnected={() => onStatus?.("connected")} onError={() => onStatus?.("unavailable")}>
      <Tracks style={style} publish={auth.publish} video={video} muted={!!muted} cameraOff={!!cameraOff} screenShare={screenShare} hostId={hostId} mode={quality} onStats={onStats} secondary={!!secondary} noMain={!!noMain}
        screenShareAudio={screenShareAudio} screenLayout={screenLayout} screenSpotlight={screenSpotlight} keepCamera={keepCamera} />
    </LiveKitRoom>
  );
}

function Tracks({ style, publish, video, muted, cameraOff, screenShare, hostId, mode, onStats, secondary, noMain, screenShareAudio = true, screenLayout, screenSpotlight, keepCamera = true }: { style: any; publish: boolean; video: boolean; muted: boolean; cameraOff: boolean; screenShare?: boolean; hostId?: string; mode: VideoQuality; onStats?: (s: StreamStats) => void; secondary: boolean; noMain: boolean; screenShareAudio?: boolean; screenLayout?: string; screenSpotlight?: string | null; keepCamera?: boolean }) {
  const { useTracks, VideoTrack, isTrackReference, useLocalParticipant, useRoomContext } = kit;
  const { localParticipant } = useLocalParticipant();
  const room = useRoomContext();
  const [audioOnly, setAudioOnly] = useState(mode === "audio");
  const statRef = useRef<StreamStats>({ quality: "unknown", audioOnly: mode === "audio" });
  useEffect(() => { // SmartStream: connection quality, reconnects and live stats (sender for the streamer, receiver for viewers)
    if (!room) return;
    let alive = true;
    let sampling = false;
    const guard = autoGuard(mode, setAudioOnly);
    let reconnects = 0;
    let cpuHits = 0;
    let okHits = 0;
    const push = (p: Partial<StreamStats>) => { if (!alive) return; statRef.current = { ...statRef.current, ...p }; onStats?.(statRef.current); };
    const E = lkClient.RoomEvent;
    const onQ = (q: any, p: any) => { if (!secondary && p?.identity) setQuality(p.identity, qualityName(q)); if (p?.isLocal) push({ quality: qualityName(q), audioOnly: publish ? guard(qualityName(q)) : false }); };
    const log = (m: string) => [...(statRef.current.log ?? []), `${new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" })} ${m}`].slice(-6);
    const onRec = () => push({ reconnecting: true, log: log("Connection dropped, reconnecting") });
    const onBack = () => { reconnects += 1; push({ reconnecting: false, reconnects, log: log("Reconnected, audio + video restored") }); }; // Wi-Fi ↔ cellular switches resume here
    room.on(E.ConnectionQualityChanged, onQ).on(E.Reconnecting, onRec).on(E.SignalReconnecting, onRec).on(E.Reconnected, onBack);
    let mark: any = null;
    const t = setInterval(async () => {
      if (!alive || sampling) return;
      sampling = true;
      try {
        const q = qualityName(room.localParticipant?.connectionQuality);
        const lp: any = room.localParticipant;
        const mic: any = lp?.getTrackPublication?.(lkClient.Track.Source.Microphone);
        const remoteAudio = Array.from(room.remoteParticipants.values()).reduce((n: number, p: any) => n + Array.from(p.trackPublications.values()).filter((x: any) => x.kind === "audio" && x.isSubscribed).length, 0);
        push({ micPublished: !!mic?.track && !mic.isMuted, micLevel: Math.round((lp?.audioLevel ?? 0) * 100), remoteAudio });
        if (publish) {
          const r = await readSenderStats(room.localParticipant, lkClient, mark);
          if (!alive) return;
          mark = r.mark;
          // Encoder reports the phone is CPU-bound → lighten gift effects so the video keeps its frame rate.
          if (r.out.limitedBy === "cpu") { cpuHits += 1; okHits = 0; } else { okHits += 1; cpuHits = 0; }
          if (cpuHits >= 2 && !getMixer().fxLite) setMixer({ fxLite: true });
          if (okHits >= 15 && getMixer().fxLite) setMixer({ fxLite: false });
          push({ ...r.out, quality: q, audioOnly: guard(q) });
        } else {
          const parts: any[] = Array.from(room.remoteParticipants.values());
          const host = parts.find((p) => !hostId || p.identity === hostId) ?? parts[0];
          const pubs: any[] = host ? Array.from(host.trackPublications.values()) : [];
          const r = await readViewerStats(pubs.find((x) => x.kind === "video" && x.track)?.track, pubs.find((x) => x.kind === "audio" && x.track)?.track, mark);
          if (!alive) return;
          mark = r.mark;
          if ((r.out.droppedFrames ?? 0) > 20 && !getMixer().fxLite) setMixer({ fxLite: true });
          push({ ...r.out, quality: q });
        }
      } catch {} finally { sampling = false; }
    }, 2000);
    return () => { alive = false; clearInterval(t); room.off(E.ConnectionQualityChanged, onQ).off(E.Reconnecting, onRec).off(E.SignalReconnecting, onRec).off(E.Reconnected, onBack); };
  }, [publish, room, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // SmartSync: who's talking (ducks gift sounds, lights guest boxes) + media connected flag for guest tiles
    if (!room || secondary) return;
    const E = lkClient.RoomEvent;
    const onSp = (sp: any[]) => setSpeaking(sp.map((p) => p.identity));
    setMediaConnected(true);
    room.on(E.ActiveSpeakersChanged, onSp);
    return () => { room.off(E.ActiveSpeakersChanged, onSp); setMediaConnected(false); setSpeaking([]); };
  }, [room, secondary]);
  const mix = useMixer();
  const firstMusic = useRef(true);
  useEffect(() => { // Music mode: republish the mic without noise suppression / auto gain, at a higher bitrate (voice-only gap < 0.5 s)
    if (firstMusic.current) { firstMusic.current = false; return; }
    if (!publish || !localParticipant) return;
    (async () => {
      try {
        const pub = localParticipant.getTrackPublication(lkClient.Track.Source.Microphone);
        if (pub?.track) await localParticipant.unpublishTrack(pub.track);
        const t = await lkClient.createLocalAudioTrack({ echoCancellation: true, noiseSuppression: !mix.music, autoGainControl: !mix.music, sampleRate: 48000, channelCount: 1 });
        if (muted) await t.mute(); // never send even a moment of sound while you're muted
        await localParticipant.publishTrack(t, { source: lkClient.Track.Source.Microphone, audioPreset: { maxBitrate: mix.music ? 128_000 : 48_000, priority: "high" }, dtx: !mix.music, red: true });
      } catch {}
    })();
  }, [mix.music]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // viewer mixer: streamer and guest voices at their own volumes
    if (!room || publish) return;
    const apply = () => room.remoteParticipants.forEach((p: any) => { try { p.setVolume?.(p.identity === hostId ? mix.streamer : mix.guests); } catch {} });
    apply();
    room.on(lkClient.RoomEvent.TrackSubscribed, apply);
    return () => { room.off(lkClient.RoomEvent.TrackSubscribed, apply); };
  }, [room, publish, mix.streamer, mix.guests, hostId]);
  const tracks = useTracks([lkClient.Track.Source.Camera, lkClient.Track.Source.ScreenShare]);
  const tiles = useTiles();
  const origin = { x: 0, y: 0 }; // the live video layer fills the screen from the top-left, same as the guest boxes' window coordinates
  useEffect(() => { // Android MediaProjection / iOS ReplayKit broadcast extension: screen + optional device audio. Voice stays live.
    if (!publish || !localParticipant || screenShare === undefined) return;
    // Native LiveKit reads setScreenShareEnabled(enabled, options); captured system audio is optional.
    localParticipant.setScreenShareEnabled(!!screenShare, { audio: screenShareAudio !== false }).catch(() => {
      localParticipant.setScreenShareEnabled(!!screenShare).catch(() => {});
    });
  }, [screenShare, publish, localParticipant]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!publish || !localParticipant) return;
    localParticipant.setMicrophoneEnabled(!muted).catch(() => {});
  }, [muted, publish, localParticipant]);
  const camState = useLiveCamera();
  useEffect(() => {
    if (!publish || !video || !localParticipant) return;
    localParticipant.setCameraEnabled(!cameraOff && !audioOnly, captureOptions())
      .then((pub: any) => {
        if (!pub?.track) return;
        cameraPublished(pub.track); // record the lens actually in use
        syncLens(pub.track); // a flip tapped while the camera was starting
        if (!secondary) { attachVision(pub.track); setCamTrack(pub.track); } // VlBΞ Vision on the outgoing camera
      }).catch(() => {});
  }, [cameraOff, audioOnly, publish, video, localParticipant]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (!secondary) { detachVision(); setCamTrack(null); } }, [secondary]);
  useEffect(() => { // Lens switch on the live track in place: same track, same publication, mic and effects untouched
    if (!publish || !video || !localParticipant) return;
    const cam: any = localParticipant.getTrackPublication?.(lkClient.Track.Source.Camera)?.track;
    if (cam) syncLens(cam);
  }, [camState.want, publish, video, localParticipant]);
  // Mirroring happens only here, on MY preview, only for the front lens. The published track is never flipped.
  const mirror = previewMirror(camState);
  if (!video) return null;
  const all = tracks.filter((t: any) => isTrackReference(t) && !t.participant.isLocal);
  const meId = localParticipant?.identity;
  const meHost = !!hostId && meId === hostId;
  // ScreenCast: remote shared screens + my own local capture (local tracks are excluded from `all`).
  const local = tracks.find((t: any) => isTrackReference(t) && t.participant.isLocal && t.source === lkClient.Track.Source.Camera);
  const localScreen = tracks.find((t: any) => isTrackReference(t) && t.participant.isLocal && t.source === lkClient.Track.Source.ScreenShare);
  const remoteScreens = all.filter((t: any) => t.source === lkClient.Track.Source.ScreenShare);
  const screenRef = (screenSpotlight && (remoteScreens.find((t: any) => t.participant.identity === screenSpotlight) ?? (meId === screenSpotlight ? localScreen : undefined))) || remoteScreens[0] || localScreen;
  const camRefs: { id: string; ref: any; local: boolean }[] = [
    ...(local ? [{ id: meId, ref: local, local: true }] : []),
    ...all.filter((t: any) => t.source === lkClient.Track.Source.Camera).map((t: any) => ({ id: t.participant.identity, ref: t, local: false })),
  ];
  // Basic native ScreenCast layouts. Web has the richer CSS positioning; native uses flexbox boxes for the same arrangements.
  if (screenRef && !noMain) {
    const raw = screenLayout || "smart";
    const layout = raw === "smart" ? (camRefs.length <= 1 ? "pip" : camRefs.length === 2 ? "split" : "guest_grid") : raw;
    const showCams = keepCamera !== false && layout !== "full";
    const hostCamRef = camRefs.find((c) => hostId && c.id === hostId) ?? camRefs[0];
    const camView = (c: { id: string; ref: any; local: boolean }, s: any, key: string) => (
      <View key={key} style={[{ overflow: "hidden", borderRadius: 12, backgroundColor: "#000", borderWidth: 1.5, borderColor: "rgba(245,194,74,0.75)" }, s]}>
        <VideoTrack trackRef={c.ref} style={{ flex: 1 }} objectFit="cover" mirror={c.local && mirror} />
      </View>
    );
    return (
      <View style={style} pointerEvents="none">
        {layout === "pip" && <>
          <VideoTrack trackRef={screenRef} style={{ flex: 1 }} objectFit="contain" />
          {showCams && hostCamRef && camView(hostCamRef, { position: "absolute", right: 16, top: 80, width: 110, height: 160 }, "sc-pip")}
        </>}
        {layout === "split" && <View style={{ flex: 1, flexDirection: "row" }}>
          <VideoTrack trackRef={screenRef} style={{ flex: 62 }} objectFit="contain" />
          {showCams && <View style={{ flex: 38 }}>{camRefs.slice(0, 3).map((c, i) => camView(c, { flex: 1, margin: 2 }, `sc-split-${i}`))}</View>}
        </View>}
        {layout === "guest_grid" && <View style={{ flex: 1 }}>
          <VideoTrack trackRef={screenRef} style={{ flex: 62 }} objectFit="contain" />
          {showCams && <View style={{ flex: 38, flexDirection: "row", flexWrap: "wrap" }}>{camRefs.slice(0, 6).map((c, i) => camView(c, { width: `${camRefs.slice(0, 6).length <= 2 ? 50 : 33.33}%`, height: "100%", margin: 0, borderRadius: 0 }, `sc-grid-${i}`))}</View>}
        </View>}
        {layout === "spotlight" && <>
          <VideoTrack trackRef={screenRef} style={{ flex: 1 }} objectFit="contain" />
          {showCams && <View style={{ position: "absolute", left: 8, right: 8, bottom: 16, flexDirection: "row", gap: 6, height: 110 }}>
            {camRefs.slice(0, 4).map((c, i) => camView(c, { flex: 1 }, `sc-spot-${i}`))}
          </View>}
        </>}
        {layout !== "pip" && layout !== "split" && layout !== "guest_grid" && layout !== "spotlight" && <VideoTrack trackRef={screenRef} style={{ flex: 1 }} objectFit="contain" />}
      </View>
    );
  }
  // main picture: game feed first, then the streamer's camera. Guests never take over the main picture:
  // each guest's own real-time track is drawn in their guest box (below), so nothing is decoded twice.
  const special = all.filter((t: any) => t.participant.identity.endsWith("_game"));
  // Split screen: when the streamer has a tile of their own, their camera is drawn in that tile instead of full screen.
  const hostCam = all.find((t: any) => t.source === lkClient.Track.Source.Camera && (!hostId || t.participant.identity === hostId) && !tiles.rects[t.participant.identity]);
  // In a battle or split screen the main layer is never drawn full-screen: every camera lives in its own tile.
  const main = noMain ? undefined : special[0] ?? (meHost ? undefined : hostCam ?? (secondary ? all[0] : undefined));
  const iAmGuest = !!meId && !!tiles.rects[meId];
  return (
    <View style={style} pointerEvents="none">
      {main ? <VideoTrack trackRef={main} style={{ flex: 1 }} objectFit="cover" />
        : local && !iAmGuest && !noMain ? <VideoTrack trackRef={local} style={{ flex: 1 }} objectFit="cover" mirror={mirror} /> : null}
      {!noMain && meHost && main && local && (
        <View style={{ position: "absolute", top: 70, right: 16, width: 110, height: 160, borderRadius: 16, overflow: "hidden" }}>
          <VideoTrack trackRef={local} style={{ flex: 1 }} objectFit="cover" mirror={mirror} />
        </View>
      )}
      {!secondary && Object.entries(tiles.rects).map(([uid, r]) => {
        const t = uid === meId ? local : all.find((x: any) => x.participant.identity === uid && x.source === lkClient.Track.Source.Camera);
        if (!t) return null;
        return (
          <View key={uid} style={{ position: "absolute", left: r.x - origin.x, top: r.y - origin.y, width: r.w, height: r.h, borderRadius: r.r ?? 12, overflow: "hidden" }}>
            <VideoTrack trackRef={t} style={{ flex: 1 }} objectFit="cover" mirror={uid === meId && mirror} />
          </View>
        );
      })}
    </View>
  );
}
