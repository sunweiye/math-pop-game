import { expect, test, vi } from 'vitest';
import {
  active,
  BASE,
  conservation,
  COSTS,
  createEngine,
  finishEntry,
  normalTime,
  poolInput,
  PREFIX,
  segmentTime,
  ids,
  LENGTH,
  pick,
  RULE,
  running,
  samePhysical,
  segmentAfter,
  type Engine,
  type ThemeId,
} from '../../../../fixtures/games/number-queue/themes-penalties-model';

test.each(COSTS)(
  '$theme applies only its finite $kind and preserves the actual queue',
  ({ theme, kind, ms, multiplier }) => {
    const { engine, random } = running(theme);
    const before = engine.getSnapshot();
    const draws = random.mock.calls.length;
    expect(draws, 'theme does not add RNG to the finite addition round at target 10').toBe(68);
    const chosen = pick(engine, [1, 8]);
    const wrong = engine.getSnapshot();
    expect(wrong.feedback).toMatchObject({ kind: 'incorrect', left: 1, right: 8, ballIds: chosen });
    expect(wrong.balls).toEqual(before.balls);
    expect(wrong.clearedBalls).toBe(0);
    expect(wrong.inputLocked).toBe(kind === 'input-delay');
    expect(active(engine)).toEqual({
      kind,
      remainingMs: ms,
      ballIds: kind === 'frozen-pair' ? chosen : [],
    });
    expect(wrong.theme).toBe(theme);
    // running verifies the six-value prefix; the wrong pick preserves it, and chosen contains the two IDs returned for the requested values.
    const head = before.balls.at(-1)!.s;
    engine.advance(100);
    const moved = engine.getSnapshot();
    expect(moved.balls.at(-1)!.s).toBeCloseTo(
      segmentAfter(head, 100, { count: 6, length: LENGTH, base: BASE * multiplier }).head,
      7,
    );
    expect(moved.balls.map(({ id, value }) => ({ id, value }))).toEqual(
      before.balls.map(({ id, value }) => ({ id, value })),
    );
    expect(random).toHaveBeenCalledTimes(draws);
    engine.advance(ms - 100 - 0.001);
    expect(active(engine).remainingMs).toBeCloseTo(0.001, 6);
    engine.advance(0.001);
    expect(engine.getSnapshot().penalty).toBeNull();
    expect(engine.getSnapshot().inputLocked).toBe(false);
    engine.select(chosen[0]!);
    expect(engine.getSnapshot().selectedId).toBe(chosen[0]);
    conservation(engine.getSnapshot());
  },
);

test('default, omitted theme and atomic invalid start retain rule/length/theme/RNG without mutation', () => {
  const random = vi.fn(() => 0);
  const engine = createEngine({ trackLength: LENGTH, random });
  expect(engine.getSnapshot()).toMatchObject({
    theme: 'forest',
    penalty: null,
    status: 'ready',
    balls: [],
  });
  for (const theme of [null, '', 'FOREST', 'missing', 0, {}, []]) {
    const before = engine.getSnapshot();
    expect(Reflect.apply(engine.start, engine, [RULE, LENGTH, theme])).toBe(false);
    expect(engine.getSnapshot()).toEqual(before);
    expect(random).not.toHaveBeenCalled();
  }
  expect(engine.start(RULE, LENGTH, 'ocean')).toBe(true);
  const accepted = engine.getSnapshot();
  const draws = random.mock.calls.length;
  expect(engine.start(RULE, 212, 'forest')).toBe(false);
  expect(engine.getSnapshot()).toEqual(accepted);
  engine.restart();
  expect(engine.getSnapshot()).toMatchObject({
    theme: 'ocean',
    penalty: null,
    balls: [],
    simulationMs: 0,
  });
  expect(random).toHaveBeenCalledTimes(draws);
  expect(Reflect.apply(engine.start, engine, [undefined, undefined, undefined])).toBe(true);
  expect(engine.getSnapshot().theme).toBe('ocean');
});

