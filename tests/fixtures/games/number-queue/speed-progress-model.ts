import type { ShallowRef } from 'vue';
import { createEngine as actualCreateEngine } from '@/games/number-queue/model/engine';
import { useGame as actualUseGame } from '@/games/number-queue/composables/useGame';
import type {
  Feedback as BeforeFeedback,
  GameEngine as BeforeEngine,
  GameSnapshot as BeforeSnapshot,
  RoundRule,
} from '@/games/number-queue/model/types';

/** Engine factory inputs used by the speed tests. */
interface EngineFactoryOptions {
  /** Logical path length passed to the actual engine factory. */
  trackLength: number;
  /** Deterministic random source, or the factory default when omitted. */
  random?: () => number;
  /** Normal-flow speed configuration, or the factory default when omitted. */
  difficulty?: DifficultyProfile;
}

// Test-owned structural ports preserve the actual object/function without rewriting data.
/** Normal-flow speed configuration used by the test adapter. */
export interface DifficultyProfile {
  /** Normal-flow base speed in logical SVG units per second. */
  readonly baseSpeed: number;
}
export type Feedback = Omit<BeforeFeedback, 'scoreDelta'>;
export type GameSnapshot = Omit<BeforeSnapshot, 'score' | 'feedback'> & {
  readonly clearedBalls: number;
  readonly feedback: Feedback;
};
export type GameEngine = Omit<BeforeEngine, 'start' | 'getSnapshot'> & {
  start(rule?: RoundRule, trackLength?: number): boolean;
  getSnapshot(): GameSnapshot;
};
export const createEngine: (options: EngineFactoryOptions) => GameEngine = actualCreateEngine;
type GamePort = Omit<ReturnType<typeof actualUseGame>, 'snapshot'> & {
  readonly snapshot: Readonly<ShallowRef<GameSnapshot | null>>;
};
export const useGame: (difficulty?: DifficultyProfile) => GamePort = actualUseGame;

export const SPEEDS = {
  easy: { baseSpeed: (28 / 3) * 0.8 },
  medium: { baseSpeed: 28 / 3 },
  hard: { baseSpeed: (28 / 3) * 1.2 },
} as const;
export const ROUTES = [
  { path: 'M 100 212 H 312', length: 212 },
  { path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 64', length: 336 + 50 * Math.PI },
  {
    path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 264',
    length: 444 + 100 * Math.PI,
  },
  {
    path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 250 A 50 50 0 0 1 250 512 H 191',
    length: 489 + 150 * Math.PI,
  },
] as const;
function pairs(rule: RoundRule): [firstValue: number, secondValue: number][] {
  const result: [firstValue: number, secondValue: number][] = [];
  for (let a = 0; a <= 10; a += 1) {
    for (let b = a; b <= 10; b += 1) {
      if (rule.operation === 'add' ? a + b === rule.target : b - a === rule.target) {
        result.push([a, b]);
      }
    }
  }
  return result;
}
export function profile(rule: RoundRule) {
  const k = pairs(rule).length;
  let turns = 3;
  if (k <= 2) {
    turns = 0;
  } else if (k === 3) {
    turns = 1;
  } else if (k <= 5) {
    turns = 2;
  }
  const batchSize = k <= 2 ? 2 : 6;
  let totalBalls = 50;
  if (k <= 2) {
    totalBalls = 10;
  } else if (k === 3) {
    totalBalls = 20;
  } else if (k === 4) {
    totalBalls = 30;
  } else if (k === 5) {
    totalBalls = 40;
  }
  return {
    turns,
    batchSize,
    totalBalls,
  };
}
export const ROWS60 = (['add', 'subtract'] as const).flatMap((operation) =>
  Array.from({ length: 10 }, (_, i) => ({ operation, target: i + 1 })).flatMap((rule) =>
    (['easy', 'medium', 'hard'] as const).map((difficulty) => ({ ...rule, difficulty })),
  ),
);
export function seeded(seed = 7) {
  let state = seed >>> 0;
  return () => (state = (1664525 * state + 1013904223) >>> 0) / 4294967296;
}
function amount(count: number, length: number) {
  const capacity = Math.max(2, Math.floor(length / 56) + 1);
  return Math.max(0, Math.min(1, (capacity - Math.max(1, count)) / (capacity - 1)));
}
export function flowAt(head: number, length: number, base: number, count: number) {
  const ratio = Math.max(0, Math.min(1, head / length));
  return base * (1 + amount(count, length) * Math.max(0, 1 - ratio / 0.75));
}
// Independent solution of dq/dt=B(1+A)-BAq/(.75L); callers prove no birth/cut crossing.
export function normalAfter(head: number, length: number, base: number, count: number) {
  const a = amount(count, length);
  if (!a || head >= 0.75 * length) {
    return head + base;
  }
  const equilibrium = (0.75 * length * (1 + a)) / a;
  return equilibrium + (head - equilibrium) * Math.exp((-base * a) / (0.75 * length));
}
