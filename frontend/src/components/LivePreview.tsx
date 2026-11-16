import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";

// Web hover only opens the preview after resting on a card, so quick clicks still navigate.
export function useHoverPeek<T>(open: (x: T) => void) {
  const t = useRef<any>(null);
  const last = useRef<{ x: T | null; at: number }>({ x: null, at: 0 }); // same card won't reopen right after its preview
  useEffect(() => () => clearTimeout(t.current), []);
  return {
    onHoverIn: (x: T) => {
      if (last.current.x === x && Date.now() - last.current.at < 20000) return;
      clearTimeout(t.current);
      t.current = setTimeout(() => { last.current = { x, at: Date.now() }; open(x); }, 900);
    },
    onHoverOut: () => clearTimeout(t.current),
    cancel: () => clearTimeout(t.current),
  };
}
import { Modal, Pressable, Text, View } from "react-native";

import { api, frameUrl, imgSrc, LiveState, Stream } from "@/src/api";
import { Button } from "@/src/components/ui";
import { font, makeStyles, spacing } from "@/src/theme";

const SECONDS = 10;

// 10-second sneak peek of a live (hold/hover a live card). Uses the live's latest snapshots.
export function LivePreview({ stream, onClose }: { stream: Stream | null; onClose: () => void }) {
  const s = useStyles();
  const router = useRouter();
  const [left, setLeft] = useState(SECONDS);
  const openedAt = useRef(0);
  const live = useQuery({ queryKey: ["live", stream?.stream_id], queryFn: () => api<LiveState>(`/streams/${stream!.stream_id}/live`), enabled: !!stream, refetchInterval: 1000 });
  useEffect(() => {
    if (!stream) return;
    setLeft(SECONDS);
    openedAt.current = Date.now();
    const t = setInterval(() => setLeft((x) => Math.max(0, x - 1)), 1000);
    return () => clearInterval(t);
  }, [stream?.stream_id]);
  useEffect(() => {
    if (stream && left === 0) onClose();
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  // the finger lifting after a long-press must not close the preview
  const backdropClose = () => { if (Date.now() - openedAt.current > 700) onClose(); };
  if (!stream) return null;
  const seq = live.data?.frame_seq ?? 0;
  const src = seq > 0 ? { uri: frameUrl(stream.stream_id, seq) } : stream.cover ? imgSrc(stream.cover) : undefined;
  const chat = (live.data?.chat ?? []).slice(-3);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={backdropClose}>
        <Pressable testID="live-preview" style={s.card} onPress={() => {}}>
          {src ? <Image source={src} style={s.video} contentFit="cover" transition={0} cachePolicy="none" /> : <View style={s.video} />}
          <View style={s.top}>
            <Text style={s.pill}>● LIVE PREVIEW</Text>
            <Text testID="live-preview-timer" style={s.timer}>{left}s</Text>
          </View>
          <View style={s.bottom}>
            <Text style={s.title} numberOfLines={1}>@{stream.host.username} · {stream.title}</Text>
            {chat.map((c) => <Text key={c.id} numberOfLines={1} style={s.chat}>{c.name}: {c.text}</Text>)}
            <View style={s.bar}><View style={[s.fill, { width: `${((SECONDS - left) / SECONDS) * 100}%` }]} /></View>
            <Button testID="live-preview-join" title="Join live" icon="radio" onPress={() => { onClose(); router.push(`/stream/${stream.stream_id}` as any); }} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// Overlay on live video: these stay the same in light and dark mode.
const INK = "#FFFFFF";
const useStyles = makeStyles((c) => ({
  backdrop: { flex: 1, backgroundColor: c.scrim, alignItems: "center", justifyContent: "center", padding: spacing.xl },
  card: { width: "100%", maxWidth: 380, aspectRatio: 9 / 14, borderRadius: 24, borderWidth: 3, borderColor: c.onSurface, overflow: "hidden", backgroundColor: "#000000" },
  video: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  top: { flexDirection: "row", justifyContent: "space-between", padding: spacing.md },
  pill: { backgroundColor: c.live, color: c.onLive, fontFamily: font, fontWeight: "900", fontSize: 12, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, overflow: "hidden" },
  timer: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 14, textShadowColor: "#000000", textShadowRadius: 4 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, padding: spacing.md, gap: 6, backgroundColor: "rgba(0,0,0,0.45)" },
  title: { color: INK, fontFamily: font, fontWeight: "900", fontSize: 16 },
  chat: { color: INK, fontFamily: font, fontSize: 13 },
  bar: { height: 4, backgroundColor: "rgba(255,255,255,0.3)", borderRadius: 2, marginVertical: 4 },
  fill: { height: 4, backgroundColor: c.accent1, borderRadius: 2 },
}));
