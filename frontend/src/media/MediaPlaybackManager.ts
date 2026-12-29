// Central coordinator for feed media: one active source at a time, manual-pause memory,
// playback-position memory, and a small subscription surface for the playback provider.
export type SourceMeta = { centerGap?: number; visibleFraction?: number };
type SourceEntry = {
  id: string;
  priority: number;
  centerGap: number;
  visibleFraction: number;
  order: number;
  detail: boolean;
};

type Listener = () => void;

const MAX_POSITIONS = 240;
const MAX_PAUSED = 120;

class MediaPlaybackManager {
  private sources = new Map<string, SourceEntry>();
  private listeners = new Set<Listener>();
  private positions = new Map<string, number>();
  private manualPaused = new Set<string>();
  private seq = 0;
  private activeId: string | null = null;

  getActiveId(): string | null {
    return this.activeId;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit() {
    this.listeners.forEach((fn) => {
      try { fn(); } catch {}
    });
  }

  private pick(): string | null {
    let best: SourceEntry | null = null;
    for (const entry of this.sources.values()) {
      if (!best) { best = entry; continue; }
      if (entry.priority !== best.priority) {
        if (entry.priority > best.priority) best = entry;
        continue;
      }
      // Same priority: the source closest to the centre of the screen wins.
      if (entry.centerGap < best.centerGap - 0.5) { best = entry; continue; }
      if (Math.abs(entry.centerGap - best.centerGap) <= 0.5) {
        // Feed/detail ties fall back to the most recently registered source.
        if (entry.order > best.order) best = entry;
      }
    }
    return best?.id ?? null;
  }

  private recompute() {
    const next = this.pick();
    if (next === this.activeId) return;
    const previous = this.activeId;
    this.activeId = next;
    if (previous && next && previous !== next) {
      // Moving to a different post ends that post's manual pause; revisiting it autoplays again.
      this.manualPaused.delete(previous);
    }
    if (next) {
      // Manual pause is per media id; clear any stale entry for other posts as ownership moves on.
      this.manualPaused.forEach((id) => { if (id !== next && !this.sources.has(id)) this.manualPaused.delete(id); });
    }
    this.emit();
  }

  registerSource(id: string, priority: number, meta?: SourceMeta): () => void {
    const entry: SourceEntry = {
      id,
      priority: Number.isFinite(priority) ? priority : 0,
      centerGap: Number.isFinite(meta?.centerGap) ? Number(meta?.centerGap) : 0,
      visibleFraction: Number.isFinite(meta?.visibleFraction) ? Number(meta?.visibleFraction) : 1,
      order: ++this.seq,
      detail: (Number.isFinite(priority) ? priority : 0) >= 1_000_000,
    };
    this.sources.set(id, entry);
    this.recompute();
    return () => {
      // A newer registration for the same id (for example feed → detail) owns the entry.
      if (this.sources.get(id) === entry) {
        this.sources.delete(id);
        this.recompute();
      }
    };
  }

  // Manual pause memory
  manualPause(id: string) {
    if (!id) return;
    if (this.manualPaused.size >= MAX_PAUSED) {
      const first = this.manualPaused.values().next().value;
      if (first) this.manualPaused.delete(first);
    }
    this.manualPaused.add(id);
    this.emit();
  }

  clearManualPause(id: string) {
    if (!id) return;
    if (this.manualPaused.delete(id)) this.emit();
  }

  isManualPaused(id: string | null | undefined): boolean {
    return !!id && this.manualPaused.has(id);
  }

  // Playback position memory (seconds). Bounded so long scrolling sessions do not leak.
  savePosition(id: string | null | undefined, seconds: number) {
    if (!id) return;
    const s = Number(seconds);
    if (!Number.isFinite(s) || s < 0) return;
    if (s > 86400) return;
    if (this.positions.has(id)) this.positions.delete(id);
    this.positions.set(id, Math.round(s * 100) / 100);
    if (this.positions.size > MAX_POSITIONS) {
      const first = this.positions.keys().next().value;
      if (first) this.positions.delete(first);
    }
  }

  getPosition(id: string | null | undefined): number {
    if (!id) return 0;
    return this.positions.get(id) ?? 0;
  }

  clearPosition(id: string | null | undefined) {
    if (id) this.positions.delete(id);
  }

  // Test/debug helper: reset all in-memory state.
  reset() {
    this.sources.clear();
    this.positions.clear();
    this.manualPaused.clear();
    this.activeId = null;
    this.seq = 0;
    this.emit();
  }
}

export const mediaPlaybackManager = new MediaPlaybackManager();
