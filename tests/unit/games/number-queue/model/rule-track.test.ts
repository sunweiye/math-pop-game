import { expect, test, vi } from 'vitest';
import { getFlowSpeed } from '@/games/number-queue/model/engine';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { generateRuleTrack, pointAt, sampleTrack } from '@/games/number-queue/model/track';
import * as actualRules from '@/games/number-queue/model/rules';
import {
  finishEntry,
  normalTime,
  segmentAfter,
  speed,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import {
  inputCases,
  ruleRoundInput,
  validPairIds,
} from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  REPRESENTATIVES,
  ROUTES,
  RULE_ROWS,
  expectedPoint,
  expectedRoute,
  expectedProfile,
  ruleProfile,
  playProfile50,
  ruleGeometry,
  startWithLength,
} from '../../../../fixtures/games/number-queue/rule-track-model';

test.each(RULE_ROWS)(
  '$operation/$target selects the canonical U-turn count and endpoints',
  (rule) => {
    const profile = expectedProfile(rule);
    // The independent canonical profile selects one of the four fixed ROUTES entries.
    const expected = ROUTES[profile.turns]!;
    expect(ruleProfile(rule)).toEqual(profile);
    const geometry = ruleGeometry(rule);
    expect(geometry.path).toBe(expected.path);
    expect(geometry.start).toEqual(expected.start);
    expect(geometry.end).toEqual(expected.end);
    expect(geometry.path.match(/\bA\b/g) ?? []).toHaveLength(profile.turns);
    expect(expected.lastStraight).toBeGreaterThan(0);
    expect(geometry).not.toHaveProperty('entryDirection');
    expect(ruleGeometry({ ...rule })).toEqual(geometry);
  },
);

test('the four paths increase in length and end without a direction extension', () => {
  for (let i = 1; i < ROUTES.length; i += 1) {
    // The route-length loop starts at one and stays below the four-row table length.
    expect(ROUTES[i]!.length).toBeGreaterThan(ROUTES[i - 1]!.length);
  }
  const legacy = generateRuleTrack({ target: 10, operation: 'add' });
  expect(legacy.path.match(/\bA\b/g)).toHaveLength(3);
  expect(legacy).not.toHaveProperty('entryDirection');
  expect(legacy.end).toEqual({ x: 191, y: 512 });
});

test.each(REPRESENTATIVES)(
  'sampled $operation/$target contains the actual endpoint and last straight',
  (rule) => {
    const geometry = ruleGeometry(rule);
    const turns = expectedProfile(rule).turns;
    const row = expectedRoute(rule);
    const track = sampleTrack({
      getTotalLength: () => row.length,
      getPointAtLength: (s) => expectedPoint(turns, s),
    });
    expect(track.length).toBe(row.length);
    expect(track.points[0]).toEqual({ s: 0, ...geometry.start });
    // Sampling these positive-length fixtures includes both endpoints; the neighboring-sample loop bounds both indexes.
    const endpoint = track.points.at(-1)!;
    expect(endpoint).toEqual({ s: row.length, ...expectedPoint(turns, row.length) });
    expect(endpoint.x).toBeCloseTo(geometry.end.x, 7);
    expect(endpoint.y).toBeCloseTo(geometry.end.y, 7);
    for (let i = 1; i < track.points.length; i += 1) {
      expect(track.points[i]!.s - track.points[i - 1]!.s).toBeGreaterThan(0);
      expect(track.points[i]!.s - track.points[i - 1]!.s).toBeLessThanOrEqual(1);
    }
    const startPoint = pointAt(track, row.length - 2),
      midPoint = pointAt(track, row.length - 1);
    const endPoint = pointAt(track, row.length);
    expect(
      (midPoint.x - startPoint.x) * (endPoint.y - midPoint.y) -
        (midPoint.y - startPoint.y) * (endPoint.x - midPoint.x),
    ).toBeCloseTo(0, 7);
    expect(Math.hypot(endPoint.x - midPoint.x, endPoint.y - midPoint.y)).toBeGreaterThan(0.9);
  },
);

