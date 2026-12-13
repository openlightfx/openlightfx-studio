import type { RGB } from './scenes';

export type Channel = 'left' | 'center' | 'right' | 'surround-left' | 'surround-right' | 'ambient';
export type ChannelState = Partial<Record<Channel, RGB>>;
export interface TimedState {
  timeMs: number;
  channels: ChannelState;
}

const validateChannels = (channelSet: readonly Channel[]): void => {
  if (channelSet.length === 0 || new Set(channelSet).size !== channelSet.length)
    throw new RangeError('channel set must be nonempty and contain no duplicates');
};
const radiance = (state: ChannelState, channel: Channel): RGB => {
  const value = state[channel];
  if (
    !value ||
    value.length !== 3 ||
    !value.every((component) => Number.isFinite(component) && component >= 0)
  )
    throw new RangeError(`channel ${channel} requires explicit finite nonnegative RGB radiance`);
  return value;
};
const finiteSum = (a: number, b: number): number => {
  const result = a + b;
  if (!Number.isFinite(result)) throw new RangeError('metric accumulation overflow');
  return result;
};

/** Compare caller-selected actual layout channel IDs; omitted channels are invalid, never black. */
export function compareChannels(
  truth: readonly ChannelState[],
  estimate: readonly ChannelState[],
  channelSet: readonly Channel[],
  darknessFloor = 1e-6
) {
  validateChannels(channelSet);
  if (truth.length === 0 || truth.length !== estimate.length)
    throw new RangeError('trace lengths must be equal and nonempty');
  if (!Number.isFinite(darknessFloor) || darknessFloor <= 0)
    throw new RangeError('darknessFloor must be positive and finite');
  let absoluteSum = 0;
  let relativeSum = 0;
  let count = 0;
  let exactDarkCount = 0;
  const perChannel = Object.fromEntries(
    channelSet.map((channel) => [
      channel,
      {
        absoluteErrorSum: 0,
        relativeErrorSum: 0,
        evaluations: 0,
      },
    ])
  ) as Record<Channel, { absoluteErrorSum: number; relativeErrorSum: number; evaluations: number }>;
  for (let i = 0; i < truth.length; i++)
    for (const channel of channelSet)
      for (let c = 0; c < 3; c++) {
        const expected = radiance(truth[i], channel)[c];
        const actual = radiance(estimate[i], channel)[c];
        const absolute = Math.abs(actual - expected);
        const relative =
          expected === 0 && actual === 0
            ? 0
            : absolute / Math.max(Math.abs(expected), darknessFloor);
        if (!Number.isFinite(absolute) || !Number.isFinite(relative))
          throw new RangeError('metric arithmetic overflow');
        absoluteSum = finiteSum(absoluteSum, absolute);
        relativeSum = finiteSum(relativeSum, relative);
        count++;
        if (expected === 0 && actual === 0) exactDarkCount++;
        perChannel[channel].absoluteErrorSum = finiteSum(
          perChannel[channel].absoluteErrorSum,
          absolute
        );
        perChannel[channel].relativeErrorSum = finiteSum(
          perChannel[channel].relativeErrorSum,
          relative
        );
        perChannel[channel].evaluations++;
      }
  return {
    absoluteErrorMean: absoluteSum / count,
    relativeErrorMean: relativeSum / count,
    absoluteErrorSum: absoluteSum,
    relativeErrorSum: relativeSum,
    evaluations: count,
    exactDarkEvaluations: exactDarkCount,
    perChannel,
  };
}

/** Front/back and left/right axis-energy diagnostics; these are not layout channels. */
export function frontBackLeftRightAxisLeakage(
  state: Record<'front' | 'back' | 'left' | 'right', RGB>
) {
  const names = ['front', 'back', 'left', 'right'] as const;
  const values = Object.fromEntries(
    names.map((name) => {
      const rgb = state[name];
      if (rgb.length !== 3 || !rgb.every((v) => Number.isFinite(v) && v >= 0))
        throw new RangeError('axis radiance must be finite and nonnegative');
      return [name, rgb.reduce(finiteSum, 0)];
    })
  ) as Record<(typeof names)[number], number>;
  const frontBackTotal = finiteSum(values.front, values.back);
  const leftRightTotal = finiteSum(values.left, values.right);
  return {
    frontIntoBack: frontBackTotal ? values.back / frontBackTotal : 0,
    backIntoFront: frontBackTotal ? values.front / frontBackTotal : 0,
    leftIntoRight: leftRightTotal ? values.right / leftRightTotal : 0,
    rightIntoLeft: leftRightTotal ? values.left / leftRightTotal : 0,
    frontBackRadiance: frontBackTotal,
    leftRightRadiance: leftRightTotal,
  };
}

