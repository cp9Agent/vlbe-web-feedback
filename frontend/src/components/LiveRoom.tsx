import { useEffect } from "react";
import { StyleProp, ViewStyle } from "react-native";

import type { StreamStats } from "@/src/videoQuality";

export type LiveRoomProps = {
  roomType: "call" | "stream"; id: string; video: boolean; muted?: boolean; cameraOff?: boolean; // lens + preview mirror come from src/liveCamera.ts
  screenShare?: boolean; hostId?: string;
  screenShareAudio?: boolean; // ScreenCast: publish/play shared device audio alongside the microphone
  screenLayout?: string; // full | pip | split | guest_grid | spotlight | smart (viewer-local override allowed)
  screenSpotlight?: string | null; // ScreenCast host spotlighted sharer
  keepCamera?: boolean; // ScreenCast: keep the streamer camera in a small box when supported by the layout
  noMain?: boolean; // tile layout is active (battle / split screen): never draw a full-screen background camera
  secondary?: boolean; // a second room shown next to the main one (live battles): leaves the phone's audio session to the main room
  style?: StyleProp<ViewStyle>; onStatus?: (s: "connecting" | "connected" | "unavailable") => void;
  onStats?: (s: StreamStats) => void; // publisher: live connection health for the streamer dashboard; viewer: what is arriving (latency, buffer, A/V sync)
};

// Fallback (overridden by LiveRoom.web.tsx and LiveRoom.native.tsx).
export function LiveRoom({ onStatus }: LiveRoomProps) {
  useEffect(() => { onStatus?.("unavailable"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
