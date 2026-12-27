import { useEffect, useState } from "react";

// Real audio waveform peaks. On web (and any runtime with Web Audio) the audio bytes are decoded
// with AudioContext.decodeAudioData and peak amplitude is measured per bar. No random/fake heights.
// Results are cached by source so the editor and sound library decode each sound only once.
const cache = new Map<string, number[]>();
const pending = new Map<string, Promise<number[] | null>>();

export type WaveStatus = "idle" | "loading" | "real" | "unavailable";

async function decodePeaks(uri: string, barCount: number): Promise<number[] | null> {
  try {
    const AC = (globalThis as any).AudioContext || (globalThis as any).webkitAudioContext;
    if (!AC) return null;
    const res = await fetch(uri);
    if (!res.ok) return null;
    const raw = await res.arrayBuffer();
    if (!raw || raw.byteLength < 64) return null;
    const ctx = new AC();
    try {
      const buf = await ctx.decodeAudioData(raw.slice(0));
      const channels: Float32Array[] = [];
      for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) channels.push(buf.getChannelData(c));
      if (!channels.length) return null;
      const len = channels[0].length;
      const n = Math.max(8, barCount);
      const step = Math.max(1, Math.floor(len / n));
      const peaks: number[] = [];
      let maxPeak = 0;
      for (let i = 0; i < n; i++) {
        const a = i * step;
        const b = Math.min(len, a + step);
        let peak = 0;
        for (let j = a; j < b; j += 2) {
          let v = 0;
          for (const ch of channels) v = Math.max(v, Math.abs(ch[j] || 0));
          if (v > peak) peak = v;
        }
        peaks.push(peak);
        if (peak > maxPeak) maxPeak = peak;
      }
      const norm = Math.max(0.0001, maxPeak);
      return peaks.map((p) => Math.max(0.06, Math.min(1, p / norm)));
    } finally {
      try { await ctx.close(); } catch {}
    }
  } catch {
    return null; // CORS, unsupported codec, native runtime without Web Audio, etc.
  }
}

export function useRealWaveform(uri: string | null | undefined, barCount = 64): { peaks: number[] | null; status: WaveStatus } {
  const key = uri ? `${barCount}|${uri}` : "";
  const [state, setState] = useState<{ peaks: number[] | null; status: WaveStatus }>(() => {
    if (!uri) return { peaks: null, status: "idle" };
    const hit = cache.get(`${barCount}|${uri}`);
    return hit ? { peaks: hit, status: "real" } : { peaks: null, status: "loading" };
  });

  useEffect(() => {
    let alive = true;
    if (!uri) { setState({ peaks: null, status: "idle" }); return; }
    const hit = cache.get(key);
    if (hit) { setState({ peaks: hit, status: "real" }); return; }
    setState({ peaks: null, status: "loading" });
    let p = pending.get(key);
    if (!p) {
      p = decodePeaks(uri, barCount).then((peaks) => {
        pending.delete(key);
        if (peaks) cache.set(key, peaks);
        return peaks;
      });
      pending.set(key, p);
    }
    p.then((peaks) => {
      if (!alive) return;
      setState(peaks ? { peaks, status: "real" } : { peaks: null, status: "unavailable" });
    }).catch(() => {
      if (alive) setState({ peaks: null, status: "unavailable" });
    });
    return () => { alive = false; };
  }, [uri, key, barCount]);

  return state;
}
