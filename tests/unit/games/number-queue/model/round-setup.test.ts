import { canonical } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';
import { expect, test, vi } from 'vitest';
import { getFlowSpeed } from '@/games/number-queue/model/engine';
import {
  ALL_RULES,
  DEFAULT_RULE,
  LENGTH,
  confirm,
  createRoundEngine,
  finishRoundEntry,
  generationDraws,
  inputCases,
  nextBirthMs,
  playRule50,
  ruleRoundInput,
  validPairIds,
  type RoundRule,
} from '../../../../fixtures/games/number-queue/round-setup-model';

test('lazy constructor and ready queries reserve 50 without generating values, IDs or RNG', () => {
  const random = vi.fn(() => 0),
    engine = createRoundEngine({ random });
  expect(random).not.toHaveBeenCalled();
  expect(engine.getSnapshot()).toMatchObject({
    status: 'ready',
    target: 10,
    operation: 'add',
    balls: [],
    remainingToSpawn: 50,
    clearedBalls: 0,
    simulationMs: 0,
    selectedId: null,
    entryOffset: null,
    inputLocked: false,
    feedback: { kind: 'idle', left: null, right: null },
  });
  const ready = engine.getSnapshot();
  engine.advance(50_000);
  engine.select(0);
  engine.cancelSelection();
  engine.resume();
  expect(engine.getSnapshot()).toEqual(ready);
  expect(random).not.toHaveBeenCalled();
});

const invalidRules: { label: string; value: unknown }[] = [
  { label: 'null', value: null },
  { label: 'string', value: 'add' },
  { label: 'scalar', value: 10 },
  { label: 'boolean', value: true },
  { label: 'empty', value: {} },
  { label: 'array', value: [] },
  ...[0, 11, 12, -1, 1.5, NaN, Infinity, -Infinity, null, undefined, '10', true].map(
    (target, index) => ({ label: `target${index}`, value: { target, operation: 'add' } }),
  ),
  ...['both', 'addition', null, undefined, ['add', 'subtract'], true].map((operation, index) => ({
    label: `operation${index}`,
    value: { target: 10, operation },
  })),
];
test.each(invalidRules)(
  'invalid confirmation $label leaves every ready byte and draw unchanged',
  ({ value }) => {
    const random = vi.fn(() => 0),
      engine = createRoundEngine({ random });
    const before = engine.getSnapshot(),
      draws = random.mock.calls.length;
    const result = confirm(engine, value);
    expect(engine.getSnapshot()).toEqual(before);
    expect(random).toHaveBeenCalledTimes(draws);
    expect(result).toBe(false);
  },
);

test('omitted and undefined arguments confirm the accepted rule only once', () => {
  for (const isExplicit of [false, true]) {
    const random = vi.fn(() => 0),
      engine = createRoundEngine({ random });
    const isAccepted = isExplicit
      ? Reflect.apply(engine.start, engine, [undefined])
      : engine.start();
    expect(random).toHaveBeenCalledTimes(68);
    expect(isAccepted).toBe(true);
    expect(engine.getSnapshot()).toMatchObject({
      target: 10,
      operation: 'add',
      status: 'running',
      remainingToSpawn: 44,
      inputLocked: true,
      entryOffset: 344,
    });
    expect(engine.getSnapshot().balls).toHaveLength(6);
    const first = engine.getSnapshot();
    expect(engine.start({ target: 1, operation: 'subtract' })).toBe(false);
    expect(engine.getSnapshot()).toEqual(first);
    expect(random).toHaveBeenCalledTimes(68);
  }
});

test('accepted draft is copied, frozen for the round and independent of another engine', () => {
  // The literal operation is widened only to allow the draft mutation exercised below.
  const requested = { target: 3, operation: 'subtract' as 'add' | 'subtract' };
  const engine = createRoundEngine({ random: () => 0 });
  engine.start(requested);
  requested.target = 10;
  requested.operation = 'add';
  expect(engine.getSnapshot()).toMatchObject({ target: 3, operation: 'subtract' });
  engine.pause();
  expect(engine.start(DEFAULT_RULE)).toBe(false);
  engine.resume();
  expect(engine.getSnapshot()).toMatchObject({ target: 3, operation: 'subtract' });
  const other = createRoundEngine();
  expect(other.getSnapshot()).toMatchObject({
    status: 'ready',
    target: 10,
    operation: 'add',
    balls: [],
    remainingToSpawn: 50,
  });
});

