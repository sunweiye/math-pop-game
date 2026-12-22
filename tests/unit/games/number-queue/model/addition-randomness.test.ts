import { describe, expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { isMatch } from '@/games/number-queue/model/rules';
import { findPair } from '../../../../fixtures/games/number-queue/round-helpers';
import { validPairIds } from '../../../../fixtures/games/number-queue/model';
import { roundRandom } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  finishEntry,
  nextBirthMs,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

// Geometry, closure, lifetime and input constraints remain integration assertions.
describe('fixed-10 addition rules', () => {
  test('all 400 ordered inputs accept exactly the nine legal positive addition pairs', () => {
    let accepted = 0;
    for (let a = 1; a <= 20; a += 1) {
      for (let b = 1; b <= 20; b += 1) {
        const shouldMatch = a <= 9 && b <= 9 && a + b === 10;
        expect.soft(isMatch(a, b), `${a}, ${b}`).toBe(shouldMatch);
        if (isMatch(a, b)) {
          accepted += 1;
        }
      }
    }
    expect(accepted).toBe(9);
  });

  test('findPair skips a wrong sum and returns distinct addition IDs', () => {
    const balls = [
      { id: 90, value: 2, s: 0 },
      { id: 12, value: 3, s: 56 },
      { id: 34, value: 8, s: 112 },
    ];
    // The explicit 2/8 fixture contains a distinct-ID legal pair 90/34.
    expect(new Set(findPair(balls)!)).toEqual(new Set([90, 34]));
    expect(findPair(balls.slice(0, 2))).toBeNull();
    expect(
      findPair([
        { id: 7, value: 1, s: 0 },
        { id: 7, value: 9, s: 56 },
      ]),
    ).toBeNull();
  });

  test('an incorrect pair uses actual addition feedback without changing either ball', () => {
    const engine = createEngine({ trackLength: 100_000, random: roundRandom([1, 2, 3, 4, 5, 9]) });
    engine.start();
    finishEntry(engine);
    const before = engine.getSnapshot();
    expect(before.balls.map(({ value }) => value)).toEqual([1, 2, 3, 4, 5, 9]);
    // The declared six-value prefix is asserted above before the first two IDs are selected.
    engine.select(before.balls[0]!.id);
    engine.select(before.balls[1]!.id);
    const after = engine.getSnapshot();
    expect.soft(after.clearedBalls).toBe(0);
    expect.soft(after.balls).toEqual(before.balls);
    expect.soft(after.feedback.kind).toBe('incorrect');
    expect.soft(after.feedback).toMatchObject({ left: 1, right: 2 });
    expect(after.feedback).not.toHaveProperty('text');
  });

  test.each([false, true])(
    'rejects a wrong sum, reverse=%s, without removal or cleared progress',
    (isReversed) => {
      const engine = createEngine({
        trackLength: 100_000,
        random: roundRandom([1, 2, 3, 4, 5, 9]),
      });
      engine.start();
      finishEntry(engine);
      const before = engine.getSnapshot();
      const ids = before.balls.slice(0, 2).map(({ id }) => id);
      if (isReversed) {
        ids.reverse();
      }
      // The first two IDs come from the six-ball fixture; reversing that two-element array preserves both indexes.
      engine.select(ids[0]!);
      engine.select(ids[1]!);
      const after = engine.getSnapshot();
      expect.soft(after.clearedBalls).toBe(0);
      expect.soft(after.balls).toEqual(before.balls);
      expect.soft(after.feedback.kind).toBe('incorrect');
      expect(after.feedback).toMatchObject({
        left: isReversed ? 2 : 1,
        right: isReversed ? 1 : 2,
      });
    },
  );
});

describe('a finite round balances combinations across batches', () => {
  test.each([0, 0.049999999, 0.05, 0.499999999, 0.5, 0.949999999, 0.95, 0.999999999])(
    'constant RNG %f still generates a legal initially playable round with exactly68 draws',
    (input) => {
      const random = vi.fn(() => input);
      const engine = createEngine({ trackLength: 100_000, random });
      expect(engine.getSnapshot().balls).toHaveLength(0);
      expect(random).not.toHaveBeenCalled();
      engine.start();
      const state = engine.getSnapshot();
      expect(state).toMatchObject({ totalBalls: 50, remainingToSpawn: 44, clearedBalls: 0 });
      expect(state.balls).toHaveLength(6);
      expect(
        state.balls.every(({ value }) => Number.isInteger(value) && value >= 0 && value <= 10),
      ).toBe(true);
      expect(validPairIds(state.balls)).not.toBeNull();
      expect(random).toHaveBeenCalledTimes(68);
    },
  );

  test('consumes68 round draws then one draw per ordinary unprotected stock birth', () => {
    const random = vi.fn(roundRandom([1, 9, 2, 8, 3, 7, 4, 6]));
    const engine = createEngine({ trackLength: 100_000, random });
    expect(engine.getSnapshot().balls).toHaveLength(0);
    expect(random).not.toHaveBeenCalled();
    engine.start();
    expect(engine.getSnapshot().balls.map(({ value }) => value)).toEqual([1, 9, 2, 8, 3, 7]);
    expect(random).toHaveBeenCalledTimes(68);
    finishEntry(engine);
    for (const expectedValue of [4, 6]) {
      const before = engine.getSnapshot();
      const ids = new Set(before.balls.map(({ id }) => id));
      const previousDraws = random.mock.calls.length;
      engine.advance(nextBirthMs(before, 100_000));
      const after = engine.getSnapshot();
      expect(after.balls.filter(({ id }) => !ids.has(id)).map(({ value }) => value)).toEqual([
        expectedValue,
      ]);
      expect(random.mock.calls.length - previousDraws).toBe(1);
      expect(after.remainingToSpawn).toBe(before.remainingToSpawn - 1);
      expect(
        after.balls.filter(({ id }) => ids.has(id)).map(({ id, value }) => ({ id, value })),
      ).toEqual(before.balls.map(({ id, value }) => ({ id, value })));
    }
  });

  test('production default delegates the68 round-generation inputs to Math.random', () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const engine = createEngine({ trackLength: 100_000 });
      expect(random).not.toHaveBeenCalled();
      engine.start();
      expect(engine.getSnapshot().balls.every(({ value }) => value >= 0 && value <= 10)).toBe(true);
      expect(validPairIds(engine.getSnapshot().balls)).not.toBeNull();
      expect(random).toHaveBeenCalledTimes(68);
    } finally {
      random.mockRestore();
    }
  });
});

