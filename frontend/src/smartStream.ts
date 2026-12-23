import type { StreamStats, VideoQuality } from "@/src/videoQuality";

// Auto mode safety net: if the connection stays poor for 20s, drop to audio-only so the voice keeps flowing;
// bring video back only after 30s of good quality (hysteresis stops it flapping).
export function autoGuard(mode: VideoQuality, onChange: (audioOnly: boolean) => void) {
  let badSince = 0;
  let goodSince = 0;
  let audioOnly = mode === "audio";
  return (q: StreamStats["quality"]) => {
    if (mode !== "auto") return audioOnly;
    const t = Date.now();
    if (q === "poor" || q === "lost") { goodSince = 0; badSince ||= t; } else if (q === "excellent" || q === "good") { badSince = 0; goodSince ||= t; }
    if (!audioOnly && badSince && t - badSince > 20000) { audioOnly = true; onChange(true); }
    if (audioOnly && goodSince && t - goodSince > 30000) { audioOnly = false; onChange(false); }
    return audioOnly;
  };
}

export function qualityName(q: any): StreamStats["quality"] {
  const v = String(q ?? "").toLowerCase();
  return v === "excellent" || v === "good" || v === "poor" || v === "lost" ? v : "unknown";
}
