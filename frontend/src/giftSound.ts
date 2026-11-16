import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";

import { Gift } from "@/src/api";

const SOURCES = {
  pop: require("../assets/sounds/pop.wav"),
  sparkle: require("../assets/sounds/sparkle.wav"),
  whoosh: require("../assets/sounds/whoosh.wav"),
  fanfare: require("../assets/sounds/fanfare.wav"),
};
type Key = keyof typeof SOURCES;
const players: Partial<Record<Key, AudioPlayer>> = {};
let modeSet = false;

function play(key: Key) {
  try {
    if (!modeSet) { setAudioModeAsync({ playsInSilentMode: true }).catch(() => {}); modeSet = true; }
    const p = (players[key] ??= createAudioPlayer(SOURCES[key]));
    p.seekTo(0);
    p.play();
  } catch {}
}

// Each gift tier gets its own sound: pop for small gifts, a sparkle arpeggio for mid gifts,
// and a whoosh + fanfare for legendary gifts.
export function playGiftSound(g: Gift) {
  if (g.tier <= 1) return play("pop");
  if (g.tier === 2) return play("sparkle");
  if (g.anim === "rise" || g.anim === "drive" || g.anim === "sail") {
    play("whoosh");
    setTimeout(() => play("fanfare"), 700);
  } else play("fanfare");
}
