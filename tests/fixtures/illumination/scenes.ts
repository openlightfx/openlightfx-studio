/**
 * Deterministic analytic illumination fixtures (not a renderer or production projector).
 * Directions use a right-handed viewer frame: +X viewer-right, +Y up, +Z toward
 * the screen/front. Azimuth is atan2(x,z), elevation is asin(y); radians throughout.
 * Radiance is linear RGB. A source is a constant-radiance spherical cap, not a
 * point emitter; its cap boundary is included and its solid angle is
 * 2π(1-cos(radius)). Uniform is constant over the sphere; dark is exactly zero.
 */
export type RGB = readonly [number, number, number];
export type Direction = readonly [number, number, number];

export interface Source {
  direction: Direction;
  angularRadiusRadians: number;
  radiance: RGB;
}

export interface Scene {
  name: string;
  uniformRadiance: RGB;
  sources: readonly Source[];
}

const cap = (direction: Direction, radiance: RGB, angularRadiusRadians = Math.PI / 12): Source => ({
  direction,
  radiance,
  angularRadiusRadians,
});

export const scenes = {
  front: { name: 'front', uniformRadiance: [0, 0, 0], sources: [cap([0, 0, 1], [1, 0.1, 0.05])] },
  back: { name: 'back', uniformRadiance: [0, 0, 0], sources: [cap([0, 0, -1], [1, 0.1, 0.05])] },
  left: { name: 'left', uniformRadiance: [0, 0, 0], sources: [cap([-1, 0, 0], [0.05, 0.2, 1])] },
  right: { name: 'right', uniformRadiance: [0, 0, 0], sources: [cap([1, 0, 0], [0.05, 0.2, 1])] },
  overhead: {
    name: 'overhead',
    uniformRadiance: [0, 0, 0],
    sources: [cap([0, 1, 0], [0.1, 1, 0.2])],
  },
  uniform: { name: 'uniform', uniformRadiance: [0.2, 0.3, 0.4], sources: [] },
  dark: { name: 'dark', uniformRadiance: [0, 0, 0], sources: [] },
  warmRearLeft: {
    name: 'warm-rear-left',
    uniformRadiance: [0, 0, 0],
    sources: [cap([-Math.SQRT1_2, 0, -Math.SQRT1_2], [1, 0.35, 0.08])],
  },
  colored: {
    name: 'colored',
    uniformRadiance: [0, 0, 0],
    sources: [cap([1, 0, 0], [1, 0, 0]), cap([0, 0, -1], [0, 0, 2])],
  },
} satisfies Record<string, Scene>;

export interface TemporalState {
  /** Half-open movie-time interval [startMs, endMs). */
  rangeMs: readonly [number, number];
  illumination: Scene;
  /** Optional linear radiance multiplier ramp over this half-open interval. */
  radianceMultiplier?: readonly [number, number];
  cameraYawRadians?: number;
}

export type ObservationKind =
  | 'stable'
  | 'hard-cut'
  | 'color-change'
  | 'brightness-change'
  | 'flash'
  | 'fade'
  | 'camera-rotation'
  | 'foreground-only'
  | 'darkness';

/** Cheap visible evidence is deliberately distinct from directional ground truth. */
export interface Observation {
  timeMs: number;
  kind: ObservationKind;
  detail: string;
}

export interface TemporalScene {
  name: string;
  durationMs: number;
  states: readonly TemporalState[];
  /** Exact event onsets/endpoints, independent of any observation cadence. */
  eventTimesMs: readonly number[];
  observations: readonly Observation[];
  /** Changes that are known to truth but not established by visible observations. */
  offscreenChangeAtMs?: readonly number[];
}

