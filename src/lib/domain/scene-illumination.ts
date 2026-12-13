import type {
  GeneratedKeyframe,
  SceneIlluminationReviewDraft,
  SceneIlluminationReviewResult,
  SceneIlluminationSelection,
} from '$lib/api/types';
import type { Keyframe, Track } from './types';
import { sampleChannel } from './sample';

export interface SceneIlluminationResultContext {
  jobId: string;
  itemId: string;
  trackId: string;
  layout: string;
  channelIds: string[];
  sourceRevision: string;
  boundaryRevision: string;
  /** Persisted plugin UpdatedAt, not a local content hash. */
  trackRevision: string;
  /** Local authored snapshot token used only to detect editor changes after submission. */
  localTrackRevision: string;
  selectedScenes: SceneIlluminationSelection[];
  movieDurationMs: number;
  trackDurationMs: number;
}

export interface SceneIlluminationMergePlan {
  keyframes: Keyframe[];
  skippedCollisions: number;
  skippedUnsafeRanges: number;
}

export type SceneIlluminationRange = SceneIlluminationSelection & { reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validRange(value: unknown): value is SceneIlluminationSelection {
  if (!isRecord(value)) return false;
  return (
    Number.isSafeInteger(value.startMs) &&
    Number.isSafeInteger(value.endMs) &&
    (value.startMs as number) >= 0 &&
    (value.endMs as number) > (value.startMs as number)
  );
}

function sameRanges(
  left: readonly SceneIlluminationSelection[],
  right: readonly SceneIlluminationSelection[]
): boolean {
  const a = [...left].toSorted((x, y) => x.startMs - y.startMs || x.endMs - y.endMs);
  const b = [...right].toSorted((x, y) => x.startMs - y.startMs || x.endMs - y.endMs);
  return (
    a.length === b.length &&
    a.every((range, index) => range.startMs === b[index].startMs && range.endMs === b[index].endMs)
  );
}

function parseGeneratedKeyframe(value: unknown): GeneratedKeyframe | null {
  if (!isRecord(value)) return null;
  const { id, channelId, timestampMs, r, g, b, transitionMs, powerOn, brightness } = value;
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    typeof channelId !== 'string' ||
    channelId.length === 0 ||
    !Number.isSafeInteger(timestampMs) ||
    (timestampMs as number) < 0 ||
    ![r, g, b].every(
      (component) =>
        Number.isSafeInteger(component) &&
        (component as number) >= 0 &&
        (component as number) <= 255
    ) ||
    !Number.isSafeInteger(transitionMs) ||
    (transitionMs as number) < 0 ||
    typeof powerOn !== 'boolean' ||
    (brightness !== undefined &&
      (!Number.isSafeInteger(brightness) ||
        (brightness as number) < 0 ||
        (brightness as number) > 100))
  )
    return null;
  return {
    id,
    channelId,
    timestampMs: timestampMs as number,
    r: r as number,
    g: g as number,
    b: b as number,
    transitionMs: transitionMs as number,
    powerOn,
    ...(typeof brightness === 'number' ? { brightness } : {}),
  };
}

function parseRanges(value: unknown): SceneIlluminationRange[] | null {
  if (!Array.isArray(value)) return null;
  const output: SceneIlluminationRange[] = [];
  for (const raw of value) {
    if (!validRange(raw) || !isRecord(raw) || typeof raw.reason !== 'string' || !raw.reason.trim())
      return null;
    output.push({ startMs: raw.startMs as number, endMs: raw.endMs as number, reason: raw.reason });
  }
  return output;
}