test('the rule guard and track profile reject the same invalid domain', () => {
  const guard: unknown = Reflect.get(actualRules, 'isValidRoundRule');
  expect(guard).toBeTypeOf('function');
  for (const input of [
    null,
    undefined,
    [],
    false,
    '',
    1,
    {},
    { target: 12, operation: 'add' },
    { target: 1.1, operation: 'add' },
    { target: 1, operation: 'both' },
  ]) {
    // The non-soft callable assertion above checks the project guard before either invocation loop.
    expect(Reflect.apply(guard as (input: unknown) => boolean, undefined, [input])).toBe(false);
  }
  for (const rule of RULE_ROWS) {
    expect(Reflect.apply(guard as (input: unknown) => boolean, undefined, [rule])).toBe(true);
  }
  expect(() => actualRules.getBallValueRange({ target: 12, operation: 'add' })).toThrowError(
    new RangeError(
      'Invalid round rule: target must be an integer from 1 to 10 and operation must be add or subtract',
    ),
  );
});

test.each([null, 0, -1, NaN, Infinity, -Infinity, '402', {}, false])(
  'rejected length %s is atomic before rule/RNG/ID/status writes',
  (length) => {
    const random = vi.fn(() => 0);
    const engine = createEngine({ trackLength: ROUTES[3].length, random });
    const before = engine.getSnapshot();
    expect(startWithLength(engine, REPRESENTATIVES[0], length)).toBe(false);
    expect(engine.getSnapshot()).toEqual(before);
    expect(random).not.toHaveBeenCalled();
    expect(startWithLength(engine, REPRESENTATIVES[0], ROUTES[0].length)).toBe(true);
    expect(engine.getSnapshot().balls.map((b) => b.id)).toEqual([0, 1]);
  },
);

test.each(REPRESENTATIVES)(
  'accepted $operation/$target uses new L for motion, danger and terminal',
  (rule) => {
    const length = expectedRoute(rule).length;
    const engine = createEngine({ trackLength: 1000, random: () => 0 });
    expect(startWithLength(engine, rule, length)).toBe(true);
    finishEntry(engine);
    const ready = engine.getSnapshot();
    const count = expectedProfile(rule).batchSize;
    const head = 32 + (count - 1) * 56;
    expect(ready.balls.map((b) => b.s)).toEqual(
      Array.from({ length: count }, (_, i) => 32 + i * 56),
    );
    expect(ready.remainingToSpawn).toBe(expectedProfile(rule).totalBalls - count);
    const predicted = segmentAfter(head, 200, { count, length });
    engine.advance(200);
    // The accepted rule has its asserted two- or six-ball batch; transport and terminal settlement do not remove these live balls.
    expect(engine.getSnapshot().balls.at(-1)!.s).toBeCloseTo(predicted.head, 7);
    expect(engine.getSnapshot().dangerIntensity).toBeCloseTo(
      Math.max(0, Math.min(1, (3 * predicted.head) / length - 2)),
      7,
    );
    expect(getFlowSpeed(0.75 * length, length, 28 / 3, 2)).toBe(28 / 3);
    expect(getFlowSpeed(0, length, 28 / 3, 1)).toBe(56 / 3);
    const state = engine.getSnapshot();
    const terminal = normalTime(state, length, length);
    engine.advance(terminal - 0.01);
    expect(engine.getSnapshot().status).toBe('running');
    engine.advance(0.01);
    const lost = engine.getSnapshot();
    expect(lost).toMatchObject({ status: 'gameOver', clearedBalls: 0 });
    expect(lost.dangerIntensity).toBeCloseTo(1, 7);
    expect(lost.balls.at(-1)!.s).toBeCloseTo(length, 7);
    expect(lost.balls.length + lost.remainingToSpawn).toBe(expectedProfile(rule).totalBalls);
    engine.select(lost.balls[0]!.id);
    engine.resume();
    engine.advance(1000);
    expect(engine.getSnapshot()).toEqual(lost);
  },
);

