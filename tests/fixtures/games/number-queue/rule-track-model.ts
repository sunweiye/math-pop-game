import { canonical } from './rule-combination-balance-model';
import { expect } from 'vitest';
import { isRef, readonly, shallowRef, unref, type ShallowRef } from 'vue';
import * as actualTrack from '@/games/number-queue/model/track';
import * as actualRules from '@/games/number-queue/model/rules';
import type { useGame } from './speed-progress-model';
import type { RoundRule, TrackGeometry } from '@/games/number-queue/model/types';
import type { GameEngine, GameSnapshot } from './speed-progress-model';
import { domain, generationDraws, validPairIds } from './round-setup-model';

/** Independent expectations for rule-driven route shape and finite stock. */
interface ExpectedProfile {
  /** Number of U-turns selected by the independent rule profile. */
  readonly turns: 0 | 1 | 2 | 3;
  /** Number of balls in a rapid entry batch. */
  readonly batchSize: 2 | 6;
  /** Finite ball budget for the confirmed rule. */
  readonly totalBalls: number;
}
export type ReactiveGamePort = Omit<ReturnType<typeof useGame>, 'geometry'> & {
  readonly geometry: Readonly<ShallowRef<TrackGeometry>>;
};

// These reference paths are independent of the geometry generator.
export const ROUTES = [
  {
    path: 'M 100 212 H 312',
    start: { x: 100, y: 212 },
    end: { x: 312, y: 212 },
    length: 212,
    lastStraight: 212,
  },
  {
    path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 64',
    start: { x: 100, y: 212 },
    end: { x: 64, y: 312 },
    length: 336 + 50 * Math.PI,
    lastStraight: 186,
  },
  {
    path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 264',
    start: { x: 100, y: 212 },
    end: { x: 264, y: 412 },
    length: 444 + 100 * Math.PI,
    lastStraight: 154,
  },
  {
    path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 250 A 50 50 0 0 1 250 512 H 191',
    start: { x: 100, y: 212 },
    end: { x: 191, y: 512 },
    length: 489 + 150 * Math.PI,
    lastStraight: 59,
  },
] as const;
// Use the row fields to select input cases only. The canonical profile determines the expected path and batch size.
export const RULE_ROWS = (['add', 'subtract'] as const).flatMap((operation) =>
  Array.from({ length: 10 }, (_, i) => {
    const target = i + 1;
    const count = operation === 'add' ? target + 1 : 2 * target;
    let turns = 3;
    if (count <= 5) {
      turns = 0;
    } else if (count <= 10) {
      turns = 1;
    } else if (count <= 15) {
      turns = 2;
    }
    return {
      operation,
      target,
      count,
      turns,
      batchSize: count <= 5 ? 2 : 6,
    };
  }),
);
export const REPRESENTATIVES: readonly RoundRule[] = [
  { target: 1, operation: 'add' },
  { target: 3, operation: 'subtract' },
  { target: 10, operation: 'add' },
  { target: 10, operation: 'subtract' },
];
export function expectedRoute(rule: RoundRule) {
  // The independent canonical profile selects one of the four fixed route rows.
  return ROUTES[canonical(rule).turns]!;
}
export function expectedProfile(rule: RoundRule): ExpectedProfile {
  return canonical(rule);
}
export function ruleProfile(rule: RoundRule): ExpectedProfile {
  const factory: unknown = Reflect.get(actualRules, 'getRuleTrackProfile');
  expect(factory, 'public getRuleTrackProfile is available').toBeTypeOf('function');
  // The project-owned factory is asserted callable above; the route/profile tests verify its returned contract.
  return Reflect.apply(factory as (rule: RoundRule) => ExpectedProfile, undefined, [rule]);
}
export function reactiveGeometry(geometry: TrackGeometry) {
  return readonly(shallowRef(geometry));
}
export function ruleGeometry(rule: RoundRule): TrackGeometry {
  const factory: unknown = Reflect.get(actualTrack, 'generateRuleTrack');
  expect(factory, 'public pure generateRuleTrack is available').toBeTypeOf('function');
  // The project-owned factory is asserted callable above; the route/profile tests verify its returned contract.
  return Reflect.apply(factory as (rule: RoundRule) => TrackGeometry, undefined, [rule]);
}
export function startWithLength(engine: GameEngine, rule: unknown, length?: unknown): unknown {
  return Reflect.apply(engine.start, engine, [rule, length]);
}
export function geometryOf(game: ReturnType<typeof useGame>): TrackGeometry {
  const raw: unknown = Reflect.get(game, 'geometry');
  expect(isRef(raw), 'public geometry is a reactive ref').toBe(true);
  // The real useGame port owns this geometry ref; isRef checks the wrapper, while the route tests verify its value shape.
  return unref(raw) as TrackGeometry;
}

