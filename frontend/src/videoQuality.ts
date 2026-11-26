import { storage } from "@/src/utils/storage";

// "best": the best the device + network can do (up to 1080p on phones, 4K from PCs/capture cards).
// "4k": always ask the camera for 4K first (more data, may stutter on slow connections).
export type VideoQuality = "best" | "4k";
let current: VideoQuality = "best";
let loaded = false;

export async function loadVideoQuality(): Promise<VideoQuality> {
  if (!loaded) {
    current = ((await storage.getItem("video_quality", "best")) as VideoQuality) || "best";
    loaded = true;
  }
  return current;
}
export async function setVideoQuality(q: VideoQuality) {
  current = q;
  loaded = true;
  await storage.setItem("video_quality", q);
}

// Capture + send settings shared by the phone app and the web/desktop browser version.
export function qualityOptions(q: VideoQuality, presets: any) {
  const res = q === "4k" ? presets.h2160.resolution : presets.h1080.resolution;
  return {
    adaptiveStream: { pixelDensity: "screen" }, dynacast: true,
    videoCaptureDefaults: { resolution: res },
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    publishDefaults: {
      simulcast: true, dtx: true, red: true, videoCodec: "vp9", backupCodec: { codec: "vp8" },
      videoEncoding: q === "4k" ? { maxBitrate: 12_000_000, maxFramerate: 30 } : { maxBitrate: 4_500_000, maxFramerate: 30 },
      audioPreset: { maxBitrate: 64_000 },
      screenShareEncoding: { maxBitrate: 6_000_000, maxFramerate: 30 },
    },
  };
}
