import { finishEntry } from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { describe, expect, test } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import * as rules from '@/games/number-queue/model/rules';
import { findPair } from '../../../../fixtures/games/number-queue/round-helpers';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';
import {
  matches,
  range,
  type RoundRule,
} from '../../../../fixtures/games/number-queue/round-setup-model';

// Exercise the optional target through the public function.
const match = matches;

describe('behavior: addition and rule-derived inclusive addends', () => {
  test.each([
    [1, 9],
    [9, 1],
    [2, 8],
    [5, 5],
    [0, 10],
  ])('accepts %i + %i at target10', (a, b) => {
    expect(match(a, b)).toBe(true);
  });

  test.each([
    [1, 11],
    [-1, 9],
    [1.5, 11.5],
    [10, 20],
  ])('rejects non-addition or out-of-domain %f, %f', (a, b) => {
    expect(match(a, b)).toBe(false);
  });

  test('rejects an ordinary wrong sum without inventing a match', () => {
    expect(match(2, 7)).toBe(false);
    expect(match(2.5, 7.5)).toBe(false);
  });

  test('derives all accepted ordered pairs from internal target8', () => {
    for (let a = 0; a <= 12; a += 1) {
      for (let b = 0; b <= 12; b += 1) {
        const shouldMatch = a >= 0 && a <= 8 && b >= 0 && b <= 8 && a + b === 8;
        expect.soft(match(a, b, { target: 8, operation: 'add' }), a + ', ' + b).toBe(shouldMatch);
      }
    }
  });

  test('findPair accepts equal values on distinct IDs and rejects the same ID', () => {
    expect(
      findPair([
        { id: 7, value: 5, s: 0 },
        { id: 7, value: 5, s: 56 },
      ]),
    ).toBeNull();
    expect(
      findPair([
        { id: 7, value: 5, s: 0 },
        { id: 8, value: 5, s: 56 },
      ]),
    ).toEqual([7, 8]);
  });
});

describe('public exports for round generation and operand limits', () => {
  test('getBallValueRange derives legal target2,8,10 ranges and rejects target12', () => {
    // This is a view of the project-owned range export; the following non-soft assertion checks it is callable before use.
    const actualRange = Reflect.get(rules, 'getBallValueRange') as
      ((rule?: RoundRule) => readonly [min: number, max: number]) | undefined;
    expect(actualRange, 'new public range function').toBeTypeOf('function');
    if (!actualRange) {
      return;
    }
    expect(range()).toEqual([0, 10]);
    for (const target of [2, 8, 10]) {
      expect(range({ target, operation: 'add' })).toEqual([0, target]);
    }
    expect(() => range({ target: 12, operation: 'add' })).toThrowError(
      new RangeError(
        'Invalid round rule: target must be an integer from 1 to 10 and operation must be add or subtract',
      ),
    );
  });

  test('createRoundPools exists and satisfies the finite bag contract on 259 inputs', () => {
    // The project-owned finite-round export is asserted callable before invocation; subsequent cases verify its actual array contract.
    const createRoundPools = Reflect.get(rules, 'createRoundPools') as
      ((random?: () => number) => number[][]) | undefined;
    expect(createRoundPools, 'public pool generator').toBeTypeOf('function');
    if (!createRoundPools) {
      return;
    }
    let cycle = 0;
    // Modulo five keeps the nonnegative cycle counter inside this fixed five-value list.
    const inputs = [
      ...Array.from({ length: 256 }, (_, seed) => seededRandom(seed)),
      () => 0,
      () => 0.9999999999999999,
      () => [0, 0.2, 0.4, 0.6, 0.8][cycle++ % 5]!,
    ];
    let nonPairedPrefixWitnesses = 0;
    for (const input of inputs) {
      let draws = 0;
      const values = createRoundPools(() => {
        expect(++draws, 'default finite generation uses at most 68 draws').toBeLessThanOrEqual(68);
        return input();
      }).flat();
      expect(draws).toBe(68);
      expect(values).toHaveLength(50);
      expect(values.every((v) => Number.isInteger(v) && v >= 0 && v <= 10)).toBe(true);
      function count(v: number) {
        return values.filter((n) => n === v).length;
      }
      for (let a = 0; a <= 4; a += 1) {
        expect(count(a)).toBeGreaterThan(0);
        expect(count(a)).toBe(count(10 - a));
      }
      expect(count(5)).toBeGreaterThanOrEqual(2);
      expect(count(5) % 2).toBe(0);
      const initial = values.slice(0, 6);
      expect(initial.some((a, i) => initial.slice(i + 1).some((b) => a + b === 10))).toBe(true);
      // The 50-value assertion gives a six-value prefix; each declared index 0,2,4 and its successor are in range.
      if ([0, 2, 4].some((i) => initial[i]! + initial[i + 1]! !== 10)) {
        nonPairedPrefixWitnesses += 1;
      }
    }
    expect(nonPairedPrefixWitnesses).toBeGreaterThan(0);
  });
});