test('same engine restart keeps accepted L/rule and monotonically fresh IDs; invalid/duplicate is no-op', () => {
  const engine = createEngine({ trackLength: 1000, random: () => 0 });
  startWithLength(engine, REPRESENTATIVES[0], ROUTES[0].length);
  const ids = engine.getSnapshot().balls.map((b) => b.id);
  const running = engine.getSnapshot();
  expect(startWithLength(engine, REPRESENTATIVES[3], 500)).toBe(false);
  expect(engine.getSnapshot()).toEqual(running);
  engine.pause();
  engine.restart();
  expect(engine.getSnapshot()).toMatchObject({
    status: 'ready',
    target: 1,
    operation: 'add',
    balls: [],
    remainingToSpawn: 10,
  });
  expect(engine.start()).toBe(true);
  finishEntry(engine);
  engine.advance(200);
  // The restarted short round retains its canonical two-ball batch through entry and this 200 ms transport.
  expect(engine.getSnapshot().balls.at(-1)!.s).toBeCloseTo(
    segmentAfter(88, 200, { count: 2, length: ROUTES[0].length }).head,
    7,
  );
  expect(engine.getSnapshot().balls.every((b) => b.id > Math.max(...ids))).toBe(true);
});

const strategyRules = [...RULE_ROWS.filter((r) => r.batchSize === 2), ...REPRESENTATIVES.slice(1)];
test.each(strategyRules)(
  '$operation/$target wins across 19 inputs at 1500/3000 ms within the profile bound',
  (rule) => {
    const length = expectedRoute(rule).length;
    const isShortTrack = expectedProfile(rule).batchSize === 2;
    const epsilon = 2 * (28 / 3) * 0.4;
    const bound = isShortTrack
      ? Math.max(
          88 + 2 * (28 / 3) * 0.1 + 3 * speed(88, { count: 2, length }) + epsilon,
          56 + 2 * epsilon + 3 * speed(56, { count: 2, length }),
          112 + 2 * epsilon + 3 * speed(112, { count: 3, length }),
        )
      : Math.max(377 + 1 / 3, 336 + 2 * epsilon + 3 * speed(336, { count: 7, length }));
    expect(bound).toBeLessThan(length);
    for (const input of inputCases(16)) {
      let draws = 0;
      const engine = createEngine({
        trackLength: 1000,
        random: () => {
          draws += 1;
          return input.random();
        },
      });
      const result = playProfile50(engine, rule, () => draws);
      expect(result.violations, input.name).toEqual([]);
      expect(result.state, input.name).toMatchObject({
        status: 'won',
        clearedBalls: expectedProfile(rule).totalBalls,
        balls: [],
        remainingToSpawn: 0,
      });
      expect(result.removed, input.name).toHaveLength(expectedProfile(rule).totalBalls);
      expect(result.maxLive, input.name).toBeLessThanOrEqual(isShortTrack ? 3 : 7);
      expect(result.maxHead, input.name).toBeLessThanOrEqual(bound + 1e-7);
      if (isShortTrack) {
        expect(result.batches.every((n) => n === 2)).toBe(true);
      }
    }
  },
);

test.each([null, 0, 1, 3, 4, 8, 2.5, '2', NaN, Infinity, {}, []])(
  'retired third argument %s cannot override canonical batch and duplicate confirmation stays atomic',
  (retired) => {
    const random = vi.fn(() => 0),
      engine = createEngine({ trackLength: 1000, random });
    const ready = engine.getSnapshot();
    expect(random).toHaveBeenCalledTimes(0);
    expect(Reflect.apply(engine.start, engine, [REPRESENTATIVES[0], 212, retired])).toBe(false);
    expect(engine.getSnapshot()).toEqual(ready);
    expect(random).toHaveBeenCalledTimes(0);
    expect(Reflect.apply(engine.start, engine, [REPRESENTATIVES[0], 212, 'forest'])).toBe(true);
    expect(engine.getSnapshot()).toMatchObject({ totalBalls: 10, remainingToSpawn: 8 });
    expect(engine.getSnapshot().balls.map((b) => b.id)).toEqual([0, 1]);
    const accepted = engine.getSnapshot(),
      draws = random.mock.calls.length;
    expect(Reflect.apply(engine.start, engine, [REPRESENTATIVES[0], 212, 'forest'])).toBe(false);
    expect(engine.getSnapshot()).toEqual(accepted);
    expect(random).toHaveBeenCalledTimes(draws);
  },
);
test('the short route defaults to a two-ball batch that persists through restart', () => {
  const legacy = createEngine({ trackLength: 212, random: () => 0 });
  expect(legacy.start({ target: 1, operation: 'add' })).toBe(true);
  expect(legacy.getSnapshot().balls).toHaveLength(2);
  expect(legacy.getSnapshot().remainingToSpawn).toBe(8);
  const engine = createEngine({ trackLength: 1000, random: () => 0 });
  expect(startWithLength(engine, REPRESENTATIVES[0], 212)).toBe(true);
  const ids = engine.getSnapshot().balls.map((b) => b.id);
  expect(ids).toHaveLength(2);
  engine.pause();
  engine.restart();
  expect(engine.start()).toBe(true);
  expect(engine.getSnapshot().balls).toHaveLength(2);
  expect(engine.getSnapshot().balls.every((b) => b.id > Math.max(...ids))).toBe(true);
  finishEntry(engine);
  engine.advance(100);
  // The restarted canonical short round has the asserted two live balls before this 100 ms advance.
  expect(engine.getSnapshot().balls.at(-1)!.s).toBeCloseTo(
    segmentAfter(88, 100, { count: 2, length: 212 }).head,
    7,
  );
});

