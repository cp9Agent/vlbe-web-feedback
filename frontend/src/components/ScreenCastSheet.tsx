import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { api, type LiveState } from "@/src/api";
import { SCREENCAST_LAYOUTS } from "@/src/loopz";
import { ScreenCastIcon } from "@/src/components/ScreenCastIcon";
import { Icon, toast } from "@/src/components/ui";
import { font, radius, spacing } from "@/src/theme";

const WHITE = "#FFFFFF";
const GOLD = "#F5C24A";
const SHEET = "rgba(18,15,10,0.98)";
const DIM = "rgba(255,255,255,0.62)";
const EDGE = "rgba(245,194,74,0.35)";

type Props = {
  sid: string; visible: boolean; onClose: () => void; lv: LiveState | null;
  isHost: boolean; role: "host" | "guest" | "viewer" | "security"; myId?: string;
  guest?: { muted?: boolean; audio_only?: boolean } | null; onToggleMute?: () => void;
  onRefresh: () => void; onOwnShareChange?: (on: boolean) => void;
};

// VlBΞ ScreenCast: consent-first control center for screen sharing inside a live.
// LiveKit publishes the actual screen/audio tracks; this sheet only drives backend permissions and layout.
export function ScreenCastSheet({ sid, visible, onClose, lv, isHost, role, myId, guest, onToggleMute, onRefresh, onOwnShareChange }: Props) {
  const insets = useSafeAreaInsets();
  const sc = lv?.screencast ?? null;
  const activeShares = useMemo(() => (sc?.shares ?? []).filter((s) => s.active), [sc]);
  const myShare = activeShares.find((s) => s.user_id === myId);
  const approved = !!myId && (isHost || (sc?.approved ?? []).includes(myId));
  const requested = !!myId && (sc?.requests ?? []).some((r) => r.user_id === myId);
  const canModerate = isHost || role === "security";
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [audio, setAudio] = useState(sc?.settings?.audio ?? true);
  const [keepCamera, setKeepCamera] = useState(sc?.settings?.keep_camera ?? true);
  const [microphone, setMicrophone] = useState(sc?.settings?.microphone ?? true);
  const [layout, setLayout] = useState<string>(sc?.layout ?? sc?.settings?.layout ?? "smart");

  useEffect(() => {
    if (sc?.settings) {
      setAudio(myShare?.audio ?? sc.settings.audio ?? true);
      setKeepCamera(myShare?.keep_camera ?? sc.settings.keep_camera ?? true);
      setMicrophone(myShare?.microphone ?? sc.settings.microphone ?? true);
    }
    if (sc?.layout) setLayout(sc.layout);
  }, [sc?.layout, sc?.settings?.audio, sc?.settings?.keep_camera, sc?.settings?.microphone, myShare?.audio, myShare?.keep_camera, myShare?.microphone]);
  useEffect(() => {
    if (isHost) setMicrophone(!lv?.host_muted);
    else if (guest) setMicrophone(!guest.muted);
  }, [isHost, lv?.host_muted, guest?.muted]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!visible) { setConsent(false); setBusy(null); } }, [visible]);

  const call = async (label: string, path: string, body?: any) => {
    setBusy(label);
    try {
      const res = await api<any>(path, { method: "POST", body: body ?? {} });
      onRefresh();
      return res;
    } catch (e: any) {
      toast(e.message || "ScreenCast action failed");
      return null;
    } finally { setBusy(null); }
  };

  const start = async () => {
    if (!consent) { toast("Please confirm consent before sharing your screen"); return; }
    const res = await call("start", `/streams/${sid}/screencast/start`, {
      consent: true, audio, keep_camera: keepCamera, microphone, layout,
    });
    if (res) { onOwnShareChange?.(true); toast("ScreenCast started — sharing your screen"); }
  };
  const stop = async () => {
    const res = await call("stop", `/streams/${sid}/screencast/stop`, {});
    if (res) { onOwnShareChange?.(false); toast("ScreenCast stopped"); }
  };
  const patchSetting = async (key: "audio" | "keep_camera" | "microphone", value: boolean) => {
    if (key === "audio") setAudio(value);
    if (key === "keep_camera") setKeepCamera(value);
    if (key === "microphone") setMicrophone(value);
    if (key === "microphone" && onToggleMute && (isHost || myShare)) onToggleMute(); // real mic stays live and toggles independently of the screen
    if (myShare || isHost) await call(key, `/streams/${sid}/screencast/settings`, { [key]: value });
  };
  const changeLayout = async (next: string) => {
    setLayout(next);
    if (canModerate || myShare) await call("layout", `/streams/${sid}/screencast/settings`, { layout: next });
  };
  const request = async () => {
    const res = await call("request", `/streams/${sid}/screencast/request`, {});
    if (res) toast("Request sent to the host");
  };
  const approve = (uid: string) => call(`approve-${uid}`, `/streams/${sid}/screencast/approve`, { user_id: uid });
  const decline = (uid: string) => call(`decline-${uid}`, `/streams/${sid}/screencast/decline`, { user_id: uid });
  const revoke = (uid: string) => call(`revoke-${uid}`, `/streams/${sid}/screencast/revoke`, { user_id: uid }).then((r) => { if (r && uid === myId) onOwnShareChange?.(false); });
  const terminate = async (uid: string, moderation?: boolean) => {
    const res = await call(`terminate-${uid}`, `/streams/${sid}/screencast/terminate`, { user_id: uid, reason: moderation ? "moderation" : "host_ended" });
    if (res) { if (uid === myId) onOwnShareChange?.(false); toast(moderation ? "Screen share terminated" : "Screen share stopped"); }
  };
  const spotlight = async (uid: string | null) => {
    await call("spotlight", `/streams/${sid}/screencast/settings`, { spotlight: uid });
  };

  const isActive = activeShares.length > 0;
  const iCanStart = isHost || (role === "guest" && approved);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.dim} onPress={onClose} />
      <View testID="screencast-sheet" style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={s.head}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, flex: 1 }}>
            <ScreenCastIcon size={30} />
            <View style={{ flex: 1 }}>
              <Text style={s.title}>VlBΞ ScreenCast</Text>
              <Text style={s.sub}>{isActive ? `${activeShares.length} screen${activeShares.length > 1 ? "s" : ""} live` : "Share your screen with everyone in this live"}</Text>
            </View>
          </View>
          {isActive && <View testID="screencast-active-badge" style={s.livePill}><View style={s.liveDot} /><Text style={s.liveText}>LIVE</Text></View>}
          <Pressable testID="screencast-close" accessibilityLabel="Close ScreenCast" onPress={onClose} hitSlop={10} style={s.close}><Icon name="close" size={20} color={WHITE} /></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.md }} showsVerticalScrollIndicator={false}>
          {/* Explicit consent gate: required before any capture starts. */}
          {iCanStart && !myShare && (
            <View testID="screencast-consent-card" style={s.consentCard}>
              <View style={{ flexDirection: "row", gap: spacing.sm, alignItems: "center" }}>
                <Icon name="warning-outline" size={20} color={GOLD} />
                <Text style={s.h2}>Before you broadcast</Text>
              </View>
              <Text style={s.note}>Everything on your screen will be visible to this live's viewers, including personal information, messages and notifications. Turn on Do Not Disturb first. Apps marked protected by your device (passwords, DRM video, banking) stay hidden by the operating system.</Text>
              <Pressable testID="screencast-consent-toggle" accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent(!consent)} style={[s.consentRow, consent && { borderColor: GOLD, backgroundColor: "rgba(245,194,74,0.12)" }]}>
                <View style={[s.check, consent && { backgroundColor: GOLD, borderColor: GOLD }]}>{consent && <Icon name="checkmark" size={16} color="#000000" />}</View>
                <Text style={s.consentText}>I understand and consent to share my screen and selected audio with this live.</Text>
              </Pressable>
              {role === "guest" && <Text style={s.note}>Your screen share is visible while the host keeps your permission approved.</Text>}
              {Platform.OS === "ios" && <Text testID="screencast-ios-note" style={s.note}>On iPhone and iPad, Apple requires the VlBΞ Screen Broadcast extension in the iOS app build. Until that extension is installed, ScreenCast on iOS cannot capture outside the app; Android and the website share directly.</Text>}
            </View>
          )}

          {iCanStart && (
            <View style={s.card}>
              <Text style={s.h2}>{myShare ? "Your ScreenCast" : "ScreenCast controls"}</Text>
              {myShare ? (
                <Pressable testID="screencast-stop-button" disabled={!!busy} onPress={stop} style={[s.btn, { backgroundColor: "#B4475B" }]}>
                  {busy === "stop" ? <ActivityIndicator color={WHITE} /> : <Icon name="stop-circle-outline" size={20} color={WHITE} />}
                  <Text style={[s.btnText, { color: WHITE }]}>Stop ScreenCast</Text>
                </Pressable>
              ) : (
                <Pressable testID="screencast-start-button" disabled={!consent || !!busy} onPress={start} style={[s.btn, { backgroundColor: GOLD }, (!consent || !!busy) && { opacity: 0.4 }]}>
                  {busy === "start" ? <ActivityIndicator color="#000000" /> : <ScreenCastIcon size={22} color="#000000" />}
                  <Text style={s.btnText}>Start ScreenCast</Text>
                </Pressable>
              )}
              <Toggle testID="screencast-audio-toggle" label="Share device audio" hint="App and game sound plays alongside your microphone" value={audio} onValueChange={(v) => patchSetting("audio", v)} />
              <Toggle testID="screencast-keep-camera-toggle" label="Keep camera visible" hint="Your camera stays in Picture-in-Picture or split layouts" value={keepCamera} onValueChange={(v) => patchSetting("keep_camera", v)} />
              <Toggle testID="screencast-mic-toggle" label={microphone ? "Microphone on" : "Microphone off"} hint="Voice chat stays live while you share" value={microphone} onValueChange={(v) => patchSetting("microphone", v)} />
              <Text style={s.label}>ScreenCast layout</Text>
              <View style={s.grid}>
                {SCREENCAST_LAYOUTS.map((l) => (
                  <Pressable key={l.id} testID={`screencast-layout-${l.id}`} accessibilityState={{ selected: layout === l.id }} onPress={() => changeLayout(l.id)} style={[s.chip, layout === l.id && s.chipOn]}>
                    <Icon name={l.icon as any} size={16} color={layout === l.id ? "#000000" : WHITE} />
                    <Text style={[s.chipText, layout === l.id && { color: "#000000" }]}>{l.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={s.note}>Viewers can expand the shared screen to their own full screen without changing anyone else's layout. The streamer's previous camera layout comes back when ScreenCast ends.</Text>
            </View>
          )}

          {/* Guest permission flow */}
          {role === "guest" && !isHost && (
            <View style={s.card}>
              {approved ? (
                <Text style={s.okText}>✓ The host approved your screen share.</Text>
              ) : requested ? (
                <View style={{ gap: spacing.xs }}>
                  <Text style={s.waitText}>Waiting for the host to approve your request…</Text>
                  <Text style={s.note}>You can start as soon as they approve. The host can decline or revoke permission at any time.</Text>
                </View>
              ) : (
                <>
                  <Text style={s.note}>Guests need the host's permission before sharing a screen in this live.</Text>
                  <Pressable testID="screencast-request-button" disabled={!!busy} onPress={request} style={[s.btn, { backgroundColor: GOLD }]}>
                    {busy === "request" ? <ActivityIndicator color="#000000" /> : <ScreenCastIcon size={20} color="#000000" />}
                    <Text style={s.btnText}>Request permission to share</Text>
                  </Pressable>
                </>
              )}
              {!myShare && approved && !consent && <Text style={s.note}>Turn on the consent checkbox above to start.</Text>}
            </View>
          )}
          {role === "viewer" && !isActive && <Text style={s.note}>No one is sharing a screen right now. Signalled screen shares will appear here for everyone.</Text>}

          {canModerate && (isHost || role === "security") && (
            <View style={s.card}>
              <Text style={s.h2}>{role === "security" ? "Moderation" : "ScreenCast participants"}</Text>
              {isHost && (sc?.requests ?? []).length > 0 && (
                <>
                  <Text style={s.label}>Pending requests</Text>
                  {(sc?.requests ?? []).map((r) => (
                    <View key={r.user_id} style={s.personRow}>
                      <View style={{ flex: 1 }}><Text style={s.personName}>@{r.username || r.name || r.user_id}</Text><Text style={s.note}>wants to share their screen</Text></View>
                      <Pressable testID={`screencast-approve-${r.user_id}`} disabled={!!busy} onPress={() => approve(r.user_id)} style={[s.smallBtn, { backgroundColor: GOLD }]}><Text style={[s.smallText, { color: "#000000" }]}>Approve</Text></Pressable>
                      <Pressable testID={`screencast-decline-${r.user_id}`} disabled={!!busy} onPress={() => decline(r.user_id)} style={s.smallBtn}><Text style={s.smallText}>Decline</Text></Pressable>
                    </View>
                  ))}
                </>
              )}
              {activeShares.length === 0 && (sc?.requests ?? []).length === 0 && <Text style={s.note}>No one is sharing a screen.</Text>}
              {activeShares.map((sh) => (
                <View key={sh.user_id} style={s.shareRow}>
                  <View style={s.avatar}><Text style={{ color: GOLD, fontWeight: "900", fontFamily: font }}>{(sh.username || sh.name || "?").slice(0, 1).toUpperCase()}</Text></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.personName}>@{sh.username || sh.name || sh.user_id}{sh.user_id === myId ? " (you)" : ""}</Text>
                    <Text style={s.note}>{sh.audio ? "Device audio on" : "Device audio off"} · {sh.keep_camera ? "Camera visible" : "Camera hidden"}{sc?.spotlight === sh.user_id ? " · Spotlit" : ""}</Text>
                  </View>
                  {isHost && (
                    <>
                      <Pressable testID={`screencast-spotlight-${sh.user_id}`} disabled={!!busy} onPress={() => spotlight(sc?.spotlight === sh.user_id ? null : sh.user_id)} style={[s.smallBtn, sc?.spotlight === sh.user_id && { backgroundColor: GOLD }]}>
                        <Text style={[s.smallText, sc?.spotlight === sh.user_id && { color: "#000000" }]}>{sc?.spotlight === sh.user_id ? "Unspotlight" : "Spotlight"}</Text>
                      </Pressable>
                      {sh.user_id !== myId && <Pressable testID={`screencast-revoke-${sh.user_id}`} disabled={!!busy} onPress={() => revoke(sh.user_id)} style={s.smallBtn}><Text style={s.smallText}>Revoke</Text></Pressable>}
                    </>
                  )}
                  <Pressable testID={`screencast-terminate-${sh.user_id}`} disabled={!!busy} onPress={() => terminate(sh.user_id, role === "security")} style={[s.smallBtn, { borderColor: "rgba(229,72,77,0.7)" }]}>
                    <Text style={[s.smallText, { color: "#FF9A9E" }]}>{role === "security" ? "Terminate" : "Stop"}</Text>
                  </Pressable>
                </View>
              ))}
              {role === "security" && <Text style={s.note}>RΞF and admins can end inappropriate screen shares. Every termination is logged for review.</Text>}
            </View>
          )}

          {isActive && !canModerate && (
            <View style={s.card}>
              <Text style={s.h2}>Sharing now</Text>
              {activeShares.map((sh) => (
                <Text key={sh.user_id} style={s.personName}>@{sh.username || sh.name || sh.user_id} · {sh.keep_camera ? "camera visible" : "screen only"}{sh.audio ? " · audio" : ""}</Text>
              ))}
            </View>
          )}

          <Text style={s.footnote}>ScreenCast uses LiveKit WebRTC and adapts resolution and bitrate to your connection (up to 1080p). On iOS, choose VlBΞ Screen Broadcast from the system broadcast picker; on Android, allow screen capture in the system prompt; on the web, pick a tab, window or entire screen.</Text>
        </ScrollView>
      </View>
    </Modal>
  );
}

function Toggle({ testID, label, hint, value, onValueChange }: { testID: string; label: string; hint?: string; value: boolean; onValueChange: (v: boolean) => void }) {
  return (
    <Pressable testID={testID} accessibilityRole="switch" accessibilityState={{ checked: value }} onPress={() => onValueChange(!value)} style={s.toggleRow}>
      <View style={{ flex: 1 }}><Text style={s.toggleLabel}>{label}</Text>{!!hint && <Text style={s.note}>{hint}</Text>}</View>
      <View pointerEvents="none"><Switch value={value} onValueChange={onValueChange} trackColor={{ false: "rgba(255,255,255,0.25)", true: GOLD }} thumbColor={WHITE} /></View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  dim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { backgroundColor: SHEET, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: EDGE, paddingHorizontal: spacing.lg, paddingTop: spacing.lg, maxHeight: "92%" },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginBottom: spacing.sm },
  title: { color: GOLD, fontFamily: font, fontWeight: "900", fontSize: 19 },
  sub: { color: DIM, fontFamily: font, fontSize: 12, marginTop: 2 },
  close: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
  livePill: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, borderWidth: 1, borderColor: "rgba(229,72,77,0.6)", backgroundColor: "rgba(229,72,77,0.16)", paddingHorizontal: 9, minHeight: 26 },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#FF5A60" },
  liveText: { color: "#FF9A9E", fontFamily: font, fontWeight: "900", fontSize: 10, letterSpacing: 0.8 },
  card: { borderRadius: radius.md, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", backgroundColor: "rgba(255,255,255,0.05)", padding: spacing.md, gap: spacing.sm },
  consentCard: { borderRadius: radius.md, borderWidth: 1, borderColor: EDGE, backgroundColor: "rgba(245,194,74,0.07)", padding: spacing.md, gap: spacing.sm },
  h2: { color: WHITE, fontFamily: font, fontWeight: "900", fontSize: 15 },
  label: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 12, textTransform: "uppercase", letterSpacing: 0.7, marginTop: spacing.xs },
  note: { color: DIM, fontFamily: font, fontSize: 12, lineHeight: 17 },
  footnote: { color: "rgba(255,255,255,0.45)", fontFamily: font, fontSize: 11, lineHeight: 16, textAlign: "center", paddingHorizontal: spacing.sm },
  consentRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: "rgba(255,255,255,0.2)", padding: spacing.sm, minHeight: 48 },
  check: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.5)", alignItems: "center", justifyContent: "center" },
  consentText: { color: WHITE, fontFamily: font, fontWeight: "700", fontSize: 13, flex: 1, lineHeight: 18 },
  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, minHeight: 50, borderRadius: radius.pill, paddingHorizontal: spacing.md },
  btnText: { color: "#000000", fontFamily: font, fontWeight: "900", fontSize: 15 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 46, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.1)", paddingTop: spacing.xs },
  toggleLabel: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 14 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 42, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.25)", backgroundColor: "rgba(255,255,255,0.05)" },
  chipOn: { backgroundColor: GOLD, borderColor: GOLD },
  chipText: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 12 },
  okText: { color: "#9BE7A8", fontFamily: font, fontWeight: "800", fontSize: 13 },
  waitText: { color: GOLD, fontFamily: font, fontWeight: "800", fontSize: 13 },
  personRow: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.08)" },
  personName: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 13 },
  shareRow: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.08)" },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(245,194,74,0.16)", borderWidth: 1, borderColor: EDGE },
  smallBtn: { minHeight: 38, paddingHorizontal: 11, borderRadius: radius.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.06)" },
  smallText: { color: WHITE, fontFamily: font, fontWeight: "800", fontSize: 11 },
});
