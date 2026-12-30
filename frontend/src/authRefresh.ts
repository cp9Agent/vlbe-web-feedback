// GET-only profile refresh. Non-idempotent operations are intentionally not retried.
type RefreshResult<T> =
  | { kind: "success"; user: T }
  | { kind: "unauthorized" | "unavailable" | "stale" };

export async function refreshAuthenticatedUser<T>(
  request: (signal: AbortSignal) => Promise<T>,
  currentGeneration: () => number,
  options: { timeoutMs?: number; delays?: number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<RefreshResult<T>> {
  const generation = currentGeneration();
  const delays = options.delays ?? [250, 1000];
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (currentGeneration() !== generation) return { kind: "stale" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
    try {
      const user = await request(controller.signal);
      return currentGeneration() === generation ? { kind: "success", user } : { kind: "stale" };
    } catch (error) {
      if (currentGeneration() !== generation) return { kind: "stale" };
      const status = (error as { status?: number } | null)?.status;
      if (status === 401) return { kind: "unauthorized" };
      if (status !== undefined && status < 500 && status !== 408 && status !== 429) {
        return { kind: "unavailable" };
      }
      if (attempt === delays.length) return { kind: "unavailable" };
    } finally {
      clearTimeout(timer);
    }
    await sleep(delays[attempt]);
  }
  return { kind: "unavailable" };
}
