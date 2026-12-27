import { Platform } from "react-native";

export const usesNativeTabs = Platform.OS === "ios" && parseInt(String(Platform.Version), 10) >= 26;

// Floating Liquid Glass tab bar (Android, web, iOS < 26): screens scroll under it, so lists pad by this much.
export const FLOAT_TAB_H = 64;
export const floatingTabBarSpace = (bottomInset: number) => FLOAT_TAB_H + Math.max(bottomInset, 10) + 8;
export const tabBarSpace = (bottomInset: number) => (usesNativeTabs ? bottomInset : floatingTabBarSpace(bottomInset));
