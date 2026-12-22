import { expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { pairedRandom } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  finishEntry,
  nextBirthMs,
  normalTime,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

test('restart clears pending supply/closure with fresh IDs and its exact post-entry24-transport phase', () => {
  const random = vi.fn(pairedRandom()),
    length = 100_000;
  const engine = createEngine({ trackLength: length, random });
  expect(engine.getSnapshot().balls).toHaveLength(0);
  engine.start();
  const oldIds = engine.getSnapshot().balls.map(({ id }) => id);
  expect(oldIds).toHaveLength(6);
  finishEntry(engine);
  const due = nextBirthMs(engine.getSnapshot(), length);
  engine.advance(due - 10);
  // oldIds was asserted to contain six IDs before restart; later use deliberately replays that saved stale ID.
  engine.select(oldIds[0]!);
  engine.select(oldIds[1]!);
  engine.advance(10);
  expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 44 });
  expect(random).toHaveBeenCalledTimes(68);
  engine.restart();
  const ready = engine.getSnapshot();
  expect(ready).toMatchObject({
    status: 'ready',
    clearedBalls: 0,
    target: 10,
    selectedId: null,
    simulationMs: 0,
    inputLocked: false,
    remainingToSpawn: 50,
    feedback: { kind: 'idle', left: null, right: null },
  });
  expect(ready.balls).toHaveLength(0);
  expect(random).toHaveBeenCalledTimes(68);
  engine.start();
  expect(engine.getSnapshot().balls).toHaveLength(6);
  expect(engine.getSnapshot().balls.every(({ id }) => id > Math.max(...oldIds))).toBe(true);
  finishEntry(engine);
  engine.select(oldIds[0]!);
  expect(engine.getSnapshot().selectedId).toBeNull();
  engine.advance(due - 0.001);
  expect(engine.getSnapshot().balls).toHaveLength(6);
  expect(random).toHaveBeenCalledTimes(136);
  engine.advance(0.001);
  expect(engine.getSnapshot().balls).toHaveLength(7);
  expect(random).toHaveBeenCalledTimes(137);
});

test('terminal at the56-transport root precedes supply and another click', () => {
  const random = vi.fn(pairedRandom()),
    length = 336;
  const engine = createEngine({ trackLength: length, random });
  engine.start();
  const ids = engine.getSnapshot().balls.map(({ id }) => id);
  expect(ids).toHaveLength(6);
  finishEntry(engine);
  const due = normalTime(engine.getSnapshot(), length, length);
  engine.advance(due - 0.001);
  expect(engine.getSnapshot()).toMatchObject({ status: 'running', clearedBalls: 0 });
  // The initial and terminal six-ball length assertions establish these saved IDs and the terminal head.
  engine.select(ids[0]!);
  engine.advance(0.001);
  const ended = engine.getSnapshot();
  expect(ended).toMatchObject({
    status: 'gameOver',
    clearedBalls: 0,
    selectedId: null,
    remainingToSpawn: 44,
  });
  expect(Math.abs(ended.simulationMs - (600 + due))).toBeLessThanOrEqual(1e-7);
  expect(ended.balls).toHaveLength(6);
  expect(ended.balls.at(-1)!.s).toBe(length);
  expect(random).toHaveBeenCalledTimes(68);
  engine.select(ids[1]!);
  engine.resume();
  engine.advance(30_000);
  expect(engine.getSnapshot()).toEqual(ended);
  expect(random).toHaveBeenCalledTimes(68);
});
