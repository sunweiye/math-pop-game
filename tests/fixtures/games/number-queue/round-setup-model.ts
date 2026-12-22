import { canonical, pairClasses, drawBudget, poolInput } from './rule-combination-balance-model';
import { expect } from 'vitest';
import * as actualRules from '@/games/number-queue/model/rules';
import { createRoundValues, findPair } from './round-helpers';
import { createEngine as actualCreateEngine } from './speed-progress-model';
import type { Ball } from '@/games/number-queue/model/types';
import type { DifficultyProfile, GameEngine, GameSnapshot } from './speed-progress-model';
import { seededRandom } from './model';
export { nextBirthMs } from './queue-entry-speed-model';

// Declare the expected public shape independently of implementation types.
// These adapters neither fill missing fields nor rewrite a snapshot/stock/value/clock.
type Operation = 'add' | 'subtract';
/** The target and arithmetic operation confirmed for a test round. */
export interface RoundRule {
  /** Confirmed integer target from 1 through 10; invalid-input cases pass unknown separately. */
  readonly target: number;
  /** Selects sum matching or absolute-difference matching for the confirmed target. */
  readonly operation: Operation;
}
export type RoundSnapshot = Omit<GameSnapshot, 'target'> & {
  readonly target: number;
  readonly operation: Operation;
};
type RoundEngine = Omit<GameEngine, 'start' | 'getSnapshot'> & {
  start(rule?: RoundRule): boolean;
  getSnapshot(): RoundSnapshot;
};
export const DEFAULT_RULE: RoundRule = { target: 10, operation: 'add' };
export const ALL_RULES: readonly RoundRule[] = (['add', 'subtract'] as const).flatMap((operation) =>
  Array.from({ length: 10 }, (_, index) => ({ target: index + 1, operation })),
);
export const LENGTH = 489 + 150 * Math.PI;

export function domain(rule: RoundRule): readonly [min: number, max: number] {
  return rule.operation === 'add' ? [0, rule.target] : [0, 10];
}
export function legal(a: unknown, b: unknown, rule: RoundRule = DEFAULT_RULE): boolean {
  const [lo, hi] = domain(rule);
  return (
    typeof a === 'number' &&
    typeof b === 'number' &&
    Number.isInteger(a) &&
    Number.isInteger(b) &&
    a >= lo &&
    a <= hi &&
    b >= lo &&
    b <= hi &&
    (rule.operation === 'add' ? a + b === rule.target : Math.abs(a - b) === rule.target)
  );
}
export function classes(
  rule: RoundRule,
): readonly (readonly [firstValue: number, secondValue: number])[] {
  return pairClasses(rule);
}
export function generationDraws(rule: RoundRule = DEFAULT_RULE, total = 50) {
  return drawBudget(rule, total);
}

