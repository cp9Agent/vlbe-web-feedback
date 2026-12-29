import { useCallback, useEffect, useRef, useState } from "react";
import { useWindowDimensions } from "react-native";

type MeasureResult = { fraction: number; centerGap: number };

const VISIBLE_THRESHOLD = 0.6;
const SETTLE_MS = 140;
const OFFSCREEN_CHECK_MS = 45;

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

function measureNode(node: any, winW: number, winH: number): Promise<MeasureResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (fraction: number, centerGap = 9999) => {
      if (settled) return;
      settled = true;
      resolve({ fraction: clamp01(fraction), centerGap });
    };
    try {
      const rect = node?.getBoundingClientRect?.();
      if (rect && Number.isFinite(rect.top) && Number(rect.width) > 0 && Number(rect.height) > 0) {
        const left = Math.max(0, rect.left);
        const right = Math.min(winW, rect.right);
        const top = Math.max(0, rect.top);
        const bottom = Math.min(winH, rect.bottom);
        const visW = Math.max(0, right - left);
        const visH = Math.max(0, bottom - top);
        const fraction = (visW * visH) / (rect.width * rect.height);
        const cx = (left + right) / 2;
        const cy = (top + bottom) / 2;
        finish(fraction, Math.hypot(cx - winW / 2, cy - winH / 2));
        return;
      }
    } catch {}
    try {
      if (node?.measureInWindow) {
        const timer = setTimeout(() => finish(0), 100);
        node.measureInWindow((x: number, y: number, w: number, h: number) => {
          clearTimeout(timer);
          const ww = Number(w) || 0;
          const hh = Number(h) || 0;
          if (ww <= 0 || hh <= 0) return finish(0);
          const left = Math.max(0, Number(x) || 0);
          const top = Math.max(0, Number(y) || 0);
          const right = Math.min(winW, left + ww);
          const bottom = Math.min(winH, top + hh);
          const visW = Math.max(0, right - left);
          const visH = Math.max(0, bottom - top);
          const fraction = (visW * visH) / (ww * hh);
          const cx = (left + right) / 2;
          const cy = (top + bottom) / 2;
          finish(fraction, Math.hypot(cx - winW / 2, cy - winH / 2));
          return undefined;
        });
        return;
      }
    } catch {}
    finish(0);
  });
}

