import { expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';
import {
  clearPair,
  FLOW_BASE,
  FLOW_LENGTH,
} from '../../../../fixtures/games/number-queue/round-flow-model';
import { roundInput } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  finishEntry,
  nextBirthMs,
  normalAfter,
  normalTime,
  segmentAfter,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

function make(length = FLOW_LENGTH, base = FLOW_BASE) {
  return createEngine({
    trackLength: length,
    difficulty: { baseSpeed: base },
    random: seededRandom(9),
  });
}
function near(actual: number, expected: number) {
  return expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1e-6);
}

test.each([
  [FLOW_LENGTH, FLOW_BASE],
  [1020, 12],
])(
  'actual engine transports every live ball by integrated head speed at L %s/base %s',
  (length, base) => {
    const engine = make(length, base);
    engine.start();
    finishEntry(engine);
    const before = engine.getSnapshot();
    engine.advance(1000);
    const expected = normalAfter(before, 1000, length, base);
    const after = engine.getSnapshot();
    near(after.simulationMs, 1600);
    for (const old of before.balls) {
      // This interval advances transport without selecting a pair, so every saved original ID remains in the later field.
      const survivor = after.balls.find(({ id }) => id === old.id)!;
      expect(survivor.value).toBe(old.value);
      near(survivor.s, old.s + expected.transport);
    }
  },
);

test('crosses the 3/4 speed bend analytically without a fixed-step approximation', () => {
  const engine = make(),
    target = 0.75 * FLOW_LENGTH + 30;
  engine.start();
  finishEntry(engine);
  const at = normalTime(engine.getSnapshot(), target);
  engine.advance(at);
  // The no-input round retains a live head while advancing to the independently computed bend target.
  near(engine.getSnapshot().balls.at(-1)!.s, target);
  near(engine.getSnapshot().simulationMs, 600 + at);
});

test('first normal birth occurs at exactly 24 transport after entry, then 56, preserving original-ID positions', () => {
  const engine = make();
  engine.start();
  finishEntry(engine);
  const original = engine.getSnapshot().balls;
  const at = nextBirthMs(engine.getSnapshot());
  engine.advance(at - 2e-7);
  expect(engine.getSnapshot().balls).toHaveLength(6);
  engine.advance(4e-7);
  const state = engine.getSnapshot();
  expect(state.balls).toHaveLength(7);
  expect(state.remainingToSpawn).toBe(43);
  // The birth-count assertions establish the new tail, and births preserve all saved original IDs.
  near(state.balls[0]!.s, 0);
  for (const old of original) {
    near(state.balls.find(({ id }) => id === old.id)!.s, old.s + 24);
  }
  engine.advance(nextBirthMs(state));
  expect(engine.getSnapshot().balls).toHaveLength(8);
  expect(engine.getSnapshot().remainingToSpawn).toBe(42);
  near(engine.getSnapshot().balls[0]!.s, 0);
});

test('integrated motion, IDs, stock and feedback are invariant under irregular time partitioning', () => {
  const one = make(),
    split = make(),
    until = 52_321.123456;
  one.start();
  split.start();
  finishEntry(one);
  finishEntry(split);
  const origin = one.getSnapshot();
  one.advance(until);
  const pattern = [0.017, 249.9, 73.125, 16, 111.111];
  let elapsed = 0,
    index = 0;
  while (elapsed < until) {
    // The fixed nonempty chunk pattern bounds its modulo index; this no-input round retains a live head.
    const delta = Math.min(pattern[index++ % pattern.length]!, until - elapsed);
    split.advance(delta);
    elapsed += delta;
  }
  const a = one.getSnapshot(),
    b = split.getSnapshot();
  expect(b.balls.map(({ id, value }) => ({ id, value }))).toEqual(
    a.balls.map(({ id, value }) => ({ id, value })),
  );
  expect([b.status, b.clearedBalls, b.remainingToSpawn, b.feedback]).toEqual([
    a.status,
    a.clearedBalls,
    a.remainingToSpawn,
    a.feedback,
  ]);
  near(b.simulationMs, a.simulationMs);
  // The asserted ordered ID/value equality gives both snapshots the same indexed balls.
  a.balls.forEach((ball, i) => near(b.balls[i]!.s, ball.s));
  near(a.balls.at(-1)!.s, normalAfter(origin, until).head);
});

