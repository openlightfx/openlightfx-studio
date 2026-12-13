import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  radianceAt,
  scenes,
  sphericalCapSolidAngle,
  temporalScenes,
  temporalGroundTruth,
} from '../fixtures/illumination/scenes';
import { renderAnalyticFrame } from '../fixtures/illumination/analytic-renderer';

describe('ILLUM-001 synthetic directional illumination fixtures', () => {
  it('keeps the language-neutral ground truth exactly aligned with the TypeScript generators', () => {
    const groundTruth = JSON.parse(
      readFileSync(new URL('../fixtures/illumination/ground-truth.json', import.meta.url), 'utf8')
    );
    expect(groundTruth.formatVersion).toBe(1);
    expect(groundTruth.coordinateFrame.axes).toEqual({
      x: 'viewer-right',
      y: 'up',
      z: 'screen-front',
    });
    expect(groundTruth.radiometry).toEqual({
      colorSpace: 'linear RGB',
      radianceUnit: 'arbitrary linear radiance units',
      temporalRanges: 'half-open [startMs,endMs); integer milliseconds from clip start',
    });
    expect(groundTruth.scenes).toEqual(Object.values(scenes));
    expect(groundTruth.temporalScenes).toEqual(
      Object.values(temporalScenes).map((scene) => ({
        ...scene,
        states: scene.states.map(({ rangeMs, illumination, ...properties }) => ({
          rangeMs,
          illumination: illumination.name,
          ...properties,
        })),
      }))
    );
  });
  it('uses canonical +X right, +Y up, +Z front directions', () => {
    expect(radianceAt(scenes.right, [1, 0, 0])).toEqual([0.05, 0.2, 1]);
    expect(radianceAt(scenes.overhead, [0, 1, 0])).toEqual([0.1, 1, 0.2]);
    expect(radianceAt(scenes.front, [0, 0, 1])).toEqual([1, 0.1, 0.05]);
  });

  it('rejects invalid uniform and source radiance and non-finite source radii', () => {
    const source = scenes.front.sources[0];
    const invalidScenes = [
      { ...scenes.uniform, uniformRadiance: [-1, 0, 0] as const },
      { ...scenes.uniform, uniformRadiance: [0, Number.NaN, 0] as const },
      { ...scenes.front, sources: [{ ...source, radiance: [0, -1, 0] as const }] },
      { ...scenes.front, sources: [{ ...source, radiance: [0, Infinity, 0] as const }] },
      { ...scenes.front, sources: [{ ...source, angularRadiusRadians: Number.NaN }] },
      { ...scenes.front, sources: [{ ...source, angularRadiusRadians: Infinity }] },
    ];
    for (const scene of invalidScenes)
      expect(() => radianceAt(scene, [0, 0, 1])).toThrow(RangeError);
  });

  it('keeps warm rear-left ground truth distinct from a blue visible floor pixel', () => {
    const sourceDirection = [-Math.SQRT1_2, 0, -Math.SQRT1_2] as const;
    expect(radianceAt(scenes.warmRearLeft, sourceDirection)).toEqual([1, 0.35, 0.08]);
    expect(radianceAt(scenes.warmRearLeft, [0, 0, 1])).toEqual([0, 0, 0]);

    const rendered = renderAnalyticFrame({
      width: 1,
      height: 1,
      cameraOrigin: [0, 0, 0],
      cameraYawRadians: 0,
      verticalFovRadians: Math.PI / 3,
      planes: [
        {
          center: [0, 0, 3],
          normal: [0, 0.8, 0.6],
          halfWidth: 10,
          halfHeight: 10,
          albedo: [0.05, 0.1, 1],
        },
      ],
      lights: [{ direction: [-0.5, 0.8, -0.5], intensity: [1, 0.35, 0.08] }],
      ambient: [0, 0, 0],
    });
    const floorPixel = Array.from(rendered.pixels);
    expect(floorPixel[2]).toBeGreaterThan(floorPixel[0]);
    expect(floorPixel[2]).toBeGreaterThan(floorPixel[1]);
    expect(Number.isFinite(rendered.cameraGeometry[2])).toBe(true);
  });

  it('distinguishes front/back and left/right', () => {
    expect(radianceAt(scenes.front, [0, 0, 1])[0]).toBeGreaterThan(0);
    expect(radianceAt(scenes.front, [0, 0, -1])).toEqual([0, 0, 0]);
    expect(radianceAt(scenes.back, [0, 0, -1])[0]).toBeGreaterThan(0);
    expect(radianceAt(scenes.back, [0, 0, 1])).toEqual([0, 0, 0]);
    expect(radianceAt(scenes.left, [-1, 0, 0])[2]).toBe(1);
    expect(radianceAt(scenes.left, [1, 0, 0])).toEqual([0, 0, 0]);
    expect(radianceAt(scenes.right, [1, 0, 0])[2]).toBe(1);
    expect(radianceAt(scenes.right, [-1, 0, 0])).toEqual([0, 0, 0]);
  });

  it('represents uniform, dark, and independently colored sources', () => {
    expect(radianceAt(scenes.uniform, [0, 1, 0])).toEqual([0.2, 0.3, 0.4]);
    expect(radianceAt(scenes.dark, [1, 0, 0])).toEqual([0, 0, 0]);
    expect(radianceAt(scenes.colored, [1, 0, 0])).toEqual([1, 0, 0]);
    expect(radianceAt(scenes.colored, [0, 0, -1])).toEqual([0, 0, 2]);
  });

  it('covers deterministic temporal holds and exact half-open event boundaries', () => {
    expect(temporalScenes.longHold.durationMs).toBe(120_000);
    expect(temporalScenes.shortHold.durationMs).toBe(2_000);
    expect(temporalScenes.longHold.states).toHaveLength(1);
    expect(temporalScenes.shortHold.states).toHaveLength(1);
    expect(temporalScenes.cutsAndLighting.eventTimesMs).toEqual([4_000, 8_000]);
    const states = temporalScenes.cutsAndLighting.states;
    expect(states.map(({ rangeMs }) => rangeMs)).toEqual([
      [0, 4_000],
      [4_000, 8_000],
      [8_000, 12_000],
    ]);
    expect(states[0].rangeMs[1]).toBe(states[1].rangeMs[0]);
    expect(states.every(({ rangeMs }) => rangeMs[0] < rangeMs[1])).toBe(true);
    expect(temporalScenes.brightnessFlashFade.eventTimesMs).toEqual([
      1_000, 1_200, 2_000, 4_000, 6_000,
    ]);
    expect(temporalGroundTruth(temporalScenes.brightnessFlashFade, 1_199).radiance).toEqual([
      0.2, 0.3, 0.4,
    ]);
    expect(temporalGroundTruth(temporalScenes.brightnessFlashFade, 1_200).radiance).toEqual([
      1, 0.1, 0.05,
    ]);
    expect(temporalGroundTruth(temporalScenes.brightnessFlashFade, 3_000).radiance).toEqual([
      0.5, 0.05, 0.025,
    ]);
    expect(temporalGroundTruth(temporalScenes.brightnessFlashFade, 4_000).radiance).toEqual([
      0, 0, 0,
    ]);
    expect(
      temporalGroundTruth(temporalScenes.rotationAndForeground, 4_000).cameraYawRadians
    ).toBeCloseTo(Math.PI / 2);
  });

  it('separates known illumination from cheap observation and exposes offscreen ambiguity', () => {
    const hidden = temporalScenes.invisibleChange;
    expect(hidden.observations).toEqual([
      { timeMs: 0, kind: 'stable', detail: 'sampled visible pixels unchanged throughout' },
    ]);
    expect(hidden.offscreenChangeAtMs).toEqual([2_500]);
    expect(hidden.states[0].illumination).not.toBe(hidden.states[1].illumination);
    expect(radianceAt(hidden.states[0].illumination, [0, 0, 1])).not.toEqual(
      radianceAt(hidden.states[1].illumination, [0, 0, 1])
    );
    expect(temporalScenes.rotationAndForeground.observations.map(({ kind }) => kind)).toEqual([
      'foreground-only',
      'camera-rotation',
    ]);
  });

  it('renders deterministic diffuse pixels and camera-origin light directions', () => {
    const frame = {
      width: 3,
      height: 3,
      cameraOrigin: [0, 0, 0] as const,
      cameraYawRadians: 0,
      verticalFovRadians: Math.PI / 3,
      planes: [
        {
          center: [0, 0, 3] as const,
          normal: [0, 0, 1] as const,
          halfWidth: 4,
          halfHeight: 4,
          albedo: [0.5, 0.25, 1] as const,
        },
      ],
      lights: [{ direction: [0, 0, 1] as const, intensity: [2, 4, 0.5] as const }],
      ambient: [0, 0, 0] as const,
    };
    const first = renderAnalyticFrame(frame);
    const again = renderAnalyticFrame(frame);
    expect(first.pixels).toEqual(again.pixels);
    expect(first.cameraGeometry).toEqual(again.cameraGeometry);
    expect(first.cameraOriginLightDirections).toEqual([[0, 0, 1]]);
    expect(Array.from(first.pixels.slice(12, 15))).toEqual([1, 1, 0.5]);
    expect(Number.isFinite(first.cameraGeometry[12])).toBe(true);
  });

  it('rotates canonical rear-left light direction with camera yaw and preserves floor orientation', () => {
    const frame = {
      width: 1,
      height: 1,
      cameraOrigin: [0, 0, 0] as const,
      verticalFovRadians: Math.PI / 3,
      planes: [
        {
          center: [0, 0, 3] as const,
          normal: [0, 0, 1] as const,
          halfWidth: 10,
          halfHeight: 10,
          albedo: [1, 1, 1] as const,
        },
      ],
      lights: [
        { direction: [-Math.SQRT1_2, 0, -Math.SQRT1_2] as const, intensity: [1, 1, 1] as const },
      ],
      ambient: [0, 0, 0] as const,
    };
    const yawZero = renderAnalyticFrame({ ...frame, cameraYawRadians: 0 });
    const yawQuarterTurn = renderAnalyticFrame({ ...frame, cameraYawRadians: Math.PI / 2 });
    expect(yawZero.cameraOriginLightDirections[0][0]).toBeCloseTo(-Math.SQRT1_2);
    expect(yawZero.cameraOriginLightDirections[0][2]).toBeCloseTo(-Math.SQRT1_2);
    expect(yawQuarterTurn.cameraOriginLightDirections[0][0]).toBeCloseTo(Math.SQRT1_2);
    expect(yawQuarterTurn.cameraOriginLightDirections[0][2]).toBeCloseTo(-Math.SQRT1_2);
  });

  it('renders dark surfaces and updates ground truth with camera yaw', () => {
    const base = {
      width: 1,
      height: 1,
      cameraOrigin: [0, 0, 0] as const,
      cameraYawRadians: 0,
      verticalFovRadians: Math.PI / 3,
      planes: [
        {
          center: [0, 0, 3] as const,
          normal: [0, 0, 1] as const,
          halfWidth: 10,
          halfHeight: 10,
          albedo: [1, 1, 1] as const,
        },
      ],
      lights: [{ direction: [0, 0, 1] as const, intensity: [1, 1, 1] as const }],
      ambient: [0, 0, 0] as const,
    };
    const dark = renderAnalyticFrame({ ...base, lights: [] });
    expect(Array.from(dark.pixels)).toEqual([0, 0, 0]);
    const cameraMoved = renderAnalyticFrame({ ...base, cameraYawRadians: Math.PI / 2 });
    expect(cameraMoved.cameraOriginLightDirections[0][0]).toBeCloseTo(-1);
    const lightChanged = renderAnalyticFrame({
      ...base,
      lights: [{ direction: [0, 1, 0] as const, intensity: [1, 1, 1] as const }],
    });
    expect(lightChanged.cameraOriginLightDirections).toEqual([[0, 1, 0]]);
    expect(Array.from(lightChanged.pixels)).toEqual([0, 0, 0]);
  });

  it('uses tilted-plane local bounds and rejects malformed renderer geometry', () => {
    const base = {
      width: 1,
      height: 1,
      cameraOrigin: [0, 0, 0] as const,
      cameraYawRadians: 0,
      verticalFovRadians: Math.PI / 3,
      planes: [
        {
          center: [0, 0, 3] as const,
          normal: [0, 1, 1] as const,
          halfWidth: 4,
          halfHeight: 4,
          albedo: [1, 1, 1] as const,
        },
      ],
      lights: [{ direction: [0, 1, 1] as const, intensity: [1, 1, 1] as const }],
      ambient: [0, 0, 0] as const,
    };
    expect(Number.isFinite(renderAnalyticFrame(base).pixels[0])).toBe(true);
    expect(() => renderAnalyticFrame({ ...base, cameraYawRadians: Number.NaN })).toThrow(
      RangeError
    );
    expect(() => renderAnalyticFrame({ ...base, ambient: [-1, 0, 0] })).toThrow(RangeError);
    expect(() =>
      renderAnalyticFrame({ ...base, lights: [{ direction: [0, 0, 0], intensity: [1, 1, 1] }] })
    ).toThrow(RangeError);
    expect(() =>
      renderAnalyticFrame({ ...base, planes: [{ ...base.planes[0], halfWidth: Infinity }] })
    ).toThrow(RangeError);
    expect(() =>
      renderAnalyticFrame({ ...base, planes: [{ ...base.planes[0], albedo: [1, -1, 1] }] })
    ).toThrow(RangeError);
  });

  it('documents and computes spherical-cap solid angle', () => {
    expect(sphericalCapSolidAngle(0)).toBe(0);
    expect(sphericalCapSolidAngle(Math.PI / 2)).toBeCloseTo(2 * Math.PI);
    expect(sphericalCapSolidAngle(Math.PI)).toBeCloseTo(4 * Math.PI);
  });
});
