import { expect, test, vi } from 'vitest';
import { createEngine } from '@/games/number-queue/model/engine';
import { roundRandom } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  finishEntry,
  nextBirthMs,
  segmentAfter,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { FLOW_LENGTH } from '../../../../fixtures/games/number-queue/round-flow-model';

test('clearing a different pair preserves the grace period already used by the head', () => {
  const random = vi.fn(roundRandom([1, 9, 3, 7, 4, 8, 1]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  engine.advance(nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  // The checked value 8 front is not among removed IDs 0/1, so it remains the closed queue head.
  const front = engine.getSnapshot().balls.at(-1)!;
  expect(front.value).toBe(8);
  expect(engine.getSnapshot().balls.some(({ value }) => value === 2)).toBe(false);
  engine.select(0);
  engine.select(1);
  engine.advance(300);
  const closed = engine.getSnapshot();
  expect(closed.balls.at(-1)!.id).toBe(front.id);
  expect(random).toHaveBeenCalledTimes(69);
  engine.advance(nextBirthMs(closed, FLOW_LENGTH));
  const after = engine.getSnapshot();
  expect(after.balls.some(({ id, value }) => id !== front.id && value === 2)).toBe(true);
  expect(random).toHaveBeenCalledTimes(69);
  for (const old of closed.balls) {
    expect(after.balls.find(({ id }) => id === old.id)?.value).toBe(old.value);
  }
});

test('a deferred first spawn counts once and protects the head at the next due distance', () => {
  const random = vi.fn(roundRandom([1, 9, 3, 7, 4, 8, 1]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  engine.advance(nextBirthMs(engine.getSnapshot(), FLOW_LENGTH) - 10);
  // The six-ball before state retains four survivors after IDs 0/1 are removed; the due birth supplies the first live tail.
  const before = engine.getSnapshot(),
    front = before.balls.at(-1)!,
    head = front.s;
  engine.select(0);
  engine.select(1);
  engine.advance(10);
  expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 44 });
  expect(random).toHaveBeenCalledTimes(68);
  engine.advance(289);
  expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 44 });
  expect(random).toHaveBeenCalledTimes(68);
  engine.advance(1);
  const first = engine.getSnapshot();
  expect(first).toMatchObject({ inputLocked: false, remainingToSpawn: 43 });
  const age =
    head -
    280 +
    segmentAfter(head, 300, { count: before.balls.length - 2, drift: -112 / 300 }).transport -
    56;
  expect(Math.abs(first.balls[0]!.s - age)).toBeLessThan(1e-7);
  expect(first.balls.some(({ value }) => value === 2)).toBe(false);
  expect(random).toHaveBeenCalledTimes(69);
  engine.advance(nextBirthMs(first, FLOW_LENGTH));
  const second = engine.getSnapshot();
  expect(second.remainingToSpawn).toBe(42);
  expect(second.balls.some(({ id, value }) => id !== front.id && value === 2)).toBe(true);
  expect(random).toHaveBeenCalledTimes(69);
  for (const old of first.balls) {
    expect(second.balls.find(({ id }) => id === old.id)?.value).toBe(old.value);
  }
});
