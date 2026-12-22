import { expect, test, vi } from 'vitest';
import { createRoundValues } from '../../../../fixtures/games/number-queue/round-helpers';
import {
  flowAfter,
  flowTime,
  FLOW_BASE,
  FLOW_LENGTH,
} from '../../../../fixtures/games/number-queue/round-flow-model';
import { roundInput } from '../../../../fixtures/games/number-queue/round-setup-model';

test.each([
  [1, 9, 2, 8, 3, 7],
  [1, 9, 2, 8, 3, 7, 1, 1, 2, 2, 3, 4],
  [1, 9, 3, 7, 4, 8, 1],
  [
    1,
    9,
    2,
    8,
    3,
    7,
    4,
    6,
    5,
    5,
    ...Array.from({ length: 20 }, (_, i) => (i === 10 ? [0, 10] : [1, 9])).flat(),
  ],
])('a legal random tape yields the expected 50-ball deck prefix %j', (...prefix) => {
  const random = vi.fn(roundInput(prefix));
  const actual = createRoundValues(random);
  expect(actual).toHaveLength(50);
  expect(actual.slice(0, prefix.length)).toEqual(prefix);
  expect(random).toHaveBeenCalledTimes(68);
});

test('independent ms oracle agrees with numerical calibration, including backwards bend crossing', () => {
  expect(Math.abs(flowTime(280, 336) - 5383.832991)).toBeLessThan(0.001);
  const cases = [
    { head: 280, ms: 1000, drift: 0 },
    { head: 280, ms: 300, drift: -112 / 300 },
    { head: 0.75 * FLOW_LENGTH + 30, ms: 300, drift: -112 / 300 },
  ];
  for (const example of cases) {
    const { head, ms, drift } = example;
    // Independent small-step RK4 calibrates the test oracle only, never engine behavior.
    function velocity(h: number) {
      const r = h / FLOW_LENGTH;
      return (FLOW_BASE / 1000) * (r <= 0.75 ? 1.2 - (4 * r) / 15 : 1.6 - 0.8 * r) + drift;
    }
    let numerical = head;
    const dt = ms / 30_000;
    for (let i = 0; i < 30_000; i += 1) {
      const a = velocity(numerical),
        b = velocity(numerical + (dt * a) / 2);
      const c = velocity(numerical + (dt * b) / 2),
        d = velocity(numerical + dt * c);
      numerical += (dt * (a + 2 * b + 2 * c + d)) / 6;
    }
    expect(
      Math.abs(flowAfter(head, ms, FLOW_LENGTH, FLOW_BASE, drift).head - numerical),
    ).toBeLessThan(1e-6);
  }
});
