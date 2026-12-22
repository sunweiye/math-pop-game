import {
  finishEntry,
  normalTime,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { expect, test } from 'vitest';
import { createEngine } from '@/games/number-queue/model/engine';

test('the 50th spawn exhausts supply without a 51st ball or draw', () => {
  let draws = 0;
  const engine = createEngine({
    // A long track keeps the queue away from the endpoint while this test exhausts the supply.
    trackLength: 100_000,
    random: () => {
      draws += 1;
      return 0;
    },
  });
  engine.start();
  finishEntry(engine);
  const until = normalTime(engine.getSnapshot(), 280 + 44 * 56, 100_000) + 16;
  for (let elapsed = 0; elapsed < until; elapsed += 16) {
    engine.advance(16);
  }
  const exhausted = engine.getSnapshot();
  expect(exhausted.status).toBe('running');
  expect(exhausted.balls).toHaveLength(50);
  const drawsAtLastBirth = draws;
  for (let elapsed = 0; elapsed < 12_000; elapsed += 16) {
    engine.advance(16);
  }
  const later = engine.getSnapshot();
  expect.soft(later.balls).toHaveLength(50);
  expect.soft(draws).toBe(drawsAtLastBirth);
  expect(later.balls.map(({ id, value }) => ({ id, value }))).toEqual(
    exhausted.balls.map(({ id, value }) => ({ id, value })),
  );
});
