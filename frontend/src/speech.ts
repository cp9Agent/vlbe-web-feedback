import { AudioPlayer, createAudioPlayer } from "expo-audio";

import { api, ttsUrl } from "@/src/api";
import { toast } from "@/src/components/ui";
import { ensurePlaybackAudio } from "@/src/media/AudioSession";

// One voice engine (ElevenLabs via our backend) owns the speaker at a time.
let player: AudioPlayer | null = null;
let finishCurrent: (() => void) | null = null;
let ready: boolean | null = null;
const queue: string[] = [];
let draining = false;
let generation = 0;

export async function voiceReady() {
  if (ready === null) {
    try { ready = (await api<{ ready: boolean }>("/tts/voices")).ready; } catch { ready = false; }
  }
  return ready;
}

export function stopSpeaking() {
  generation++;
  queue.length = 0;
  finishCurrent?.();
}

function play(text: string, voice?: string): Promise<void> {
  finishCurrent?.();
  return new Promise((resolve) => {
    let p: AudioPlayer;
    try { p = createAudioPlayer({ uri: ttsUrl(text, voice) }); } catch { resolve(); return; }
    player = p;
    let done = false;
    let sub: { remove: () => void } | undefined;
    let guard: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      sub?.remove();
      if (guard != null) clearTimeout(guard);
      try { p.pause(); p.remove(); } catch {}
      if (player === p) { player = null; finishCurrent = null; }
      resolve();
    };
    finishCurrent = finish;
    try {
      sub = p.addListener("playbackStatusUpdate", (st) => { if (st.didJustFinish) finish(); });
      guard = setTimeout(finish, 45_000);
      p.play();
    } catch { finish(); }
  });
}

// Read one thing aloud right now (stops whatever was playing).
export async function speak(text: string, voice?: string) {
  if (!text.trim()) return;
  const request = generation;
  if (!(await voiceReady())) return toast("Read-aloud voices aren't set up yet");
  if (request !== generation) return;
  stopSpeaking();
  const current = generation;
  await ensurePlaybackAudio().catch(() => {});
  if (current === generation) await play(text, voice);
}

// Live chat: line up messages and read them one after another.
export async function enqueueSpeak(text: string) {
  const request = generation;
  if (!(await voiceReady()) || request !== generation || !text.trim()) return;
  queue.push(text);
  if (queue.length > 5) queue.splice(0, queue.length - 5);
  if (draining) return;
  draining = true;
  try {
    await ensurePlaybackAudio().catch(() => {});
    while (queue.length) await play(queue.shift()!);
  } finally { draining = false; }
}
