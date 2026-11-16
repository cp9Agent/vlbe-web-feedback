import { useEffect } from "react";
import { StyleProp, ViewStyle } from "react-native";

export type LiveRoomProps = {
  roomType: "call" | "stream"; id: string; video: boolean; muted?: boolean; cameraOff?: boolean; front?: boolean;
  style?: StyleProp<ViewStyle>; onStatus?: (s: "connecting" | "connected" | "unavailable") => void;
};

// Web preview: real-time media runs only in the native app build (LiveKit needs native WebRTC).
export function LiveRoom({ onStatus }: LiveRoomProps) {
  useEffect(() => { onStatus?.("unavailable"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