describe('engine state and round snapshots', () => {
  test('a real generated initial addition pair clears progress once and removes only its IDs', () => {
    const values = [1, 9, 2, 8, 3, 7];
    let draw = 0;
    // The nonempty six-value tape and modulo operation bound the returned draw index.
    const engine = createEngine({
      trackLength: 100_000,
      random: () => (values[draw++ % values.length]! - 0.5) / 20,
    });
    engine.start();
    finishEntry(engine);
    const before = engine.getSnapshot();
    const first = before.balls.find((a) =>
      before.balls.some((b) => b.id !== a.id && a.value + b.value === 10),
    );
    expect(first, 'actual initial mathematical addition pair').toBeDefined();
    // The asserted first ball has a distinct legal mate in the same snapshot by its search predicate; both saved balls remain available as comparison data.
    const second = before.balls.find((b) => b.id !== first!.id && first!.value + b.value === 10)!;
    engine.select(first!.id);
    engine.select(second.id);
    const after = engine.getSnapshot();
    expect.soft(after.clearedBalls).toBe(2);
    expect.soft(after.feedback.kind).toBe('correct');
    expect.soft(after.feedback).toMatchObject({ left: first!.value, right: second.value });
    expect.soft(after.feedback).not.toHaveProperty('text');
    expect(after.balls.map(({ id, value }) => ({ id, value }))).toEqual(
      before.balls
        .filter(({ id }) => id !== first!.id && id !== second.id)
        .map(({ id, value }) => ({ id, value })),
    );
  });

  test('wrong selection reports its actual sum and preserves the round', () => {
    const engine = createEngine({ trackLength: 100_000, random: () => 0 });
    engine.start();
    finishEntry(engine);
    const before = engine.getSnapshot();
    // The zero-RNG six-ball fixture contains the first ball and a distinct wrong-sum partner, which is asserted defined below.
    const a = before.balls[0]!;
    const b = before.balls.find((ball) => ball.id !== a.id && a.value + ball.value !== 10)!;
    expect(b, 'actual incorrect initial pair').toBeDefined();
    engine.select(a.id);
    engine.select(b.id);
    const after = engine.getSnapshot();
    expect(after.clearedBalls).toBe(0);
    expect(after.balls).toEqual(before.balls);
    expect(after.feedback.kind).toBe('incorrect');
    expect.soft(after.feedback).toMatchObject({ left: a.value, right: b.value });
    expect(a.value + b.value).not.toBe(10);
  });

  test('initial engine values obey the inclusive target-derived range', () => {
    const engine = createEngine({ trackLength: 640, random: () => 0.9999999999999999 });
    expect(engine.getSnapshot().balls).toHaveLength(0);
    engine.start();
    expect(
      engine
        .getSnapshot()
        .balls.every(({ value }) => Number.isInteger(value) && value >= 0 && value <= 10),
    ).toBe(true);
  });

  test('ready reserves 50 balls without generating the queue', () => {
    const state = createEngine({ trackLength: 640, random: () => 0 }).getSnapshot();
    expect(state.balls).toHaveLength(0);
    expect(state).toHaveProperty('totalBalls', 50);
    expect(state).toHaveProperty('remainingToSpawn', 50);
  });

  test('real no-input loss exposes no next spawn timer and stays terminal', () => {
    const engine = createEngine({ trackLength: 640, random: () => 0 });
    engine.start();
    finishEntry(engine);
    for (let i = 0; i < 5000 && engine.getSnapshot().status === 'running'; i += 1) {
      engine.advance(16);
    }
    const terminal = engine.getSnapshot();
    expect(terminal.status).toBe('gameOver');
    expect.soft(terminal).not.toHaveProperty('nextSpawnInMs');
    engine.start();
    engine.resume();
    engine.advance(16);
    expect(engine.getSnapshot()).toEqual(terminal);
  });
});
