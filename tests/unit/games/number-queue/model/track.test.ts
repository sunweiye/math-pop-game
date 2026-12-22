import { describe, expect, test, vi } from 'vitest';
import { generateRuleTrack, pointAt, sampleTrack } from '@/games/number-queue/model/track';
import * as trackModule from '@/games/number-queue/model/track';
import type { Track } from '@/games/number-queue/model/types';
import { ROUTES } from '../../../../fixtures/games/number-queue/rule-track-model';

const canonicalRules = [1, 4, 6, 10].map((target) => ({ target, operation: 'add' as const }));

describe('canonical public track contract', () => {
  test('retires the arbitrary-length generator while the canonical factory remains callable', () => {
    expect(trackModule).not.toHaveProperty('generateTrack');
    expect(trackModule.generateRuleTrack).toBeTypeOf('function');
    expect(trackModule).not.toHaveProperty('TRACK_PATH');
  });

  test('four canonical calls are deterministic and returned points cannot contaminate later calls', () => {
    for (const [turns, rule] of canonicalRules.entries()) {
      const first = generateRuleTrack(rule),
        second = generateRuleTrack({ ...rule });
      // Both entry loops enumerate the four canonical rules in the same order as the four ROUTES fixtures.
      const expected = {
        path: ROUTES[turns]!.path,
        start: ROUTES[turns]!.start,
        end: ROUTES[turns]!.end,
      };
      expect(first).toEqual(expected);
      expect(second).toEqual(first);
      expect(first.start).not.toBe(second.start);
      expect(first.end).not.toBe(second.end);
      Reflect.set(first, 'path', 'consumer mutation');
      Reflect.set(first.start, 'x', -1000);
      Reflect.set(first.end, 'y', -1000);
      expect(second).toEqual(expected);
      for (const [otherTurns, otherRule] of canonicalRules.entries()) {
        expect(generateRuleTrack(otherRule)).toEqual({
          path: ROUTES[otherTurns]!.path,
          start: ROUTES[otherTurns]!.start,
          end: ROUTES[otherTurns]!.end,
        });
      }
    }
  });

  test('samples native measurements once at intervals <=1 and includes the exact endpoint', () => {
    const path = {
      getTotalLength: vi.fn(() => 2.5),
      getPointAtLength: vi.fn((s: number) => ({ x: s, y: 0 })),
    };
    const track = sampleTrack(path);
    expect(path.getTotalLength).toHaveBeenCalledTimes(1);
    expect(track.length).toBe(2.5);
    expect(track.points[0]).toEqual({ s: 0, x: 0, y: 0 });
    expect(track.points.at(-1)).toEqual({ s: 2.5, x: 2.5, y: 0 });
    expect(track.points.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < track.points.length; i += 1) {
      // The sample-count assertion establishes the measured points; the loop bounds both neighboring indexes.
      const gap = track.points[i]!.s - track.points[i - 1]!.s;
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThanOrEqual(1);
    }
    expect(path.getPointAtLength).toHaveBeenCalledWith(0);
    expect(path.getPointAtLength).toHaveBeenCalledWith(2.5);
    for (const point of track.points) {
      expect(point).toEqual({ s: point.s, x: point.s, y: 0 });
    }
  });

  test('interpolates public samples without mutating the track', () => {
    const track: Track = Object.freeze({
      length: 10,
      points: Object.freeze([
        Object.freeze({ s: 0, x: 1, y: 2 }),
        Object.freeze({ s: 10, x: 11, y: 22 }),
      ]),
    });
    expect(pointAt(track, 0)).toEqual({ x: 1, y: 2 });
    expect(pointAt(track, 5)).toEqual({ x: 6, y: 12 });
    expect(pointAt(track, 10)).toEqual({ x: 11, y: 22 });
    expect(track.points).toEqual([
      { s: 0, x: 1, y: 2 },
      { s: 10, x: 11, y: 22 },
    ]);
  });
});
