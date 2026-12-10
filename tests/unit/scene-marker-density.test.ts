import { describe, expect, it } from 'vitest';
import {
  presentSceneMarks,
  type SceneDensityMark,
} from '../../src/lib/domain/scene-marker-density';

function cut(timeMs: number, id = `cut-${timeMs}`): SceneDensityMark {
  return { key: id, timeMs, source: 'cut', id };
}

describe('scene marker density', () => {
  it('keeps isolated cuts and their lane guides', () => {
    const presented = presentSceneMarks([cut(2000), cut(6000)], 0.08, 0, 10_000);
    expect(presented.map((mark) => mark.timeMs)).toEqual([2000, 6000]);
    expect(presented.every((mark) => mark.guide && mark.cluster === 1)).toBe(true);
  });

  it('merges cuts closer than 8px into one handle without lane guides', () => {
    // 200 cuts 5px apart: pairs merge, so there are fewer handles than cuts but no cap.
    const marks = Array.from({ length: 200 }, (_, index) => cut(index * 50));
    const presented = presentSceneMarks(marks, 0.1, 0, 10_000);
    expect(presented.length).toBeLessThan(200);
    expect(presented.length).toBeGreaterThan(40);
    expect(presented.every((mark) => !mark.guide)).toBe(true);
    expect(presented.some((mark) => mark.cluster > 1)).toBe(true);
  });

  it('draws a lane guide for every cut at least 8px from its neighbors', () => {
    // 100 cuts 10px apart: more than the old 40-handle cap, all get guides.
    const marks = Array.from({ length: 100 }, (_, index) => cut(index * 100));
    const presented = presentSceneMarks(marks, 0.1, 0, 10_000);
    expect(presented).toHaveLength(100);
    expect(presented.every((mark) => mark.guide && mark.cluster === 1)).toBe(true);
  });

  it('honors an explicit handle cap', () => {
    const marks = Array.from({ length: 200 }, (_, index) => cut(index * 50));
    const presented = presentSceneMarks(marks, 0.1, 0, 10_000, { maxHandles: 40 });
    expect(presented.length).toBeLessThanOrEqual(40);
    expect(presented.every((mark) => !mark.guide)).toBe(true);
  });

  it('always keeps manual markers and a selection outside the window', () => {
    const marks: SceneDensityMark[] = [
      cut(1000),
      { key: 'user', timeMs: 50_000, source: 'marker', id: 'user' },
      cut(80_000, 'chosen'),
    ];
    const presented = presentSceneMarks(marks, 0.1, 0, 5_000, { selectedId: 'chosen' });
    expect(presented.map((mark) => mark.id).sort()).toEqual(['chosen', 'cut-1000', 'user']);
    expect(presented.find((mark) => mark.id === 'user')?.guide).toBe(true);
    expect(presented.find((mark) => mark.id === 'chosen')?.guide).toBe(true);
  });

  it('returns nothing for a scale that cannot be drawn', () => {
    expect(presentSceneMarks([cut(1000)], 0, 0, 1000)).toEqual([]);
  });
});