/** Adjacent change over a caller-declared span; no acceptance threshold is applied. */
export function stableSpanFlicker(
  samples: readonly TimedState[],
  stableRangeMs: readonly [number, number],
  channelSet: readonly Channel[]
) {
  validateChannels(channelSet);
  if (
    stableRangeMs.length !== 2 ||
    !stableRangeMs.every(Number.isFinite) ||
    stableRangeMs[0] >= stableRangeMs[1]
  )
    throw new RangeError('stable range must be finite and nonempty');
  for (let i = 0; i < samples.length; i++) {
    if (
      !Number.isFinite(samples[i].timeMs) ||
      (i > 0 && samples[i].timeMs <= samples[i - 1].timeMs)
    )
      throw new RangeError('sample timestamps must be finite and strictly chronological');
    for (const channel of channelSet) radiance(samples[i].channels, channel);
  }
  const selected = samples.filter(
    ({ timeMs }) => timeMs >= stableRangeMs[0] && timeMs < stableRangeMs[1]
  );
  if (selected.length < 2)
    return {
      rmsAdjacentChange: null,
      maxAbsoluteChange: null,
      adjacentComparisons: 0,
      componentEvaluations: 0,
      sampleCount: selected.length,
      sufficientEvidence: false,
    };
  let squaredChangeSum = 0;
  let componentEvaluations = 0;
  let maxAbsoluteChange = 0;
  for (let i = 1; i < selected.length; i++)
    for (const channel of channelSet)
      for (let c = 0; c < 3; c++) {
        const change =
          radiance(selected[i].channels, channel)[c] -
          radiance(selected[i - 1].channels, channel)[c];
        const square = change * change;
        if (!Number.isFinite(square)) throw new RangeError('flicker arithmetic overflow');
        squaredChangeSum = finiteSum(squaredChangeSum, square);
        maxAbsoluteChange = Math.max(maxAbsoluteChange, Math.abs(change));
        componentEvaluations++;
      }
  return {
    rmsAdjacentChange: Math.sqrt(squaredChangeSum / componentEvaluations),
    maxAbsoluteChange,
    adjacentComparisons: selected.length - 1,
    componentEvaluations,
    sampleCount: selected.length,
    sufficientEvidence: true,
  };
}

/** Maximum dynamic-programming table cells accepted by event matching, including boundary rows/columns. */
export const MAX_EVENT_MATCHING_CELLS = 100_000;

/**
 * Order-preserving maximum-cardinality pairing, then minimum total absolute lag; no tolerance.
 * Inputs above MAX_EVENT_MATCHING_CELLS table cells are rejected before allocating any matrices.
 */
export function compareEventTimes(truthMs: readonly number[], estimateMs: readonly number[]) {
  const chronological = (times: readonly number[]) =>
    times.every((time, i) => Number.isFinite(time) && (i === 0 || time > times[i - 1]));
  if (!chronological(truthMs) || !chronological(estimateMs))
    throw new RangeError('event times must be finite and strictly chronological');
  const n = truthMs.length;
  const m = estimateMs.length;
  const cellCount = (n + 1) * (m + 1);
  if (!Number.isSafeInteger(cellCount) || cellCount > MAX_EVENT_MATCHING_CELLS)
    throw new RangeError(`event matching exceeds ${MAX_EVENT_MATCHING_CELLS} table cells`);
  if (n === 0 || m === 0)
    return {
      matches: [],
      missingTruthEventsMs: [...truthMs],
      unmatchedEstimateEventsMs: [...estimateMs],
      eventEvaluations: n + m,
    };
  // Dynamic programming maximizes pair count, then minimizes total absolute lag.
  const cost = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0) as number[]);
  const matches = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0) as number[]);
  const choice = Array.from({ length: n + 1 }, () => Array(m + 1).fill('') as string[]);
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const options = [
        { count: matches[i - 1][j], lag: cost[i - 1][j], action: 'truth' },
        { count: matches[i][j - 1], lag: cost[i][j - 1], action: 'estimate' },
        {
          count: matches[i - 1][j - 1] + 1,
          lag: finiteSum(cost[i - 1][j - 1], Math.abs(truthMs[i - 1] - estimateMs[j - 1])),
          action: 'pair',
        },
      ];
      const rank = { pair: 0, truth: 1, estimate: 2 };
      options.sort(
        (a, b) =>
          b.count - a.count ||
          a.lag - b.lag ||
          rank[a.action as keyof typeof rank] - rank[b.action as keyof typeof rank]
      );
      const best = options[0];
      matches[i][j] = best.count;
      cost[i][j] = best.lag;
      choice[i][j] = best.action;
    }
  const pairs: [number, number][] = [];
  let i = n,
    j = m;
  while (i && j) {
    const action = choice[i][j];
    if (action === 'pair') {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (action === 'truth') i--;
    else j--;
  }
  pairs.reverse();
  const usedTruth = new Set(pairs.map(([ti]) => ti));
  const usedEstimate = new Set(pairs.map(([, ei]) => ei));
  return {
    matches: pairs.map(([ti, ei]) => ({
      estimatedTimeMs: estimateMs[ei],
      truthTimeMs: truthMs[ti],
      lagMs: estimateMs[ei] - truthMs[ti],
    })),
    missingTruthEventsMs: truthMs.filter((_, index) => !usedTruth.has(index)),
    unmatchedEstimateEventsMs: estimateMs.filter((_, index) => !usedEstimate.has(index)),
    eventEvaluations: n + m,
  };
}