test('detached public frozen IDs and penalty cannot mutate the live model', () => {
  const { engine } = running('orchard');
  pick(engine, [1, 8]);
  active(engine);
  const original = engine.getSnapshot();
  const detached = engine.getSnapshot();
  // The checked real mismatch supplies a detached penalty and six balls; the mutable ID-array view deliberately tests snapshot isolation.
  (detached.penalty!.ballIds as number[]).splice(0);
  Object.assign(detached.penalty!, { remainingMs: -1 });
  Object.assign(detached.balls[0]!, { value: 100 });
  expect(engine.getSnapshot()).toEqual(original);
});

test.each(COSTS.filter((cost) => cost.kind === 'frozen-pair'))(
  '$theme freezes each ID independently without releasing an earlier frozen ball',
  ({ theme, ms }) => {
    const { engine } = running(theme);
    const original = engine.getSnapshot().balls.map(({ id, value }) => ({ id, value }));
    const early = pick(engine, [1, 8]);
    engine.advance(100);
    const later = pick(engine, [3, 6]);
    expect(new Set(active(engine).ballIds)).toEqual(new Set([...early, ...later]));
    // The fixture-presence checks establish the requested 2 ID and both earlier mismatch IDs before these inputs.
    const free = ids(engine, [2])[0]!;
    engine.select(free);
    const before = engine.getSnapshot();
    engine.select(early[1]!);
    expect(engine.getSnapshot()).toEqual(before);
    engine.cancelSelection();
    const remaining = active(engine).remainingMs;
    expect(engine.getSnapshot().feedback.kind).toBe('idle');
    expect(remaining).toBe(ms);
    engine.advance(ms - 100);
    expect(new Set(active(engine).ballIds)).toEqual(new Set(later));
    expect(active(engine).remainingMs).toBeCloseTo(100, 6);
    expect(engine.getSnapshot().balls.map(({ id, value }) => ({ id, value }))).toEqual(original);
    pick(engine, [8, 2]);
    expect(engine.getSnapshot().clearedBalls).toBe(2);
    expect(new Set(active(engine).ballIds)).toEqual(new Set(later));
    engine.advance(100);
    expect(engine.getSnapshot().penalty).toBeNull();
    expect(engine.getSnapshot().inputLocked).toBe(true);
    engine.advance(200);
    expect(engine.getSnapshot().inputLocked).toBe(false);
  },
);

test.each(COSTS.filter((cost) => cost.kind === 'input-delay'))(
  '$theme rejected inputs do not refresh cost and cancellation only clears feedback',
  ({ theme, ms }) => {
    const { engine, random } = running(theme);
    const chosen = pick(engine, [1, 8]);
    engine.advance(100);
    const before = engine.getSnapshot();
    const draws = random.mock.calls.length;
    for (const id of [...chosen, -1, NaN, 999999]) {
      engine.select(id);
    }
    expect(engine.getSnapshot()).toEqual(before);
    engine.cancelSelection();
    expect(engine.getSnapshot().feedback.kind).toBe('idle');
    expect(engine.getSnapshot().feedback.id).toBeGreaterThan(before.feedback.id);
    expect(active(engine).remainingMs).toBe(ms - 100);
    engine.advance(ms - 100);
    // The value 1 remains in the unchanged mismatch fixture, and ids asserts its presence before returning the requested ID.
    const first = ids(engine, [1])[0]!;
    engine.select(first);
    const feedbackId = engine.getSnapshot().feedback.id;
    engine.select(first);
    expect(engine.getSnapshot().feedback).toMatchObject({ kind: 'idle', ballIds: [] });
    expect(engine.getSnapshot().feedback.id).toBeGreaterThan(feedbackId);
    expect(engine.getSnapshot().penalty).toBeNull();
    expect(random).toHaveBeenCalledTimes(draws);
  },
);

