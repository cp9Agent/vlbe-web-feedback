import "@/src/i18n/patch";
import { QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState, LogBox, Modal, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";

import { api } from "@/src/api";
import { AuthProvider, useAuth } from "@/src/auth";
import { loadPalette } from "@/src/components/Appearance";
import { BirthdayGate } from "@/src/components/Birthday";
import { LanguageGate } from "@/src/components/LanguageGate";
import { getLang, loadLanguage, setLanguage } from "@/src/i18n";
import { PhoneGate } from "@/src/components/Notify";
import { CallWatcher } from "@/src/components/CallWatcher";
import { JoinAlertWatcher } from "@/src/components/JoinAlertWatcher";
import { usePresenceHeartbeat } from "@/src/components/Presence";
import { LiveDock } from "@/src/components/LiveDock";
import { BannedGate } from "@/src/components/BannedGate";
import { ErrorBoundary } from "@/src/components/error-boundary";
import { PerfOverlay } from "@/src/components/PerfOverlay";
import { installCrashHandlers, markFirstScreen } from "@/src/perf/monitor";
import { Button, ToastHost } from "@/src/components/ui";
import { LogoLoader } from "@/src/components/GoldLogo";
import { LaunchIntro } from "@/src/components/LaunchIntro";
import { ensurePlaybackAudio } from "@/src/media/AudioSession";
import { FeedPlaybackProvider } from "@/src/media/FeedPlayback";
import { initGlass } from "@/src/glass/materials";
import { queryClient } from "@/src/query-client";
import { font, setColorScheme, setGiftedSchemes, useTheme } from "@/src/theme";
import { storage } from "@/src/utils/storage";

function PresenceBeat() {
  usePresenceHeartbeat();
  return null;
}

LogBox.ignoreAllLogs(true);

function Gate() {
  const { user, refresh } = useAuth();
  const { colors, scheme } = useTheme();
  useEffect(() => {
    storage.getItem("theme_pref", "system" as string).then((v) => { if (v === "light" || v === "dark") setColorScheme(v); });
    loadPalette();
    loadLanguage();
    initGlass();
    installCrashHandlers();
    markFirstScreen();
  }, []);
  const giftedKey = ((user as any)?.gifted_schemes ?? []).map((g: { id: string }) => g.id).join(",");
  useEffect(() => { setGiftedSchemes(giftedKey ? giftedKey.split(",") : []); }, [giftedKey]);
  useEffect(() => {
    if (user?.language_set && user.language && user.language !== getLang()) setLanguage(user.language);
  }, [user?.language_set, user?.language]);
  if (user === undefined) return <View style={{ flex: 1, backgroundColor: colors.surface }}><LogoLoader /></View>;
  if (user?.needs_birthday) return <BirthdayGate />;
  if (user?.needs_phone) return <PhoneGate />;
  if (user && !user.language_set) return <LanguageGate />;
  const ack = async () => { await api("/me/ack-notice", { method: "POST" }).catch(() => {}); refresh(); };
  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surface } }}>
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="studio" options={{ presentation: "fullScreenModal", animation: "slide_from_bottom" }} />
          <Stack.Screen name="post/new" options={{ presentation: "modal" }} />
          <Stack.Screen name="loopz/index" options={{ animation: "fade" }} />
          <Stack.Screen name="loopz/create" options={{ presentation: "fullScreenModal", animation: "slide_from_bottom" }} />
          <Stack.Screen name="loopz/edit" options={{ presentation: "modal" }} />
          <Stack.Screen name="loopz/sounds" />
          <Stack.Screen name="loopz/analytics" />
          <Stack.Screen name="loopz/academy" />
          <Stack.Screen name="glimpse/new" options={{ presentation: "modal" }} />
          <Stack.Screen name="glimpse/[uid]" options={{ presentation: "fullScreenModal", animation: "fade" }} />
          <Stack.Screen name="stream/new" options={{ presentation: "modal" }} />
          <Stack.Screen name="edit-profile" options={{ presentation: "modal" }} />
          <Stack.Screen name="wallet" />
          <Stack.Screen name="rewards" />
          <Stack.Screen name="games" />
          <Stack.Screen name="gamer-match" />
          <Stack.Screen name="gift-studio" />
          <Stack.Screen name="gift-media" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="stream/[id]" options={{ animation: "fade" }} />
          <Stack.Screen name="buddies" />
          <Stack.Screen name="live" />
          <Stack.Screen name="call/[id]" options={{ animation: "fade", gestureEnabled: false }} />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="user/[id]" />
          <Stack.Screen name="user/follows" />
          <Stack.Screen name="edit-page" options={{ presentation: "modal" }} />
          <Stack.Screen name="tutorial" options={{ gestureEnabled: false }} />
          <Stack.Screen name="post/[id]" />
          <Stack.Screen name="import" />
          <Stack.Screen name="admin" />
          <Stack.Screen name="ai-buddy" />
          <Stack.Screen name="sounds" />
          <Stack.Screen name="privacy" />
          <Stack.Screen name="feedback" />
          <Stack.Screen name="alerts" />
          <Stack.Screen name="contacts" />
          <Stack.Screen name="replay/[id]" options={{ animation: "fade" }} />
          <Stack.Screen name="safety" />
          <Stack.Screen name="my-reports" />
          <Stack.Screen name="tribe/[tag]" />
        </Stack.Protected>
        <Stack.Protected guard={!user}>
          <Stack.Screen name="login" />
          <Stack.Screen name="forgot" />
        </Stack.Protected>
      </Stack>
      <PerfOverlay />
      {!!user && <CallWatcher />}
      {!!user && <JoinAlertWatcher />}
      {!!user && <PresenceBeat />}
      {!!user && <LiveDock />}
      {!!user && <BannedGate />}
      <ToastHost />
      <Modal visible={user?.notice === "nudity_final_warning"} transparent animationType="fade">
        <View style={{ flex: 1, backgroundColor: colors.scrim, justifyContent: "center", padding: 24 }}>
          <View testID="final-warning-modal" style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 24, gap: 12 }}>
            <Text style={{ fontFamily: font, fontWeight: "800", fontSize: 20, color: colors.onSurface }}>Final warning</Text>
            <Text style={{ fontFamily: font, fontSize: 14, color: colors.onSurfaceSecondary, lineHeight: 20 }}>
              Your 1-day ban for nudity on camera has ended. Nudity is not allowed on VlBΞ. Your next nudity strike will permanently ban your account.
            </Text>
            <Button testID="final-warning-ack" title="I understand" onPress={ack} />
          </View>
        </View>
      </Modal>
    </>
  );
}


export default function RootLayout() {
  useEffect(() => {
    void ensurePlaybackAudio().catch(() => {});
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void ensurePlaybackAudio(true).catch(() => {});
    });
    return () => sub.remove();
  }, []);
  const [loaded] = useFonts({
    PJS: require("../assets/fonts/PJS.ttf"), Graffiti: require("../assets/fonts/Graffiti.ttf"),
    Bungee: require("../assets/fonts/Bungee-Regular.ttf"), Pacifico: require("../assets/fonts/Pacifico-Regular.ttf"),
    PressStart: require("../assets/fonts/PressStart2P-Regular.ttf"), Bangers: require("../assets/fonts/Bangers-Regular.ttf"),
    Monoton: require("../assets/fonts/Monoton-Regular.ttf"), Lobster: require("../assets/fonts/Lobster-Regular.ttf"),
  });
  return (
    <GestureHandlerRootView style={styles.root}>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <KeyboardProvider>
            <FeedPlaybackProvider>
              <AuthProvider>{loaded ? <Gate /> : null}{loaded && <LaunchIntro />}</AuthProvider>
            </FeedPlaybackProvider>
          </KeyboardProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