/** Parse the plugin's current per-scene review result without assuming a coverage status vocabulary. */
export function parseSceneIlluminationReviewDraft(
  value: unknown
): SceneIlluminationReviewDraft | null {
  if (!isRecord(value)) return null;
  const requiredStrings = [
    'reviewState',
    'intent',
    'warning',
    'itemId',
    'trackId',
    'trackRevision',
    'layout',
    'sourceRevision',
    'boundaryRevision',
    'profileId',
    'modelManifestDigest',
    'artifactSha256',
    'projectionVersion',
    'bakeVersion',
    'selectionReason',
    'resultRevision',
  ];
  if (requiredStrings.some((key) => typeof value[key] !== 'string' || !value[key])) return null;
  if (
    typeof value.applyAllowed !== 'boolean' ||
    typeof value.applyEligible !== 'boolean' ||
    typeof value.inputHdr !== 'boolean' ||
    typeof value.inputColorTransfer !== 'string' ||
    typeof value.inputToneMap !== 'string' ||
    typeof value.partialOptInRequired !== 'boolean' ||
    !Array.isArray(value.selectedScenes) ||
    value.selectedScenes.length !== 1 ||
    !value.selectedScenes.every(validRange) ||
    !Array.isArray(value.coverage) ||
    !value.coverage.length ||
    !Array.isArray(value.generatedKeyframes)
  )
    return null;
  const supportedRangesMs = parseRanges(value.supportedRangesMs);
  const unresolvedRanges = parseRanges(value.unresolvedRanges);
  if (!supportedRangesMs || !unresolvedRanges) return null;
  const selectedScenes = value.selectedScenes as SceneIlluminationSelection[];
  const coverage: SceneIlluminationReviewDraft['coverage'] = [];
  for (const raw of value.coverage) {
    if (
      !validRange(raw) ||
      !isRecord(raw) ||
      typeof raw.status !== 'string' ||
      !raw.status ||
      typeof raw.reason !== 'string'
    )
      return null;
    coverage.push({
      startMs: raw.startMs as number,
      endMs: raw.endMs as number,
      status: raw.status,
      reason: raw.reason,
    });
  }
  const generatedKeyframes: GeneratedKeyframe[] = [];
  const ids = new Set<string>();
  const laneTimes = new Set<string>();
  for (const raw of value.generatedKeyframes) {
    const frame = parseGeneratedKeyframe(raw);
    if (!frame || ids.has(frame.id)) return null;
    const laneTime = `${frame.channelId}:${frame.timestampMs}`;
    if (laneTimes.has(laneTime)) return null;
    if (
      !selectedScenes.some(
        (scene) => frame.timestampMs >= scene.startMs && frame.timestampMs < scene.endMs
      ) ||
      !supportedRangesMs.some(
        (range) => frame.timestampMs >= range.startMs && frame.timestampMs < range.endMs
      )
    )
      return null;
    ids.add(frame.id);
    laneTimes.add(laneTime);
    generatedKeyframes.push(frame);
  }
  return {
    reviewState: value.reviewState as string,
    applyAllowed: value.applyAllowed,
    applyEligible: value.applyEligible,
    partialOptInRequired: value.partialOptInRequired,
    intent: value.intent as string,
    warning: value.warning as string,
    itemId: value.itemId as string,
    trackId: value.trackId as string,
    trackRevision: value.trackRevision as string,
    layout: value.layout as string,
    sourceRevision: value.sourceRevision as string,
    boundaryRevision: value.boundaryRevision as string,
    profileId: value.profileId as string,
    modelManifestDigest: value.modelManifestDigest as string,
    inputHdr: value.inputHdr,
    inputColorTransfer: value.inputColorTransfer,
    inputToneMap: value.inputToneMap,
    artifactSha256: value.artifactSha256 as string,
    projectionVersion: value.projectionVersion as string,
    bakeVersion: value.bakeVersion as string,
    selectionReason: value.selectionReason as string,
    selectedScenes,
    supportedRangesMs,
    coverage,
    unresolvedRanges,
    generatedKeyframes,
    ...(Array.isArray(value.inputTransforms) ? { inputTransforms: value.inputTransforms } : {}),
    ...(isRecord(value.provenance) ? { provenance: value.provenance } : {}),
    resultRevision: value.resultRevision as string,
  };
}

