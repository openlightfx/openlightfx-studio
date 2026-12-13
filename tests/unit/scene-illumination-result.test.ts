import { expect } from 'vitest';
import { newTrackFromMovie, sampleChannel } from '$lib/domain';
import type { SceneIlluminationReviewDraft, SceneIlluminationReviewResult } from '$lib/api/types';
import { requirement } from '../harness/requirement';
import {
  createSceneIlluminationIdempotencyKey,
  parseSceneIlluminationReviewDraft,
  parseSceneIlluminationReviewResult,
  planSceneIlluminationMerge,
  validateSceneIlluminationReviewResult,
} from '$lib/domain/scene-illumination';

const selected = [{ startMs: 1000, endMs: 5000 }];
const serverTrackRevision = '2026-12-10T18:00:00.0000000Z';

function draft(
  overrides: Partial<SceneIlluminationReviewDraft> = {}
): SceneIlluminationReviewDraft {
  return {
    reviewState: 'scene-evidence',
    applyAllowed: false,
    applyEligible: false,
    partialOptInRequired: false,
    intent: 'private',
    warning: 'Controlled test result',
    itemId: 'movie-1',
    trackId: 'track-1',
    trackRevision: serverTrackRevision,
    layout: 'LAYOUT_2_0',
    sourceRevision: 'a'.repeat(64),
    boundaryRevision: 'b'.repeat(64),
    profileId: 'limo-test',
    modelManifestDigest: 'c'.repeat(64),
    inputHdr: false,
    inputColorTransfer: 'bt709',
    inputToneMap: 'none',
    artifactSha256: 'd'.repeat(64),
    projectionVersion: 'projection-test',
    bakeVersion: 'bake-test',
    selectionReason: 'controlled fixture',
    selectedScenes: selected,
    supportedRangesMs: [{ ...selected[0], reason: 'observed support' }],
    coverage: [{ ...selected[0], status: 'worker-reported', reason: 'complete' }],
    unresolvedRanges: [],
    generatedKeyframes: [
      {
        id: 'generated-1',
        channelId: 'left',
        timestampMs: 2000,
        r: 220,
        g: 100,
        b: 40,
        brightness: 70,
        transitionMs: 0,
        powerOn: true,
      },
    ],
    resultRevision: 'result-revision-1',
    ...overrides,
  };
}

function mergedResult(
  overrides: Partial<SceneIlluminationReviewResult> = {}
): SceneIlluminationReviewResult {
  const applyEligible = overrides.applyEligible ?? true;
  const partialOptInRequired = overrides.partialOptInRequired ?? false;
  return {
    reviewState:
      overrides.reviewState ??
      (applyEligible ? (partialOptInRequired ? 'ready_partial' : 'ready') : 'review_only'),
    applyAllowed: overrides.applyAllowed ?? applyEligible,
    applyEligible,
    partialOptInRequired,
    warning: 'Merged track-ready evidence.',
    itemId: 'movie-1',
    trackId: 'track-1',
    trackRevision: serverTrackRevision,
    intent: 'private',
    layout: 'LAYOUT_2_0',
    sourceRevision: 'a'.repeat(64),
    boundaryRevision: 'b'.repeat(64),
    profileId: 'limo-test',
    modelManifestDigest: 'c'.repeat(64),
    inputHdr: false,
    inputColorTransfer: 'bt709',
    inputToneMap: 'none',
    selectedScenes: selected,
    coverage: [{ ...selected[0], status: 'covered', reason: 'complete' }],
    supportedRangesMs: [{ ...selected[0], reason: 'observed support' }],
    workerUnresolvedRangesMs: [],
    unresolvedRanges: [],
    generatedKeyframes: draft().generatedKeyframes,
    sceneDetails: [draft()],
    resultRevision: 'merged-revision-1',
    ...overrides,
  };
}

