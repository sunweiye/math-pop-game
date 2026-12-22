import { expect, vi } from 'vitest';
import type { ShallowRef } from 'vue';
import { createEngine as actualEngine } from '@/games/number-queue/model/engine';
import { useGame as actualHook } from '@/games/number-queue/composables/useGame';
import type {
  GameEngine as BeforeEngine,
  GameSnapshot as BeforeSnapshot,
  RoundRule,
} from '@/games/number-queue/model/types';
import { poolInput } from './rule-combination-balance-model';
import { finishEntry, normalTime, segmentAfter, segmentTime } from './queue-entry-speed-model';

/** Normal-flow speed input accepted by the engine and hook. */
interface DifficultyProfile {
  /** Normal-flow base speed in logical SVG units per second. */
  baseSpeed: number;
}

/** Engine factory inputs used by the speed tests. */
interface EngineFactoryOptions {
  /** Logical path length passed to the actual engine factory. */
  trackLength: number;
  /** Deterministic random source, or the factory default when omitted. */
  random?: () => number;
  /** Normal-flow speed configuration, or the factory default when omitted. */
  difficulty?: DifficultyProfile;
}

export { finishEntry, normalTime, segmentAfter, segmentTime, poolInput };

export type ThemeId = 'forest' | 'orchard' | 'station' | 'energy' | 'ocean' | 'workshop';
type PenaltyKind = 'input-delay' | 'frozen-pair' | 'speed-up';

/** Detached public cost presentation; deadlines are owned by the real model. */
interface PenaltyState {
  /** Active cost category, independent of the latest arithmetic feedback. */
  readonly kind: PenaltyKind;
  /** Positive remaining simulation milliseconds; maximum across frozen live IDs. */
  readonly remainingMs: number;
  /** Every currently frozen live ID; empty for delay and speed costs. */
  readonly ballIds: readonly number[];
}
type Snapshot = Omit<BeforeSnapshot, 'theme' | 'penalty'> & {
  readonly theme: ThemeId;
  readonly penalty: PenaltyState | null;
};
export type Engine = Omit<BeforeEngine, 'start' | 'getSnapshot'> & {
  start(rule?: RoundRule, length?: number, theme?: ThemeId): boolean;
  getSnapshot(): Snapshot;
};
export type GamePort = Omit<ReturnType<typeof actualHook>, 'start' | 'snapshot'> & {
  start(rule?: RoundRule, theme?: ThemeId): boolean;
  readonly snapshot: Readonly<ShallowRef<Snapshot | null>>;
};

// Test-owned structural ports preserve the actual functions and data without filling fields.
export const createEngine: (options: EngineFactoryOptions) => Engine = actualEngine;
export const useGame: (difficulty?: DifficultyProfile) => GamePort = actualHook;
export const LENGTH = 489 + 150 * Math.PI;
export const BASE = 28 / 3;
export const RULE = { target: 10, operation: 'add' } as const;
export const PREFIX = [1, 8, 2, 4, 3, 6] as const;

// Independent penalty feedback inputs; never import the production penalty table as an oracle.
export const COSTS = [
  { theme: 'forest', kind: 'input-delay', ms: 1500, multiplier: 1 },
  { theme: 'orchard', kind: 'frozen-pair', ms: 1600, multiplier: 1 },
  { theme: 'station', kind: 'speed-up', ms: 1800, multiplier: 1.75 },
  { theme: 'energy', kind: 'input-delay', ms: 1500, multiplier: 1 },
  { theme: 'ocean', kind: 'frozen-pair', ms: 1600, multiplier: 1 },
  { theme: 'workshop', kind: 'speed-up', ms: 1800, multiplier: 1.65 },
] as const;

export function running(
  theme: ThemeId = 'forest',
  prefix: readonly number[] = PREFIX,
  length = LENGTH,
  base = BASE,
) {
  const random = vi.fn(poolInput(RULE, prefix, () => 0, 50));
  const engine = createEngine({ trackLength: length, random, difficulty: { baseSpeed: base } });
  expect(engine.start(RULE, length, theme), 'real public atomic start').toBe(true);
  finishEntry(engine);
  expect(engine.getSnapshot().balls.map((b) => b.value)).toEqual(prefix);
  return { engine, random };
}
export function ids(engine: Engine, values: readonly number[]) {
  const balls = [...engine.getSnapshot().balls];
  return values.map((value) => {
    const index = balls.findIndex((b) => b.value === value);
    expect(index, `legal fixture contains value ${value}`).toBeGreaterThanOrEqual(0);
    // The fixture-presence assertion above guarantees that splice removes exactly one requested ball.
    return balls.splice(index, 1)[0]!.id;
  });
}
export function pick(engine: Engine, values: readonly [firstValue: number, secondValue: number]) {
  const chosen = ids(engine, values);
  for (const id of chosen) {
    engine.select(id);
  }
  return chosen;
}
export function active(engine: Engine, kind?: PenaltyKind) {
  const penalty = engine.getSnapshot().penalty;
  expect(penalty, 'real model publishes a cost for a resolved mismatch').toBeTruthy();
  expect(penalty).toMatchObject({
    kind: kind ?? expect.any(String),
    remainingMs: expect.any(Number),
    ballIds: expect.any(Array),
  });
  // The non-soft cost assertions above establish this active penalty before it is returned.
  return penalty!;
}
export function conservation(state: Snapshot) {
  expect(state.clearedBalls + state.balls.length + state.remainingToSpawn).toBe(state.totalBalls);
  expect(new Set(state.balls.map((b) => b.id)).size).toBe(state.balls.length);
}
export function samePhysical(a: Snapshot, b: Snapshot) {
  expect(a.status).toBe(b.status);
  expect(a.simulationMs).toBeCloseTo(b.simulationMs, 6);
  expect(a.clearedBalls).toBe(b.clearedBalls);
  expect(a.remainingToSpawn).toBe(b.remainingToSpawn);
  expect(a.entryOffset === null).toBe(b.entryOffset === null);
  expect(a.balls.map(({ id, value }) => ({ id, value }))).toEqual(
    b.balls.map(({ id, value }) => ({ id, value })),
  );
  // The ordered ID/value arrays were asserted equal above, so both snapshots have the same indexed balls.
  a.balls.forEach((ball, i) => expect(ball.s).toBeCloseTo(b.balls[i]!.s, 6));
}
