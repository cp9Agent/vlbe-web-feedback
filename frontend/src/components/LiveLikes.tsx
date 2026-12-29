import { Ionicons } from "@react-native-vector-icons/ionicons";
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";

import { api } from "@/src/api";
import { font, makeStyles } from "@/src/theme";

// Heart colors are live-overlay artwork: identical in light and dark themes.
const HEARTS = ["#D95C6A", "#D98AA2", "#D9804F", "#9C7BC4", "#E2B957", "#C8322F"];

function FloatHeart({ seed, onDone }: { seed: number; onDone: () => void }) {
  const styles = useLikesStyles();
  const p = useSharedValue(0);
  const r = (k: number) => ((Math.sin(seed * 9.17 + k * 3.7) * 1000) % 1 + 1) % 1;
  const drift = (r(1) - 0.5) * 120;
  const size = 22 + r(2) * 20;
  const color = HEARTS[Math.floor(r(3) * HEARTS.length)];
  const spin = (r(5) - 0.5) * 50; // plain JS value passed into the UI worklet (r() is not a worklet)
  useEffect(() => {
    p.value = withTiming(1, { duration: 1800 + r(4) * 800, easing: Easing.out(Easing.quad) });
    const t = setTimeout(onDone, 2700);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const st = useAnimatedStyle(() => ({
    opacity: p.value < 0.1 ? p.value * 10 : 1 - Math.max(0, p.value - 0.6) / 0.4,
    transform: [{ translateY: -p.value * 380 }, { translateX: Math.sin(p.value * Math.PI * 3) * 18 + drift * p.value },
      { scale: p.value < 0.15 ? 0.4 + p.value * 4 : 1 }, { rotate: `${spin * p.value}deg` }],
  }));
  return <Animated.View pointerEvents="none" style={[styles.heart, st]}><Ionicons name="heart" size={size} color={color} /></Animated.View>;
}

// Tap or press-and-hold to shower hearts on the live. Everyone sees new likes float up.
export function LiveLikes({ sid, likes, canLike, inline }: { sid: string; likes: number; canLike: boolean; inline?: boolean }) {
  const styles = useLikesStyles();
  const [hearts, setHearts] = useState<number[]>([]);
  const seq = useRef(0);
  const pending = useRef(0);
  const hold = useRef<any>(null);
  const seen = useRef<number | null>(null);
  const [mine, setMine] = useState(0);

  const spawn = (n: number) => setHearts((h) => [...h, ...Array.from({ length: n }, () => ++seq.current)].slice(-40));
  const flush = () => {
    const n = pending.current;
    if (!n) return;
    pending.current = 0;
    api(`/streams/${sid}/like`, { method: "POST", body: { count: n } }).catch(() => {});
  };
  const one = () => {
    pending.current += 1;
    setMine((m) => m + 1);
    spawn(1);
  };

  // hearts from other viewers
  useEffect(() => {
    if (seen.current === null) { seen.current = likes; return; }
    const delta = likes - seen.current - mine;
    seen.current = likes;
    setMine(0);
    if (delta > 0) spawn(Math.min(delta, 12));
  }, [likes]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => { clearInterval(hold.current); flush(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    one();
    clearInterval(hold.current);
    hold.current = setInterval(() => { one(); if (pending.current >= 30) flush(); }, 140);
  };
  const stop = () => { clearInterval(hold.current); flush(); };

  return (
    <View pointerEvents="box-none" style={inline ? styles.inline : styles.wrap}>
      <View pointerEvents="none" style={styles.field}>
        {hearts.map((k) => <FloatHeart key={k} seed={k} onDone={() => setHearts((h) => h.filter((x) => x !== k))} />)}
      </View>
      {canLike && (
        <Pressable testID="live-like-button" accessibilityLabel="Send likes" onPressIn={start} onPressOut={stop} style={inline ? styles.btnSm : styles.btn}>
          <Ionicons name="heart" size={inline ? 20 : 26} color="#D95C6A" />
        </Pressable>
      )}
      {likes + mine > 0 && <Text testID="live-like-count" style={inline ? styles.countSm : styles.count}>{(likes + mine).toLocaleString("en-US")}</Text>}
    </View>
  );
}

const useLikesStyles = makeStyles((c) => ({
  wrap: { position: "absolute", right: 12, bottom: 150, alignItems: "center", zIndex: 20 },
  field: { position: "absolute", bottom: 40, width: 120, height: 420, alignItems: "center", justifyContent: "flex-end" },
  heart: { position: "absolute", bottom: 0 },
  btn: { width: 52, height: 52, borderRadius: 26, backgroundColor: "rgba(0,0,0,0.45)", borderWidth: 1, borderColor: "rgba(255,255,255,0.35)", alignItems: "center", justifyContent: "center" },
  inline: { alignItems: "center", justifyContent: "center" },
  btnSm: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(10,10,10,0.46)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(212,175,55,0.42)", alignItems: "center", justifyContent: "center" },
  countSm: { position: "absolute", top: -6, right: -8, color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 9, backgroundColor: c.surface, borderRadius: 7, paddingHorizontal: 4, overflow: "hidden" },
  count: { color: c.onSurface, fontFamily: font, fontWeight: "800", fontSize: 12, marginTop: 4, backgroundColor: c.surface, borderRadius: 8, paddingHorizontal: 6, overflow: "hidden" },
}));