test('closure integrates actual backward-moving head and Q while retaining every survivor ID/value', () => {
  const engine = createEngine({ trackLength: FLOW_LENGTH, random: roundInput([1, 9, 2, 8, 3, 7]) });
  engine.start();
  finishEntry(engine);
  clearPair(engine, [2, 3]);
  const before = engine.getSnapshot();
  expect(before.balls.map(({ value }) => value)).toEqual([1, 9, 3, 7]);
  expect(before.inputLocked).toBe(true);
  let elapsed = 0;
  for (const at of [100, 150, 299.999, 300]) {
    engine.advance(at - elapsed);
    elapsed = at;
    const expected = segmentAfter(312, at, { count: before.balls.length, drift: -112 / 300 });
    const state = engine.getSnapshot();
    expect(state.balls.map(({ id, value }) => ({ id, value }))).toEqual(
      before.balls.map(({ id, value }) => ({ id, value })),
    );
    // The current survivor ID/value array was asserted equal to the saved four-ball array before indexed positions are compared.
    before.balls.forEach((old, i) =>
      near(
        state.balls[i]!.s,
        expected.transport + (1 - at / 300) * old.s + (at / 300) * (32 + i * 56),
      ),
    );
    // The asserted four-ball survivor field remains nonempty throughout this closure schedule.
    near(state.balls.at(-1)!.s, expected.head);
    expect(state.inputLocked).toBe(at < 300);
  }
});

test('closure can cross the 3/4 bend backwards with the same exact single-clock flow', () => {
  const engine = createEngine({ trackLength: FLOW_LENGTH, random: roundInput([1, 9, 2, 8, 3, 7]) });
  engine.start();
  finishEntry(engine);
  engine.advance(normalTime(engine.getSnapshot(), 0.75 * FLOW_LENGTH + 30));
  const start = engine.getSnapshot();
  // The declared round reaches its checked head target, then removing only IDs 0/1 leaves a nonempty survivor queue.
  near(start.balls.at(-1)!.s, 0.75 * FLOW_LENGTH + 30);
  clearPair(engine, [0, 1]);
  const survivors = engine.getSnapshot().balls;
  const anchor = start.balls[0]!.s;
  const expected = segmentAfter(start.balls.at(-1)!.s, 300, {
    count: survivors.length,
    drift: -112 / 300,
  });
  expect(expected.head).toBeLessThan(0.75 * FLOW_LENGTH);
  engine.advance(300);
  const state = engine.getSnapshot();
  near(state.balls.at(-1)!.s, expected.head);
  // No saved survivor ID is selected again during the closure, so each remains in the final lookup.
  survivors.forEach((ball, i) =>
    near(state.balls.find(({ id }) => id === ball.id)!.s, anchor + expected.transport + i * 56),
  );
});

test('locked due is consumed only at unlock with transport age, no early RNG and no phase reset', () => {
  const random = vi.fn(roundInput([1, 9, 2, 8, 3, 7]));
  const engine = createEngine({ trackLength: FLOW_LENGTH, random });
  engine.start();
  finishEntry(engine);
  engine.advance(normalTime(engine.getSnapshot(), 335.95));
  // The checked head and five-ball unlock assertion establish the live queue; each subsequent due birth adds a tail without removing survivors.
  near(engine.getSnapshot().balls.at(-1)!.s, 335.95);
  clearPair(engine, [2, 3]);
  expect(random).toHaveBeenCalledTimes(68);
  engine.advance(299.999);
  expect(engine.getSnapshot().remainingToSpawn).toBe(44);
  expect(random).toHaveBeenCalledTimes(68);
  engine.advance(0.001);
  const state = engine.getSnapshot(),
    expected = segmentAfter(335.95, 300, { count: 4, drift: -112 / 300 });
  expect(state.remainingToSpawn).toBe(43);
  expect(state.balls).toHaveLength(5);
  expect(state.inputLocked).toBe(false);
  expect(random).toHaveBeenCalledTimes(69);
  const age = 55.95 + expected.transport - 56;
  expect(age).toBeGreaterThan(0);
  near(state.balls[0]!.s, age);
  near(state.balls.at(-1)!.s, expected.head);
  engine.advance(nextBirthMs(state) - 2e-7);
  expect(engine.getSnapshot().remainingToSpawn).toBe(43);
  engine.advance(4e-7);
  expect(engine.getSnapshot().remainingToSpawn).toBe(42);
  near(engine.getSnapshot().balls[0]!.s, 0);
});

