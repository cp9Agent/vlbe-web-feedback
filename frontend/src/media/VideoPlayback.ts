import { Platform } from "react-native";

// expo-video's web implementation calls HTMLVideoElement.play() without exposing or catching
// the returned promise, and exposes the mounted <video> only through internal sets. These
// helpers keep autoplay safe across web, iOS and Android without touching expo-video itself.
// An interrupted async play or muted fallback must not resume a player after
// ownership moved to a different feed item, or after an explicit pause.
const playTokens = new WeakMap<object, number>();
function nextPlayToken(player: object) {
  const token = (playTokens.get(player) ?? 0) + 1;
  playTokens.set(player, token);
  return token;
}

export type PlayResult = "playing" | "blocked" | "pending" | "failed" | "cancelled";

export function isAutoplayBlockedError(err: any): boolean {
  const text = `${err?.name ?? ""} ${err?.message ?? ""}`;
  return /notallowed|not allowed|gesture|interact|user did not/i.test(text);
}

export function isInterruptedError(err: any): boolean {
  const name = String(err?.name ?? "");
  return name === "AbortError" || /abort/i.test(`${name} ${err?.message ?? ""}`);
}

export function mountedVideos(player: any): HTMLVideoElement[] {
  if (!player) return [];
  const set = player.mountedVideos ?? player._mountedVideos;
  if (!set) return [];
  try {
    return Array.from(set as Iterable<HTMLVideoElement>).filter(Boolean);
  } catch {
    return [];
  }
}

export function mountSkipInlineAttributes(player: any) {
  if (Platform.OS !== "web") return;
  mountedVideos(player).forEach((video) => {
    try {
      // Keep playback inline in the feed on iOS Safari and Chrome mobile.
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("webkit-playsinline", "");
      video.disablePictureInPicture = true;
      video.controls = false;
    } catch {}
  });
}

export function applyPlayerLoop(player: any, loop: boolean) {
  try { player.loop = loop; } catch {}
  if (Platform.OS === "web") {
    mountedVideos(player).forEach((video) => {
      try { video.loop = loop; } catch {}
    });
  }
}

/**
 * Play a player with a caught promise and a muted fallback when the browser blocks sound.
 * Never throws and never produces an unhandled rejection.
 */
export async function playPlayerSafely(
  player: any,
  opts: { muted?: boolean; loop?: boolean; onBlocked?: () => void } = {},
): Promise<PlayResult> {
  if (!player) return "failed";
  const token = nextPlayToken(player);
  const isCurrent = () => playTokens.get(player) === token;
  const wantMuted = Boolean(opts.muted);
  if (Platform.OS !== "web") {
    try {
      try { if (opts.loop != null) player.loop = opts.loop; } catch {}
      player.muted = wantMuted;
      const result: any = player.play();
      if (result && typeof result.catch === "function") {
        try {
          await result;
        } catch (err: any) {
          if (!isCurrent()) return "cancelled";
          if (isAutoplayBlockedError(err)) {
            if (!wantMuted) {
              try { player.muted = true; } catch {}
              opts.onBlocked?.();
              try { await player.play(); } catch { return isCurrent() ? "blocked" : "cancelled"; }
              return isCurrent() ? "blocked" : "cancelled";
            }
            opts.onBlocked?.();
            return "blocked";
          }
          if (isInterruptedError(err)) return "cancelled";
          return "failed";
        }
      }
      return isCurrent() ? "playing" : "cancelled";
    } catch (err: any) {
      if (!isCurrent()) return "cancelled";
      if (isAutoplayBlockedError(err)) {
        opts.onBlocked?.();
        return "blocked";
      }
      return "failed";
    }
  }

  const videos = mountedVideos(player);
  if (!videos.length) return "pending";
  mountSkipInlineAttributes(player);
  let blocked = false;
  for (const video of videos) {
    try {
      if (opts.loop != null) video.loop = opts.loop;
      video.muted = wantMuted;
    } catch {}
  }
  try { if (opts.loop != null) player.loop = opts.loop; } catch {}

  const playOne = async (video: HTMLVideoElement): Promise<PlayResult> => {
    if (!isCurrent()) return "cancelled";
    try {
      const pr = video.play();
      if (pr && typeof (pr as any).then === "function") await pr;
      return isCurrent() ? "playing" : "cancelled";
    } catch (err: any) {
      if (!isCurrent()) return "cancelled";
      if (isInterruptedError(err)) return "cancelled";
      if (isAutoplayBlockedError(err)) {
        if (!video.muted || !wantMuted) {
          // Browser autoplay policy: retry muted, keep the UI unmuted via the sound gate.
          try {
            video.muted = true;
            try { player.muted = true; } catch {}
            const retry = video.play();
            if (retry && typeof (retry as any).then === "function") await retry;
            if (!isCurrent()) return "cancelled";
            blocked = true;
            return "blocked";
          } catch (retryErr: any) {
            if (!isCurrent() || isInterruptedError(retryErr)) return "cancelled";
            return "failed";
          }
        }
        blocked = true;
        return "blocked";
      }
      return "failed";
    }
  };

  let result: PlayResult = "pending";
  for (const video of videos) {
    if (!isCurrent()) return "cancelled";
    const r = await playOne(video);
    if (r === "playing" || r === "blocked") result = r;
    else if (result === "pending") result = r;
  }
  if (!isCurrent()) return "cancelled";
  if (blocked) {
    opts.onBlocked?.();
    return "blocked";
  }
  return result;
}

