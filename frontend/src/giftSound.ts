import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";

import { Gift } from "@/src/api";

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
const players: Record<string, AudioPlayer> = {};
let modeSet = false;

function play(key: string) {
  try {
    if (!modeSet) { setAudioModeAsync({ playsInSilentMode: true }).catch(() => {}); modeSet = true; }
    const p = (players[key] ??= createAudioPlayer(SOURCES[key]));
    p.seekTo(0);
    p.play();
  } catch {}
}

export function playGiftSound(g: Gift) {
  if (SOURCES[g.id]) return play(g.id);
  play(g.tier >= 3 ? "fanfare" : "pop");
}
