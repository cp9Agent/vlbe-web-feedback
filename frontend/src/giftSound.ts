import { AudioPlayer, createAudioPlayer } from "expo-audio";
import { withPlaybackAudio } from "@/src/media/AudioSession";
import { getMixer } from "@/src/liveMixer";
import { someoneSpeaking } from "@/src/liveTiles";

import { Gift, imgSrc } from "@/src/api";

// Every gift has its own sound that matches it (rose chime, heartbeat, fire crackle, balloon pops, star twinkle,
// diamond shimmer, 8-bit encore, rocket launch, trophy fanfare, supercar rev, yacht horn, galaxy pad, cosmic boom, world gong).
const SOURCES: Record<string, any> = {
  rose: require("../assets/sounds/g_rose.wav"),
  heart: require("../assets/sounds/g_heart.wav"),
  fire: require("../assets/sounds/g_fire.wav"),
  balloons: require("../assets/sounds/g_balloons.wav"),
  star: require("../assets/sounds/g_star.wav"),
  diamond: require("../assets/sounds/g_diamond.wav"),
  music: require("../assets/sounds/g_music.wav"),
  rocket: require("../assets/sounds/g_rocket.wav"),
  trophy: require("../assets/sounds/g_trophy.wav"),
  supercar: require("../assets/sounds/g_supercar.wav"),
  yacht: require("../assets/sounds/g_yacht.wav"),
  galaxy: require("../assets/sounds/g_galaxy.wav"),
  universe: require("../assets/sounds/g_universe.wav"),
  world: require("../assets/sounds/g_world.wav"),
  pop: require("../assets/sounds/pop.wav"),
  fanfare: require("../assets/sounds/fanfare.wav"),
};
// Built-in sound board pads
export const BUILTIN: Record<string, any> = {
  airhorn: require("../assets/sounds/sb_airhorn.wav"),
  applause: require("../assets/sounds/sb_applause.wav"),
  drumroll: require("../assets/sounds/sb_drumroll.wav"),
  rimshot: require("../assets/sounds/sb_rimshot.wav"),
  bell: require("../assets/sounds/sb_bell.wav"),
  laser: require("../assets/sounds/sb_laser.wav"),
  boing: require("../assets/sounds/sb_boing.wav"),
  siren: require("../assets/sounds/sb_siren.wav"),
};
export type SoundSelection = { start_sec?: number; end_sec?: number; duration?: number; volume?: number; fade_in?: number; fade_out?: number; loop?: boolean; beat_sync?: boolean; bpm?: number | null };
export type SoundRef = { sound_id: string; title: string; artist?: string; builtin?: string; url?: string; path?: string; source?: string; duration?: number; selection?: SoundSelection };

const players = new Map<string, { player: AudioPlayer; source: any }>();
const clipTicks = new Map<string, ReturnType<typeof setInterval>>();
const stopTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pending = new Map<string, symbol>();
const MAX_CACHED_SOUNDS = 48;
const MAX_STINGERS = 12;
const stingers = new Map<AudioPlayer, ReturnType<typeof setTimeout>>();
let liveOwners = 0;
// LiveKit retains control of the shared audio session while any primary room is active.
export function setLiveAudio(on: boolean) { liveOwners = Math.max(0, liveOwners + (on ? 1 : -1)); }
const isLiveAudio = () => liveOwners > 0;

function clearSoundTimers(key: string) {
  const timer = stopTimers.get(key);
  if (timer != null) clearTimeout(timer);
  stopTimers.delete(key);
  const tick = clipTicks.get(key);
  if (tick != null) clearInterval(tick);
  clipTicks.delete(key);
}

function evictSound(key: string) {
  clearSoundTimers(key);
  const entry = players.get(key);
  players.delete(key);
  if (!entry) return;
  try { entry.player.pause(); entry.player.remove(); } catch {}
}

function pauseSound(key: string) {
  pending.delete(key);
  clearSoundTimers(key);
  try { players.get(key)?.player.pause(); } catch {}
}

