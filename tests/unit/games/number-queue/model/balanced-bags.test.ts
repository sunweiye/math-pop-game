import { expect, test, vi } from 'vitest';
import {
  generate as createRoundValues,
  query as findPair,
  range as getBallValueRange,
  matches as isMatch,
} from '../../../../fixtures/games/number-queue/round-setup-model';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';

test('all 259 default inputs produce 50 balls, six balanced classes and a playable opening in 68 draws', () => {
  let cycle = 0;
  const inputs = Array.from({ length: 256 }, (_, seed) => ({
    name: `seed${seed}`,
    random: seededRandom(seed),
  }));
  // The cycle starts at zero and modulo five selects one of these five fixed values.
  inputs.push(
    { name: 'zero', random: () => 0 },
    { name: 'nearone', random: () => 0.9999999999999999 },
    { name: 'cycle', random: () => [0, 0.1, 0.2, 0.3, 0.4][cycle++ % 5]! },
  );
  const failures: { input: string; count: number; draws: number; violations: string[] }[] = [];
  for (const input of inputs) {
    const random = vi.fn(input.random);
    const values = createRoundValues(random);
    const violations = [];
    if (values.length !== 50) {
      violations.push('finite50');
    }
    if (random.mock.calls.length !== 68) {
      violations.push('68bounded-generation-draws');
    }
    if (!values.every((v) => Number.isInteger(v) && v >= 0 && v <= 10)) {
      violations.push('rule-derived-domain');
    }
    for (let a = 0; a < 5; a += 1) {
      const count = values.filter((v) => v === a).length;
      if (!count || values.filter((v) => v === 10 - a).length !== count) {
        violations.push(`balanced-class${a}`);
      }
    }
    const fives = values.filter((v) => v === 5).length;
    if (!fives || fives % 2) {
      violations.push('balanced-class5');
    }
    const first = values.slice(0, 6);
    if (!first.some((a, i) => first.slice(i + 1).some((b) => a + b === 10))) {
      violations.push('initial-pair');
    }
    if (violations.length) {
      failures.push({
        input: input.name,
        count: values.length,
        draws: random.mock.calls.length,
        violations,
      });
    }
  }
  expect({
    executed: inputs.length,
    failed: failures.length,
    examples: failures.slice(0, 5),
  }).toEqual({ executed: 259, failed: 0, examples: [] });
});

test('rule-derived inclusive addition includes distinct 5+5 and another target range', () => {
  expect(getBallValueRange({ target: 8, operation: 'add' })).toEqual([0, 8]);
  expect(isMatch(5, 5)).toBe(true);
  expect(isMatch(0, 10)).toBe(true);
  expect(isMatch(2, 8)).toBe(true);
  expect(isMatch(2, 12)).toBe(false);
  // The literal fixture contains two value 5 balls with distinct IDs 1 and 2.
  expect(
    new Set(
      findPair([
        { id: 1, value: 5, s: 0 },
        { id: 2, value: 5, s: 56 },
      ])!,
    ),
  ).toEqual(new Set([1, 2]));
  expect(
    findPair([
      { id: 1, value: 5, s: 0 },
      { id: 1, value: 5, s: 56 },
    ]),
  ).toBeNull();
});

// Reflect exercises the public positional arguments independently of their TypeScript signatures.
test.each([
  { target: 2, total: 6, budget: 6 },
  { target: 8, total: 12, budget: 12 },
  { target: 10, total: 14, budget: 14 },
  { target: 10, total: 54, budget: 74 },
])(
  'target $target and total $total respect the operand range, class balance and draw budget',
  ({ target, total, budget }) => {
    const random = vi.fn(seededRandom(9));
    const values = Reflect.apply(createRoundValues, undefined, [
      random,
      { target, operation: 'add' },
      total,
    ]) as number[];
    expect.soft(values).toHaveLength(total);
    expect.soft(random).toHaveBeenCalledTimes(budget);
    expect
      .soft(values.every((value) => Number.isInteger(value) && value >= 0 && value <= target))
      .toBe(true);
    for (let value = 0; value <= Math.floor(target / 2); value += 1) {
      const count = values.filter((v) => v === value).length;
      expect.soft(count).toBeGreaterThan(0);
      if (2 * value === target) {
        expect.soft(count % 2).toBe(0);
      } else {
        expect.soft(values.filter((v) => v === target - value)).toHaveLength(count);
      }
    }
    const first = values.slice(0, 6);
    expect(first.some((a, i) => first.slice(i + 1).some((b) => a + b === target))).toBe(true);
  },
);
