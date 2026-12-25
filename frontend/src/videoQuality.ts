import { storage } from "@/src/utils/storage";
import { liveQualityCap } from "@/src/perf/monitor";

// Vibe SmartStream modes. "auto" is the default: 720p30 that adapts, with simulcast layers for viewers and an
// automatic step down to voice-only when the connection stays poor (and back up once it recovers).
// "audio" is kept only as that automatic fallback / for old saved settings; the picker shows the four modes below.
export type VideoQuality = "auto" | "ultra" | "performance" | "saver" | "audio";
export const MODES: { id: VideoQuality; label: string; hint: string }[] = [
  { id: "auto", label: "Auto (recommended)", hint: "Balances quality and smoothness · 720p that adapts to your connection" },
  { id: "ultra", label: "Ultra HD", hint: "Up to 1080p at 60 fps on capable phones and strong connections" },
  { id: "performance", label: "Performance", hint: "Lowest delay and smoothest motion · 540p at 30 fps" },
  { id: "saver", label: "Data Saver", hint: "Least data · 360p" },
];
let current: VideoQuality = "auto";
let loaded = false;
const LEGACY: Record<string, VideoQuality> = { best: "auto", "4k": "ultra", hd: "auto", balanced: "performance" };

export async function loadVideoQuality(): Promise<VideoQuality> {
  if (!loaded) {
    const v = (await storage.getItem("video_quality", "auto")) || "auto";
    current = (LEGACY[v] ?? (MODES.some((m) => m.id === v) || v === ("audio" as string) ? v : "auto")) as VideoQuality;
    loaded = true;
  }
  return current;
}
export async function setVideoQuality(q: VideoQuality) {
  current = q;
  loaded = true;
  await storage.setItem("video_quality", q);
}

const SPEC: Record<Exclude<VideoQuality, "audio">, { preset: string; bitrate: number; fps: number; layers: string[] }> = {
  ultra: { preset: "h1080", bitrate: 5_000_000, fps: 60, layers: ["h360", "h720"] }, // the encoder lowers fps/res itself if the phone or network can't keep up
  auto: { preset: "h720", bitrate: 1_700_000, fps: 30, layers: ["h180", "h360"] },
  performance: { preset: "h540", bitrate: 1_000_000, fps: 30, layers: ["h180", "h360"] },
  saver: { preset: "h360", bitrate: 450_000, fps: 24, layers: ["h180"] },
};

// Capture + send settings shared by the phone app and the web/desktop browser version.
export function qualityOptions(q: VideoQuality, presets: any) {
  const order = ["saver", "performance", "auto", "ultra"] as const;
  const cap = liveQualityCap(); // Smart Live Quality: the Performance Lab mode caps the stream
  const want = q === "audio" ? "saver" : q;
  const sp = SPEC[cap && order.indexOf(want) > order.indexOf(cap) ? cap : want];
  const base = presets[sp.preset] ?? presets.h720;
  return {
    // Real-time engine: viewers only receive the layer their screen needs (adaptive stream), unused layers stop
    // encoding (dynacast), and the SFU forwards packets as-is (no transcoding). LiveKit connects over UDP first and
    // falls back to TURN/TCP automatically, routed to the nearest LiveKit Cloud edge.
    adaptiveStream: { pixelDensity: "screen" }, dynacast: true,
    videoCaptureDefaults: { resolution: { ...base.resolution, frameRate: sp.fps } },
    // Opus voice at 48 kHz mono with echo cancellation, noise suppression and automatic gain control.
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 },
    publishDefaults: {
      simulcast: true, videoSimulcastLayers: sp.layers.map((l) => presets[l]).filter(Boolean),
      // H.264 uses the phone's hardware encoder (cooler, smoother); RED + DTX keep the voice going through packet loss.
      dtx: true, red: true, videoCodec: "h264", degradationPreference: "maintain-framerate",
      videoEncoding: { maxBitrate: sp.bitrate, maxFramerate: sp.fps, priority: "high" },
      audioPreset: { maxBitrate: 48_000, priority: "high" },
      screenShareEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
    },
  };
}

export type StreamStats = {
  quality: "excellent" | "good" | "poor" | "lost" | "unknown"; width?: number; height?: number; fps?: number; kbps?: number; rttMs?: number; lossPct?: number;
  audioOnly?: boolean; reconnecting?: boolean; reconnects?: number;
  jitterMs?: number; droppedFrames?: number; limitedBy?: string; // sender: "cpu" | "bandwidth" | "none"
  bufferMs?: number; avSyncMs?: number; latencyMs?: number; // viewer: playout buffer, audio-vs-video offset, estimated glass-to-glass delay
  // audio diagnostics (all from the SDK / WebRTC stats)
  micPublished?: boolean; micLevel?: number; remoteAudio?: number; inLevel?: number;
  audioJitterMs?: number; audioLossPct?: number; concealedPct?: number; audioKbps?: number; log?: string[];
};