test.each(COSTS.filter((cost) => cost.kind === 'speed-up'))(
  '$theme refreshes one scalar deadline without compounding and correct input does not erase it',
  ({ theme, ms, multiplier }) => {
    const { engine } = running(theme);
    pick(engine, [1, 8]);
    engine.advance(200);
    pick(engine, [3, 6]);
    expect(active(engine).remainingMs).toBe(ms);
    const before = engine.getSnapshot();
    engine.advance(100);
    // Both mismatches preserve the six live balls; the short transport interval leaves their leading ball available.
    expect(engine.getSnapshot().balls.at(-1)!.s).toBeCloseTo(
      segmentAfter(before.balls.at(-1)!.s, 100, {
        count: 6,
        length: LENGTH,
        base: BASE * multiplier,
      }).head,
      7,
    );
    pick(engine, [8, 2]);
    expect(engine.getSnapshot().clearedBalls).toBe(2);
    expect(active(engine).remainingMs).toBe(ms - 100);
    engine.cancelSelection();
    expect(active(engine).remainingMs).toBe(ms - 100);
  },
);

test.each(['forest', 'orchard', 'station'] as const)(
  '%s pauses each family, preserves deadlines, and restart clears cost without RNG',
  (theme) => {
    const { engine, random } = running(theme);
    pick(engine, [1, 8]);
    engine.advance(123);
    active(engine);
    for (const reason of ['manual', 'hidden', 'pwa', 'long-frame'] as const) {
      engine.pause(reason);
      const paused = engine.getSnapshot();
      engine.advance(30000);
      // The mismatch preserves the six-ball field, and every paused input leaves the same first ball available; pause reasons are fixed literals.
      engine.select(paused.balls[0]!.id);
      expect(engine.getSnapshot()).toEqual(paused);
      engine.resume();
    }
    const draws = random.mock.calls.length;
    engine.restart();
    expect(engine.getSnapshot()).toMatchObject({
      theme,
      penalty: null,
      status: 'ready',
      balls: [],
      inputLocked: false,
      simulationMs: 0,
      clearedBalls: 0,
    });
    expect(random).toHaveBeenCalledTimes(draws);
  },
);

function split(
  theme: ThemeId,
  setup: (engine: Engine) => void,
  elapsed: number,
  chunks: readonly number[],
  prefix?: readonly number[],
  length = LENGTH,
  base = BASE,
) {
  const one = running(theme, prefix, length, base).engine;
  const many = running(theme, prefix, length, base).engine;
  setup(one);
  setup(many);
  one.advance(elapsed);
  for (const chunk of chunks) {
    many.advance(chunk);
  }
  samePhysical(one.getSnapshot(), many.getSnapshot());
  expect(one.getSnapshot().penalty).toEqual(many.getSnapshot().penalty);
  expect(one.getSnapshot().feedback).toEqual(many.getSnapshot().feedback);
  conservation(one.getSnapshot());
  return one;
}

test('speed expiry uses the analytic nonzero coefficient solution, independent of frame partitions', () => {
  const length = 450;
  // Stay below the first ordinary birth at 336 for this fixed-count integration.
  const base = 6;
  const one = split(
    'station',
    (e) => {
      pick(e, [1, 8]);
    },
    2100,
    [1, 199, 300, 1299, 1, 300],
    undefined,
    length,
    base,
  );
  const atExpiry = segmentAfter(312, 1800, { count: 6, length, base: base * 1.75 }).head;
  // The length 450 fixture retains six balls throughout the timed speed-expiry scenario; no pair is removed.
  expect(one.getSnapshot().balls.at(-1)!.s).toBeCloseTo(
    segmentAfter(atExpiry, 300, { count: 6, length, base }).head,
    7,
  );
  expect(one.getSnapshot().penalty).toBeNull();
  expect(one.getSnapshot().remainingToSpawn).toBe(44);
});