// Independent straight/circle oracle for exactly the four reference paths, not an SVG framework.
export function expectedPoint(turns: number, input: number): { x: number; y: number } {
  // Callers select a canonical turn count from 0 through 3, indexing the four fixed route fixtures.
  const row = ROUTES[turns]!;
  let s = Math.max(0, Math.min(row.length, input));
  if (!turns) {
    return { x: 100 + s, y: 212 };
  }
  let x = 100,
    y = 212;
  function line(end: number) {
    const distance = Math.abs(end - x);
    if (s <= distance) {
      return { x: x + Math.sign(end - x) * s, y };
    }
    s -= distance;
    x = end;
    return null;
  }
  for (let bend = 0; bend < turns; bend += 1) {
    const point = line(bend % 2 ? 110 : 250);
    if (point) {
      return point;
    }
    const sign = bend % 2 ? -1 : 1;
    if (s <= 50 * Math.PI) {
      const angle = s / 50;
      return { x: x + sign * 50 * Math.sin(angle), y: y + 50 - 50 * Math.cos(angle) };
    }
    s -= 50 * Math.PI;
    y += 100;
  }
  return line(row.end.x) ?? row.end;
}

// Derive the draw budget from the rule profile and play the round through public commands.
export function playProfile50(engine: GameEngine, rule: RoundRule, draws: () => number) {
  const profile = expectedProfile(rule),
    total = profile.totalBalls,
    length = expectedRoute(rule).length;
  expect(engine.getSnapshot()).toMatchObject({ status: 'ready', balls: [], remainingToSpawn: 50 });
  expect(draws()).toBe(0);
  expect(startWithLength(engine, rule, length)).toBe(true);
  expect(engine.getSnapshot().balls).toHaveLength(profile.batchSize);
  expect(engine.getSnapshot().remainingToSpawn).toBe(total - profile.batchSize);
  expect(draws()).toBe(generationDraws(rule, total));
  let pending: {
    ids: readonly [firstId: number, secondId: number];
    at: number;
    first: boolean;
  } | null = null;
  let previous: GameSnapshot | null = null,
    maxHead = 0,
    maxLive = 0;
  const values = new Map<number, number>(),
    removed = new Set<number>(),
    violations = new Set<string>();
  const batches: number[] = [];
  function audit(state: GameSnapshot) {
    maxHead = Math.max(maxHead, ...state.balls.map((b) => b.s));
    maxLive = Math.max(maxLive, state.balls.length);
    if (state.target !== rule.target || state.operation !== rule.operation) {
      violations.add('rule-not-frozen');
    }
    if (state.balls.length + state.remainingToSpawn + state.clearedBalls !== total) {
      violations.add('finite-conservation');
    }
    if (new Set(state.balls.map((b) => b.id)).size !== state.balls.length) {
      violations.add('duplicate-ID');
    }
    if (state.status === 'running' && state.balls.some((b) => b.s >= length)) {
      violations.add('running-at-endpoint');
    }
    const [lo, hi] = domain(rule);
    for (const ball of state.balls) {
      if (!Number.isInteger(ball.value) || ball.value < lo || ball.value > hi) {
        violations.add('domain');
      }
      if (values.has(ball.id) && values.get(ball.id) !== ball.value) {
        violations.add('survivor-value');
      }
      if (removed.has(ball.id)) {
        violations.add('resurrection');
      }
      values.set(ball.id, ball.value);
    }
    if (previous) {
      const gone = previous.balls.filter((b) => !state.balls.some((a) => a.id === b.id));
      if (gone.length && (gone.length !== 2 || state.clearedBalls - previous.clearedBalls !== 2)) {
        violations.add('unscored-removal');
      }
      gone.forEach((b) => removed.add(b.id));
      // This synchronous filter runs inside the previous-snapshot guard, before previous is reassigned.
      const born = state.balls.filter((b) => !previous!.balls.some((a) => a.id === b.id));
      if (born.length > 1) {
        batches.push(born.length);
        if (born.length > profile.batchSize || !state.inputLocked || state.entryOffset === null) {
          violations.add('wrong-refill');
        }
      }
    }
    previous = state;
  }
  for (let step = 0; step < 6000; step += 1) {
    let state = engine.getSnapshot();
    audit(state);
    if (state.status !== 'running' || state.simulationMs >= 500_000) {
      break;
    }
    if (!pending && !state.inputLocked) {
      const ids = validPairIds(
        [...state.balls].sort((a, b) => b.s - a.s),
        rule,
      );
      if (ids) {
        pending = { ids, at: state.simulationMs, first: false };
      }
    }
    if (pending && !pending.first && state.simulationMs >= pending.at + 1500) {
      if (state.inputLocked) {
        violations.add('first-deadline-locked');
      }
      engine.select(pending.ids[0]);
      pending.first = true;
    }
    if (pending && state.simulationMs >= pending.at + 3000) {
      if (state.inputLocked) {
        violations.add('second-deadline-locked');
      }
      engine.select(pending.ids[1]);
      pending = null;
    }
    state = engine.getSnapshot();
    audit(state);
    if (state.status !== 'running') {
      break;
    }
    const delta = pending
      ? Math.min(100, pending.at + (pending.first ? 3000 : 1500) - state.simulationMs)
      : 100;
    if (!(delta > 0)) {
      violations.add('nonprogressing-clock');
      break;
    }
    engine.advance(delta);
  }
  const state = engine.getSnapshot();
  audit(state);
  if (draws() > generationDraws(rule, total) + total - profile.batchSize) {
    violations.add('birth-budget');
  }
  return { state, maxHead, maxLive, removed: [...removed], violations: [...violations], batches };
}
export function sampleExpected(turns: number) {
  // Callers select a canonical turn count from 0 through 3, indexing the four fixed route fixtures.
  const row = ROUTES[turns]!;
  const points = Array.from({ length: Math.ceil(row.length) }, (_, s) => ({
    s,
    ...expectedPoint(turns, s),
  }));
  points.push({ s: row.length, ...row.end });
  return { length: row.length, points };
}

