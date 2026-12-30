import { setAudioModeAsync } from "expo-audio";
import { Platform } from "react-native";

import { AudioSessionCoordinator } from "./AudioSessionCoordinator";

// Silent/ringer mode is independent of explicit content mute, mic mute, volume
// and background playback. Never override those controls or request audio focus on web.
const native = Platform.OS !== "web";
const coordinator = new AudioSessionCoordinator({
  configurePlayback: async (recording) => {
    if (!native) return;
    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: recording,
      interruptionMode: "mixWithOthers",
    });
  },
});

export const ensurePlaybackAudio = (force = false) => coordinator.ensurePlayback(force);
export const setRecordingAudio = (recording: boolean) => coordinator.setRecording(recording);
export const acquireLiveAudio = (driver: { start: () => Promise<void>; stop: () => Promise<void> }) =>
  coordinator.acquireLive(driver);

// Invoke synchronously for browser gesture-based playback, but wait for native
// session configuration when playing on a device.
export function withPlaybackAudio(play: () => void) {
  if (!native) { play(); return; }
  void ensurePlaybackAudio().catch(() => {}).then(play).catch(() => {});
}
