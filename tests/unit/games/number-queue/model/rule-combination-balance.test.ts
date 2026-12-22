import { expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import * as rules from '@/games/number-queue/model/rules';
import { createRoundValues } from '../../../../fixtures/games/number-queue/round-helpers';
import type { RoundRule } from '@/games/number-queue/model/types';
import type {
  GameEngine,
  GameSnapshot,
} from '../../../../fixtures/games/number-queue/speed-progress-model';
import { finishEntry } from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { inputCases, nextBirthMs } from '../../../../fixtures/games/number-queue/round-setup-model';
import { ROUTES } from '../../../../fixtures/games/number-queue/rule-track-model';
import {
  ROWS,
  actualPools,
  canonical,
  drawBudget,
  groups,
  legal,
  poolSizes,
  poolInput,
  possiblePairs,
} from '../../../../fixtures/games/number-queue/rule-combination-balance-model';

test('all 20 canonical profiles publish the independent combination budget', () => {
  expect(ROWS.map((rule) => rules.getRuleTrackProfile(rule))).toEqual(ROWS.map(canonical));
});

test.each([1, 2, 3])(
  'subtract %s pools are closed balanced stars with exact finite RNG',
  (target) => {
    const rule: RoundRule = { target, operation: 'subtract' };
    for (const total of [50, 54]) {
      for (const input of inputCases(16)) {
        const random = vi.fn(input.random),
          pools = actualPools(random, rule, total);
        expect(pools.map((p) => p.length)).toEqual(poolSizes(rule, total));
        expect(random).toHaveBeenCalledTimes(drawBudget(rule, total));
        for (let i = 0; i < pools.length; i += 1) {
          // The asserted pool sizes share the two cohort groups; nonempty set/worklist guards protect their reads, and center is asserted defined before counting it.
          const values = pools[i]!,
            edges = groups(rule)[i]!;
          const support = [...new Set(edges.flat())];
          const first = values.slice(0, 6);
          expect(first.some((a, i) => first.slice(i + 1).some((b) => legal(a, b, rule)))).toBe(
            true,
          );
          expect(values.every((v) => Number.isInteger(v) && support.includes(v))).toBe(true);
          function count(v: number) {
            return values.filter((x) => x === v).length;
          }
          for (const [a, b] of edges) {
            expect(count(a)).toBeGreaterThan(0);
            expect(count(b)).toBeGreaterThan(0);
          }
          const remaining = new Set(support);
          while (remaining.size) {
            const component = new Set<number>(),
              todo = [remaining.values().next().value!];
            while (todo.length) {
              const v = todo.pop()!;
              if (component.has(v)) {
                continue;
              }
              component.add(v);
              todo.push(...support.filter((w) => legal(v, w, rule) && !component.has(w)));
            }
            component.forEach((v) => remaining.delete(v));
            const nodes = [...component],
              center = nodes.find((v) => nodes.every((w) => v === w || legal(v, w, rule)));
            expect(center, 'induced component must be a closed edge/star').toBeDefined();
            const leaves = nodes.filter((v) => v !== center);
            expect(leaves.every((a) => leaves.every((b) => !legal(a, b, rule)))).toBe(true);
            expect(count(center!)).toBe(leaves.reduce((n, v) => n + count(v), 0));
          }
        }
      }
    }
  },
);

test('the flat pool wrapper produces the same stream and uses 68 draws by default', () => {
  const rule: RoundRule = { target: 10, operation: 'add' };
  const a = vi.fn(() => 0),
    b = vi.fn(() => 0);
  expect(createRoundValues(a, rule, 50)).toEqual(actualPools(b, rule, 50).flat());
  expect(a).toHaveBeenCalledTimes(68);
  expect(b).toHaveBeenCalledTimes(68);
});

test.each([0, -2, 3, NaN, Infinity, 10])(
  'invalid pure budget %s rejects before any random draw',
  (totalBalls) => {
    const random = vi.fn(() => 0);
    expect(() =>
      rules.createRoundPools(random, { target: 1, operation: 'subtract' }, totalBalls),
    ).toThrow(RangeError);
    expect(random).not.toHaveBeenCalled();
  },
);

test('the default speed and speed 12 use the same budget and batch with a two-argument start', () => {
  for (const isExplicit of [false, true]) {
    const engine = createEngine(
      isExplicit
        ? {
            trackLength: 1020,
            random: () => 0,
            difficulty: { baseSpeed: 12 },
          }
        : { trackLength: ROUTES[3].length, random: () => 0 },
    );
    expect(engine.start({ target: 10, operation: 'subtract' })).toBe(true);
    expect(engine.getSnapshot()).toMatchObject({
      totalBalls: 10,
      remainingToSpawn: 8,
    });
    expect(engine.getSnapshot().balls).toHaveLength(2);
    engine.pause();
    engine.restart();
    expect(engine.getSnapshot()).toMatchObject({
      totalBalls: 10,
      remainingToSpawn: 10,
      balls: [],
      status: 'ready',
    });
  }
});

type Choice = 'front' | 'back' | 'cycle';
function play(
  engine: GameEngine,
  rule: RoundRule,
  choice: Choice,
  stop?: (s: GameSnapshot, seen: number) => boolean,
) {
  const n = canonical(rule).totalBalls,
    sizes = poolSizes(rule, n),
    seen = new Map<number, number>();
  const removed = new Set<number>();
  let previous: GameSnapshot | undefined,
    turn = 0;
  let pending: { ids: [firstId: number, secondId: number]; at: number; first: boolean } | undefined;
  function audit() {
    const s = engine.getSnapshot();
    expect(s.balls.length + s.remainingToSpawn + s.clearedBalls).toBe(n);
    expect(s.totalBalls).toBe(n);
    expect(new Set(s.balls.map((b) => b.id)).size).toBe(s.balls.length);
    for (const b of [...s.balls].sort((a, b) => a.id - b.id)) {
      expect(removed.has(b.id)).toBe(false);
      if (seen.has(b.id)) {
        expect(b.value).toBe(seen.get(b.id));
      } else {
        expect(Number.isInteger(b.value)).toBe(true);
        expect(b.value).toBeGreaterThanOrEqual(0);
        expect(b.value).toBeLessThanOrEqual(10);
        if (seen.size < (sizes[0] ?? 0)) {
          expect(groups(rule)[0]?.flat()).toContain(b.value);
        }
        if (seen.size) {
          expect(b.id).toBeGreaterThan(Math.max(...seen.keys()));
        }
        seen.set(b.id, b.value);
      }
    }
    if (previous) {
      const gone = previous.balls.filter((b) => !s.balls.some((x) => x.id === b.id));
      if (gone.length) {
        expect(gone).toHaveLength(2);
        expect(s.clearedBalls - previous.clearedBalls).toBe(2);
      }
      gone.forEach((b) => removed.add(b.id));
    }
    previous = s;
    return s;
  }
  for (let step = 0; step < 6000; step += 1) {
    let s = audit();
    if (stop?.(s, seen.size) || s.status !== 'running') {
      return { state: s, seen, removed };
    }
    if (!pending && !s.inputLocked) {
      const pairs = possiblePairs(
        [...s.balls].sort((a, b) => b.s - a.s),
        rule,
      );
      let pairIndex: number;
      if (choice === 'front') {
        pairIndex = 0;
      } else if (choice === 'back') {
        pairIndex = pairs.length - 1;
      } else {
        pairIndex = turn % Math.max(1, pairs.length);
      }
      const ids = pairs[pairIndex];
      if (ids) {
        pending = { ids, at: s.simulationMs, first: false };
        turn += 1;
      }
    }
    if (pending && (choice !== 'front' || s.simulationMs >= pending.at + 1500) && !pending.first) {
      expect(s.inputLocked).toBe(false);
      engine.select(pending.ids[0]);
      pending.first = true;
      audit();
    }
    s = engine.getSnapshot();
    if (pending && (choice !== 'front' || s.simulationMs >= pending.at + 3000)) {
      const clearedBalls = s.clearedBalls;
      expect(s.inputLocked).toBe(false);
      engine.select(pending.ids[1]);
      expect(engine.getSnapshot().clearedBalls).toBe(clearedBalls + 2);
      pending = undefined;
      const after = audit();
      if (stop?.(after, seen.size)) {
        return { state: after, seen, removed };
      }
    }
    s = engine.getSnapshot();
    if (s.status !== 'running') {
      return { state: s, seen, removed };
    }
    const delta = pending
      ? Math.min(100, pending.at + (pending.first ? 3000 : 1500) - s.simulationMs)
      : 100;
    expect(delta).toBeGreaterThan(0);
    engine.advance(delta);
  }
  throw new Error('Public finite play exceeded the original bounded clock steps');
}
const branches = [1, 2, 3].flatMap((target) =>
  (['front', 'back', 'cycle'] as const).map((choice) => ({ target, choice })),
);
test.each(branches)(
  'subtract $target/$choice preserves all finite cohort events through won',
  ({ target, choice }) => {
    const rule: RoundRule = { target, operation: 'subtract' };
    for (const input of inputCases(16)) {
      const random = vi.fn(input.random),
        engine = createEngine({ trackLength: ROUTES[3].length, random });
      expect(engine.start(rule, ROUTES[3].length)).toBe(true);
      expect(random).toHaveBeenCalledTimes(drawBudget(rule));
      const result = play(engine, rule, choice);
      expect(result.state).toMatchObject({
        status: 'won',
        clearedBalls: 50,
        balls: [],
        remainingToSpawn: 0,
      });
      expect(result.seen.size).toBe(50);
      expect(result.removed.size).toBe(50);
      expect(random.mock.calls.length).toBeLessThanOrEqual(drawBudget(rule) + 44);
      const won = engine.getSnapshot();
      engine.advance(50000);
      engine.select(0);
      engine.resume();
      expect(engine.getSnapshot()).toEqual(won);
    }
  },
);

test('a four-ball batch takes 440 ms to enter with 26 balls still in reserve', () => {
  const rule: RoundRule = { target: 1, operation: 'subtract' };
  const prefix = [0, 1, 1, 2, 4, 5, 5, 6, 8, 9, 9, 10, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1];
  const engine = createEngine({ trackLength: ROUTES[3].length, random: poolInput(rule, prefix) });
  engine.start(rule, ROUTES[3].length);
  finishEntry(engine);
  for (let i = 0; i < 2; i += 1) {
    engine.advance(nextBirthMs(engine.getSnapshot()) + 1e-6);
  }
  expect(engine.getSnapshot().balls).toHaveLength(8);
  expect(
    engine
      .getSnapshot()
      .balls.map((b) => b.value)
      .sort((a, b) => a - b),
  ).toEqual([...prefix.slice(0, 8)].sort((a, b) => a - b));
  const result = play(
    engine,
    rule,
    'back',
    (s) => s.balls.length === 4 && s.remainingToSpawn === 26 && s.entryOffset !== null,
  );
  expect(result.state).toMatchObject({
    status: 'running',
    remainingToSpawn: 26,
    inputLocked: true,
    entryOffset: 232,
  });
  const time = result.state.simulationMs;
  finishEntry(engine);
  expect(engine.getSnapshot().simulationMs - time).toBeCloseTo(440, 7);
  expect(engine.getSnapshot().balls.map((b) => b.s)).toEqual([32, 88, 144, 200]);
});

test.each([1, 2, 3])(
  'subtract %s keeps feeding a live queue across the pool boundary',
  (target) => {
    const rule: RoundRule = { target, operation: 'subtract' };
    const engine = createEngine({ trackLength: ROUTES[3].length, random: () => 0 });
    engine.start(rule);
    const { state } = play(engine, rule, 'front', (s, seen) => seen === 24 && !s.inputLocked);
    expect(state.remainingToSpawn).toBe(26);
    expect(state.balls.length).toBeGreaterThan(0);
    for (const ball of state.balls) {
      expect(
        state.balls.some((other) => other.id !== ball.id && legal(ball.value, other.value, rule)),
      ).toBe(true);
    }
    const due = nextBirthMs(state);
    engine.advance(due - 0.001);
    expect(engine.getSnapshot().remainingToSpawn).toBe(26);
    engine.advance(0.002);
    const after = engine.getSnapshot();
    expect(after).toMatchObject({ status: 'running', remainingToSpawn: 25, entryOffset: null });
    expect(after.balls.slice(1).map(({ id, value }) => ({ id, value }))).toEqual(
      state.balls.map(({ id, value }) => ({ id, value })),
    );
    expect(after.balls[0]?.s).toBeCloseTo(0, 3);
    engine.advance(200000);
    const lost = engine.getSnapshot();
    expect(lost.status).toBe('gameOver');
    expect(lost.remainingToSpawn).toBeLessThan(25);
    expect(lost.balls.at(-1)?.s).toBeCloseTo(ROUTES[3].length, 7);
  },
);

test('20/50 with two 8s and two 9s feeds the next ball without a clear or a value change', () => {
  const rule: RoundRule = { target: 1, operation: 'subtract' };
  const prefix = [0, 1, 1, 2, 4, 5, 5, 6, 9, 10, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 8, 9, 8, 9];
  const engine = createEngine({ trackLength: ROUTES[3].length, random: poolInput(rule, prefix) });
  engine.start(rule);
  for (let pair = 0; pair < 10; pair += 1) {
    if (pair % 3 === 0) {
      finishEntry(engine);
    }
    const [first, second] = engine.getSnapshot().balls;
    if (!first || !second) {
      throw new Error('Expected the next seeded pair');
    }
    engine.select(first.id);
    engine.select(second.id);
    engine.advance(300);
  }
  const before = engine.getSnapshot();
  expect(before).toMatchObject({ clearedBalls: 20, remainingToSpawn: 26, inputLocked: false });
  expect(before.balls.map((ball) => ball.value).sort()).toEqual([8, 8, 9, 9]);
  engine.advance(nextBirthMs(before) + 0.001);
  const after = engine.getSnapshot();
  expect(after).toMatchObject({ clearedBalls: 20, remainingToSpawn: 25, entryOffset: null });
  expect(after.balls.slice(1).map(({ id, value }) => [id, value])).toEqual(
    before.balls.map(({ id, value }) => [id, value]),
  );
});

test('a blocked subtraction chain uses two unseen slots without stranding either end', () => {
  const live = [
    { id: 1, value: 0, s: 0 },
    { id: 2, value: 1, s: 56 },
  ];
  const { stock, deferred } = rules.admitSubtractionPairs(live, [2, 3], 1);
  expect(deferred).toEqual([]);
  expect(stock).toHaveLength(2);
  const values = [0, 1, ...stock];
  for (const [a, b] of possiblePairs(
    values.map((value, id) => ({ id, value, s: 56 * id })),
    { operation: 'subtract', target: 1 },
  )) {
    const rest = values.filter((_, id) => id !== a && id !== b);
    expect(rest).toHaveLength(2);
    expect(Math.abs(Number(rest[0]) - Number(rest[1]))).toBe(1);
  }
});

test('cohort handoff preserves split events and explicit pause on the sole clock', () => {
  const engines = [
    createEngine({ trackLength: ROUTES[3].length, random: () => 0 }),
    createEngine({ trackLength: ROUTES[3].length, random: () => 0 }),
  ];
  const rule: RoundRule = { target: 1, operation: 'subtract' };
  for (const engine of engines) {
    engine.start(rule, ROUTES[3].length);
    const result = play(engine, rule, 'back', (s) => s.clearedBalls === 22 && !s.inputLocked);
    expect(result.state.balls).toHaveLength(2);
    // The two-engine fixture is explicit; each checked two-ball cohort remainder supplies the final active-pool pair.
    const ids = possiblePairs(result.state.balls, rule)[0]!;
    engine.select(ids[0]);
    engine.pause();
    const paused = engine.getSnapshot();
    engine.advance(9999);
    expect(engine.getSnapshot()).toEqual(paused);
    engine.resume();
    engine.select(ids[1]);
    expect(engine.getSnapshot()).toMatchObject({
      clearedBalls: 24,
      totalBalls: 50,
      status: 'running',
      remainingToSpawn: 20,
    });
  }
  engines[0]!.advance(600);
  engines[1]!.advance(200);
  engines[1]!.advance(400);
  expect(engines[1]!.getSnapshot()).toEqual(engines[0]!.getSnapshot());
});