test('expiry inside closure preserves absolute 300 ms packing drift and the same birth phase', () => {
  const engine = split(
    'station',
    (e) => {
      pick(e, [1, 8]);
      e.advance(1600);
      pick(e, [8, 2]);
    },
    500,
    [100, 99, 1, 100, 200],
    PREFIX,
    LENGTH,
    // Keep the first birth inside closure despite the longer boost.
    6,
  );
  expect(engine.getSnapshot().penalty).toBeNull();
  expect(engine.getSnapshot().inputLocked).toBe(false);
  const positions = engine.getSnapshot().balls.map((b) => b.s);
  for (let i = 1; i < positions.length; i += 1) {
    // Each neighbor loop starts at one; the asserted five-ball birth retains the same ordered IDs during the next 100 ms.
    expect(positions[i]! - positions[i - 1]!).toBeCloseTo(56, 6);
  }
  const born = engine.getSnapshot();
  expect(born.remainingToSpawn).toBe(43);
  expect(born.balls).toHaveLength(5);
  engine.advance(100);
  const moved = engine.getSnapshot();
  expect(moved.balls.map(({ id, value }) => ({ id, value }))).toEqual(
    born.balls.map(({ id, value }) => ({ id, value })),
  );
  // The ordered ID/value equality above establishes a corresponding born ball for each moved index.
  moved.balls.forEach((ball, i) => expect(ball.s).toBeGreaterThan(born.balls[i]!.s));
  for (let i = 1; i < moved.balls.length; i += 1) {
    expect(moved.balls[i]!.s - moved.balls[i - 1]!.s).toBeCloseTo(56, 6);
  }
});

test('expiry inside rapid entry settles once without stretching 600 ms or a zero-time loop', () => {
  const engine = split(
    'station',
    (e) => {
      pick(e, [1, 8]);
      e.advance(700);
      for (const pair of [
        [3, 7],
        [8, 2],
      ] as const) {
        pick(e, pair);
        e.advance(300);
      }
      pick(e, [1, 9]);
      expect(e.getSnapshot().entryOffset).not.toBeNull();
    },
    700,
    [100, 399, 1, 100, 100],
    [1, 9, 2, 8, 3, 7],
    LENGTH,
    // Prevent an ordinary birth from blocking the six-ball refill.
    6,
  );
  expect(engine.getSnapshot().penalty).toBeNull();
  expect(engine.getSnapshot().entryOffset).toBeNull();
  expect(engine.getSnapshot().clearedBalls).toBe(6);
});

test('boosted closure crosses the quarter backwards with unscaled packing drift and identical event partitions', () => {
  const at = 0.75 * LENGTH + 1;
  const expected: (readonly [headProgress: number, ballCount: number, remainingToSpawn: number])[] =
    [];
  const engine = split(
    'station',
    (e) => {
      e.advance(normalTime(e.getSnapshot(), at, LENGTH));
      // The started six-ball round is transported without removals to this pre-closure head position.
      expect(e.getSnapshot().balls.at(-1)!.s).toBeCloseTo(at, 6);
      pick(e, [1, 8]);
      pick(e, [8, 2]);
      const count = e.getSnapshot().balls.length;
      const closed = segmentAfter(at, 300, {
        count,
        length: LENGTH,
        base: BASE * 1.75,
        drift: -112 / 300,
      }).head;
      expected.push([
        segmentAfter(closed, 50, { count, length: LENGTH, base: BASE * 1.75 }).head,
        count,
        e.getSnapshot().remainingToSpawn,
      ]);
    },
    350,
    [1, 99, 199, 1, 50],
  );
  // split invokes setup for both engines before returning, so expected[0] exists and the checked nonempty survivor queue has a head.
  expect(engine.getSnapshot().balls.at(-1)!.s).toBeCloseTo(expected[0]![0], 6);
  expect(engine.getSnapshot().balls.at(-1)!.s).toBeLessThan(0.75 * LENGTH);
  expect(engine.getSnapshot().balls).toHaveLength(expected[0]![1]);
  expect(engine.getSnapshot().remainingToSpawn).toBe(expected[0]![2]);
});

function tailFour(theme: ThemeId) {
  const rule = { target: 10, operation: 'subtract' } as const;
  const engine = createEngine({ trackLength: 212, random: poolInput(rule, [0, 10], () => 0, 10) });
  engine.start(rule, 212, theme);
  finishEntry(engine);
  for (let pair = 0; pair < 3; pair += 1) {
    pick(engine, [0, 10]);
    finishEntry(engine);
  }
  for (let i = 0; engine.getSnapshot().balls.length < 4 && i < 200; i += 1) {
    engine.advance(100);
  }
  expect(engine.getSnapshot()).toMatchObject({ clearedBalls: 6, remainingToSpawn: 0 });
  expect(engine.getSnapshot().balls).toHaveLength(4);
  return engine;
}