test('the endpoint takes priority over a simultaneous spawn after 56 units of travel', () => {
  // Positive shortL stress only; not a supported visible geometry/profile.
  const random = vi.fn(seededRandom(9)),
    length = 336;
  const engine = createEngine({ trackLength: length, random });
  engine.start();
  finishEntry(engine);
  const at = normalTime(engine.getSnapshot(), length, length);
  engine.advance(at + 1);
  const state = engine.getSnapshot();
  expect(state.status).toBe('gameOver');
  expect(state.balls).toHaveLength(6);
  expect(state.remainingToSpawn).toBe(44);
  expect(random).toHaveBeenCalledTimes(68);
  near(state.simulationMs, 600 + at);
  // The terminal-length assertion above establishes six live balls before the last index is read.
  near(state.balls.at(-1)!.s, length);
});

test('natural no-input loss stops exactly at integrated first arrival and ignores terminal commands', () => {
  const engine = make();
  engine.start();
  finishEntry(engine);
  const at = normalTime(engine.getSnapshot(), FLOW_LENGTH);
  engine.advance(at + 1000);
  const state = engine.getSnapshot();
  expect(state.status).toBe('gameOver');
  near(state.simulationMs, 600 + at);
  // The no-input terminal snapshot keeps its nonempty live queue for the saved head and rejected-input ID.
  near(state.balls.at(-1)!.s, FLOW_LENGTH);
  engine.advance(50_000);
  engine.select(state.balls[0]!.id);
  engine.resume();
  expect(engine.getSnapshot()).toEqual(state);
});

test('dangerIntensity tracks the head at 2/3, 5/6 and 98% of the route and drops during closure', () => {
  const engine = createEngine({ trackLength: FLOW_LENGTH, random: roundInput([1, 9, 2, 8, 3, 7]) });
  engine.start();
  finishEntry(engine);
  const origin = engine.getSnapshot();
  let previous = 0;
  for (const ratio of [2 / 3, 5 / 6, 0.98]) {
    const at = normalTime(origin, ratio * FLOW_LENGTH);
    engine.advance(at - previous);
    previous = at;
    near(engine.getSnapshot().dangerIntensity, Math.max(0, 3 * ratio - 2));
  }
  // Only transport has advanced to the checked danger ratios, so the pre-clear queue still has a live head.
  const before = engine.getSnapshot(),
    head = before.balls.at(-1)!.s;
  clearPair(engine, [0, 1]);
  engine.advance(300);
  const after = engine.getSnapshot();
  const expected = segmentAfter(head, 300, { count: before.balls.length - 2, drift: -112 / 300 });
  near(after.dangerIntensity, Math.max(0, (3 * expected.head) / FLOW_LENGTH - 2));
  expect(after.dangerIntensity).toBeLessThan(before.dangerIntensity);
});

test('pause freezes clock/flow/closure and resume continues the same analytical transaction', () => {
  const engine = createEngine({ trackLength: FLOW_LENGTH, random: roundInput([1, 9, 2, 8, 3, 7]) });
  engine.start();
  finishEntry(engine);
  clearPair(engine, [2, 3]);
  engine.advance(100);
  engine.pause('hidden');
  const paused = engine.getSnapshot();
  engine.advance(30_000);
  expect(engine.getSnapshot()).toEqual(paused);
  engine.resume();
  engine.advance(200);
  // Removing IDs 2/3 leaves four live survivors; pause and the remaining closure time do not empty that field.
  near(
    engine.getSnapshot().balls.at(-1)!.s,
    segmentAfter(312, 300, { count: 4, drift: -112 / 300 }).head,
  );
  near(engine.getSnapshot().simulationMs, 900);
  expect(engine.getSnapshot().inputLocked).toBe(false);
});
