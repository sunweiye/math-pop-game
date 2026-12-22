import { expect, test } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';
import { FLOW_LENGTH, play50 } from '../../../../fixtures/games/number-queue/round-flow-model';

test('all 259 inputs win a 50-ball round at 1500/3000 ms within head, population and stock bounds', () => {
  const inputs = [
    ...Array.from({ length: 256 }, (_, seed) => ({
      name: `seed${seed}`,
      random: seededRandom(seed),
    })),
    { name: 'zero', random: () => 0 },
    { name: 'near1', random: () => 0.9999999999999999 },
    {
      name: 'cycle',
      random: (() => {
        let i = 0;
        const tape = [0, 0.2, 0.4, 0.6, 0.8, 0.9999999999999999];
        // The nonempty six-value cycle and modulo operation keep its incremented index in range.
        return () => tape[i++ % tape.length]!;
      })(),
    },
  ];
  const failures: unknown[] = [];
  let executed = 0;
  for (const input of inputs) {
    const result = play50(createEngine({ trackLength: FLOW_LENGTH, random: input.random }));
    executed += 1;
    const { state, maxLive, maxHead, removed, violations } = result;
    if (
      state.status !== 'won' ||
      state.clearedBalls !== 50 ||
      state.balls.length ||
      state.remainingToSpawn ||
      state.simulationMs > 500_000 ||
      maxLive > 8 ||
      maxHead > 455 + 1e-6 ||
      removed.length !== 50 ||
      violations.length
    ) {
      failures.push({
        input: input.name,
        status: state.status,
        clearedBalls: state.clearedBalls,
        live: state.balls.length,
        stock: state.remainingToSpawn,
        simulationMs: state.simulationMs,
        maxLive,
        maxHead,
        removed: removed.length,
        violations,
      });
    }
  }
  expect(executed).toBe(259);
  expect({ failing: failures.length, examples: failures.slice(0, 5) }).toEqual({
    failing: 0,
    examples: [],
  });
}, 60_000);
