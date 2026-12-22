import { expect, test, vi } from 'vitest';
import { createEngine } from '@/games/number-queue/model/engine';
import { roundRandom } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  finishEntry,
  nextBirthMs,
  segmentAfter,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { FLOW_LENGTH } from '../../../../fixtures/games/number-queue/round-flow-model';

test('forced second birth defers to closure end without extra stock or RNG', () => {
  const random = vi.fn(roundRandom([1, 9, 3, 7, 4, 8, 1]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  engine.advance(nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  // The checked prefix and first birth provide a live front; removing only IDs 0/1 leaves survivors for the forced-birth age checks.
  const front = engine.getSnapshot().balls.at(-1)!;
  expect(front.value).toBe(8);
  expect(engine.getSnapshot().balls.some(({ value }) => value === 2)).toBe(false);
  expect(random).toHaveBeenCalledTimes(69);
  engine.advance(nextBirthMs(engine.getSnapshot(), FLOW_LENGTH) - 10);
  const before = engine.getSnapshot(),
    head = before.balls.at(-1)!.s;
  engine.select(0);
  engine.select(1);
  engine.advance(10);
  expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 43 });
  expect(random).toHaveBeenCalledTimes(69);
  engine.advance(289);
  expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 43 });
  expect(random).toHaveBeenCalledTimes(69);
  const beforeBirth = engine.getSnapshot();
  engine.advance(1);
  const born = engine.getSnapshot();
  expect(born).toMatchObject({ inputLocked: false, remainingToSpawn: 42 });
  expect(born.balls[0]!.value).toBe(2);
  const age =
    before.balls[0]!.s +
    segmentAfter(head, 300, { count: before.balls.length - 2, drift: -112 / 300 }).transport -
    56;
  expect(Math.abs(born.balls[0]!.s - age)).toBeLessThan(1e-7);
  expect(born.balls).toHaveLength(beforeBirth.balls.length + 1);
  expect(random).toHaveBeenCalledTimes(69);
  expect(born.balls.find(({ id }) => id === front.id)?.value).toBe(front.value);
});
