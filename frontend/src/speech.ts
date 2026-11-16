import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";

import { api, ttsUrl } from "@/src/api";
import { toast } from "@/src/components/ui";

// One voice engine (ElevenLabs via our backend) owns the speaker at a time.
let player: AudioPlayer | null = null;
let ready: boolean | null = null;
const queue: string[] = [];
let draining = false;

export async function voiceReady() {
  if (ready === null) {
    try { ready = (await api<{ ready: boolean }>("/tts/voices")).ready; } catch { ready = false; }
  }
  return ready;
}

export function stopSpeaking() {
  queue.length = 0;
  try { player?.pause(); player?.remove(); } catch {}
  player = null;
}

function play(text: string, voice?: string): Promise<void> {
  return new Promise((resolve) => {
    try { player?.remove(); } catch {}
    const p = createAudioPlayer({ uri: ttsUrl(text, voice) });
    player = p;
    const done = () => { sub.remove(); clearTimeout(guard); resolve(); };
    const sub = p.addListener("playbackStatusUpdate", (st) => { if (st.didJustFinish) done(); });
    const guard = setTimeout(done, 45_000); // never hang the queue
    p.play();
  });
}

// Read one thing aloud right now (stops whatever was playing).
export async function speak(text: string, voice?: string) {
  if (!text.trim()) return;
  if (!(await voiceReady())) return toast("Read-aloud voices aren't set up yet");
  stopSpeaking();
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
  await play(text, voice);
}

// Live chat: line up messages and read them one after another.
export async function enqueueSpeak(text: string) {
  if (!(await voiceReady())) return;
  queue.push(text);
  if (draining) return;
  draining = true;
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
  while (queue.length) {
    if (queue.length > 5) queue.splice(0, queue.length - 5); // skip the backlog if chat is busy
    await play(queue.shift()!);
  }
  draining = false;
}
