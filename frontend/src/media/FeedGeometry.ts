export type MeasureResult = { fraction: number; centerGap: number };

// Use the original bounds when clipping. Clamping the origin first makes an
// item crossing the top/left edge appear more visible than it really is.
export function measureVisibleRect(x: number, y: number, width: number, height: number, winW: number, winH: number): MeasureResult {
  if (![x, y, width, height, winW, winH].every(Number.isFinite) || width <= 0 || height <= 0 || winW <= 0 || winH <= 0) {
    return { fraction: 0, centerGap: 9999 };
  }
  const left = Math.max(0, x);
  const right = Math.min(winW, x + width);
  const top = Math.max(0, y);
  const bottom = Math.min(winH, y + height);
  const visW = Math.max(0, right - left);
  const visH = Math.max(0, bottom - top);
  const fraction = Math.max(0, Math.min(1, (visW * visH) / (width * height)));
  if (!fraction) return { fraction: 0, centerGap: 9999 };
  return { fraction, centerGap: Math.hypot((left + right) / 2 - winW / 2, (top + bottom) / 2 - winH / 2) };
}
