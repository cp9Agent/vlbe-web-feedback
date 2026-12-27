import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";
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

const players: Record<string, AudioPlayer> = {};
const clipTicks: Record<string, any> = {};
let modeSet = false;
// While a real-time live/call is running, LiveKit owns the audio session (echo cancellation).
// Changing the audio mode then would cut the mic or distort voices, so effects just play softer.
let liveAudio = false;
export function setLiveAudio(on: boolean) { liveAudio = on; if (!on) modeSet = false; }

const stopTimers: Record<string, any> = {};

function playSrc(key: string, src: any, maxMs?: number, sel?: SoundSelection) {
  try {
    clearTimeout(stopTimers[key]);
    clearInterval(clipTicks[key]);
    if (!modeSet && !liveAudio) { setAudioModeAsync({ playsInSilentMode: true }).catch(() => {}); modeSet = true; }
    if (!players[key]) {
      const remote = Object.keys(players).filter((k) => !k.startsWith("b:") && !SOURCES[k]);
      if (remote.length >= 24) { try { players[remote[0]].release(); } catch {} delete players[remote[0]]; } // don't let a long live pile up players
      players[key] = createAudioPlayer(src);
    }
    const p = players[key];
    // headroom so effects never clip or drown out voices; during lives the mixer's Gifts & effects slider scales it
    const baseVol = liveAudio ? 0.75 * getMixer().effects * (someoneSpeaking() ? 0.45 : 1) : 0.9; // ducked under voices
    const startMs = Math.max(0, Number(sel?.start_sec ?? 0)) * 1000;
    const hasRange = sel && sel.end_sec != null;
    const endMs = hasRange ? Math.max(startMs + 50, Number(sel!.end_sec) * 1000) : 0;
    const selVol = Math.max(0, Math.min(1, Number(sel?.volume ?? 1)));
    p.volume = baseVol * selVol;
    p.seekTo(Math.round(startMs));
    p.play();
    if (hasRange) {
      // Play only the selected part of a live sound: fades, seamless loop and the end marker.
      const clipSec = Math.max(0.05, (endMs - startMs) / 1000);
      const fadeIn = Math.max(0, Number(sel?.fade_in ?? 0));
      const fadeOut = Math.max(0, Number(sel?.fade_out ?? 0));
      const loop = !!sel?.loop;
      clipTicks[key] = setInterval(() => {
        try {
          const q = players[key]; if (!q) return;
          const curMs = Number(q.currentTime ?? 0) * 1000;
          if (curMs < startMs - 50) { q.seekTo(Math.round(startMs)); return; }
          const local = (curMs - startMs) / 1000;
          let g = 1;
          if (fadeIn > 0 && local < Math.max(fadeIn, 0)) g *= Math.max(0, local / Math.min(fadeIn, clipSec));
          if (fadeOut > 0 && local > clipSec - fadeOut) g *= Math.max(0, (clipSec - local) / Math.min(fadeOut, clipSec));
          q.volume = Math.max(0, Math.min(1, baseVol * selVol * g));
          if (local >= clipSec - 0.02) {
            if (loop) { q.seekTo(Math.round(startMs)); q.play(); }
            else { q.pause(); clearInterval(clipTicks[key]); }
          }
        } catch {}
      }, 60);
    } else if (maxMs) {
      stopTimers[key] = setTimeout(() => { try { players[key]?.pause(); } catch {} }, maxMs);
    }
  } catch {}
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
  clearTimeout(stopTimers[k]);
  clearInterval(clipTicks[k]);
  try { players[k]?.pause(); } catch {}
}
export const PAD_MAX_MS = 10_000;
export const GIFT_SOUND_MAX_MS = 5_000;
export function stopSounds() {
  for (const k of Object.keys(clipTicks)) { clearInterval(clipTicks[k]); delete clipTicks[k]; }
  for (const k of Object.keys(stopTimers)) { clearTimeout(stopTimers[k]); delete stopTimers[k]; }
  for (const p of Object.values(players)) { try { p.pause(); } catch {} }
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
export const giftVolume = () => (liveAudio ? 0.75 * getMixer().effects * (someoneSpeaking() ? 0.45 : 1) : 0.9);

export function playGiftSound(g: Gift) {
  if (RARITY_SFX[g.rarity ?? ""]) {
    try {
      const st = createAudioPlayer(RARITY_SFX[g.rarity!]);
      st.volume = (liveAudio ? 0.6 * getMixer().effects * (someoneSpeaking() ? 0.45 : 1) : 0.75) * (g.volume ?? 1);
      st.play();
      setTimeout(() => { try { st.remove(); } catch {} }, 4600);
    } catch {}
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
  score: SOURCES.g_star,
  gift: SOURCES.g_heart,
  lead: SOURCES.g_diamond,
  countdown: BUILTIN.bell,
  victory: SOURCES.fanfare,
  complete: SOURCES.g_rose,
};
const BATTLE_CUE_MAX_MS: Record<BattleCue, number> = { message: 900, score: 1300, gift: 1600, lead: 1700, countdown: 900, victory: 4000, complete: 2400 };
export function playBattleCue(kind: BattleCue) {
  const src = BATTLE_CUE_SRC[kind];
  if (src) playSrc(`battle:${kind}`, src, BATTLE_CUE_MAX_MS[kind]);
}
