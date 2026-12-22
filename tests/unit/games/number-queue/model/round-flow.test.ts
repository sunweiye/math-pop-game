import { expect, test, vi } from 'vitest';
import * as config from '@/games/number-queue/model/config';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import * as model from '@/games/number-queue/model/engine';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';
const length = 489 + 150 * Math.PI;

test('exposes the default profile and preserves the 250 ms safety guard', () => {
  expect(Reflect.get(config, 'DEFAULT_DIFFICULTY')).toEqual({
    baseSpeed: 28 / 3,
  });
  expect(config.MAX_FRAME_MS).toBe(250);
});

test('default ready round publishes ungenerated50 then confirmed six born/44stock/68draws', () => {
  const random = vi.fn(seededRandom(9));
  const engine = createEngine({ trackLength: length, random });
  expect(engine.getSnapshot()).toMatchObject({ status: 'ready', balls: [], remainingToSpawn: 50 });
  expect(random).not.toHaveBeenCalled();
  engine.start();
  const state = engine.getSnapshot();
  expect
    .soft(state)
    .toMatchObject({ status: 'running', totalBalls: 50, remainingToSpawn: 44, clearedBalls: 0 });
  expect.soft(state.balls.map((ball) => ball.s)).toEqual([-312, -256, -200, -144, -88, -32]);
  expect.soft(new Set(state.balls.map((ball) => ball.id)).size).toBe(6);
  expect(random).toHaveBeenCalledTimes(68);
});

test('speed12 at actualL1020 keeps canonical50 supply and exact generation budget', () => {
  const random = vi.fn(seededRandom(9));
  const options = {
    trackLength: 1020,
    random,
    difficulty: { baseSpeed: 12 },
  };
  const engine = createEngine(options);
  expect(engine.getSnapshot()).toMatchObject({ status: 'ready', balls: [], remainingToSpawn: 50 });
  expect(random).not.toHaveBeenCalled();
  engine.start();
  const state = engine.getSnapshot();
  expect
    .soft(state)
    .toMatchObject({ status: 'running', totalBalls: 50, remainingToSpawn: 44, clearedBalls: 0 });
  expect.soft(state.balls).toHaveLength(6);
  expect(random).toHaveBeenCalledTimes(68);
});

test('the speed function scales with the base speed and ball count', () => {
  // The following callable assertion checks the project-owned speed port before the numeric node comparisons.
  const speed = Reflect.get(model, 'getFlowSpeed') as
    ((head: number, L: number, base: number, count: number) => number) | undefined;
  expect(speed, 'confirmed public getFlowSpeed port').toBeTypeOf('function');
  if (!speed) {
    return;
  }
  for (const base of [28 / 3, 12]) {
    const capacity = Math.max(2, Math.floor(length / 56) + 1);
    expect(speed(0, length, base, 6)).toBeCloseTo((1 + (capacity - 6) / (capacity - 1)) * base, 12);
    expect(speed(0.75 * length, length, base, 6)).toBeCloseTo(base, 12);
    expect(speed(length, length, base, 6)).toBeCloseTo(base, 12);
  }
});
