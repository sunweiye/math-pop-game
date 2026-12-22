import { expect, test } from 'vitest';
import * as config from '@/games/number-queue/model/config';
import { getFlowSpeed } from '@/games/number-queue/model/engine';
import { createRoundPools, getRuleTrackProfile } from '@/games/number-queue/model/rules';
import { generateRuleTrack } from '@/games/number-queue/model/track';
import {
  createEngine,
  ROWS60,
  SPEEDS,
  ROUTES,
  profile,
  seeded,
  normalAfter,
  flowAt,
} from '../../../../fixtures/games/number-queue/speed-progress-model';

test.each(ROWS60)(
  '$operation/$target $difficulty owns speed only and real derived progress',
  (row) => {
    // The independent profile selects a fixed route and live batch; the one-second oracle stays before birth, and presets is asserted equal to SPEEDS before its typed view.
    const expected = profile(row),
      route = ROUTES[expected.turns]!,
      difficulty = Object.freeze({ ...SPEEDS[row.difficulty] }),
      engine = createEngine({ trackLength: route.length, difficulty, random: seeded() });
    expect(engine.getSnapshot()).toMatchObject({
      status: 'ready',
      totalBalls: 50,
      clearedBalls: 0,
      balls: [],
      remainingToSpawn: 50,
    });
    expect(engine.getSnapshot()).not.toHaveProperty('score');
    expect(engine.getSnapshot().feedback).not.toHaveProperty('scoreDelta');
    expect(getRuleTrackProfile(row)).toEqual(expected);
    expect(generateRuleTrack(row).path).toBe(route.path);
    expect(createRoundPools(seeded(), row).flat()).toHaveLength(expected.totalBalls);
    expect(engine.start(row, route.length)).toBe(true);
    expect(engine.getSnapshot()).toMatchObject({
      totalBalls: expected.totalBalls,
      clearedBalls: 0,
    });
    expect(engine.getSnapshot().balls).toHaveLength(expected.batchSize);
    engine.advance(120 + 80 * expected.batchSize);
    const before = engine.getSnapshot(),
      head = 32 + 56 * (expected.batchSize - 1);
    expect(before.balls.at(-1)!.s).toBe(head);
    const next = normalAfter(head, route.length, difficulty.baseSpeed, expected.batchSize);
    expect(next).toBeLessThan(0.75 * route.length);
    expect(next - head).toBeLessThan(24);
    engine.advance(1000);
    const after = engine.getSnapshot();
    expect(after.balls.at(-1)!.s).toBeCloseTo(next, 7);
    expect(after.balls.length + after.remainingToSpawn + after.clearedBalls).toBe(after.totalBalls);
    expect(after.clearedBalls).toBe(0);
    for (const n of [2, 6]) {
      for (const ratio of [0, 0.5, 0.75, 1]) {
        const speed = getFlowSpeed(route.length * ratio, route.length, difficulty.baseSpeed, n);
        expect(speed).toBeCloseTo(
          flowAt(route.length * ratio, route.length, difficulty.baseSpeed, n),
          10,
        );
        expect(speed).toBeGreaterThanOrEqual(difficulty.baseSpeed);
        expect(speed).toBeLessThanOrEqual(2 * difficulty.baseSpeed);
        if (ratio >= 0.75) {
          expect(speed).toBe(difficulty.baseSpeed);
        }
      }
    }
    const presets: unknown = Reflect.get(config, 'DIFFICULTY_PRESETS');
    expect(presets).toEqual(SPEEDS);
    expect(config.DEFAULT_DIFFICULTY).toBe((presets as typeof SPEEDS).medium);
    expect(config).not.toHaveProperty('MATCH_SCORE');
  },
);