const temporal = {
  longHold: {
    name: 'long-hold',
    durationMs: 120_000,
    states: [{ rangeMs: [0, 120_000], illumination: scenes.front }],
    eventTimesMs: [],
    observations: [{ timeMs: 0, kind: 'stable', detail: 'unchanged visible frame evidence' }],
  },
  shortHold: {
    name: 'short-hold',
    durationMs: 2_000,
    states: [{ rangeMs: [0, 2_000], illumination: scenes.front }],
    eventTimesMs: [],
    observations: [{ timeMs: 0, kind: 'stable', detail: 'unchanged visible frame evidence' }],
  },
  cutsAndLighting: {
    name: 'cuts-and-lighting',
    durationMs: 12_000,
    states: [
      { rangeMs: [0, 4_000], illumination: scenes.front },
      { rangeMs: [4_000, 8_000], illumination: scenes.left },
      { rangeMs: [8_000, 12_000], illumination: scenes.right },
    ],
    eventTimesMs: [4_000, 8_000],
    observations: [
      { timeMs: 4_000, kind: 'hard-cut', detail: 'visible scene discontinuity' },
      { timeMs: 8_000, kind: 'color-change', detail: 'visible warm-to-blue change' },
    ],
  },
  brightnessFlashFade: {
    name: 'brightness-flash-fade',
    durationMs: 6_000,
    states: [
      { rangeMs: [0, 1_000], illumination: scenes.front },
      { rangeMs: [1_000, 1_200], illumination: scenes.uniform },
      { rangeMs: [1_200, 2_000], illumination: scenes.front },
      { rangeMs: [2_000, 4_000], illumination: scenes.front, radianceMultiplier: [1, 0] },
      { rangeMs: [4_000, 6_000], illumination: scenes.dark },
    ],
    eventTimesMs: [1_000, 1_200, 2_000, 4_000, 6_000],
    observations: [
      { timeMs: 1_000, kind: 'brightness-change', detail: 'brief brighter pulse begins' },
      { timeMs: 1_200, kind: 'flash', detail: 'brief visible pulse ends at 1.2 s' },
      { timeMs: 2_000, kind: 'fade', detail: 'fade to darkness begins' },
      { timeMs: 4_000, kind: 'darkness', detail: 'fully dark state begins' },
    ],
  },
  rotationAndForeground: {
    name: 'rotation-and-foreground',
    durationMs: 8_000,
    states: [
      { rangeMs: [0, 4_000], illumination: scenes.front, cameraYawRadians: 0 },
      { rangeMs: [4_000, 8_000], illumination: scenes.front, cameraYawRadians: Math.PI / 2 },
    ],
    eventTimesMs: [4_000],
    observations: [
      {
        timeMs: 1_000,
        kind: 'foreground-only',
        detail: 'moving foreground object; light unchanged',
      },
      {
        timeMs: 4_000,
        kind: 'camera-rotation',
        detail: 'viewpoint rotates; camera-relative direction changes',
      },
    ],
  },
  invisibleChange: {
    name: 'visually-unchanged-offscreen-change',
    durationMs: 5_000,
    states: [
      { rangeMs: [0, 2_500], illumination: scenes.front },
      { rangeMs: [2_500, 5_000], illumination: scenes.back },
    ],
    eventTimesMs: [2_500],
    observations: [
      { timeMs: 0, kind: 'stable', detail: 'sampled visible pixels unchanged throughout' },
    ],
    offscreenChangeAtMs: [2_500],
  },
} satisfies Record<string, TemporalScene>;

export const temporalScenes = temporal;

/** Evaluate fixture radiance and camera-relative source direction at an integer timestamp. */
export function temporalGroundTruth(
  scene: TemporalScene,
  timeMs: number
): { radiance: RGB; cameraYawRadians: number } {
  const state = scene.states.find(({ rangeMs }) => timeMs >= rangeMs[0] && timeMs < rangeMs[1]);
  if (!state) throw new RangeError('time is outside temporal scene');
  const multiplier = state.radianceMultiplier
    ? state.radianceMultiplier[0] +
      (state.radianceMultiplier[1] - state.radianceMultiplier[0]) *
        ((timeMs - state.rangeMs[0]) / (state.rangeMs[1] - state.rangeMs[0]))
    : 1;
  const radiance = radianceAt(state.illumination, [0, 0, 1]);
  const [red, green, blue] = radiance;
  return {
    radiance: [red * multiplier, green * multiplier, blue * multiplier],
    cameraYawRadians: state.cameraYawRadians ?? 0,
  };
}

/** Evaluate radiance at a unit direction. Overlapping sources add linearly. */
export function radianceAt(scene: Scene, direction: Direction): RGB {
  const length = Math.hypot(...direction);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError('direction must be finite and non-zero');
  const d = direction.map((v) => v / length);
  const result = [...scene.uniformRadiance] as [number, number, number];
  if (result.some((value) => !Number.isFinite(value) || value < 0))
    throw new RangeError('uniform radiance must contain finite nonnegative RGB values');
  for (const source of scene.sources) {
    const sourceLength = Math.hypot(...source.direction);
    if (
      !Number.isFinite(sourceLength) ||
      sourceLength === 0 ||
      !Number.isFinite(source.angularRadiusRadians) ||
      source.angularRadiusRadians < 0 ||
      source.angularRadiusRadians > Math.PI
    ) {
      throw new RangeError('source direction and angular radius are invalid');
    }
    if (source.radiance.some((value) => !Number.isFinite(value) || value < 0))
      throw new RangeError('source radiance must contain finite nonnegative RGB values');
    const cosine = d.reduce((sum, v, i) => sum + v * (source.direction[i] / sourceLength), 0);
    if (cosine >= Math.cos(source.angularRadiusRadians)) {
      for (let channel = 0; channel < 3; channel++) result[channel] += source.radiance[channel];
    }
  }
  return result;
}

export function sphericalCapSolidAngle(radiusRadians: number): number {
  if (!Number.isFinite(radiusRadians) || radiusRadians < 0 || radiusRadians > Math.PI)
    throw new RangeError('radius must be in [0, π]');
  return 2 * Math.PI * (1 - Math.cos(radiusRadians));
}