function invoke(name: string, args: readonly unknown[]) {
  const entry = Reflect.get(actualRules, name);
  expect(entry, `the public module must export ${name}`).toBeTypeOf('function');
  // The non-soft callable assertion above validates this project-owned export before invocation.
  return Reflect.apply(entry as (...values: unknown[]) => unknown, undefined, args);
}
export function range(rule?: RoundRule) {
  // This forwards the project-owned getBallValueRange result unchanged; the consuming rule tests verify its operand bounds.
  return invoke('getBallValueRange', [rule]) as readonly [min: number, max: number];
}
export function matches(a: unknown, b: unknown, rule?: RoundRule) {
  // This forwards the project-owned isMatch result unchanged; the consuming rule tests verify its boolean match result.
  return invoke('isMatch', [a, b, rule]) as boolean;
}
export function query(
  balls: readonly Ball[],
  rule?: RoundRule,
): readonly [firstId: number, secondId: number] | null {
  return findPair(balls, rule);
}
export function generate(random: () => number, rule?: RoundRule, total = 50): number[] {
  return createRoundValues(random, rule, total);
}
export function examples(rule: RoundRule) {
  // This forwards the project-owned getExampleValues result unchanged; the consuming rule tests verify its deterministic numeric examples.
  return invoke('getExampleValues', [rule]) as readonly number[];
}
export function createRoundEngine(
  options: { trackLength?: number; random?: () => number; difficulty?: DifficultyProfile } = {},
): RoundEngine {
  return actualCreateEngine({ trackLength: LENGTH, ...options });
}
export function confirm(engine: { start: unknown }, rule?: unknown): unknown {
  // Callers supply the real engine start method; only its rule argument is intentionally unknown.
  return Reflect.apply(
    engine.start as (...args: unknown[]) => unknown,
    engine,
    rule === undefined ? [] : [rule],
  );
}
export function finishRoundEntry(engine: Pick<RoundEngine, 'getSnapshot' | 'advance'>) {
  const state = engine.getSnapshot();
  expect(state.status).toBe('running');
  if (state.entryOffset !== null) {
    const travel = 64 + (state.balls.length - 1) * 56;
    engine.advance((state.entryOffset / travel) * (120 + 80 * state.balls.length));
    expect(engine.getSnapshot().entryOffset).toBeNull();
  }
  return engine.getSnapshot();
}