test.each(['forest', 'orchard', 'station'] as const)(
  '%s ends at the endpoint on an expiry tie and rejects later input',
  (theme) => {
    const engine = tailFour(theme);
    // Each listed theme has a COSTS row; tailFour asserts four live balls, retained through the wrong pick and terminal tie.
    const { ms, multiplier } = COSTS.find((cost) => cost.theme === theme)!;
    const target = 212 - (BASE * multiplier * ms) / 1000;
    engine.advance(
      segmentTime(engine.getSnapshot().balls.at(-1)!.s, target, {
        count: 4,
        length: 212,
        base: BASE,
      }),
    );
    pick(engine, [0, 0]);
    engine.advance(ms - 0.001);
    expect(engine.getSnapshot().status).toBe('running');
    engine.advance(0.001);
    const terminal = engine.getSnapshot();
    expect(terminal.status).toBe('gameOver');
    expect(terminal.balls.at(-1)!.s).toBe(212);
    expect(terminal.penalty).toBeNull();
    engine.advance(10000);
    engine.select(terminal.balls[0]!.id);
    engine.cancelSelection();
    engine.resume();
    expect(engine.getSnapshot()).toEqual(terminal);
    conservation(terminal);
  },
);

test('a final correct pair wins while speed cost is still active, then clears it permanently without extra stock', () => {
  const engine = tailFour('station');
  pick(engine, [0, 0]);
  active(engine, 'speed-up');
  pick(engine, [0, 10]);
  engine.advance(300);
  pick(engine, [0, 10]);
  const won = engine.getSnapshot();
  expect(won).toMatchObject({
    status: 'won',
    clearedBalls: 10,
    totalBalls: 10,
    remainingToSpawn: 0,
    balls: [],
    penalty: null,
  });
  engine.advance(5000);
  expect(engine.getSnapshot()).toEqual(won);
});

test('speed expiry tied with ordinary birth consumes one due at 0 and preserves split-frame phase', () => {
  const base = segmentTime(312, 336, { count: 6, length: LENGTH, base: 1 }) / (1.75 * 1800);
  const one = running('station', PREFIX, LENGTH, base).engine;
  const many = running('station', PREFIX, LENGTH, base).engine;
  for (const engine of [one, many]) {
    pick(engine, [1, 8]);
  }
  one.advance(1800);
  for (const delta of [500, 1299, 0.999, 0.001]) {
    many.advance(delta);
  }
  expect(one.getSnapshot().remainingToSpawn).toBe(43);
  expect(one.getSnapshot().balls).toHaveLength(7);
  // The exact expiry/birth scenario asserts seven live balls before reading the newly born tail.
  expect(one.getSnapshot().balls[0]!.s).toBeCloseTo(0, 6);
  expect(one.getSnapshot().penalty).toBeNull();
  samePhysical(one.getSnapshot(), many.getSnapshot());
});

test('bend and expiry at one timestamp restore baseline final-quarter flow with the zero-coefficient branch', () => {
  const length = 432,
    bend = 324;
  const base = segmentTime(312, bend, { count: 6, length, base: 1 }) / (1.65 * 1800);
  const one = running('workshop', PREFIX, length, base).engine;
  const many = running('workshop', PREFIX, length, base).engine;
  for (const engine of [one, many]) {
    pick(engine, [1, 8]);
  }
  one.advance(1900);
  for (const delta of [1799, 1, 100]) {
    many.advance(delta);
  }
  // The six-ball workshop fixture has no removal in this bend/expiry interval, so its head remains live.
  expect(one.getSnapshot().balls.at(-1)!.s).toBeCloseTo(bend + base * 0.1, 6);
  expect(one.getSnapshot().remainingToSpawn).toBe(44);
  expect(one.getSnapshot().penalty).toBeNull();
  samePhysical(one.getSnapshot(), many.getSnapshot());
});