function seekSeconds(player: AudioPlayer, seconds: number) {
  // Expo Audio's seekTo and currentTime are both seconds, not milliseconds.
  try { void Promise.resolve(player.seekTo(seconds)).catch(() => {}); } catch {}
}

function playSrc(key: string, src: any, maxMs?: number, sel?: SoundSelection) {
  if (src == null) return;
  const request = Symbol();
  pending.set(key, request);
  withPlaybackAudio(() => {
    if (pending.get(key) !== request) return; // stopped/replaced before audio setup completed
    pending.delete(key);
    clearSoundTimers(key);
    try {
      let entry = players.get(key);
      // Refresh expiring media-token URLs instead of reusing an old authenticated player.
      if (entry && (entry.source?.uri ?? entry.source) !== (src?.uri ?? src)) {
        evictSound(key);
        entry = undefined;
      }
      if (!entry) {
        if (players.size >= MAX_CACHED_SOUNDS) {
          const oldestIdle = [...players].find(([, e]) => !e.player.playing);
          const oldest = oldestIdle?.[0] ?? players.keys().next().value;
          if (oldest !== undefined) evictSound(oldest);
        }
        entry = { player: createAudioPlayer(src), source: src };
      }
      // Touch the LRU entry without retaining historical selection keys/timers forever.
      players.delete(key);
      players.set(key, entry);
      const p = entry.player;
      const baseVol = giftVolume();
      const start = Math.max(0, Number(sel?.start_sec ?? 0) || 0);
      const hasRange = sel?.end_sec != null && Number.isFinite(Number(sel.end_sec));
      const end = hasRange ? Math.max(start + 0.05, Number(sel!.end_sec)) : 0;
      const selVol = Math.max(0, Math.min(1, Number(sel?.volume ?? 1)));
      p.volume = baseVol * selVol;
      seekSeconds(p, start);
      p.play();
      if (hasRange) {
        const clipSec = end - start;
        const fadeIn = Math.max(0, Number(sel?.fade_in ?? 0));
        const fadeOut = Math.max(0, Number(sel?.fade_out ?? 0));
        const loop = !!sel?.loop;
        clipTicks.set(key, setInterval(() => {
          try {
            if (players.get(key)?.player !== p) { clearSoundTimers(key); return; }
            const cur = Number(p.currentTime ?? 0);
            if (cur < start - 0.05) { seekSeconds(p, start); return; }
            const local = cur - start;
            let g = 1;
            if (fadeIn > 0 && local < fadeIn) g *= Math.max(0, local / Math.min(fadeIn, clipSec));
            if (fadeOut > 0 && local > clipSec - fadeOut) g *= Math.max(0, (clipSec - local) / Math.min(fadeOut, clipSec));
            p.volume = Math.max(0, Math.min(1, baseVol * selVol * g));
            const reachedEnd = local >= clipSec - 0.02 || (p.duration > 0 && cur >= p.duration - 0.02);
            if (reachedEnd) {
              if (loop) { seekSeconds(p, start); p.play(); }
              else pauseSound(key);
            }
          } catch { pauseSound(key); }
        }, 60));
        // Non-looping clips have a watchdog even when the decoder stalls before the end.
        if (!loop) stopTimers.set(key, setTimeout(() => pauseSound(key), Math.max(maxMs ?? 0, clipSec * 1000 + 5000)));
      } else if (maxMs) {
        stopTimers.set(key, setTimeout(() => pauseSound(key), maxMs));
      }
    } catch { pauseSound(key); }
  });
}
const play = (key: string) => playSrc(key, SOURCES[key]);

const keyOf = (s: SoundRef) => {
  const base = s.builtin ? `b:${s.builtin}` : s.url ? `u:${s.url}` : `p:${s.path}`;
  const sel = s.selection;
  return sel && sel.end_sec != null ? `${base}@${sel.start_sec ?? 0}-${sel.end_sec}|${sel.volume ?? 1}|${sel.fade_in ?? 0}|${sel.fade_out ?? 0}|${sel.loop ? 1 : 0}` : base;
};