function posed(rule: RoundRule, prefix: readonly number[]) {
  const random = vi.fn(ruleRoundInput(rule, prefix, () => 0, canonical(rule).totalBalls)),
    engine = createRoundEngine({ random });
  engine.start(rule);
  finishRoundEntry(engine);
  const visible = prefix.slice(0, canonical(rule).batchSize === 2 ? 4 : 6);
  while (engine.getSnapshot().balls.length < visible.length) {
    expect(engine.getSnapshot().status).toBe('running');
    engine.advance(nextBirthMs(engine.getSnapshot()) + 1e-6);
  }
  expect([...engine.getSnapshot().balls].sort((a, b) => a.id - b.id).map((b) => b.value)).toEqual(
    visible,
  );
  return { engine, random };
}
test('addition selects zero, cancels the same ball and clears two distinct ones at target two', () => {
  const { engine } = posed({ target: 2, operation: 'add' }, [0, 2, 1, 1, 0, 2]);
  const ids = engine
    .getSnapshot()
    .balls.map((b) => b.id)
    .sort((a, b) => a - b);
  // posed verifies the declared four visible values; after removing the two 1 s, the retained 0/2 IDs still identify the remaining pair.
  engine.select(ids[0]!);
  expect(engine.getSnapshot()).toMatchObject({
    selectedId: ids[0],
    feedback: { kind: 'selected', left: 0, right: null },
  });
  engine.select(ids[0]!);
  expect(engine.getSnapshot()).toMatchObject({
    selectedId: null,
    clearedBalls: 0,
    feedback: { kind: 'idle' },
  });
  engine.select(ids[2]!);
  engine.select(ids[3]!);
  expect(engine.getSnapshot()).toMatchObject({
    clearedBalls: 2,
    feedback: { kind: 'correct', left: 1, right: 1, ballIds: [ids[2], ids[3]] },
  });
  expect(engine.getSnapshot().balls).toHaveLength(2);
  engine.advance(300);
  engine.select(ids[0]!);
  engine.select(ids[1]!);
  expect(engine.getSnapshot()).toMatchObject({
    clearedBalls: 4,
    feedback: { kind: 'correct', left: 0, right: 2 },
  });
});

test.each([
  { first: 0, second: 1, left: null, right: 1, complete: [4, 1], correct: true },
  { first: 1, second: 0, left: 4, right: null, complete: [4, 1], correct: true },
  { first: 4, second: 5, left: 3, right: null, complete: [6, 3], correct: true },
  { first: 5, second: 4, left: 6, right: null, complete: [6, 3], correct: true },
  { first: 0, second: 2, left: null, right: 1, complete: [2, 1], correct: false },
  { first: 1, second: 3, left: 4, right: null, complete: [5, 4], correct: false },
])(
  'subtraction orders $first and $second into legal slots and publishes both operands',
  ({ first, second, left, right, complete, correct: isCorrect }) => {
    const { engine } = posed({ target: 3, operation: 'subtract' }, [1, 4, 2, 5, 3, 6]);
    const initial = engine.getSnapshot().balls.map((b) => ({ ...b })),
      ids = initial.map((b) => b.id);
    // The posed snapshot is the checked six-value prefix, and every first/second selector in this table is within 0 through 5.
    engine.select(ids[first]!);
    expect(engine.getSnapshot()).toMatchObject({
      selectedId: ids[first],
      feedback: { kind: 'selected', left, right, ballIds: [ids[first]] },
    });
    engine.select(ids[second]!);
    const result = engine.getSnapshot();
    expect(result.feedback).toMatchObject({
      kind: isCorrect ? 'correct' : 'incorrect',
      left: complete[0],
      right: complete[1],
      ballIds: [ids[first], ids[second]],
    });
    expect(result.clearedBalls).toBe(isCorrect ? 2 : 0);
    for (const ball of result.balls) {
      expect(initial.find((b) => b.id === ball.id)?.value).toBe(ball.value);
    }
    if (!isCorrect) {
      expect(result.balls.map(({ id, value, s }) => ({ id, value, s }))).toEqual(initial);
    }
  },
);

test('restart from a real in-flight batch clears it without RNG, keeps session rule and allocates new IDs only on next acceptance', () => {
  const rule: RoundRule = { target: 7, operation: 'subtract' };
  const random = vi.fn(() => 0),
    engine = createRoundEngine({ random });
  engine.start(rule);
  const ids = engine.getSnapshot().balls.map((b) => b.id);
  engine.advance(200);
  engine.pause();
  const draws = random.mock.calls.length;
  engine.restart();
  expect(engine.getSnapshot()).toMatchObject({
    status: 'ready',
    target: 7,
    operation: 'subtract',
    balls: [],
    remainingToSpawn: canonical(rule).totalBalls,
    clearedBalls: 0,
    simulationMs: 0,
    entryOffset: null,
    selectedId: null,
    inputLocked: false,
    feedback: { kind: 'idle' },
  });
  expect(random).toHaveBeenCalledTimes(draws);
  expect(engine.start()).toBe(true);
  expect(engine.getSnapshot().balls).toHaveLength(6);
  expect(engine.getSnapshot().balls.every((b) => b.id > Math.max(...ids))).toBe(true);
  expect(random).toHaveBeenCalledTimes(2 * generationDraws(rule, canonical(rule).totalBalls));
});