function mergedResultFromDraft(
  detail: SceneIlluminationReviewDraft
): SceneIlluminationReviewResult {
  const partialOptInRequired = detail.partialOptInRequired || detail.unresolvedRanges.length > 0;
  return mergedResult({
    reviewState: partialOptInRequired ? 'ready_partial' : 'ready',
    partialOptInRequired,
    itemId: detail.itemId,
    trackId: detail.trackId,
    trackRevision: detail.trackRevision,
    intent: detail.intent,
    layout: detail.layout,
    sourceRevision: detail.sourceRevision,
    boundaryRevision: detail.boundaryRevision,
    profileId: detail.profileId,
    modelManifestDigest: detail.modelManifestDigest,
    selectedScenes: detail.selectedScenes,
    coverage: detail.coverage,
    supportedRangesMs: detail.supportedRangesMs,
    unresolvedRanges: detail.unresolvedRanges,
    generatedKeyframes: detail.generatedKeyframes,
    sceneDetails: [detail],
    resultRevision: detail.resultRevision,
  });
}

const context = {
  jobId: 'job-1',
  itemId: 'movie-1',
  trackId: 'track-1',
  layout: 'LAYOUT_2_0',
  channelIds: ['left', 'right'],
  sourceRevision: 'a'.repeat(64),
  boundaryRevision: 'b'.repeat(64),
  trackRevision: serverTrackRevision,
  localTrackRevision: 'local-rev-1',
  selectedScenes: selected,
  movieDurationMs: 10_000,
  trackDurationMs: 10_000,
};

requirement(
  'ILLUM-006 @unit contract-derived review drafts parse worker-reported support and reject invalid keyframes',
  () => {
    const good = draft();
    expect(parseSceneIlluminationReviewDraft(good)).toEqual(good);
    expect(parseSceneIlluminationReviewDraft({ ...good, sourceRevision: '' })).toBeNull();
    expect(parseSceneIlluminationReviewDraft({ ...good, coverage: [] })).toBeNull();
    expect(parseSceneIlluminationReviewDraft({ ...good, supportedRangesMs: [] })).toBeNull();
    expect(
      parseSceneIlluminationReviewDraft({
        ...good,
        generatedKeyframes: [{ ...good.generatedKeyframes[0], timestampMs: 6000 }],
      })
    ).toBeNull();
    expect(
      parseSceneIlluminationReviewDraft({
        ...good,
        generatedKeyframes: [good.generatedKeyframes[0], good.generatedKeyframes[0]],
      })
    ).toBeNull();
  }
);