// jsdom has no SVG sampling implementation: only these native host methods are controlled.
// Actual production factory/useGame/engine/App remain real, including candidate creation.
export function installSvgHost() {
  const calls: string[] = [];
  const previousLength = Object.getOwnPropertyDescriptor(SVGElement.prototype, 'getTotalLength');
  const previousPoint = Object.getOwnPropertyDescriptor(SVGElement.prototype, 'getPointAtLength');
  function index(element: SVGElement) {
    const d = element.getAttribute('d')?.trim().replace(/\s+/g, ' ');
    const found = ROUTES.findIndex((route) => route.path === d);
    expect(found, `expected a reference track path, got ${d}`).toBeGreaterThanOrEqual(0);
    return found;
  }
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', {
    configurable: true,
    value(this: SVGElement) {
      const turns = index(this);
      // The host index helper asserts this path matches one of the four reference route fixtures before these reads.
      calls.push(ROUTES[turns]!.path);
      return ROUTES[turns]!.length;
    },
  });
  Object.defineProperty(SVGElement.prototype, 'getPointAtLength', {
    configurable: true,
    value(this: SVGElement, s: number) {
      return expectedPoint(index(this), s);
    },
  });
  return {
    calls,
    restore() {
      for (const [name, descriptor] of [
        ['getTotalLength', previousLength],
        ['getPointAtLength', previousPoint],
      ] as const) {
        if (descriptor) {
          Object.defineProperty(SVGElement.prototype, name, descriptor);
        } else {
          Reflect.deleteProperty(SVGElement.prototype, name);
        }
      }
    },
  };
}