export function pausePlayerSafely(player: any) {
  if (!player) return;
  nextPlayToken(player);
  seekTokens.set(player, (seekTokens.get(player) ?? 0) + 1);
  try { player.pause(); } catch {}
  if (Platform.OS === "web") {
    mountedVideos(player).forEach((video) => {
      try { video.pause(); } catch {}
    });
  }
}

export function setPlayerMuted(player: any, muted: boolean) {
  if (!player) return;
  try { player.muted = Boolean(muted); } catch {}
  if (Platform.OS === "web") {
    mountedVideos(player).forEach((video) => {
      try { video.muted = Boolean(muted); } catch {}
    });
  }
}

const seekTokens = new WeakMap<object, number>();

export function seekPlayerTo(player: any, seconds: number) {
  const target = Math.max(0, Number(seconds) || 0);
  if (Platform.OS === "web") {
    if (!player) return;
    // The <video> mounts after the player is created and metadata may load later; retry until both are ready.
    const token = (seekTokens.get(player) ?? 0) + 1;
    seekTokens.set(player, token);
    const apply = (tries: number) => {
      if (seekTokens.get(player) !== token) return;
      const videos = mountedVideos(player);
      if (!videos.length) {
        if (tries < 60) setTimeout(() => apply(tries + 1), 45);
        return;
      }
      const hasDuration = videos.some((v) => Number.isFinite(v.duration));
      if (!hasDuration && tries < 100) {
        setTimeout(() => apply(tries + 1), 50);
        return;
      }
      videos.forEach((video) => {
        try {
          const dur = Number(video.duration);
          video.currentTime = Number.isFinite(dur) && dur > 0 ? Math.min(target, Math.max(0, dur - 0.05)) : target;
        } catch {}
      });
    };
    apply(0);
    return;
  }
  try {
    const cur = Number(player.currentTime || 0);
    if (Math.abs(target - cur) > 0.02) {
      if (typeof player.seekBy === "function") player.seekBy(target - cur);
      else player.currentTime = target;
    }
  } catch {}
}

export function currentPlayerTime(player: any): number {
  if (!player) return 0;
  if (Platform.OS === "web") {
    const videos = mountedVideos(player);
    if (videos.length) {
      const t = Number(videos[0].currentTime);
      return Number.isFinite(t) ? t : 0;
    }
  }
  try {
    const t = Number(player.currentTime ?? 0);
    return Number.isFinite(t) ? t : 0;
  } catch {
    return 0;
  }
}

export function playerDuration(player: any): number {
  if (!player) return 0;
  if (Platform.OS === "web") {
    const videos = mountedVideos(player);
    if (videos.length) {
      const d = Number(videos[0].duration);
      return Number.isFinite(d) ? d : 0;
    }
  }
  try {
    const d = Number(player.duration ?? 0);
    return Number.isFinite(d) ? d : 0;
  } catch {
    return 0;
  }
}

export function isPlayerActuallyPlaying(player: any): boolean {
  if (!player) return false;
  if (Platform.OS === "web") {
    const videos = mountedVideos(player);
    if (videos.length) return !videos[0].paused && !videos[0].ended && videos[0].readyState >= 2;
  }
  try {
    return Boolean(player.playing);
  } catch {
    return false;
  }
}