test.each(ALL_RULES)(
  '$operation target $target wins across 19 bounded random inputs with fixed selection timing',
  (rule) => {
    const failures = [];
    const inputs = inputCases(16);
    for (const input of inputs) {
      let draws = 0;
      const engine = createRoundEngine({
        random: () => {
          draws += 1;
          return input.random();
        },
      });
      const result = playRule50(engine, rule, () => draws);
      if (
        result.state.status !== 'won' ||
        result.state.clearedBalls !== canonical(rule).totalBalls ||
        result.state.balls.length ||
        result.state.remainingToSpawn ||
        result.removed.length !== canonical(rule).totalBalls ||
        result.maxLive > 8 ||
        result.maxHead > 455 + 1e-7 ||
        result.violations.length
      ) {
        failures.push({
          input: input.name,
          status: result.state.status,
          clearedBalls: result.state.clearedBalls,
          live: result.maxLive,
          head: result.maxHead,
          removed: result.removed.length,
          violations: result.violations,
        });
      }
    }
    expect({
      executed: inputs.length,
      failed: failures.length,
      examples: failures.slice(0, 3),
    }).toEqual({ executed: 19, failed: 0, examples: [] });
  },
);

test.each([2, 4])(
  'canonical target10/50 reaches tail %s with unchanged entry/ID/stock conservation',
  (tailCount) => {
    const rule: RoundRule = { target: 10, operation: 'add' };
    const pairs = [
      [0, 10],
      [1, 9],
      [2, 8],
      [3, 7],
      [4, 6],
      [5, 5],
    ];
    // The fixed pair table is nonempty, and modulo keeps each generated deck index in range.
    const deck = Array.from({ length: 25 }, (_, i) => pairs[i % pairs.length]!).flat();
    const random = vi.fn(ruleRoundInput(rule, deck)),
      engine = createRoundEngine({
        random,
        difficulty: { baseSpeed: 28 / 3 },
      });
    engine.start(rule);
    finishRoundEntry(engine);
    expect(engine.getSnapshot().balls.map((b) => b.value)).toEqual(deck.slice(0, 6));
    if (tailCount === 4) {
      for (let i = 0; i < 4; i += 1) {
        engine.advance(nextBirthMs(engine.getSnapshot()) + 1e-6);
      }
      expect(engine.getSnapshot().balls).toHaveLength(10);
      expect(engine.getSnapshot().remainingToSpawn).toBe(40);
    }
    let hasSeenTail = false;
    for (let pair = 0; pair < 25; pair += 1) {
      const before = engine.getSnapshot(),
        ids = validPairIds(before.balls, rule);
      expect(ids).not.toBeNull();
      // The non-soft pair assertion above establishes the two IDs for this clearing iteration.
      engine.select(ids![0]);
      engine.select(ids![1]);
      const after = engine.getSnapshot();
      expect(after.clearedBalls).toBe((pair + 1) * 2);
      expect(after.balls.length + after.remainingToSpawn + after.clearedBalls).toBe(50);
      if (after.entryOffset !== null) {
        const n = Math.min(6, before.remainingToSpawn);
        expect(after.balls).toHaveLength(n);
        expect(after.entryOffset).toBe(64 + (n - 1) * 56);
        if (after.remainingToSpawn === 0 && n === tailCount) {
          hasSeenTail = true;
        }
        const t = after.simulationMs;
        finishRoundEntry(engine);
        expect(engine.getSnapshot().simulationMs - t).toBeCloseTo(120 + 80 * n, 7);
        expect(engine.getSnapshot().balls.map((b) => b.s)).toEqual(
          Array.from({ length: n }, (_, i) => 32 + i * 56),
        );
      } else if (after.inputLocked) {
        engine.advance(300);
      }
    }
    expect(hasSeenTail).toBe(true);
    expect(engine.getSnapshot()).toMatchObject({
      status: 'won',
      clearedBalls: 50,
      balls: [],
      remainingToSpawn: 0,
      entryOffset: null,
    });
    expect(random).toHaveBeenCalledTimes(generationDraws(rule) + (tailCount === 4 ? 4 : 0));
  },
);

test('queue length and distance cap speed at double the base rate and restore it in the final quarter', () => {
  const B = 28 / 3;
  expect(getFlowSpeed(0, LENGTH, B, 1)).toBe(2 * B);
  expect(getFlowSpeed(0.8 * LENGTH, LENGTH, B, 1)).toBe(B);
  expect(getFlowSpeed(0, LENGTH, B, Math.floor(LENGTH / 56) + 1)).toBe(B);
});

test.each([
  { target: 10, operation: 'add' },
  { target: 1, operation: 'subtract' },
] as const)(
  '$operation target $target still naturally loses at the real engine endpoint and cannot clear progress or resume after terminal',
  (rule) => {
    const engine = createRoundEngine({ trackLength: 313, random: () => 0 });
    engine.start(rule);
    engine.advance(10_000);
    const lost = engine.getSnapshot();
    expect(lost).toMatchObject({
      status: 'gameOver',
      target: rule.target,
      operation: rule.operation,
      clearedBalls: 0,
      entryOffset: null,
    });
    expect(Math.max(...lost.balls.map((b) => b.s))).toBeCloseTo(313, 7);
    const ids = lost.balls.slice(0, 2).map((b) => b.id);
    ids.forEach((id) => engine.select(id));
    engine.resume();
    engine.advance(50_000);
    expect(engine.getSnapshot()).toEqual(lost);
  },
);