function intersectRanges(
  range: SceneIlluminationSelection,
  selected: readonly SceneIlluminationSelection[]
): SceneIlluminationSelection[] {
  return selected.flatMap((scene) => {
    const startMs = Math.max(range.startMs, scene.startMs);
    const endMs = Math.min(range.endMs, scene.endMs);
    return endMs > startMs ? [{ startMs, endMs }] : [];
  });
}

export function parseSceneIlluminationReviewResult(
  value: unknown
): SceneIlluminationReviewResult | null {
  if (!isRecord(value)) return null;
  const requiredStrings = [
    'reviewState',
    'warning',
    'itemId',
    'trackId',
    'trackRevision',
    'intent',
    'layout',
    'sourceRevision',
    'boundaryRevision',
    'profileId',
    'modelManifestDigest',
    'resultRevision',
  ];
  if (
    requiredStrings.some((key) => typeof value[key] !== 'string' || !value[key]) ||
    typeof value.applyAllowed !== 'boolean' ||
    typeof value.applyEligible !== 'boolean' ||
    value.applyAllowed !== value.applyEligible ||
    typeof value.partialOptInRequired !== 'boolean' ||
    typeof value.inputHdr !== 'boolean' ||
    typeof value.inputColorTransfer !== 'string' ||
    typeof value.inputToneMap !== 'string' ||
    !Array.isArray(value.selectedScenes) ||
    !value.selectedScenes.length ||
    !value.selectedScenes.every(validRange)
  )
    return null;
  const selectedScenes = value.selectedScenes as SceneIlluminationSelection[];
  const ranges = parseRanges(value.supportedRangesMs);
  const workerUnresolvedRangesMs = parseRanges(value.workerUnresolvedRangesMs);
  const unresolvedRanges = parseRanges(value.unresolvedRanges);
  if (
    !ranges ||
    !workerUnresolvedRangesMs ||
    !unresolvedRanges ||
    !Array.isArray(value.coverage) ||
    !Array.isArray(value.generatedKeyframes) ||
    !Array.isArray(value.sceneDetails)
  )
    return null;
  const coverage: SceneIlluminationReviewResult['coverage'] = [];
  for (const raw of value.coverage) {
    if (
      !validRange(raw) ||
      !isRecord(raw) ||
      typeof raw.status !== 'string' ||
      !raw.status ||
      typeof raw.reason !== 'string'
    )
      return null;
    coverage.push({
      startMs: raw.startMs as number,
      endMs: raw.endMs as number,
      status: raw.status,
      reason: raw.reason,
    });
  }
  const generatedKeyframes: GeneratedKeyframe[] = [];
  const ids = new Set<string>();
  const laneTimes = new Set<string>();
  for (const raw of value.generatedKeyframes) {
    const frame = parseGeneratedKeyframe(raw);
    if (!frame || ids.has(frame.id) || laneTimes.has(`${frame.channelId}:${frame.timestampMs}`))
      return null;
    if (
      !selectedScenes.some(
        (scene) => frame.timestampMs >= scene.startMs && frame.timestampMs < scene.endMs
      ) ||
      !ranges.some((range) => frame.timestampMs >= range.startMs && frame.timestampMs < range.endMs)
    )
      return null;
    ids.add(frame.id);
    laneTimes.add(`${frame.channelId}:${frame.timestampMs}`);
    generatedKeyframes.push(frame);
  }
  const sceneDetails = value.sceneDetails.map(parseSceneIlluminationReviewDraft);
  if (sceneDetails.some((draft) => draft === null)) return null;
  return {
    reviewState: value.reviewState as string,
    applyAllowed: value.applyAllowed,
    applyEligible: value.applyEligible,
    partialOptInRequired: value.partialOptInRequired,
    warning: value.warning as string,
    itemId: value.itemId as string,
    trackId: value.trackId as string,
    trackRevision: value.trackRevision as string,
    intent: value.intent as string,
    layout: value.layout as string,
    sourceRevision: value.sourceRevision as string,
    boundaryRevision: value.boundaryRevision as string,
    profileId: value.profileId as string,
    modelManifestDigest: value.modelManifestDigest as string,
    inputHdr: value.inputHdr,
    inputColorTransfer: value.inputColorTransfer,
    inputToneMap: value.inputToneMap,
    selectedScenes,
    coverage,
    supportedRangesMs: ranges,
    workerUnresolvedRangesMs,
    unresolvedRanges,
    generatedKeyframes,
    sceneDetails: sceneDetails as SceneIlluminationReviewDraft[],
    resultRevision: value.resultRevision as string,
  };
}

