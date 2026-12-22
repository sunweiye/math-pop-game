import { expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import * as model from '@/games/number-queue/model/engine';
import * as config from '@/games/number-queue/model/config';
import type { GameEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';
import { clearPair, matchingIds } from '../../../../fixtures/games/number-queue/round-flow-model';
import { roundInput } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  BASE,
  LENGTH,
  entryDuration,
  entryPositions,
  finishEntry,
  nextBirthMs,
  normalAfter,
  normalTime,
  segmentAfter,
  segmentTime,
  speed,
  stateOf,
  type EntrySnapshot,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

const INITIAL_VALUES: number[] = [1, 9, 2, 8, 3, 7] as const;
function near(actual: number, expected: number) {
  return expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-6);
}
function make(random = seededRandom(9), length = LENGTH, base = BASE) {
  return createEngine({
    trackLength: length,
    random,
    difficulty: { baseSpeed: base },
  });
}
function startNormal(engine: GameEngine) {
  engine.start();
  finishEntry(engine);
}
function clearInitial(engine: GameEngine) {
  for (const ids of [
    [0, 1],
    [2, 3],
    [4, 5],
  ] as const) {
    clearPair(engine, ids);
    if (stateOf(engine).entryOffset === null && stateOf(engine).inputLocked) {
      engine.advance(300);
    }
  }
}
function tailEntry(engine: GameEngine, count: number) {
  for (let pair = 0; pair <= 25; pair += 1) {
    const state = stateOf(engine);
    if (
      state.remainingToSpawn === 0 &&
      state.balls.length === count &&
      state.entryOffset !== null
    ) {
      return state;
    }
    if (state.entryOffset !== null) {
      finishEntry(engine);
    }
    const ids = matchingIds(stateOf(engine).balls);
    expect(ids, 'real finite50 must offer a legal pair without injected state').not.toBeNull();
    // The non-soft legal-pair assertion above establishes the two IDs passed to clearPair.
    clearPair(engine, ids!);
    if (stateOf(engine).entryOffset === null && stateOf(engine).inputLocked) {
      engine.advance(300);
    }
  }
  throw new Error('Real finite50 did not reach its requested batch tail');
}

test('model publishes the minimal scalar and independent entry constants with lazy ready generation', () => {
  const random = vi.fn(roundInput(INITIAL_VALUES));
  const state = stateOf(make(random));
  expect(state).toMatchObject({
    status: 'ready',
    entryOffset: null,
    clearedBalls: 0,
    remainingToSpawn: 50,
    inputLocked: false,
    simulationMs: 0,
  });
  expect(state.balls).toHaveLength(0);
  expect(random).not.toHaveBeenCalled();
  expect(Reflect.get(config, 'ENTRY_CLEARANCE')).toBe(32);
  expect(Reflect.get(config, 'ENTRY_BASE_MS')).toBe(120);
  expect(Reflect.get(config, 'ENTRY_PER_BALL_MS')).toBe(80);
  expect(config.MAX_FRAME_MS).toBe(250);
});

test.each([0, 1, 100, 300, 599.999, 600])(
  'real first batch at activity %sms has exact path positions, remaining arc and stable finite supply',
  (elapsed) => {
    const random = vi.fn(roundInput(INITIAL_VALUES)),
      engine = make(random);
    expect(engine.getSnapshot().balls).toHaveLength(0);
    engine.start();
    const ready = engine.getSnapshot();
    engine.advance(elapsed);
    // This starts a real six-ball batch; before 600 ms its published offset is numeric, and after 600 ms it is asserted null.
    const state = engine.getSnapshot() as EntrySnapshot,
      expected = entryPositions(6, elapsed);
    expect(state.balls.map(({ id, value }) => ({ id, value }))).toEqual(
      ready.balls.map(({ id, value }) => ({ id, value })),
    );
    // The six-ball ID assertion and six-position oracle give the same in-range index to this callback.
    state.balls.forEach((ball, i) => near(ball.s, expected.positions[i]!));
    if (elapsed < 600) {
      near(state.entryOffset!, expected.offset);
    } else {
      expect(state.entryOffset).toBeNull();
    }
    expect(state).toMatchObject({
      status: 'running',
      clearedBalls: 0,
      remainingToSpawn: 44,
      simulationMs: elapsed,
      inputLocked: elapsed < 600,
    });
    expect(state.balls.length + state.remainingToSpawn + state.clearedBalls).toBe(50);
    expect(random).toHaveBeenCalledTimes(68);
  },
);

test('entry rejects select/cancel and duplicate start, then accepts the exact completion boundary without queued clicks', () => {
  const engine = make(roundInput(INITIAL_VALUES));
  engine.start();
  engine.advance(599.999);
  const before = stateOf(engine);
  engine.select(0);
  engine.select(1);
  engine.cancelSelection();
  engine.start();
  expect(stateOf(engine)).toEqual(before);
  engine.advance(0.001);
  expect(stateOf(engine)).toMatchObject({
    entryOffset: null,
    selectedId: null,
    clearedBalls: 0,
    inputLocked: false,
  });
  engine.select(0);
  expect(stateOf(engine).selectedId).toBe(0);
});

test.each([
  { length: LENGTH, base: BASE },
  { length: 1020, base: 12 },
])(
  'speed uses both actual count and arc ratio with cap/base/constant branches at $length',
  ({ length, base }) => {
    const fn = Reflect.get(model, 'getFlowSpeed');
    expect(fn).toBeTypeOf('function');
    const capacity = Math.max(2, Math.floor(length / 56) + 1);
    for (const count of [0, 1, 2, 6, capacity - 1, capacity, capacity + 3]) {
      for (const head of [
        -20,
        0,
        0.25 * length,
        0.75 * length - 0.001,
        0.75 * length,
        0.9 * length,
        length + 10,
      ]) {
        // The project speed export is asserted callable; the independent numeric oracle and bounds below check its returned value.
        const actual = Reflect.apply(fn, undefined, [head, length, base, count]) as number;
        near(actual, speed(head, { count, length, base }));
        expect(actual).toBeGreaterThanOrEqual(base);
        expect(actual).toBeLessThanOrEqual(2 * base);
      }
    }
    function at(n: number, h: number) {
      return Reflect.apply(fn, undefined, [h, length, base, n]) as number;
    }
    expect(at(2, 0.4 * length)).toBeGreaterThan(at(6, 0.4 * length));
    expect(at(6, 0.4 * length)).toBeGreaterThan(at(12, 0.4 * length));
    expect(at(6, 0.2 * length)).toBeGreaterThan(at(6, 0.6 * length));
    near(at(1, 0), 2 * base);
    near(at(1, 0.75 * length), base);
  },
);

test('independent affine oracle agrees with separate RK4 across a forward bend, reverse closure and zero coefficient', () => {
  for (const { head, count, drift, ms } of [
    { head: 0.75 * LENGTH - 1, count: 6, drift: 0, ms: 300 },
    { head: 0.75 * LENGTH + 30, count: 12, drift: -112 / 300, ms: 300 },
    { head: 300, count: 18, drift: 0, ms: 300 },
    { head: 800, count: 6, drift: -BASE / 1000, ms: 300 },
  ]) {
    let numeric = head;
    const step = 0.01;
    function derivative(h: number) {
      return speed(h, { count }) / 1000 + drift;
    }
    for (let t = 0; t < ms - step / 2; t += step) {
      const a = derivative(numeric),
        b = derivative(numeric + (step * a) / 2);
      const c = derivative(numeric + (step * b) / 2),
        d = derivative(numeric + step * c);
      numeric += (step * (a + 2 * b + 2 * c + d)) / 6;
    }
    const analytic = segmentAfter(head, ms, { count, drift });
    near(analytic.head, numeric);
    near(analytic.transport, analytic.head - head - drift * ms);
  }
});

test('a single advance crossing entry, births and the 75% bend matches exact event oracle and irregular partitions', () => {
  const one = make(),
    split = make(),
    ms = 60_123.123456;
  expect(one.getSnapshot().balls).toHaveLength(0);
  one.start();
  split.start();
  const ready = one.getSnapshot();
  const normal = {
    balls: ready.balls.map((ball, i) => ({ ...ball, s: 32 + i * 56 })),
    remainingToSpawn: 44,
  };
  one.advance(ms);
  const chunks = [0.001, 249.99, 73.125, 16, 111.111];
  for (let t = 0, i = 0; t < ms;) {
    // Modulo indexing selects a positive chunk from the fixed nonempty list; this no-input round retains a live head even at terminal.
    const delta = Math.min(chunks[i++ % chunks.length]!, ms - t);
    split.advance(delta);
    t += delta;
  }
  const actual = stateOf(one),
    other = stateOf(split),
    expected = normalAfter(normal, ms - 600);
  expect(other.balls.map(({ id, value }) => ({ id, value }))).toEqual(
    actual.balls.map(({ id, value }) => ({ id, value })),
  );
  expect([other.status, other.remainingToSpawn, other.feedback, other.entryOffset]).toEqual([
    actual.status,
    actual.remainingToSpawn,
    actual.feedback,
    actual.entryOffset,
  ]);
  near(other.simulationMs, actual.simulationMs);
  // The ordered ID/value arrays were asserted equal above, so both snapshots share every indexed ball.
  actual.balls.forEach((ball, i) => near(other.balls[i]!.s, ball.s));
  near(actual.balls.at(-1)!.s, expected.head);
  near(actual.simulationMs, 600 + expected.elapsed);
  expect(actual.remainingToSpawn).toBe(expected.stock);
  expect(actual.balls).toHaveLength(expected.count);
});

test('first normal birth consumes exactly 24 transport, then 56; no entry travel credit or extra generation draws', () => {
  const random = vi.fn(roundInput(INITIAL_VALUES)),
    engine = make(random);
  startNormal(engine);
  const before = stateOf(engine),
    first = nextBirthMs(before);
  engine.advance(first - 1e-6);
  expect(stateOf(engine).balls).toHaveLength(6);
  engine.advance(2e-6);
  const born = stateOf(engine);
  expect(born).toMatchObject({ remainingToSpawn: 43, entryOffset: null, inputLocked: false });
  // This crosses exactly the first normal birth from the asserted six-ball field, giving a new tail and its next live neighbor.
  near(born.balls[0]!.s, 0);
  near(born.balls[1]!.s, 56);
  expect(born.balls.slice(1).map(({ id, value }) => ({ id, value }))).toEqual(
    before.balls.map(({ id, value }) => ({ id, value })),
  );
  expect(random).toHaveBeenCalledTimes(69);
  engine.select(born.balls[0]!.id);
  expect(stateOf(engine).selectedId).toBe(born.balls[0]!.id);
  engine.cancelSelection();
  engine.advance(nextBirthMs(stateOf(engine)));
  expect(stateOf(engine).balls).toHaveLength(8);
  expect(random).toHaveBeenCalledTimes(70);
});

test('closure integrates new count and backward bend with exact packing, IDs and transport age', () => {
  const engine = make(roundInput(INITIAL_VALUES));
  startNormal(engine);
  engine.advance(normalTime(stateOf(engine), 0.75 * LENGTH + 30));
  // The declared prefix supplies a legal pair and nonempty survivors; every literal schedule row contains both delta and total.
  const before = stateOf(engine),
    anchor = before.balls[0]!.s;
  const ids = matchingIds(before.balls)!;
  clearPair(engine, ids);
  const survivors = stateOf(engine).balls,
    head = survivors.at(-1)!.s;
  const drift = (anchor + (survivors.length - 1) * 56 - head) / 300;
  for (const [delta, total] of [
    [100, 100],
    [199.999, 299.999],
    [0.001, 300],
  ]) {
    engine.advance(delta!);
    const state = stateOf(engine),
      expected = segmentAfter(head, total!, { count: survivors.length, drift });
    // These saved survivors are never selected again; each literal schedule row provides total, and ID lookups retain the same survivors.
    survivors.forEach((old, i) =>
      near(
        state.balls.find(({ id }) => id === old.id)!.s,
        anchor +
          expected.transport +
          (1 - total! / 300) * (old.s - anchor) +
          (total! / 300) * i * 56,
      ),
    );
    expect(state.entryOffset).toBeNull();
    expect(state.inputLocked).toBe(total! < 300);
  }
});

test('clearing the board refills six locked balls and preserves feedback and progress during entry', () => {
  const random = vi.fn(roundInput(INITIAL_VALUES)),
    engine = make(random);
  startNormal(engine);
  clearInitial(engine);
  const batch = stateOf(engine);
  expect(batch).toMatchObject({
    clearedBalls: 6,
    remainingToSpawn: 38,
    simulationMs: 1200,
    inputLocked: true,
    entryOffset: 344,
    feedback: { kind: 'correct' },
  });
  expect(batch.balls.map(({ s }) => s)).toEqual(entryPositions(6, 0).positions);
  expect(batch.balls.every(({ id }) => id >= 6)).toBe(true);
  engine.advance(0);
  expect(stateOf(engine)).toEqual(batch);
  finishEntry(engine);
  expect(stateOf(engine)).toMatchObject({
    clearedBalls: 6,
    simulationMs: 1800,
    entryOffset: null,
    inputLocked: false,
  });
  expect(random).toHaveBeenCalledTimes(68);
});

test.each([2, 4])(
  'real default 50 reaches locked tail %s with same entry physics and no synthetic small round',
  (count) => {
    const deck =
      count === 2
        ? Array.from({ length: 25 }, (_, i) =>
            i === 10 ? [0, 10] : [1 + (i % 5), 9 - (i % 5)],
          ).flat()
        : [
            ...INITIAL_VALUES,
            4,
            6,
            5,
            5,
            ...Array.from({ length: 20 }, (_, i) => (i === 10 ? [0, 10] : [1, 9])).flat(),
          ];
    const random = vi.fn(roundInput(deck)),
      engine = make(random);
    startNormal(engine);
    if (count === 4) {
      engine.advance(normalTime(stateOf(engine), 504.001));
    }
    const tail = tailEntry(engine, count);
    expect(tail.clearedBalls).toBe(count === 2 ? 48 : 46);
    expect(tail.balls.map(({ s }) => s)).toEqual(entryPositions(count, 0).positions);
    expect(tail.entryOffset).toBe(64 + (count - 1) * 56);
    engine.advance(entryDuration(count) / 2);
    // The real tail batch keeps count balls during entry, matching the count-position oracle used by this callback.
    stateOf(engine).balls.forEach((b, i) =>
      near(b.s, entryPositions(count, entryDuration(count) / 2).positions[i]!),
    );
    finishEntry(engine);
    expect(stateOf(engine).balls.map(({ s }) => s)).toEqual(
      Array.from({ length: count }, (_, i) => 32 + i * 56),
    );
    expect(random).toHaveBeenCalledTimes(count === 2 ? 68 : 72);
    if (count === 2) {
      // The count===2 branch follows the real two-ball tail check; entry completion preserves exactly those two IDs.
      clearPair(
        engine,
        stateOf(engine).balls.map(({ id }) => id) as [firstId: number, secondId: number],
      );
      const won = stateOf(engine);
      expect(won).toMatchObject({
        status: 'won',
        clearedBalls: 50,
        balls: [],
        entryOffset: null,
        remainingToSpawn: 0,
      });
      engine.advance(50_000);
      engine.resume();
      engine.select(0);
      expect(stateOf(engine)).toEqual(won);
    }
  },
);

test('a single survivor waits for its mate before matching triggers a batch refill', () => {
  const random = vi.fn(roundInput([...INITIAL_VALUES, 1, 9])),
    engine = make(random);
  startNormal(engine);
  engine.advance(nextBirthMs(stateOf(engine)));
  clearInitial(engine);
  expect(stateOf(engine)).toMatchObject({ remainingToSpawn: 43, entryOffset: null });
  expect(stateOf(engine).balls).toHaveLength(1);
  engine.advance(nextBirthMs(stateOf(engine)));
  const two = stateOf(engine);
  expect(two.balls.map(({ value }) => value)).toEqual([9, 1]);
  expect(two.entryOffset).toBeNull();
  // The preceding value-array assertion establishes exactly the two live balls selected here.
  clearPair(engine, [two.balls[0]!.id, two.balls[1]!.id]);
  expect(stateOf(engine)).toMatchObject({
    clearedBalls: 8,
    remainingToSpawn: 36,
    entryOffset: 344,
  });
  expect(random).toHaveBeenCalledTimes(70);
});

test.each([40, 312, 336])(
  'actual endpoint L %s wins an entry-completion or normal-birth tie before stock/RNG',
  (length) => {
    const random = vi.fn(roundInput(INITIAL_VALUES)),
      engine = make(random, length);
    engine.start();
    engine.advance(100_000);
    const state = stateOf(engine);
    expect(state).toMatchObject({
      status: 'gameOver',
      entryOffset: null,
      remainingToSpawn: 44,
      clearedBalls: 0,
    });
    // This no-input round retains its initial nonempty queue at the asserted terminal endpoint.
    near(state.balls.at(-1)!.s, length);
    near(
      state.simulationMs,
      length <= 312
        ? ((length + 32) / 344) * 600
        : 600 + segmentTime(312, length, { count: 6, length }),
    );
    expect(random).toHaveBeenCalledTimes(68);
  },
);

test('paused entry freezes scalar/positions/stock and resumes remainder, while restart discards pending entry', () => {
  const engine = make(roundInput(INITIAL_VALUES));
  engine.start();
  engine.advance(200);
  engine.pause('hidden');
  const paused = stateOf(engine);
  engine.advance(30_000);
  engine.select(0);
  engine.cancelSelection();
  expect(stateOf(engine)).toEqual(paused);
  engine.resume();
  engine.advance(400);
  expect(stateOf(engine)).toMatchObject({
    status: 'running',
    entryOffset: null,
    simulationMs: 600,
  });
  engine.restart();
  const ready = stateOf(engine);
  expect(ready).toMatchObject({
    status: 'ready',
    entryOffset: null,
    simulationMs: 0,
    clearedBalls: 0,
  });
  engine.advance(100_000);
  expect(stateOf(engine)).toEqual(ready);
});
