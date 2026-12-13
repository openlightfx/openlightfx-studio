import { describe, expect, it } from 'vitest';
import {
  compareChannels,
  compareEventTimes,
  frontBackLeftRightAxisLeakage,
  MAX_EVENT_MATCHING_CELLS,
  stableSpanFlicker,
  type Channel,
  type ChannelState,
} from '../fixtures/illumination/metrics';

const layouts: Record<string, readonly Channel[]> = {
  ambient: ['ambient'],
  '2.0': ['left', 'right'],
  '3.0': ['left', 'center', 'right'],
  '5.0': ['left', 'center', 'right', 'surround-left', 'surround-right'],
};
const stateFor = (
  channels: readonly Channel[],
  color: readonly [number, number, number]
): ChannelState => Object.fromEntries(channels.map((channel) => [channel, color]));
const front = stateFor(layouts['5.0'], [1, 0.5, 0.25]);
const dark = stateFor(layouts['5.0'], [0, 0, 0]);

describe('ILLUM-001 transparent comparison metrics', () => {
  it('compares explicit actual channel IDs for all four layouts', () => {
    for (const [layout, channelSet] of Object.entries(layouts)) {
      const exact = compareChannels(
        [stateFor(channelSet, [1, 0.5, 0.25])],
        [stateFor(channelSet, [1, 0.5, 0.25])],
        channelSet
      );
      expect(exact.absoluteErrorMean, layout).toBe(0);
      expect(exact.evaluations, layout).toBe(channelSet.length * 3);
      expect(Object.keys(exact.perChannel).sort(), layout).toEqual([...channelSet].sort());
    }
    const scaled = compareChannels(
      [front],
      [stateFor(layouts['5.0'], [2, 1, 0.5])],
      layouts['5.0']
    );
    expect(scaled.absoluteErrorMean).toBeCloseTo((1 + 0.5 + 0.25) / 3);
    expect(scaled.relativeErrorMean).toBeCloseTo(1);
  });

  it('requires explicit zeros for intentional black and rejects missing channels and empty traces', () => {
    const black = compareChannels([dark], [dark], layouts['5.0']);
    expect(black.relativeErrorMean).toBe(0);
    expect(black.exactDarkEvaluations).toBe(15);
    expect(() => compareChannels([], [], layouts['5.0'])).toThrow(RangeError);
    expect(() => compareChannels([{}], [{}], layouts['5.0'])).toThrow(RangeError);
    expect(() => compareChannels([front], [{}], layouts['5.0'])).toThrow(RangeError);
    expect(() => compareChannels([front], [front], [])).toThrow(RangeError);
    expect(() => compareChannels([front], [front], ['left', 'left'])).toThrow(RangeError);
  });

  it('keeps canonical directional-axis diagnostics separately named from layout channels', () => {
    const zero = [0, 0, 0] as const;
    expect(
      frontBackLeftRightAxisLeakage({ front: [1, 0.5, 0.25], back: zero, left: zero, right: zero })
        .frontIntoBack
    ).toBe(0);
    expect(
      frontBackLeftRightAxisLeakage({ front: zero, back: [1, 0.5, 0.25], left: zero, right: zero })
        .backIntoFront
    ).toBe(0);
    const swapped = frontBackLeftRightAxisLeakage({
      front: zero,
      back: [1, 0.5, 0.25],
      left: zero,
      right: [0.1, 0.2, 0.3],
    });
    expect(swapped.frontIntoBack).toBe(1);
    expect(swapped.leftIntoRight).toBe(1);
    expect(() =>
      frontBackLeftRightAxisLeakage({
        front: [Number.MAX_VALUE, Number.MAX_VALUE, 0],
        back: zero,
        left: zero,
        right: zero,
      })
    ).toThrow(RangeError);
  });

  it('reports signed event lag with order-preserving minimum-lag matching and no tolerance', () => {
    expect(compareEventTimes([100, 200, 300], [125, 350])).toEqual({
      matches: [
        { estimatedTimeMs: 125, truthTimeMs: 100, lagMs: 25 },
        { estimatedTimeMs: 350, truthTimeMs: 300, lagMs: 50 },
      ],
      missingTruthEventsMs: [200],
      unmatchedEstimateEventsMs: [],
      eventEvaluations: 5,
    });
    expect(compareEventTimes([0, 10], [0, 6]).matches).toEqual([
      { estimatedTimeMs: 0, truthTimeMs: 0, lagMs: 0 },
      { estimatedTimeMs: 6, truthTimeMs: 10, lagMs: -4 },
    ]);
    expect(compareEventTimes([], [50]).unmatchedEstimateEventsMs).toEqual([50]);
    expect(() => compareEventTimes([2, 1], [1])).toThrow(RangeError);
    expect(() => compareEventTimes([Number.NaN], [])).toThrow(RangeError);
  });

  it('bounds event matcher matrix allocation and handles empty traces without allocating', () => {
    expect(MAX_EVENT_MATCHING_CELLS).toBe(100_000);
    expect(compareEventTimes([], [])).toEqual({
      matches: [],
      missingTruthEventsMs: [],
      unmatchedEstimateEventsMs: [],
      eventEvaluations: 0,
    });
    const truthAtLimit = Array.from({ length: 99 }, (_, index) => index * 2);
    const estimateAtLimit = Array.from({ length: 999 }, (_, index) => index * 2);
    expect(compareEventTimes(truthAtLimit, estimateAtLimit).matches).toHaveLength(99);
    expect(() =>
      compareEventTimes(
        Array.from({ length: 100 }, (_, index) => index * 2),
        Array.from({ length: 1000 }, (_, index) => index * 2)
      )
    ).toThrow(RangeError);
  });

  it('returns insufficient evidence for fewer than two flicker samples', () => {
    const one = stableSpanFlicker([{ timeMs: 100, channels: front }], [0, 200], layouts['5.0']);
    expect(one.sufficientEvidence).toBe(false);
    expect(one.rmsAdjacentChange).toBeNull();
    expect(one.maxAbsoluteChange).toBeNull();
    const stable = [0, 100, 200].map((timeMs) => ({ timeMs, channels: front }));
    expect(stableSpanFlicker(stable, [0, 300], layouts['5.0']).rmsAdjacentChange).toBe(0);
    const flickering = [front, stateFor(layouts['5.0'], [2, 0.5, 0.25]), front].map(
      (channels, i) => ({ timeMs: i * 100, channels })
    );
    const result = stableSpanFlicker(flickering, [0, 300], layouts['5.0']);
    expect(result.maxAbsoluteChange).toBe(1);
    expect(result.rmsAdjacentChange).toBeGreaterThan(0);
    expect(result.componentEvaluations).toBe(30);
  });

  it('rejects invalid time order/ranges, missing flicker values, and arithmetic overflow', () => {
    expect(() =>
      stableSpanFlicker(
        [
          { timeMs: 1, channels: front },
          { timeMs: 1, channels: front },
        ],
        [0, 2],
        layouts['5.0']
      )
    ).toThrow(RangeError);
    expect(() =>
      stableSpanFlicker([{ timeMs: Infinity, channels: front }], [0, 2], layouts['5.0'])
    ).toThrow(RangeError);
    expect(() => stableSpanFlicker([], [2, 2], layouts['5.0'])).toThrow(RangeError);
    expect(() => stableSpanFlicker([{ timeMs: 1, channels: {} }], [0, 2], layouts['5.0'])).toThrow(
      RangeError
    );
    const huge = stateFor(layouts['5.0'], [Number.MAX_VALUE, 0, 0]);
    expect(() =>
      compareChannels([huge], [stateFor(layouts['5.0'], [0, 0, 0])], layouts['5.0'])
    ).toThrow(RangeError);
    expect(() =>
      stableSpanFlicker(
        [
          { timeMs: 0, channels: huge },
          { timeMs: 1, channels: stateFor(layouts['5.0'], [0, 0, 0]) },
        ],
        [0, 2],
        layouts['5.0']
      )
    ).toThrow(RangeError);
  });
});