requirement(
  'ILLUM-006 @unit merged contract parses and validates multiple evidence windows per selected scene',
  () => {
    const firstWindow = draft({
      resultRevision: 'evidence-window-1',
      supportedRangesMs: [{ startMs: 1000, endMs: 1500, reason: 'evidence window one' }],
      generatedKeyframes: [
        { ...draft().generatedKeyframes[0], id: 'window-one', timestampMs: 1100 },
      ],
    });
    const secondWindow = draft({
      resultRevision: 'evidence-window-2',
      supportedRangesMs: [{ startMs: 4000, endMs: 4500, reason: 'evidence window two' }],
      generatedKeyframes: [
        { ...draft().generatedKeyframes[0], id: 'window-two', timestampMs: 4100 },
      ],
    });
    const result = mergedResult({
      partialOptInRequired: true,
      coverage: [{ startMs: 1000, endMs: 5000, status: 'partial', reason: 'two evidence windows' }],
      supportedRangesMs: [
        { startMs: 1000, endMs: 1500, reason: 'window one' },
        { startMs: 4000, endMs: 4500, reason: 'window two' },
      ],
      unresolvedRanges: [{ startMs: 1500, endMs: 4000, reason: 'evidence gap' }],
      generatedKeyframes: [...firstWindow.generatedKeyframes, ...secondWindow.generatedKeyframes],
      sceneDetails: [firstWindow, secondWindow],
    });
    expect(parseSceneIlluminationReviewResult(result)).toEqual(result);
    expect(validateSceneIlluminationReviewResult(result, context, false)).toMatch(/opt in/i);
    expect(validateSceneIlluminationReviewResult(result, context, true)).toBeNull();
    expect(
      validateSceneIlluminationReviewResult(
        { ...result, sourceRevision: 'e'.repeat(64) },
        context,
        true
      )
    ).toContain('movie source');
    expect(
      validateSceneIlluminationReviewResult(
        { ...result, trackRevision: 'stale-server-revision' },
        context,
        true
      )
    ).toContain('saved track');
    expect(
      validateSceneIlluminationReviewResult(
        { ...result, supportedRangesMs: [{ startMs: 9000, endMs: 9500, reason: 'outside' }] },
        context,
        true
      )
    ).toContain('selected scene bounds');
    expect(
      validateSceneIlluminationReviewResult(
        { ...result, applyAllowed: false, applyEligible: false },
        context,
        true
      )
    ).toContain('backend did not authorize');
    const deniedPartial = mergedResult({
      reviewState: 'ready_partial',
      partialOptInRequired: true,
      applyAllowed: false,
      applyEligible: false,
      unresolvedRanges: [{ startMs: 2000, endMs: 3000, reason: 'denied partial range' }],
    });
    expect(validateSceneIlluminationReviewResult(deniedPartial, context, true)).toContain(
      'backend did not authorize'
    );

    const track = newTrackFromMovie('movie-1', 'Test', 10_000, 'LAYOUT_2_0');
    const plan = planSceneIlluminationMerge(track, result, 200);
    expect(plan.keyframes.map((frame) => frame.timestampMs)).toEqual([1100, 1500, 4100, 4500]);
    const applied = { ...track, keyframes: [...track.keyframes, ...plan.keyframes] };
    const originalSample = (timeMs: number) => sampleChannel(track.keyframes, timeMs);
    const appliedSample = (timeMs: number) => sampleChannel(applied.keyframes, timeMs);
    for (const timeMs of [0, 999, 1500, 2000, 3999, 4500, 7000, 9999])
      expect(appliedSample(timeMs)).toEqual(originalSample(timeMs));
    expect(appliedSample(1200).r).toBe(220);
    expect(appliedSample(4200).r).toBe(220);
  }
);

requirement(
  'ILLUM-006 @unit shorter imported track clips every cue and restore to metadata duration',
  () => {
    const selectedScenes = [{ startMs: 0, endMs: 10_000 }];
    const result = mergedResult({
      reviewState: 'ready_partial',
      partialOptInRequired: true,
      selectedScenes,
      coverage: [{ ...selectedScenes[0], status: 'partial', reason: 'short track window' }],
      supportedRangesMs: [{ startMs: 3000, endMs: 6000, reason: 'supported across track end' }],
      unresolvedRanges: [
        { startMs: 0, endMs: 3000, reason: 'before support' },
        { startMs: 6000, endMs: 10_000, reason: 'after support' },
      ],
      generatedKeyframes: [3000, 4500, 5500].map((timestampMs) => ({
        ...draft().generatedKeyframes[0],
        id: `cue-${timestampMs}`,
        timestampMs,
      })),
    });
    const shortTrack = {
      ...newTrackFromMovie('movie-1', 'Test', 10_000, 'LAYOUT_2_0'),
      metadata: {
        ...newTrackFromMovie('movie-1', 'Test', 10_000, 'LAYOUT_2_0').metadata,
        durationMs: 5000,
      },
    };
    const shortContext = {
      ...context,
      selectedScenes,
      trackDurationMs: 5000,
    };
    expect(validateSceneIlluminationReviewResult(result, shortContext, true)).toBeNull();
    const plan = planSceneIlluminationMerge(shortTrack, result, 200);
    expect(plan.keyframes.map((frame) => frame.timestampMs)).toEqual([3000, 4500, 5000]);
    expect(
      plan.keyframes.every((frame) => frame.timestampMs <= shortTrack.metadata.durationMs)
    ).toBe(true);
    const applied = { ...shortTrack, keyframes: [...shortTrack.keyframes, ...plan.keyframes] };
    for (const timeMs of [0, 2999, 5000, 5001, 6000, 9999])
      expect(sampleChannel(applied.keyframes, timeMs)).toEqual(
        sampleChannel(shortTrack.keyframes, timeMs)
      );
    expect(sampleChannel(applied.keyframes, 4500).r).toBe(220);
  }
);