// Read what the camera is actually sending from the WebRTC stats (same shape on web and native).
export async function readSenderStats(localParticipant: any, lk: any, prev: { bytes: number; at: number } | null) {
  const pub = localParticipant?.getTrackPublication?.(lk.Track.Source.Camera);
  const track: any = pub?.track ?? pub?.videoTrack;
  const stats: any[] = (await track?.getSenderStats?.().catch(() => [])) ?? [];
  if (!stats.length) return { out: {}, mark: prev };
  const top = stats.reduce((a, b) => ((b.frameWidth ?? 0) > (a.frameWidth ?? 0) ? b : a), stats[0]);
  const bytes = stats.reduce((n, s) => n + (s.bytesSent ?? 0), 0);
  const at = Date.now();
  const kbps = prev && at > prev.at ? Math.round(((bytes - prev.bytes) * 8) / (at - prev.at)) : undefined;
  const lost = stats.reduce((n, s) => n + (s.packetsLost ?? 0), 0);
  const sent = stats.reduce((n, s) => n + (s.packetsSent ?? 0), 0);
  const remote = stats.find((x: any) => x.jitter != null);
  return {
    out: { limitedBy: top.qualityLimitationReason, jitterMs: remote?.jitter != null ? Math.round(remote.jitter * 1000) : undefined,
      width: top.frameWidth, height: top.frameHeight, fps: top.framesPerSecond ? Math.round(top.framesPerSecond) : undefined, kbps,
      rttMs: top.roundTripTime != null ? Math.round(top.roundTripTime * 1000) : undefined, lossPct: sent ? Math.round((lost / (sent + lost)) * 1000) / 10 : undefined },
    mark: { bytes, at },
  };
}

// Viewer side: what is actually arriving, from the receivers' WebRTC stats (works on web and native).
// latencyMs is an estimate (half the round trip + playout buffer + ~60 ms capture/encode/decode), not a measured clock delay.
type ViewerMark = { bytes: number; at: number; dropped: number; vd?: number; vn?: number; ad?: number; an?: number; ab?: number };
export async function readViewerStats(videoTrack: any, audioTrack: any, prev: ViewerMark | null) {
  const read = async (t: any) => { try { const r = await t?.receiver?.getStats?.(); return r ? Array.from((r as any).values()) as any[] : []; } catch { return []; } };
  const [vr, ar] = await Promise.all([read(videoTrack), read(audioTrack)]);
  const vin = vr.find((x) => x.type === "inbound-rtp");
  const ain = ar.find((x) => x.type === "inbound-rtp");
  const pair = [...vr, ...ar].find((x) => x.type === "candidate-pair" && (x.nominated || x.state === "succeeded") && x.currentRoundTripTime != null);
  // Playout buffer over the last poll only (delta of WebRTC's cumulative counters), so an old spike can't keep it high.
  const buf = (x: any, d0?: number, n0?: number) => {
    if (!x?.jitterBufferEmittedCount) return undefined;
    const dn = x.jitterBufferEmittedCount - (n0 ?? 0);
    return dn > 0 ? ((x.jitterBufferDelay - (d0 ?? 0)) / dn) * 1000 : (x.jitterBufferDelay / x.jitterBufferEmittedCount) * 1000;
  };
  const vBuf = buf(vin, prev?.vd, prev?.vn);
  const aBuf = buf(ain, prev?.ad, prev?.an);
  const at = Date.now();
  const bytes = (vin?.bytesReceived ?? 0) + (ain?.bytesReceived ?? 0);
  const dropped = vin?.framesDropped ?? 0;
  const kbps = prev && at > prev.at ? Math.round(((bytes - prev.bytes) * 8) / (at - prev.at)) : undefined;
  const rttMs = pair ? Math.round(pair.currentRoundTripTime * 1000) : undefined;
  const lost = (vin?.packetsLost ?? 0) + (ain?.packetsLost ?? 0);
  const got = (vin?.packetsReceived ?? 0) + (ain?.packetsReceived ?? 0);
  const playout = Math.max(vBuf ?? 0, aBuf ?? 0);
  const out: Partial<StreamStats> = {
    width: vin?.frameWidth, height: vin?.frameHeight, fps: vin?.framesPerSecond ? Math.round(vin.framesPerSecond) : undefined, kbps, rttMs,
    lossPct: got ? Math.round((lost / (got + lost)) * 1000) / 10 : undefined,
    jitterMs: vin?.jitter != null ? Math.round(vin.jitter * 1000) : ain?.jitter != null ? Math.round(ain.jitter * 1000) : undefined,
    droppedFrames: prev ? Math.max(0, dropped - prev.dropped) : 0,
    bufferMs: vBuf != null || aBuf != null ? Math.round(playout) : undefined,
    avSyncMs: vBuf != null && aBuf != null ? Math.round(vBuf - aBuf) : undefined,
    latencyMs: vin || ain ? Math.round((rttMs ?? 80) / 2 + playout + 60) : undefined,
    audioJitterMs: ain?.jitter != null ? Math.round(ain.jitter * 1000) : undefined,
    audioLossPct: ain?.packetsReceived ? Math.round(((ain.packetsLost ?? 0) / (ain.packetsReceived + (ain.packetsLost ?? 0))) * 1000) / 10 : undefined,
    // share of audio the receiver had to fill in (concealment) because packets were late or lost
    concealedPct: ain?.totalSamplesReceived ? Math.round(((ain.concealedSamples ?? 0) / ain.totalSamplesReceived) * 1000) / 10 : undefined,
    inLevel: ain?.audioLevel != null ? Math.round(ain.audioLevel * 100) : undefined,
    audioKbps: prev && at > prev.at && ain ? Math.round((((ain.bytesReceived ?? 0) - (prev.ab ?? 0)) * 8) / (at - prev.at)) : undefined,
  };
  return { out, mark: { bytes, at, dropped, vd: vin?.jitterBufferDelay, vn: vin?.jitterBufferEmittedCount, ad: ain?.jitterBufferDelay, an: ain?.jitterBufferEmittedCount, ab: ain?.bytesReceived } };
}

// Viewers who fall this far behind get a "Catch up to Live" button; past AUTO_CATCHUP_MS for a while we rejoin automatically.
export const BEHIND_MS = 1200;
export const AUTO_CATCHUP_MS = 3000;
