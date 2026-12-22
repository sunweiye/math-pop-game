import {
  finishEntry,
  nextBirthMs,
  normalTime,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import {
  clearPair,
  FLOW_LENGTH,
  matchingIds,
} from '../../../../fixtures/games/number-queue/round-flow-model';
import { roundInput } from '../../../../fixtures/games/number-queue/round-setup-model';

const INITIAL_VALUES: number[] = [1, 9, 2, 8, 3, 7] as const;
function clearInitial(engine: ReturnType<typeof createEngine>) {
  expect(
    engine
      .getSnapshot()
      .balls.filter(({ id }) => id < 6)
      .map(({ value }) => value),
  ).toEqual(INITIAL_VALUES);
  for (const ids of [
    [0, 1],
    [2, 3],
    [4, 5],
  ] as const) {
    clearPair(engine, ids);
    if (
      engine.getSnapshot().inputLocked &&
      Reflect.get(engine.getSnapshot(), 'entryOffset') === null
    ) {
      engine.advance(300);
    }
  }
}
function advanceToTail(engine: ReturnType<typeof createEngine>, size: number) {
  for (let pairs = 0; pairs < 25; pairs += 1) {
    const state = engine.getSnapshot();
    if (state.remainingToSpawn === 0 && state.balls.length === size) {
      return state;
    }
    if (Reflect.get(state, 'entryOffset') !== null) {
      finishEntry(engine);
    }
    const ids = matchingIds(engine.getSnapshot().balls);
    expect(
      ids,
      'Every non-final empty field must be atomically replaced by a solvable batch',
    ).not.toBeNull();
    // The non-soft solvable-batch pair assertion above establishes both IDs before clearing.
    clearPair(engine, ids!);
    if (
      engine.getSnapshot().inputLocked &&
      Reflect.get(engine.getSnapshot(), 'entryOffset') === null
    ) {
      engine.advance(300);
    }
  }
  throw new Error('Finite50 clearing did not reach the requested tail');
}

test('clearing six balls starts a locked batch of six without extra draws or a clock reset', () => {
  const random = vi.fn(roundInput(INITIAL_VALUES));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  clearInitial(engine);
  const state = engine.getSnapshot();
  expect(state).toMatchObject({
    status: 'running',
    clearedBalls: 6,
    remainingToSpawn: 38,
    totalBalls: 50,
    simulationMs: 1200,
    inputLocked: true,
    ...{ entryOffset: 344 },
  });
  expect(state.balls).toHaveLength(6);
  expect(state.balls.map(({ s }) => s)).toEqual([-312, -256, -200, -144, -88, -32]);
  expect(state.balls.every(({ id }) => id >= 6)).toBe(true);
  expect(matchingIds(state.balls)).not.toBeNull();
  expect(state.balls.length + state.remainingToSpawn + state.clearedBalls).toBe(50);
  expect(random).toHaveBeenCalledTimes(68);
  const ids = state.balls.map(({ id }) => id);
  finishEntry(engine);
  engine.advance(nextBirthMs(engine.getSnapshot()) - 2e-7);
  expect(engine.getSnapshot().balls.map(({ id }) => id)).toEqual(ids);
  engine.advance(4e-7);
  const born = engine.getSnapshot();
  expect(born.balls).toHaveLength(7);
  expect(born.remainingToSpawn).toBe(37);
  expect(born.balls.slice(1).map(({ id }) => id)).toEqual(ids);
  expect(random).toHaveBeenCalledTimes(69);
});

test('pairless batch swaps the complement of batch[n-1] into slot 0 before IDs without more RNG', () => {
  const random = vi.fn(roundInput([...INITIAL_VALUES, 1, 1, 2, 2, 3, 4]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  clearInitial(engine);
  expect(engine.getSnapshot().balls.map(({ value }) => value)).toEqual([6, 1, 2, 2, 3, 4]);
  expect(engine.getSnapshot().balls.map(({ id }) => id)).toEqual([6, 7, 8, 9, 10, 11]);
  expect(engine.getSnapshot().remainingToSpawn).toBe(38);
  expect(random).toHaveBeenCalledTimes(68);
});

test('the final two balls remain playable when stock runs out and produce a single win', () => {
  const deck = Array.from({ length: 25 }, (_, i) =>
    i === 10 ? [0, 10] : [1 + (i % 5), 9 - (i % 5)],
  ).flat();
  const random = vi.fn(roundInput(deck));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  expect(engine.getSnapshot().balls).toHaveLength(0);
  engine.start();
  expect(engine.getSnapshot().balls.map(({ value }) => value)).toEqual(deck.slice(0, 6));
  finishEntry(engine);
  const tail = advanceToTail(engine, 2);
  expect(tail).toMatchObject({
    status: 'running',
    remainingToSpawn: 0,
    clearedBalls: 48,
    inputLocked: true,
    ...{ entryOffset: 120 },
  });
  expect(tail.balls.map(({ s }) => s)).toEqual([-88, -32]);
  // advanceToTail returned its checked two-ball snapshot; saved tail values and IDs remain valid comparison data after the engine wins.
  expect(tail.balls[0]!.value + tail.balls[1]!.value).toBe(10);
  finishEntry(engine);
  expect(engine.getSnapshot().balls.map(({ s }) => s)).toEqual([32, 88]);
  clearPair(engine, [tail.balls[0]!.id, tail.balls[1]!.id]);
  const won = engine.getSnapshot();
  expect(won).toMatchObject({ status: 'won', balls: [], remainingToSpawn: 0, clearedBalls: 50 });
  expect(random).toHaveBeenCalledTimes(68);
  engine.advance(50_000);
  engine.select(tail.balls[0]!.id);
  engine.resume();
  expect(engine.getSnapshot()).toEqual(won);
});

test('four ordinary spawns before clearing ten balls leave four in the last batch', () => {
  const deck = [
    ...INITIAL_VALUES,
    4,
    6,
    5,
    5,
    ...Array.from({ length: 20 }, (_, i) => (i === 10 ? [0, 10] : [1, 9])).flat(),
  ];
  const random = vi.fn(roundInput(deck));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  engine.advance(normalTime(engine.getSnapshot(), 504.001));
  const ten = engine.getSnapshot();
  expect(ten.balls).toHaveLength(10);
  expect(ten.remainingToSpawn).toBe(40);
  expect(random).toHaveBeenCalledTimes(72);
  const tail = advanceToTail(engine, 4);
  expect(tail).toMatchObject({
    status: 'running',
    remainingToSpawn: 0,
    clearedBalls: 46,
    inputLocked: true,
    ...{ entryOffset: 232 },
  });
  expect(tail.balls.map(({ s }) => s)).toEqual([-200, -144, -88, -32]);
  expect(matchingIds(tail.balls)).not.toBeNull();
  expect(random).toHaveBeenCalledTimes(72);
  finishEntry(engine);
  expect(engine.getSnapshot().balls.map(({ s }) => s)).toEqual([32, 88, 144, 200]);
});

test('a spawn followed by the last match refills six at the same clock time', () => {
  const random = vi.fn(roundInput([...INITIAL_VALUES, 1, 9]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  engine.advance(nextBirthMs(engine.getSnapshot()) + 1e-5);
  // The exact first-birth and later[9,1] value-array assertions establish these one- and two-tail reads.
  expect(engine.getSnapshot().balls[0]!.value).toBe(1);
  expect(engine.getSnapshot().balls).toHaveLength(7);
  clearInitial(engine);
  const single = engine.getSnapshot();
  expect(single.balls).toHaveLength(1);
  expect(single.remainingToSpawn).toBe(43);
  engine.advance(nextBirthMs(single));
  const two = engine.getSnapshot();
  expect(two.balls.map(({ value }) => value)).toEqual([9, 1]);
  expect(two.remainingToSpawn).toBe(42);
  clearPair(engine, [two.balls[0]!.id, two.balls[1]!.id]);
  const batch = engine.getSnapshot();
  expect(batch).toMatchObject({
    status: 'running',
    clearedBalls: 8,
    remainingToSpawn: 36,
    simulationMs: two.simulationMs,
    inputLocked: true,
    ...{ entryOffset: 344 },
  });
  expect(batch.balls).toHaveLength(6);
  expect(batch.balls.map(({ s }) => s)).toEqual([-312, -256, -200, -144, -88, -32]);
  expect(random).toHaveBeenCalledTimes(70);
  engine.advance(0);
  expect(engine.getSnapshot()).toEqual(batch);
});

test('the same unmatched front retains its first miss through another pair closure and pause; second birth is forced', () => {
  const random = vi.fn(roundInput([1, 9, 3, 7, 4, 8, 1]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  expect(engine.getSnapshot().balls).toHaveLength(0);
  engine.start();
  finishEntry(engine);
  // The checked 8 front and first-born 1 are not removed by IDs 0/1; they survive closure, and the second birth supplies the new 2 tail.
  const front = engine.getSnapshot().balls.at(-1)!;
  expect(front.value).toBe(8);
  engine.advance(nextBirthMs(engine.getSnapshot()) + 1e-5);
  expect(engine.getSnapshot().balls.some(({ value }) => value === 2)).toBe(false);
  expect(random).toHaveBeenCalledTimes(69);
  const first = engine.getSnapshot().balls[0]!;
  clearPair(engine, [0, 1]);
  engine.advance(150);
  engine.pause('manual');
  const paused = engine.getSnapshot();
  engine.advance(30_000);
  expect(engine.getSnapshot()).toEqual(paused);
  engine.resume();
  engine.advance(150);
  const closed = engine.getSnapshot();
  expect(closed.balls.at(-1)!.id).toBe(front.id);
  expect(closed.balls.find(({ id }) => id === first.id)!.s).toBeGreaterThanOrEqual(0);
  engine.advance(nextBirthMs(closed) + 1e-5);
  const second = engine.getSnapshot();
  expect(second.remainingToSpawn).toBe(42);
  expect(second.balls[0]!.value).toBe(2);
  expect(random).toHaveBeenCalledTimes(69);
  for (const old of closed.balls) {
    expect(second.balls.find(({ id }) => id === old.id)?.value).toBe(old.value);
  }
});
