import { FLOW_LENGTH } from '../../../../fixtures/games/number-queue/round-flow-model';
import {
  finishEntry,
  nextBirthMs,
  normalTime,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { assert, expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';
import { roundRandom } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  advanceNormally,
  frontPair,
  playFrontFirst,
} from '../../../../fixtures/games/number-queue/front-first-model';
import type { GameSnapshot } from '../../../../fixtures/games/number-queue/speed-progress-model';

function hasMate(state: GameSnapshot, id: number) {
  const first = state.balls.find((ball) => ball.id === id);
  return !!first && state.balls.some((b) => b.id !== id && first.value + b.value === 10);
}

test('seed6 gives the same unmatched front its mate by the second subsequent birth', () => {
  const engine = createEngine({
    trackLength: FLOW_LENGTH,
    random: roundRandom([1, 9, 3, 7, 4, 8, 1]),
  });
  engine.start();
  finishEntry(engine);
  // The declared initial six-ball prefix is still live immediately after finishEntry.
  const front = engine.getSnapshot().balls.at(-1)!;
  expect(hasMate(engine.getSnapshot(), front.id)).toBe(false);
  advanceNormally(engine, nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  expect(hasMate(engine.getSnapshot(), front.id)).toBe(false);
  advanceNormally(engine, nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  const after = engine.getSnapshot();
  expect(after.remainingToSpawn).toBe(42);
  expect(after.balls.find(({ id }) => id === front.id)?.value).toBe(front.value);
  expect(hasMate(after, front.id)).toBe(true);
});

test('cleared field refills a same-round solvable six with no grace wait or value rewrite', () => {
  const random = vi.fn(roundRandom([1, 9, 2, 8, 3, 7, 2, 7, 5, 8, 1, 6]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  for (let i = 0; i < 3; i += 1) {
    const ids = frontPair(engine.getSnapshot().balls);
    assert.isNotNull(ids, 'actual initial addition pair');
    engine.select(ids[0]);
    engine.select(ids[1]);
    if (
      engine.getSnapshot().inputLocked &&
      Reflect.get(engine.getSnapshot(), 'entryOffset') === null
    ) {
      advanceNormally(engine, 300);
    }
  }
  const batch = engine.getSnapshot();
  expect(batch).toMatchObject({
    status: 'running',
    clearedBalls: 6,
    remainingToSpawn: 38,
    simulationMs: 1200,
    inputLocked: true,
    ...{ entryOffset: 344 },
  });
  expect(batch.balls).toHaveLength(6);
  expect(batch.balls.every(({ id }) => id > 5)).toBe(true);
  expect(frontPair(batch.balls)).not.toBeNull();
  expect(random).toHaveBeenCalledTimes(68);
  finishEntry(engine);
  advanceNormally(engine, nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  const after = engine.getSnapshot();
  expect(after).toMatchObject({ status: 'running', clearedBalls: 6, remainingToSpawn: 37 });
  expect(after.balls).toHaveLength(7);
  for (const old of batch.balls) {
    expect(after.balls.find(({ id }) => id === old.id)?.value).toBe(old.value);
  }
  expect(random).toHaveBeenCalledTimes(69);
});

test('pause preserves the used grace and forced second birth does not draw again', () => {
  const random = vi.fn(roundRandom([1, 9, 3, 7, 4, 8, 1]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  advanceNormally(engine, nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  // Only the first ordinary birth occurred before this read; no live ball has been removed.
  const front = engine.getSnapshot().balls.at(-1)!;
  expect(hasMate(engine.getSnapshot(), front.id)).toBe(false);
  expect(random).toHaveBeenCalledTimes(69);
  engine.pause();
  const paused = engine.getSnapshot();
  engine.advance(30_000);
  expect(engine.getSnapshot()).toEqual(paused);
  expect(random).toHaveBeenCalledTimes(69);
  engine.resume();
  advanceNormally(engine, nextBirthMs(engine.getSnapshot(), FLOW_LENGTH));
  expect.soft(hasMate(engine.getSnapshot(), front.id)).toBe(true);
  expect(random).toHaveBeenCalledTimes(69);
});

test('a fully cleared finite round is won and all non-restart commands stay frozen', () => {
  const random = vi.fn(() => 0.9999999999999999);
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  const played = playFrontFirst(engine);
  expect(played.violations).toEqual([]);
  expect(played.removedIds).toHaveLength(50);
  expect(played.state).toMatchObject({
    status: 'won',
    clearedBalls: 50,
    remainingToSpawn: 0,
    selectedId: null,
    inputLocked: false,
  });
  expect(played.state.balls).toHaveLength(0);
  const draws = random.mock.calls.length;
  engine.start();
  engine.resume();
  engine.pause();
  engine.select(0);
  engine.cancelSelection();
  advanceNormally(engine, 12_000);
  expect(engine.getSnapshot()).toEqual(played.state);
  expect(random).toHaveBeenCalledTimes(draws);
  engine.restart();
  expect(engine.getSnapshot()).toMatchObject({
    status: 'ready',
    clearedBalls: 0,
    totalBalls: 50,
    remainingToSpawn: 50,
    simulationMs: 0,
  });
  expect(engine.getSnapshot().balls).toHaveLength(0);
  expect(random).toHaveBeenCalledTimes(draws);
  expect(engine.start()).toBe(true);
  expect(engine.getSnapshot().balls).toHaveLength(6);
  expect(engine.getSnapshot().balls.every(({ id }) => id > Math.max(...played.removedIds))).toBe(
    true,
  );
});

test('256 seeds and three boundary inputs win using the 1500/3000 ms selection strategy', () => {
  let cycle = 0;
  // The counter starts at zero and modulo five indexes the fixed five-value cycle.
  const inputs = [
    ...Array.from({ length: 256 }, (_, seed) => ({
      name: 'seed' + seed,
      random: seededRandom(seed),
    })),
    { name: 'zero', random: () => 0 },
    { name: 'near-one', random: () => 0.9999999999999999 },
    { name: 'cycle', random: () => [0, 0.2, 0.4, 0.6, 0.8][cycle++ % 5]! },
  ];
  for (const input of inputs) {
    let draws = 0;
    const engine = createEngine({
      trackLength: FLOW_LENGTH,
      random: () => {
        if (++draws > 112) {
          throw new Error(input.name + ' exceeded68 generation+44 birth draws');
        }
        return input.random();
      },
    });
    const result = playFrontFirst(engine);
    expect.soft(result.violations, input.name).toEqual([]);
    expect.soft(result.state.status, input.name).toBe('won');
    expect.soft(result.state.clearedBalls, input.name).toBe(50);
    expect.soft(result.state.remainingToSpawn, input.name).toBe(0);
    expect.soft(result.state.balls, input.name).toHaveLength(0);
    expect.soft(result.maxLive, input.name).toBeLessThanOrEqual(8);
    expect.soft(result.maxFront, input.name).toBeLessThanOrEqual(455 + 1e-7);
  }
}, 60_000);

test('no input still reaches the actual model Abyss and loss cannot resume', () => {
  const random = vi.fn(seededRandom(0));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  expect(engine.getSnapshot().balls).toHaveLength(6);
  expect(frontPair(engine.getSnapshot().balls)).not.toBeNull();
  finishEntry(engine);
  advanceNormally(engine, 80_000);
  const lost = engine.getSnapshot();
  expect(lost).toMatchObject({ status: 'gameOver', clearedBalls: 0, dangerIntensity: 1 });
  expect(lost.balls.some(({ s }) => s === FLOW_LENGTH)).toBe(true);
  expect(lost.balls.length + lost.remainingToSpawn).toBe(50);
  const draws = random.mock.calls.length;
  engine.start();
  engine.resume();
  engine.pause();
  // This no-input round never removes a pair, so the terminal snapshot retains its first ID as deliberately stale input data. Do not describe a terminal ball as selectable.
  engine.select(lost.balls[0]!.id);
  advanceNormally(engine, 6000);
  expect(engine.getSnapshot()).toEqual(lost);
  expect(random).toHaveBeenCalledTimes(draws);
});

test('exhausted stock with live balls remains running and selectable', () => {
  const engine = createEngine({ trackLength: 100_000, random: () => 0 });
  engine.start();
  finishEntry(engine);
  advanceNormally(engine, normalTime(engine.getSnapshot(), 280 + 44 * 56, 100_000) + 0.001);
  const state = engine.getSnapshot();
  expect(state).toMatchObject({ status: 'running', remainingToSpawn: 0 });
  expect(state.balls).toHaveLength(50);
  // The preceding stock-exhaustion assertion establishes all 50 live balls before index zero is used.
  engine.select(state.balls[0]!.id);
  expect(engine.getSnapshot().selectedId).toBe(state.balls[0]!.id);
  engine.cancelSelection();
  expect(engine.getSnapshot().balls).toEqual(state.balls);
});

test('real terminal wins a tie with scheduled birth without consuming stock or RNG', () => {
  const random = vi.fn(roundRandom([1, 9, 3, 7, 4, 8, 1]));
  const engine = createEngine({ trackLength: 336, random });
  engine.start();
  finishEntry(engine);
  const due = normalTime(engine.getSnapshot(), 336, 336);
  advanceNormally(engine, due);
  const state = engine.getSnapshot();
  expect(state).toMatchObject({
    status: 'gameOver',
    remainingToSpawn: 44,
  });
  expect(Math.abs(state.simulationMs - (600 + due))).toBeLessThan(1e-7);
  expect(state.balls).toHaveLength(6);
  expect(random).toHaveBeenCalledTimes(68);
});

test('final legal pair one millisecond before the true terminal wins immediately', () => {
  const engine = createEngine({ trackLength: FLOW_LENGTH, random: () => 0.9999999999999999 });
  playFrontFirst(engine, true);
  if (Reflect.get(engine.getSnapshot(), 'entryOffset') !== null) {
    finishEntry(engine);
  }
  const final = engine.getSnapshot();
  expect(final).toMatchObject({ status: 'running', clearedBalls: 48, remainingToSpawn: 0 });
  expect(final.balls).toHaveLength(2);
  const untilTerminal = normalTime(final, FLOW_LENGTH);
  advanceNormally(engine, untilTerminal - 1);
  const ids = frontPair(engine.getSnapshot().balls);
  assert.isNotNull(ids);
  engine.select(ids[0]);
  engine.select(ids[1]);
  expect(engine.getSnapshot()).toMatchObject({
    status: 'won',
    clearedBalls: 50,
    remainingToSpawn: 0,
  });
  expect(engine.getSnapshot().balls).toHaveLength(0);
});

test('final clicks exactly at the terminal cannot reverse an already settled loss', () => {
  const engine = createEngine({ trackLength: FLOW_LENGTH, random: () => 0.9999999999999999 });
  playFrontFirst(engine, true);
  if (Reflect.get(engine.getSnapshot(), 'entryOffset') !== null) {
    finishEntry(engine);
  }
  const final = engine.getSnapshot();
  expect(final.balls).toHaveLength(2);
  const ids = frontPair(final.balls);
  assert.isNotNull(ids);
  advanceNormally(engine, normalTime(final, FLOW_LENGTH));
  const terminal = engine.getSnapshot();
  expect(terminal).toMatchObject({ status: 'gameOver', clearedBalls: 48 });
  engine.select(ids[0]);
  engine.select(ids[1]);
  expect(engine.getSnapshot()).toEqual(terminal);
});

test('restart during paused closure restores 50 total, six starting balls and 44 in reserve', () => {
  const engine = createEngine({
    trackLength: FLOW_LENGTH,
    random: roundRandom([1, 9, 3, 7, 4, 8, 1]),
  });
  engine.start();
  finishEntry(engine);
  advanceNormally(engine, nextBirthMs(engine.getSnapshot()) - 10);
  const ids = frontPair(engine.getSnapshot().balls);
  assert.isNotNull(ids);
  engine.select(ids[0]);
  engine.select(ids[1]);
  advanceNormally(engine, 160);
  expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 44 });
  engine.pause();
  const oldIds = engine.getSnapshot().balls.map(({ id }) => id);
  engine.restart();
  const ready = engine.getSnapshot();
  expect(ready).toMatchObject({
    status: 'ready',
    clearedBalls: 0,
    remainingToSpawn: 50,
    simulationMs: 0,
  });
  expect(ready.balls).toHaveLength(0);
  advanceNormally(engine, 10_000);
  expect(engine.getSnapshot()).toEqual(ready);
  engine.start();
  expect(engine.getSnapshot().balls).toHaveLength(6);
  expect(engine.getSnapshot().balls.every(({ id }) => !oldIds.includes(id))).toBe(true);
  finishEntry(engine);
  advanceNormally(engine, nextBirthMs(engine.getSnapshot()) - 1);
  expect(engine.getSnapshot()).toMatchObject({ remainingToSpawn: 44 });
  expect(engine.getSnapshot().balls).toHaveLength(6);
  advanceNormally(engine, 1);
  expect(engine.getSnapshot().balls).toHaveLength(7);
  expect(engine.getSnapshot()).toMatchObject({ remainingToSpawn: 43 });
});