test('after a 280 ms short entry a third ball spawns at 24 units and four remaining balls refill in pairs', () => {
  const rule = { target: 2, operation: 'add' } as const;
  const random = vi.fn(ruleRoundInput(rule, [0, 2], () => 0, 10));
  const engine = createEngine({
    trackLength: 1000,
    random,
    difficulty: { baseSpeed: 28 / 3 },
  });
  startWithLength(engine, rule, 212);
  expect(engine.getSnapshot()).toMatchObject({
    remainingToSpawn: 8,
    entryOffset: 120,
    inputLocked: true,
  });
  engine.advance(279.999);
  expect(engine.getSnapshot().inputLocked).toBe(true);
  engine.advance(0.001);
  expect(engine.getSnapshot().balls.map((b) => b.s)).toEqual([32, 88]);
  expect(engine.getSnapshot().inputLocked).toBe(false);
  const before = engine.getSnapshot(),
    ids = before.balls.map((b) => b.id);
  const birthTime = normalTime(before, 112, 212);
  engine.advance(birthTime - 0.01);
  expect(engine.getSnapshot().balls).toHaveLength(2);
  engine.advance(0.01);
  expect(engine.getSnapshot().balls).toHaveLength(3);
  // The three-ball assertion follows exactly one ordinary birth; its new ID and both original IDs remain live.
  expect(engine.getSnapshot().balls.find((b) => !ids.includes(b.id))!.s).toBeCloseTo(0, 7);
  for (const ball of before.balls) {
    expect(engine.getSnapshot().balls.find((b) => b.id === ball.id)!.value).toBe(ball.value);
  }

  const fast = createEngine({
    trackLength: 1000,
    random: ruleRoundInput(rule, [0, 2], () => 0, 10),
    difficulty: { baseSpeed: 28 / 3 },
  });
  startWithLength(fast, rule, 212);
  function clear() {
    finishEntry(fast);
    // The non-soft pair assertion above establishes the legal pair in this completed two-ball batch.
    const pair = validPairIds(fast.getSnapshot().balls, rule)!;
    expect(pair).not.toBeNull();
    fast.select(pair[0]);
    fast.select(pair[1]);
  }
  while (fast.getSnapshot().remainingToSpawn > 4) {
    clear();
  }
  expect(fast.getSnapshot().remainingToSpawn).toBe(4);
  clear();
  expect(fast.getSnapshot()).toMatchObject({ remainingToSpawn: 2, entryOffset: 120 });
  expect(fast.getSnapshot().balls).toHaveLength(2);
  clear();
  expect(fast.getSnapshot()).toMatchObject({ remainingToSpawn: 0, entryOffset: 120 });
  expect(fast.getSnapshot().balls).toHaveLength(2);
  clear();
  expect(fast.getSnapshot()).toMatchObject({
    status: 'won',
    clearedBalls: 10,
    balls: [],
    remainingToSpawn: 0,
  });
});
