import { useCallback, useEffect, useRef, useState } from "react";
import { useWindowDimensions } from "react-native";

type MeasureResult = { fraction: number; centerGap: number };

const schedule = (cb: () => void) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : setTimeout(cb, 16) as any);
const cancel = (id: any) => { if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(id); else clearTimeout(id); };

function measureNode(node: any, winH: number): Promise<MeasureResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (fraction: number, centerGap = 9999) => {
      if (settled) return;
      settled = true;
      resolve({ fraction: Math.max(0, Math.min(1, fraction)), centerGap });
    };
    try {
      const rect = node?.getBoundingClientRect?.();
      if (rect && Number.isFinite(rect.top) && Number(rect.height) > 0) {
        const visible = Math.max(0, Math.min(winH, rect.bottom) - Math.max(0, rect.top));
        const center = (Math.max(0, rect.top) + Math.min(winH, rect.bottom)) / 2;
        finish(visible / rect.height, Math.abs(center - winH / 2));
        return;
      }
    } catch {}
    try {
      if (node?.measureInWindow) {
        const timer = setTimeout(() => finish(0), 100);
        node.measureInWindow((_x: number, y: number, _w: number, h: number) => {
          clearTimeout(timer);
          const hh = Number(h) || 0;
          if (hh <= 0) return finish(0);
          const top = Math.max(0, Number(y) || 0);
          const bottom = Math.min(winH, (Number(y) || 0) + hh);
          const visible = Math.max(0, bottom - top);
          finish(visible / hh, Math.abs((top + bottom) / 2 - winH / 2));
          return undefined;
        });
        return;
      }
    } catch {}
    finish(0);
  });
}

// Tracks which post card occupies the largest visible area (>=60%) and keeps neighbours ready to preload.
export function useFeedVisibility(ids: string[], enabled = true, preloadRadius = 1) {
  const { height } = useWindowDimensions();
  const heightRef = useRef(height);
  const refs = useRef(new Map<string, any>());
  const [activeId, setActiveId] = useState<string | null>(null);
  const timerRef = useRef<any>(null);
  const busyRef = useRef(false);
  const enabledRef = useRef(enabled);
  const aliveRef = useRef(true);
  const idsKey = ids.join("|");

  const scan = useCallback(async () => {
    if (!enabledRef.current || busyRef.current) return;
    busyRef.current = true;
    const winH = heightRef.current || 1;
    const entries = Array.from(refs.current.entries());
    const measured = await Promise.all(entries.map(async ([id, node]) => [id, await measureNode(node, winH)] as const));
    busyRef.current = false;
    if (!aliveRef.current || !enabledRef.current) return;
    let best: string | null = null;
    let bestFraction = 0;
    let bestGap = Infinity;
    for (const [id, result] of measured) {
      if (result.fraction >= 0.6 && (result.fraction > bestFraction + 0.001 || (Math.abs(result.fraction - bestFraction) <= 0.001 && result.centerGap < bestGap))) {
        best = id;
        bestFraction = result.fraction;
        bestGap = result.centerGap;
      }
    }
    setActiveId((prev) => (prev === best ? prev : best));
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (!enabledRef.current) return;
    if (timerRef.current != null) return;
    timerRef.current = schedule(() => {
      timerRef.current = null;
      void scan();
    });
  }, [scan]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (timerRef.current != null) { cancel(timerRef.current); timerRef.current = null; }
    };
  }, []);

  useEffect(() => {
    enabledRef.current = enabled;
    if (enabled) scheduleMeasure();
  }, [enabled, scheduleMeasure]);

  useEffect(() => {
    heightRef.current = height;
    scheduleMeasure();
  }, [height, scheduleMeasure]);

  useEffect(() => {
    scheduleMeasure();
  }, [idsKey, scheduleMeasure]);

  const registerItem = useCallback((id: string, node: any) => {
    if (node) refs.current.set(id, node);
    else refs.current.delete(id);
    scheduleMeasure();
  }, [scheduleMeasure]);

  const effectiveActiveId = enabled ? activeId : null;
  const activeIndex = effectiveActiveId ? ids.indexOf(effectiveActiveId) : -1;
  const isNear = useCallback((index: number) => {
    if (index < 0) return false;
    if (activeIndex < 0) return index <= Math.max(1, preloadRadius);
    return Math.abs(index - activeIndex) <= preloadRadius;
  }, [activeIndex, preloadRadius]);

  return { activeId: effectiveActiveId, activeIndex, registerItem, measure: scheduleMeasure, onScroll: scheduleMeasure, isNear };
}
