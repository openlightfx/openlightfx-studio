export interface SceneDensityMark {
  key: string;
  timeMs: number;
  source: 'cut' | 'marker';
  id: string;
}

export interface SceneDensityOptions {
  /** Minimum pixels between detected-cut handles (default 8). */
  minHandlePx?: number;
  /** Lane guides appear only when a cut is at least this far from its neighbors (default 8 px). */
  minGuidePx?: number;
  /** Optional cap on detected-cut handles in the visible window (none by default). */
  maxHandles?: number;
  selectedId?: string | null;
  draggingKey?: string | null;
}

/**
 * Choose which scene marks to draw. Manual markers, the selection, and the
 * mark being dragged always stay. Detected cuts collapse into one handle per
 * pixel bucket, and lane-crossing guides are omitted while those cuts are dense.
 */
export function presentSceneMarks<T extends SceneDensityMark>(
  marks: readonly T[],
  pxPerMs: number,
  viewStartMs: number,
  viewEndMs: number,
  options: SceneDensityOptions = {}
): Array<T & { guide: boolean; cluster: number }> {
  if (!Number.isFinite(pxPerMs) || pxPerMs <= 0) return [];
  const minHandlePx = options.minHandlePx ?? 8;
  const minGuidePx = options.minGuidePx ?? 8;
  const maxHandles = options.maxHandles ?? Number.POSITIVE_INFINITY;
  const start = Number.isFinite(viewStartMs) ? Math.min(viewStartMs, viewEndMs) : 0;
  const end = Number.isFinite(viewEndMs) ? Math.max(viewStartMs, viewEndMs) : start;
  const pinned = (mark: T) =>
    mark.source === 'marker' || mark.id === options.selectedId || mark.key === options.draggingKey;
  const inView = marks.filter(
    (mark) => pinned(mark) || (mark.timeMs >= start && mark.timeMs <= end)
  );
  const forced = inView.filter(pinned);
  const cuts = inView
    .filter((mark) => mark.source === 'cut' && !pinned(mark))
    .sort((a, b) => a.timeMs - b.timeMs || a.key.localeCompare(b.key));
  const viewPx = Math.max(1, (end - start) * pxPerMs);
  const handlePx =
    cuts.length > maxHandles ? Math.max(minHandlePx, viewPx / maxHandles) : minHandlePx;
  const buckets: T[][] = [];
  for (const cut of cuts) {
    const last = buckets.at(-1);
    if (!last || (cut.timeMs - last[0].timeMs) * pxPerMs >= handlePx) buckets.push([cut]);
    else last.push(cut);
  }
  const presented = [
    ...forced.map((mark) => ({ ...mark, guide: true, cluster: 1 })),
    ...buckets.map((bucket) => {
      const lead = bucket[Math.floor((bucket.length - 1) / 2)];
      return { ...lead, guide: false, cluster: bucket.length };
    }),
  ].sort((a, b) => a.timeMs - b.timeMs || a.key.localeCompare(b.key));
  return presented.map((mark, index) => {
    if (mark.source === 'marker' || mark.id === options.selectedId) return { ...mark, guide: true };
    const previous = presented[index - 1];
    const next = presented[index + 1];
    const previousGap = previous
      ? (mark.timeMs - previous.timeMs) * pxPerMs
      : Number.POSITIVE_INFINITY;
    const nextGap = next ? (next.timeMs - mark.timeMs) * pxPerMs : Number.POSITIVE_INFINITY;
    return {
      ...mark,
      guide: mark.cluster === 1 && previousGap >= minGuidePx && nextGap >= minGuidePx,
    };
  });
}