requirement(
  'ILLUM-006 @unit playback transitions reject bounded patches without changing outside samples',
  () => {
    const base = newTrackFromMovie('movie-1', 'Test', 10_000, 'LAYOUT_2_0');
    const track = {
      ...base,
      keyframes: [
        {
          id: 'left-start',
          channelId: 'left',
          timestampMs: 0,
          colorMode: 'RGB' as const,
          color: { r: 0, g: 0, b: 0 },
          colorTemperature: 0,
          brightness: 0,
          transitionMs: 0,
          interpolation: 'STEP' as const,
          powerOn: true,
        },
        {
          id: 'left-transition',
          channelId: 'left',
          timestampMs: 1000,
          colorMode: 'RGB' as const,
          color: { r: 100, g: 0, b: 0 },
          colorTemperature: 0,
          brightness: 100,
          transitionMs: 1000,
          interpolation: 'LINEAR' as const,
          powerOn: true,
        },
      ],
    };
    const result = mergedResult({
      selectedScenes: [{ startMs: 0, endMs: 2000 }],
      supportedRangesMs: [
        { startMs: 100, endMs: 200, reason: 'ends inside linear transition' },
        { startMs: 300, endMs: 400, reason: 'inside linear transition' },
        { startMs: 900, endMs: 1100, reason: 'starts inside and crosses transition end' },
      ],
      unresolvedRanges: [
        { startMs: 0, endMs: 100, reason: 'before evidence' },
        { startMs: 200, endMs: 300, reason: 'first gap' },
        { startMs: 400, endMs: 900, reason: 'second gap' },
        { startMs: 1100, endMs: 2000, reason: 'after evidence' },
      ],
      coverage: [{ startMs: 0, endMs: 2000, status: 'partial', reason: 'transition test' }],
      generatedKeyframes: [100, 300, 900].map((timestampMs) => ({
        ...draft().generatedKeyframes[0],
        id: `transition-${timestampMs}`,
        timestampMs,
      })),
    });
    const before = (timeMs: number) => sampleChannel(track.keyframes, timeMs);
    const plan = planSceneIlluminationMerge(track, result, 0);
    expect(plan.keyframes).toEqual([]);
    expect(plan.skippedUnsafeRanges).toBe(3);
    for (const timeMs of [
      0, 99, 100, 199, 200, 300, 399, 400, 700, 899, 900, 999, 1000, 1100, 1500,
    ])
      expect(sampleChannel([...track.keyframes, ...plan.keyframes], timeMs)).toEqual(
        before(timeMs)
      );
  }
);