export function relevantUnresolvedRanges(
  draft: SceneIlluminationReviewResult
): SceneIlluminationRange[] {
  return draft.unresolvedRanges.flatMap((range) =>
    intersectRanges(range, draft.selectedScenes).map((clip) => ({ ...clip, reason: range.reason }))
  );
}

export function supportedRangesInSelection(
  draft: SceneIlluminationReviewResult
): SceneIlluminationSelection[] {
  const ranges = draft.supportedRangesMs.flatMap((range) =>
    intersectRanges(range, draft.selectedScenes)
  );
  const sorted = ranges.toSorted((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: SceneIlluminationSelection[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.startMs <= last.endMs) last.endMs = Math.max(last.endMs, range.endMs);
    else merged.push({ ...range });
  }
  let remaining = merged;
  for (const gap of relevantUnresolvedRanges(draft).toSorted(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs
  )) {
    remaining = remaining.flatMap((range) => {
      if (gap.endMs <= range.startMs || gap.startMs >= range.endMs) return [range];
      return [
        ...(gap.startMs > range.startMs ? [{ startMs: range.startMs, endMs: gap.startMs }] : []),
        ...(gap.endMs < range.endMs ? [{ startMs: gap.endMs, endMs: range.endMs }] : []),
      ];
    });
  }
  return remaining.filter((range) => range.endMs > range.startMs);
}

export function validateSceneIlluminationReviewResult(
  result: SceneIlluminationReviewResult,
  context: SceneIlluminationResultContext,
  allowPartial: boolean
): string | null {
  if (!result.resultRevision) return 'The merged server result has no revision identity.';
  if (!Number.isSafeInteger(context.trackDurationMs) || context.trackDurationMs <= 0)
    return 'The open track has no valid saved duration; nothing can be applied.';
  if (result.itemId !== context.itemId) return 'This result belongs to a different movie.';
  if (result.trackId !== context.trackId) return 'This result belongs to a different track.';
  if (result.layout !== context.layout)
    return 'The track layout changed while analysis was running.';
  if (result.sourceRevision !== context.sourceRevision)
    return 'The movie source or edit proxy changed while analysis was running.';
  if (result.boundaryRevision !== context.boundaryRevision)
    return 'Scene boundaries changed while analysis was running.';
  if (result.trackRevision !== context.trackRevision)
    return 'The saved track revision changed while analysis was running.';
  if (result.intent !== 'private') return 'This job was not submitted for private author review.';
  if (
    !result.applyAllowed ||
    !result.applyEligible ||
    !['ready', 'ready_partial'].includes(result.reviewState)
  )
    return 'The backend did not authorize this merged track result for local application.';
  if ((result.reviewState === 'ready_partial') !== result.partialOptInRequired)
    return 'The merged result state does not match its explicit partial-coverage requirement.';
  if (!sameRanges(result.selectedScenes, context.selectedScenes))
    return 'The merged result does not exactly match the selected scene scope.';
  const orderedScenes = [...result.selectedScenes].toSorted(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs
  );
  if (
    orderedScenes.some(
      (scene, index) =>
        scene.endMs > context.movieDurationMs ||
        (index > 0 && scene.startMs < orderedScenes[index - 1].endMs)
    )
  )
    return 'Selected scene bounds overlap or exceed the current movie duration.';
  const inSelectedScope = (range: SceneIlluminationSelection) =>
    result.selectedScenes.some(
      (scene) => range.startMs >= scene.startMs && range.endMs <= scene.endMs
    );
  if (
    [
      ...result.supportedRangesMs,
      ...result.workerUnresolvedRangesMs,
      ...result.unresolvedRanges,
      ...result.coverage,
    ].some((range) => !inSelectedScope(range) || range.endMs > context.movieDurationMs)
  )
    return 'Worker-reported coverage exceeds the selected scene bounds or movie duration.';
  if (
    result.generatedKeyframes.some(
      (frame) =>
        !context.channelIds.includes(frame.channelId) ||
        !result.selectedScenes.some(
          (scene) => frame.timestampMs >= scene.startMs && frame.timestampMs < scene.endMs
        ) ||
        !result.supportedRangesMs.some(
          (range) => frame.timestampMs >= range.startMs && frame.timestampMs < range.endMs
        )
    )
  )
    return 'Generated keyframes contain a channel or timestamp outside the validated selected support.';
  const hasUnresolvedCoverage = result.unresolvedRanges.length > 0 || result.partialOptInRequired;
  if (result.reviewState === 'ready' && hasUnresolvedCoverage)
    return 'The server marked a result ready despite unresolved selected coverage.';
  if (hasUnresolvedCoverage && !allowPartial)
    return 'Some selected coverage is unresolved. Opt in to applying only supported intervals.';
  if (!supportedRangesInSelection(result).length || !result.generatedKeyframes.length)
    return 'The merged result contains no applicable keyframes inside supported intervals.';
  return null;
}

export async function trackRevision(track: Track): Promise<string> {
  const serialized = JSON.stringify(track);
  if (globalThis.crypto?.subtle) {
    const bytes = new TextEncoder().encode(serialized);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }
  // In non-secure HTTP Emby origins WebCrypto.subtle is unavailable. This deterministic
  // 128-bit optimistic token is for accidental stale-edit detection, never authentication.
  const mask = (1n << 64n) - 1n;
  const prime = 0x100000001b3n;
  let first = 0xcbf29ce484222325n;
  let second = 0x84222325cbf29ce4n;
  for (let index = 0; index < serialized.length; index++) {
    const code = BigInt(serialized.charCodeAt(index));
    first = ((first ^ code) * prime) & mask;
    second = ((second ^ (code + BigInt(index & 255))) * prime) & mask;
  }
  return `track-fnv128-${first.toString(16).padStart(16, '0')}${second.toString(16).padStart(16, '0')}`;
}

export function createSceneIlluminationIdempotencyKey(): string {
  if (!globalThis.crypto?.getRandomValues)
    throw new Error('This browser cannot safely create an idempotency key for the scene job.');
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function collides(
  channelId: string,
  timestampMs: number,
  frames: readonly Keyframe[],
  spacingMs: number
): boolean {
  return frames.some(
    (frame) =>
      frame.channelId === channelId &&
      (frame.timestampMs === timestampMs ||
        (spacingMs > 0 && Math.abs(frame.timestampMs - timestampMs) < spacingMs))
  );
}

function intersectsPlaybackTransition(
  keyframes: readonly Keyframe[],
  range: SceneIlluminationSelection
): boolean {
  const sorted = keyframes.toSorted((a, b) => a.timestampMs - b.timestampMs);
  return sorted.some((next, index) => {
    if (next.transitionMs <= 0 || next.interpolation === 'STEP') return false;
    const previous = sorted[index - 1];
    const transitionStart = Math.max(
      previous?.timestampMs ?? 0,
      next.timestampMs - next.transitionMs
    );
    return range.startMs < next.timestampMs && range.endMs > transitionStart;
  });
}

function restoreFrame(
  track: Track,
  resultRevision: string,
  channelId: string,
  timestampMs: number
): Keyframe {
  const original = sampleChannel(
    track.keyframes.filter((frame) => frame.channelId === channelId),
    timestampMs
  );
  return {
    id: `limo-${resultRevision}-${channelId}-restore-${timestampMs}`,
    channelId,
    timestampMs,
    colorMode: original.mode,
    color: { r: original.r, g: original.g, b: original.b },
    colorTemperature: original.kelvin,
    brightness: original.brightness,
    transitionMs: 0,
    interpolation: 'STEP',
    powerOn: original.powerOn,
  };
}

/** Plan only the authorized merged root result; per-task scene drafts are never applicable. */
export function planSceneIlluminationMerge(
  track: Track,
  result: SceneIlluminationReviewResult,
  minSpacingMs: number
): SceneIlluminationMergePlan {
  const existing = track.keyframes;
  const accepted: Keyframe[] = [];
  let skippedCollisions = 0;
  let skippedUnsafeRanges = 0;
  const trackDurationMs = track.metadata.durationMs;
  if (!Number.isSafeInteger(trackDurationMs) || trackDurationMs <= 0)
    return { keyframes: [], skippedCollisions: 0, skippedUnsafeRanges: 1 };
  const ranges = supportedRangesInSelection(result)
    .map((range) => ({ ...range, endMs: Math.min(range.endMs, trackDurationMs) }))
    .filter((range) => range.endMs > range.startMs);
  for (const range of ranges) {
    const laneIds = [
      ...new Set(
        result.generatedKeyframes
          .filter((frame) => frame.timestampMs >= range.startMs && frame.timestampMs < range.endMs)
          .map((frame) => frame.channelId)
      ),
    ];
    for (const channelId of laneIds) {
      const originalLane = existing.filter((frame) => frame.channelId === channelId);
      if (intersectsPlaybackTransition(originalLane, range)) {
        skippedUnsafeRanges++;
        continue;
      }
      const existingEnd = existing.some(
        (frame) => frame.channelId === channelId && frame.timestampMs === range.endMs
      );
      const candidates = result.generatedKeyframes
        .filter(
          (frame) =>
            frame.channelId === channelId &&
            frame.timestampMs >= range.startMs &&
            frame.timestampMs < range.endMs
        )
        .toSorted((a, b) => a.timestampMs - b.timestampMs);
      const laneAccepted: Keyframe[] = [];
      for (const raw of candidates) {
        // Reserve room for the original-state restoration at the end of the
        // supported range instead of rejecting an otherwise useful whole lane.
        if (!existingEnd && minSpacingMs > 0 && range.endMs - raw.timestampMs < minSpacingMs) {
          skippedUnsafeRanges++;
          continue;
        }
        if (
          collides(
            channelId,
            raw.timestampMs,
            [...existing, ...accepted, ...laneAccepted],
            minSpacingMs
          )
        ) {
          skippedCollisions++;
          continue;
        }
        let id = `limo-${result.resultRevision}-${raw.id}`;
        let suffix = 1;
        while (
          existing.some((frame) => frame.id === id) ||
          accepted.some((frame) => frame.id === id) ||
          laneAccepted.some((frame) => frame.id === id)
        )
          id = `limo-${result.resultRevision}-${raw.id}-${suffix++}`;
        laneAccepted.push({
          id,
          channelId,
          timestampMs: raw.timestampMs,
          colorMode: 'RGB',
          color: { r: raw.r, g: raw.g, b: raw.b },
          colorTemperature: 0,
          brightness: raw.brightness ?? 100,
          transitionMs: 0,
          interpolation: 'STEP',
          powerOn: raw.powerOn,
        });
      }
      if (!laneAccepted.length) continue;
      if (!existingEnd) {
        const lastGenerated = laneAccepted.at(-1)!.timestampMs;
        const restoreUnsafe =
          (minSpacingMs > 0 && range.endMs - lastGenerated < minSpacingMs) ||
          collides(
            channelId,
            range.endMs,
            [...existing, ...accepted, ...laneAccepted],
            minSpacingMs
          );
        if (restoreUnsafe) {
          skippedUnsafeRanges += laneAccepted.length;
          continue;
        }
        laneAccepted.push(restoreFrame(track, result.resultRevision, channelId, range.endMs));
      }
      accepted.push(...laneAccepted);
    }
  }
  return { keyframes: accepted, skippedCollisions, skippedUnsafeRanges };
}