// maxMs: auto-stop after this long (sound board 10s, custom gift sounds 5s)
export function playSound(s: SoundRef, maxMs?: number) {
  if (s.builtin) return playSrc(keyOf(s), BUILTIN[s.builtin], maxMs, s.selection);
  if (s.url) return playSrc(keyOf(s), { uri: s.url }, maxMs, s.selection);
  if (s.path) return playSrc(keyOf(s), imgSrc(s.path), maxMs, s.selection);
}
export function stopSound(s: SoundRef) {
  const k = keyOf(s);
  pauseSound(k);
}
export const PAD_MAX_MS = 10_000;
export const GIFT_SOUND_MAX_MS = 5_000;
function removeStinger(player: AudioPlayer) {
  const timer = stingers.get(player);
  if (timer != null) clearTimeout(timer);
  stingers.delete(player);
  try { player.pause(); player.remove(); } catch {}
}
let stingerGeneration = 0;
export function stopSounds() {
  pending.clear();
  for (const key of players.keys()) pauseSound(key);
  stingerGeneration++;
  for (const player of stingers.keys()) removeStinger(player);
}

// The streamer's custom gift sounds for the live being watched.
let overrides: Record<string, SoundRef> = {};
export function setGiftSoundOverrides(m: Record<string, SoundRef> | undefined) { overrides = m ?? {}; }

// Signature rarity stingers layered under premium gifts (original, generated for VlBΞ, normalized to -3 dBFS).
const RARITY_SFX: Record<string, any> = {
  epic: require("../assets/sounds/r_epic.wav"), legendary: require("../assets/sounds/r_legendary.wav"), mythical: require("../assets/sounds/r_mythical.wav"),
  celestial: require("../assets/sounds/r_celestial.wav"), primordial: require("../assets/sounds/r_primordial.wav"),
};
// Current gift loudness: headroom so nothing clips, scaled by the mixer's Gifts & effects slider in lives,
// and ducked while someone is talking (read fresh on every cue, so ducking follows the conversation).
export const giftVolume = () => (isLiveAudio() ? 0.75 * getMixer().effects * (someoneSpeaking() ? 0.45 : 1) : 0.9);

export function playGiftSound(g: Gift) {
  if (RARITY_SFX[g.rarity ?? ""]) {
    const generation = stingerGeneration;
    withPlaybackAudio(() => {
      if (generation !== stingerGeneration) return;
      try {
        if (stingers.size >= MAX_STINGERS) {
          const oldest = stingers.keys().next().value;
          if (oldest) removeStinger(oldest);
        }
        const st = createAudioPlayer(RARITY_SFX[g.rarity!]);
        st.volume = (isLiveAudio() ? 0.6 * getMixer().effects * (someoneSpeaking() ? 0.45 : 1) : 0.75) * (g.volume ?? 1);
        stingers.set(st, setTimeout(() => removeStinger(st), 4600));
        st.play();
      } catch {}
    });
  }
  if (g.sound_path) return playSound({ sound_id: `studio_${g.id}`, title: g.name, path: g.sound_path }, GIFT_SOUND_MAX_MS);
  if (overrides[g.id]) return playSound(overrides[g.id], GIFT_SOUND_MAX_MS);
  if (SOURCES[g.id]) return play(g.id);
  play(g.tier >= 3 ? "fanfare" : "pop");
}

// Optional battle chat cues: short cues driven by verified battle events; callers decide when to play them.
export type BattleCue = "message" | "score" | "gift" | "lead" | "countdown" | "victory" | "complete";
const BATTLE_CUE_SRC: Record<BattleCue, any> = {
  message: SOURCES.pop,
  score: SOURCES.star,
  gift: SOURCES.heart,
  lead: SOURCES.diamond,
  countdown: BUILTIN.bell,
  victory: SOURCES.fanfare,
  complete: SOURCES.rose,
};
const BATTLE_CUE_MAX_MS: Record<BattleCue, number> = { message: 900, score: 1300, gift: 1600, lead: 1700, countdown: 900, victory: 4000, complete: 2400 };
export function playBattleCue(kind: BattleCue) {
  const src = BATTLE_CUE_SRC[kind];
  if (src) playSrc(`battle:${kind}`, src, BATTLE_CUE_MAX_MS[kind]);
}