requirement(
  'ILLUM-006 @unit bounded patch restores original sampled playback after supported spans',
  () => {
    const created = newTrackFromMovie('movie-1', 'Test', 10_000, 'LAYOUT_2_0');
    const track = {
      ...created,
      keyframes: [
        {
          id: 'left-original',
          channelId: 'left',
          timestampMs: 0,
          colorMode: 'RGB' as const,
          color: { r: 10, g: 20, b: 30 },
          colorTemperature: 0,
          brightness: 40,
          transitionMs: 0,
          interpolation: 'STEP' as const,
          powerOn: true,
        },
        {
          id: 'left-original-late',
          channelId: 'left',
          timestampMs: 7000,
          colorMode: 'RGB' as const,
          color: { r: 200, g: 100, b: 50 },
          colorTemperature: 0,
          brightness: 70,
          transitionMs: 0,
          interpolation: 'STEP' as const,
          powerOn: true,
        },
        {
          id: 'right-original',
          channelId: 'right',
          timestampMs: 0,
          colorMode: 'RGB' as const,
          color: { r: 5, g: 10, b: 15 },
          colorTemperature: 0,
          brightness: 25,
          transitionMs: 0,
          interpolation: 'STEP' as const,
          powerOn: true,
        },
      ],
    };
    const oneMillisecond = draft({
      selectedScenes: [{ startMs: 3000, endMs: 6000 }],
      supportedRangesMs: [{ startMs: 3000, endMs: 3001, reason: 'one observed worker timestamp' }],
      coverage: [
        { startMs: 3000, endMs: 6000, status: 'partial', reason: 'sparse observed point' },
      ],
      partialOptInRequired: true,
      unresolvedRanges: [
        { startMs: 3001, endMs: 6000, reason: 'no temporal support after sample' },
      ],
      generatedKeyframes: [
        {
          id: 'sample',
          channelId: 'left',
          timestampMs: 3000,
          r: 255,
          g: 0,
          b: 0,
          brightness: 90,
          transitionMs: 0,
          powerOn: true,
        },
      ],
    });
    const unsafe = planSceneIlluminationMerge(track, mergedResultFromDraft(oneMillisecond), 200);
    expect(unsafe.keyframes).toEqual([]);
    expect(unsafe.skippedUnsafeRanges).toBe(1);

    const wideSupport = draft({
      selectedScenes: [{ startMs: 3000, endMs: 6000 }],
      supportedRangesMs: [{ startMs: 3000, endMs: 5000, reason: 'observed support window' }],
      coverage: [
        { startMs: 3000, endMs: 6000, status: 'partial', reason: 'remaining range unresolved' },
      ],
      partialOptInRequired: true,
      unresolvedRanges: [{ startMs: 5000, endMs: 6000, reason: 'no worker support' }],
      generatedKeyframes: [
        {
          id: 'sample',
          channelId: 'left',
          timestampMs: 3000,
          r: 255,
          g: 0,
          b: 0,
          brightness: 90,
          transitionMs: 0,
          powerOn: true,
        },
      ],
    });
    const plan = planSceneIlluminationMerge(track, mergedResultFromDraft(wideSupport), 200);
    expect(plan.keyframes).toHaveLength(2); // generated sample plus original-state restore
    expect(plan.keyframes.map((frame) => frame.timestampMs)).toEqual([3000, 5000]);
    expect(plan.keyframes[1]).toMatchObject({
      color: { r: 10, g: 20, b: 30 },
      brightness: 40,
      interpolation: 'STEP',
    });
    const applied = { ...track, keyframes: [...track.keyframes, ...plan.keyframes] };
    for (const timeMs of [0, 1000, 2999, 5000, 5001, 6000, 9000])
      expect(
        sampleChannel(
          applied.keyframes.filter((frame) => frame.channelId === 'left'),
          timeMs
        )
      ).toEqual(
        sampleChannel(
          track.keyframes.filter((frame) => frame.channelId === 'left'),
          timeMs
        )
      );
    expect(
      sampleChannel(
        applied.keyframes.filter((frame) => frame.channelId === 'left'),
        3000
      ).r
    ).toBe(255);
  }
);

requirement(
  'ILLUM-006 @unit exact same-lane timestamp collisions remain forbidden with zero spacing',
  () => {
    const track = newTrackFromMovie('movie-1', 'Test', 10_000, 'LAYOUT_2_0');
    const output = draft({
      selectedScenes: [{ startMs: 0, endMs: 9000 }],
      supportedRangesMs: [{ startMs: 0, endMs: 9000, reason: 'wide support' }],
      generatedKeyframes: [
        {
          id: 'exact',
          channelId: 'left',
          timestampMs: 0,
          r: 255,
          g: 0,
          b: 0,
          brightness: 90,
          transitionMs: 0,
          powerOn: true,
        },
      ],
    });
    const withExisting = {
      ...track,
      keyframes: [
        {
          id: 'manual-at-zero',
          channelId: 'left',
          timestampMs: 0,
          colorMode: 'RGB' as const,
          color: { r: 0, g: 0, b: 0 },
          colorTemperature: 0,
          brightness: 0,
          transitionMs: 0,
          interpolation: 'STEP' as const,
          powerOn: true,
        },
      ],
    };
    const plan = planSceneIlluminationMerge(withExisting, mergedResultFromDraft(output), 0);
    expect(plan.skippedCollisions).toBe(1);
    expect(plan.keyframes).toEqual([]);
  }
);

requirement(
  'ILLUM-006 @unit idempotency keys use secure random bytes without requiring randomUUID',
  () => expect(createSceneIlluminationIdempotencyKey()).toMatch(/^[0-9a-f]{32}$/)
);