describe('lifetime ID/value stability', () => {
  test.each([false, true])(
    'only removes a sum-10 pair and never rewrites survivors, reverse=%s',
    (isReversed) => {
      const random = vi.fn(roundRandom([1, 9, 2, 3, 4, 5]));
      const engine = createEngine({ trackLength: 100_000, random });
      engine.start();
      finishEntry(engine);
      const before = engine.getSnapshot();
      expect(before.balls.map(({ value }) => value)).toEqual([1, 9, 2, 3, 4, 5]);
      const beforeDraws = random.mock.calls.length;
      const pair = before.balls.slice(0, 2).map(({ id }) => id);
      if (isReversed) {
        pair.reverse();
      }
      // The asserted prefix starts with 1 and 9; its two saved IDs remain present when their order is reversed.
      engine.select(pair[0]!);
      engine.select(pair[1]!);
      const after = engine.getSnapshot();
      const expected = before.balls.slice(2);
      expect(validPairIds(after.balls)).toBeNull();
      expect.soft(after.clearedBalls).toBe(2);
      expect
        .soft(after.balls.map(({ id, value }) => ({ id, value })))
        .toEqual(expected.map(({ id, value }) => ({ id, value })));
      expect.soft(random).toHaveBeenCalledTimes(beforeDraws);
      expect.soft(after.feedback.kind).toBe('correct');
      expect
        .soft(after.feedback)
        .toMatchObject({ left: isReversed ? 9 : 1, right: isReversed ? 1 : 9 });
      expect(after.feedback).not.toHaveProperty('text');
    },
  );
});
