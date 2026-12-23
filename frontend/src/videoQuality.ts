import { storage } from "@/src/utils/storage";

// Vibe SmartStream modes. "auto" is the default: 720p30 capped at 1.5 Mbps, simulcast layers for viewers,
// and an automatic step down to audio-only when the connection stays poor (and back up once it recovers).
export type VideoQuality = "auto" | "ultra" | "hd" | "balanced" | "saver" | "audio";
export const MODES: { id: VideoQuality; label: string; hint: string }[] = [
  { id: "auto", label: "Auto (recommended)", hint: "720p HD that adapts to your connection and keeps your voice smooth" },
  { id: "ultra", label: "Ultra HD", hint: "1080p · needs a strong, steady connection (uses much more data)" },
  { id: "hd", label: "HD", hint: "720p at 30 fps, fixed" },
  { id: "balanced", label: "Balanced", hint: "540p · good for busy Wi-Fi" },
  { id: "saver", label: "Data Saver", hint: "360p · lowest data use" },
  { id: "audio", label: "Audio only", hint: "Voice only, no video · works on very weak connections" },
];
let current: VideoQuality = "auto";
let loaded = false;
const LEGACY: Record<string, VideoQuality> = { best: "auto", "4k": "ultra" };

export async function loadVideoQuality(): Promise<VideoQuality> {
  if (!loaded) {
    const v = (await storage.getItem("video_quality", "auto")) || "auto";
    current = (LEGACY[v] ?? (MODES.some((m) => m.id === v) ? v : "auto")) as VideoQuality;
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
  ultra: { preset: "h1080", bitrate: 4_000_000, fps: 30, layers: ["h360", "h720"] },
  auto: { preset: "h720", bitrate: 1_500_000, fps: 30, layers: ["h180", "h360"] },
  hd: { preset: "h720", bitrate: 1_500_000, fps: 30, layers: ["h180", "h360"] },
  balanced: { preset: "h540", bitrate: 900_000, fps: 30, layers: ["h180", "h360"] },
  saver: { preset: "h360", bitrate: 500_000, fps: 24, layers: ["h180"] },
};

// Capture + send settings shared by the phone app and the web/desktop browser version.
export function qualityOptions(q: VideoQuality, presets: any) {
  const sp = SPEC[q === "audio" ? "saver" : q];
  const base = presets[sp.preset] ?? presets.h720;
  return {
    adaptiveStream: { pixelDensity: "screen" }, dynacast: true,
    videoCaptureDefaults: { resolution: { ...base.resolution, frameRate: sp.fps } },
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    publishDefaults: {
      simulcast: true, videoSimulcastLayers: sp.layers.map((l) => presets[l]).filter(Boolean),
      dtx: true, red: true, videoCodec: "vp8", degradationPreference: "maintain-framerate",
      videoEncoding: { maxBitrate: sp.bitrate, maxFramerate: sp.fps },
      audioPreset: { maxBitrate: 48_000 },
      screenShareEncoding: { maxBitrate: 3_000_000, maxFramerate: 30 },
    },
  };
}

export type StreamStats = { quality: "excellent" | "good" | "poor" | "lost" | "unknown"; width?: number; height?: number; fps?: number; kbps?: number; rttMs?: number; lossPct?: number; audioOnly?: boolean; reconnecting?: boolean };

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
  return {
    out: { width: top.frameWidth, height: top.frameHeight, fps: top.framesPerSecond ? Math.round(top.framesPerSecond) : undefined, kbps,
      rttMs: top.roundTripTime != null ? Math.round(top.roundTripTime * 1000) : undefined, lossPct: sent ? Math.round((lost / (sent + lost)) * 1000) / 10 : undefined },
    mark: { bytes, at },
  };
}
