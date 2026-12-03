/**
 * Runs `fn` over `items` with at most `limit` calls in flight, keeping the order of results and
 * never rejecting (each result is a PromiseSettledResult, like Promise.allSettled).
 *
 * Used for AI-backed lookups fanned out from one tap (#78): every call now holds its cost before
 * the caps are read, and other in-flight holds count against the caller's own day, so a wide
 * burst could refuse a demo visitor ($0.10 a day) where a narrow one goes through.
 */
export async function mapSettledWithLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i], i) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  };
  const width = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}