// Independent declaration -> legal pair inventory -> inverse Fisher-Yates input.
// Every mandatory class is present. An impossible complete prefix is rejected, never repaired
// by changing production stock or dropping the required zero-plus-target combination.
export function ruleRoundInput(
  rule: RoundRule,
  prefix: readonly number[],
  later = () => 0,
  total = 50,
) {
  if (rule.operation === 'subtract') {
    return poolInput(rule, prefix, later, total);
  }
  const pairs = classes(rule);
  const [lo, hi] = domain(rule);
  if (
    !Number.isInteger(total) ||
    total % 2 ||
    total < 2 * pairs.length ||
    prefix.length > total ||
    prefix.some((v) => !Number.isInteger(v) || v < lo || v > hi)
  ) {
    throw new Error('Invalid round input declaration');
  }
  function counts(v: number) {
    return prefix.filter((n) => n === v).length;
  }
  const selected = pairs.map((_, i) => i);
  for (let index = 0; index < pairs.length; index += 1) {
    // Selected indexes come from the enumerated pair classes; the checked balanced prefix and reverse-shuffle guard keep desired and deck indexes in range.
    const [a, b] = pairs[index]!;
    const required = a === b ? Math.ceil(counts(a) / 2) : Math.max(counts(a), counts(b));
    for (let i = 1; i < required; i += 1) {
      selected.push(index);
    }
  }
  if (selected.length > total / 2) {
    throw new Error('Prefix excludes mandatory pair classes or cannot balance');
  }
  while (selected.length < total / 2) {
    selected.push(0);
  }
  const deck = selected.flatMap((index) => [...pairs[index]!]);
  const rest = [...deck];
  for (const value of prefix) {
    const index = rest.indexOf(value);
    if (index < 0) {
      throw new Error('Round prefix cannot be drawn from its balanced inventory');
    }
    rest.splice(index, 1);
  }
  const desired = [...prefix, ...rest];
  const tape = selected.slice(pairs.length).map((index) => (index + 0.5) / pairs.length);
  for (let i = total - 1; i > 0; i -= 1) {
    const j = deck.indexOf(desired[i]!);
    if (j < 0 || j > i) {
      throw new Error('Invalid round inverse shuffle');
    }
    tape.push((j + 0.5) / (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  if (tape.length !== generationDraws(rule, total)) {
    throw new Error('Round draw budget mismatch');
  }
  let cursor = 0;
  // The tape is read only while cursor is in range; its postfix increment returns that checked index.
  return () => (cursor < tape.length ? tape[cursor++]! : later());
}
// Use the inclusive default addition rule for callers specifying only a prefix.
export function roundInput(prefix: readonly number[], later = () => 0, total = 50) {
  return ruleRoundInput(DEFAULT_RULE, prefix, later, total);
}
export function roundRandom(prefix: readonly number[], later = () => 0) {
  return roundInput(prefix, later);
}
export function pairedRandom() {
  return roundInput([1, 9, 2, 8, 3, 7, 4, 6]);
}
export function validPairIds(
  balls: readonly Ball[],
  rule: RoundRule = DEFAULT_RULE,
): readonly [firstId: number, secondId: number] | null {
  for (let i = 0; i < balls.length; i += 1) {
    for (let j = i + 1; j < balls.length; j += 1) {
      // Both pair-search indexes remain within the supplied balls array.
      const a = balls[i]!,
        b = balls[j]!;
      if (a.id !== b.id && legal(a.value, b.value, rule)) {
        return [a.id, b.id];
      }
    }
  }
  return null;
}
export function inputCases(seedCount = 16) {
  let cycle = 0;
  // The cycle counter starts at zero and modulo five selects one of these five fixed values.
  return [
    ...Array.from({ length: seedCount }, (_, seed) => ({
      name: `seed${seed}`,
      random: seededRandom(seed),
    })),
    { name: 'zero', random: () => 0 },
    { name: 'nearone', random: () => 0.9999999999999999 },
    { name: 'cycle', random: () => [0, 0.1, 0.2, 0.3, 0.4][cycle++ % 5]! },
  ];
}

// Same committed first/second IDs at unlock+1500/+3000, never reset by a birth.
// Real public engine only; operator/domain arithmetic is test-owned and independent.
export function playRule50(engine: RoundEngine, rule: RoundRule, draws: () => number) {
  const violations = new Set<string>();
  const total = canonical(rule).totalBalls;
  const ready = engine.getSnapshot();
  if (ready.balls.length || ready.remainingToSpawn !== 50 || draws() !== 0) {
    violations.add('nonlazy-ready');
  }
  const isAccepted = engine.start(rule);
  if (isAccepted !== true) {
    violations.add('start-result');
  }
  if (draws() !== generationDraws(rule, total)) {
    violations.add('generation-budget');
  }
  let pending: {
    ids: readonly [firstId: number, secondId: number];
    at: number;
    first: boolean;
  } | null = null;
  let maxLive = 0,
    maxHead = 0;
  const values = new Map<number, number>(),
    removed = new Set<number>();
  let previous: RoundSnapshot | null = null;
  function audit(state: RoundSnapshot) {
    maxLive = Math.max(maxLive, state.balls.length);
    maxHead = Math.max(maxHead, ...state.balls.map((b) => b.s));
    if (state.target !== rule.target || state.operation !== rule.operation) {
      violations.add('rule-not-frozen');
    }
    if (state.balls.length + state.remainingToSpawn + state.clearedBalls !== total) {
      violations.add('finite-conservation');
    }
    if (new Set(state.balls.map((b) => b.id)).size !== state.balls.length) {
      violations.add('duplicate-live-ID');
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
        violations.add('resurrected-ID');
      }
      values.set(ball.id, ball.value);
    }
    if (previous) {
      const gone = previous.balls.filter((a) => !state.balls.some((b) => b.id === a.id));
      if (gone.length && (gone.length !== 2 || state.clearedBalls - previous.clearedBalls !== 2)) {
        violations.add('unscored-removal');
      }
      gone.forEach((b) => removed.add(b.id));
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
      const pair = validPairIds(
        [...state.balls].sort((a, b) => b.s - a.s),
        rule,
      );
      if (pair) {
        pending = { ids: pair, at: state.simulationMs, first: false };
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
    if (delta <= 0) {
      violations.add('nonprogressing-clock');
      break;
    }
    engine.advance(delta);
  }
  const state = engine.getSnapshot();
  audit(state);
  if (draws() > generationDraws(rule, total) + total - canonical(rule).batchSize) {
    violations.add('birth-budget');
  }
  return { state, maxLive, maxHead, removed: [...removed], violations: [...violations] };
}