// Tracks which post's MEDIA is at least 60% visible (falling back to the card for text-only posts)
// and picks the one closest to the centre of the screen. Scrolling pauses the old media quickly,
// but only starts a new playback request once scrolling has settled.
export function useFeedVisibility(ids: string[], enabled = true, preloadRadius = 1) {
  const { width, height } = useWindowDimensions();
  const widthRef = useRef(width);
  const heightRef = useRef(height);
  const itemRefs = useRef(new Map<string, any>());
  const mediaRefs = useRef(new Map<string, any>());
  const mediaCallbacks = useRef(new Map<string, (node: any) => void>());
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const checkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  const pendingRef = useRef<{ allowSwitch: boolean } | null>(null);
  const enabledRef = useRef(enabled);
  const aliveRef = useRef(true);
  const idsKey = ids.join("|");

  const setActive = useCallback((next: string | null) => {
    if (activeIdRef.current === next) return;
    activeIdRef.current = next;
    setActiveId(next);
  }, []);

  const scan = useCallback(async (allowSwitch: boolean) => {
    if (!enabledRef.current) return;
    if (busyRef.current) {
      pendingRef.current = { allowSwitch: allowSwitch || Boolean(pendingRef.current?.allowSwitch) };
      return;
    }
    busyRef.current = true;
    try {
      const winW = widthRef.current || 1;
      const winH = heightRef.current || 1;
      const entries = Array.from(new Set([...itemRefs.current.keys(), ...mediaRefs.current.keys()]))
        .map((id) => [id, mediaRefs.current.get(id) ?? itemRefs.current.get(id)] as const)
        .filter(([, node]) => !!node);
      const measured = await Promise.all(
        entries.map(async ([id, node]) => [id, await measureNode(node, winW, winH)] as const),
      );
      if (!aliveRef.current || !enabledRef.current) return;
      const current = activeIdRef.current;
      if (!allowSwitch) {
        // Rapid scrolling: keep the current post only while it still meets the visibility rule;
        // never start a different post until the scroll settles.
        if (current) {
          const found = measured.find(([id]) => id === current);
          if (!found || found[1].fraction < VISIBLE_THRESHOLD) setActive(null);
        }
        return;
      }
      let best: string | null = null;
      let bestGap = Infinity;
      let bestFraction = 0;
      for (const [id, result] of measured) {
        if (result.fraction < VISIBLE_THRESHOLD) continue;
        if (result.centerGap < bestGap - 0.5 || (Math.abs(result.centerGap - bestGap) <= 0.5 && result.fraction > bestFraction)) {
          best = id;
          bestGap = result.centerGap;
          bestFraction = result.fraction;
        }
      }
      setActive(best);
    } finally {
      busyRef.current = false;
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending && aliveRef.current && enabledRef.current) void scan(pending.allowSwitch);
    }
  }, [setActive]);

  const clearTimers = useCallback(() => {
    if (checkTimerRef.current != null) { clearTimeout(checkTimerRef.current); checkTimerRef.current = null; }
    if (settleTimerRef.current != null) { clearTimeout(settleTimerRef.current); settleTimerRef.current = null; }
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (!enabledRef.current) return;
    // Immediate off-screen check so leaving media pauses quickly.
    if (checkTimerRef.current == null) {
      checkTimerRef.current = setTimeout(() => {
        checkTimerRef.current = null;
        void scan(false);
      }, OFFSCREEN_CHECK_MS);
    }
    // Wait for scrolling to settle before switching to a new post/starting new media requests.
    if (settleTimerRef.current != null) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      void scan(true);
    }, SETTLE_MS);
  }, [scan]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      clearTimers();
    };
  }, [clearTimers]);

  useEffect(() => {
    enabledRef.current = enabled;
    if (enabled) scheduleMeasure();
    else {
      clearTimers();
      setActive(null);
    }
  }, [enabled, scheduleMeasure, clearTimers, setActive]);

  useEffect(() => {
    widthRef.current = width;
    heightRef.current = height;
    scheduleMeasure();
  }, [width, height, scheduleMeasure]);

  useEffect(() => {
    scheduleMeasure();
  }, [idsKey, scheduleMeasure]);

  const registerItem = useCallback((id: string, node: any) => {
    if (node) itemRefs.current.set(id, node);
    else itemRefs.current.delete(id);
    scheduleMeasure();
  }, [scheduleMeasure]);

  const registerMedia = useCallback((id: string, node: any) => {
    if (node) mediaRefs.current.set(id, node);
    else mediaRefs.current.delete(id);
    scheduleMeasure();
  }, [scheduleMeasure]);

  // Stable ref callback for each id so PostCard re-renders do not detach/reattach its media node.
  const getMediaRef = useCallback((id: string) => {
    let cb = mediaCallbacks.current.get(id);
    if (!cb) {
      cb = (node: any) => registerMedia(id, node);
      mediaCallbacks.current.set(id, cb);
    }
    return cb;
  }, [registerMedia]);

  const onScroll = useCallback(() => {
    scheduleMeasure();
  }, [scheduleMeasure]);

  const effectiveActiveId = enabled ? activeId : null;
  const activeIndex = effectiveActiveId ? ids.indexOf(effectiveActiveId) : -1;
  const isNear = useCallback((index: number) => {
    if (index < 0) return false;
    if (activeIndex < 0) return index <= Math.max(0, preloadRadius);
    // Preload the active item and, when resources permit, the next likely item only.
    return index >= activeIndex && index <= activeIndex + preloadRadius;
  }, [activeIndex, preloadRadius]);

  return {
    activeId: effectiveActiveId,
    activeIndex,
    registerItem,
    registerMedia,
    getMediaRef,
    measure: scheduleMeasure,
    onScroll,
    isNear,
  };
}
