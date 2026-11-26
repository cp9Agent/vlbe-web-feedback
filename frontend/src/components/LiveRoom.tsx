import { useEffect } from "react";
import { StyleProp, ViewStyle } from "react-native";

export type LiveRoomProps = {
  roomType: "call" | "stream"; id: string; video: boolean; muted?: boolean; cameraOff?: boolean; front?: boolean;
  screenShare?: boolean; hostId?: string;
  style?: StyleProp<ViewStyle>; onStatus?: (s: "connecting" | "connected" | "unavailable") => void;
};

// Fallback (overridden by LiveRoom.web.tsx and LiveRoom.native.tsx).
export function LiveRoom({ onStatus }: LiveRoomProps) {
  useEffect(() => { onStatus?.("unavailable"); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
