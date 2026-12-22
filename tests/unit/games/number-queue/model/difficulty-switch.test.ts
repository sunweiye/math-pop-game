import { test, expect } from 'vitest';
import { createEngine } from '@/games/number-queue/model/engine';

test('a new speed applies on start and resume without resetting motion or stock', () => {
  const game = createEngine({ trackLength: 400, random: () => 0 });
  game.start(undefined, undefined, undefined, { baseSpeed: 11.2 });
  game.advance(600);
  game.advance(1000);
  const state = game.getSnapshot();
  expect(state.balls.at(-1)?.s).toBeCloseTo(323.2, 6);
  game.pause();
  game.resume({ baseSpeed: 112 / 15 });
  expect(game.getSnapshot()).toEqual(state);
  game.advance(1000);
  expect(game.getSnapshot().balls.at(-1)?.s).toBeCloseTo(323.2 + 112 / 15, 6);
  expect(game.getSnapshot().remainingToSpawn).toBe(state.remainingToSpawn);
});

test('speed changes during entry preserve the entry clock, path and remaining inventory', () => {
  const game = createEngine({ trackLength: 400, random: () => 0 });
  game.start();
  game.advance(300);
  const mid = game.getSnapshot();
  game.pause();
  game.resume({ baseSpeed: 11.2 });
  expect(game.getSnapshot()).toEqual(mid);
  game.advance(300);
  expect(game.getSnapshot().entryOffset).toBeNull();
  game.advance(500);
  expect(game.getSnapshot().balls.at(-1)?.s).toBeCloseTo(317.6, 6);
  expect(game.getSnapshot().remainingToSpawn).toBe(mid.remainingToSpawn);
});
