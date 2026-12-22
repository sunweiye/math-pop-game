import { expect } from 'vitest';
import type { GameEngine, GameSnapshot } from './speed-progress-model';

export const LENGTH = 489 + 150 * Math.PI;
export const BASE = 28 / 3;
export type EntrySnapshot = GameSnapshot & { readonly entryOffset: number | null };
/** Queue size and motion inputs for the independent analytic movement oracle. */
interface FlowContext {
  /** Live queue length used by the independent motion oracle. */
  count: number;
  /** Logical path length in SVG units. */
  length?: number;
  /** Normal-flow base speed in logical SVG units per second. */
  base?: number;
  /** Additional packing drift in logical SVG units per millisecond. */
  drift?: number;
}

export function entryDuration(count: number) {
  return 120 + 80 * count;
}

export function entryPositions(count: number, elapsed: number) {
  const travel = 64 + (count - 1) * 56;
  const offset = travel * (1 - elapsed / entryDuration(count));
  return {
    offset,
    positions: Array.from({ length: count }, (_, i) => 32 + i * 56 - offset),
  };
}

export function stateOf(engine: GameEngine): EntrySnapshot {
  const state = engine.getSnapshot();
  const offset: unknown = Reflect.get(state, 'entryOffset');
  expect(
    offset === null || (typeof offset === 'number' && offset > 0),
    'public entryOffset contract',
  ).toBe(true);
  // The entry offset is checked above; all other fields come unchanged from the typed engine snapshot.
  return state as EntrySnapshot;
}

// Explicit per-scenario setup through the real model, never a global entry bypass.
export function finishEntry(engine: GameEngine) {
  const state = stateOf(engine);
  expect(state.entryOffset, 'scenario starts in the actual locked batch entry').toBeTypeOf(
    'number',
  );
  // The non-soft entry assertion above establishes a numeric remaining offset for this active batch.
  const remaining =
    (state.entryOffset! / (64 + (state.balls.length - 1) * 56)) * entryDuration(state.balls.length);
  engine.advance(remaining);
  expect(stateOf(engine).entryOffset).toBeNull();
  return remaining;
}

// Requirement oracle only: no production speed, config or integration helper is imported.
export function speed(head: number, { count, length = LENGTH, base = BASE }: FlowContext) {
  const capacity = Math.max(2, Math.floor(length / 56) + 1);
  const amount = Math.max(0, Math.min(1, (capacity - Math.max(1, count)) / (capacity - 1)));
  return base * (1 + amount * Math.max(0, 1 - Math.max(0, Math.min(1, head / length)) / 0.75));
}

function coefficients(
  isBeforeSlowZone: boolean,
  { count, length = LENGTH, base = BASE }: FlowContext,
) {
  const capacity = Math.max(2, Math.floor(length / 56) + 1);
  const amount = Math.max(0, Math.min(1, (capacity - Math.max(1, count)) / (capacity - 1)));
  return isBeforeSlowZone
    ? { a: (-base * amount) / (0.75 * length * 1000), b: (base * (1 + amount)) / 1000 }
    : { a: 0, b: base / 1000 };
}

// A fixed-count physical segment. Closure drift is head packing, not normal transport.
export function segmentTime(from: number, to: number, context: FlowContext): number {
  if (from === to) {
    return 0;
  }
  const { length = LENGTH, drift = 0 } = context;
  const bend = 0.75 * length;
  const points = [
    from,
    ...(Math.min(from, to) < bend && Math.max(from, to) > bend ? [bend] : []),
    to,
  ];
  let time = 0;
  for (let i = 1; i < points.length; i += 1) {
    // The segment list always has both endpoints, and each loop index has a preceding point.
    const start = points[i - 1]!,
      end = points[i]!;
    const { a, b } = coefficients((start + end) / 2 < bend, context);
    const velocity = a * start + b + drift;
    if (velocity === 0 || (end - start) * velocity < 0) {
      return Infinity;
    }
    if (a === 0) {
      time += (end - start) / velocity;
    } else {
      const ratio = (a * (end - start)) / velocity;
      if (ratio <= -1) {
        return Infinity;
      }
      time += Math.log1p(ratio) / a;
    }
  }
  return time;
}

export function segmentAfter(head: number, ms: number, context: FlowContext) {
  const origin = head;
  const { length = LENGTH, drift = 0, base = BASE } = context;
  const bend = 0.75 * length;
  let remaining = ms;
  for (let piece = 0; piece < 2 && remaining > 0; piece += 1) {
    const isBeforeSlowZone = head < bend || (head === bend && base / 1000 + drift < 0);
    const { a, b } = coefficients(isBeforeSlowZone, context);
    const velocity = a * head + b + drift;
    const predicted =
      head + (a === 0 ? velocity * remaining : (velocity * Math.expm1(a * remaining)) / a);
    const shouldCrossBoundary = isBeforeSlowZone ? predicted > bend : predicted < bend;
    if (!shouldCrossBoundary) {
      head = predicted;
      remaining = 0;
    } else {
      const atBend = segmentTime(head, bend, context);
      remaining -= atBend;
      head = bend;
    }
  }
  expect(remaining, 'finite two-piece oracle finishes its physical segment').toBeLessThanOrEqual(
    1e-7,
  );
  return { head, transport: head - origin - drift * ms };
}

type NormalState = Pick<GameSnapshot, 'balls' | 'remainingToSpawn'>;

// Independent normal-flow event calendar. A birth changes count exactly at its transport root.
export function normalTime(state: NormalState, target: number, length = LENGTH, base = BASE) {
  // This normal-flow oracle requires a nonempty live queue; callers supply a post-entry snapshot before terminal or a full clear.
  let head = state.balls.at(-1)!.s;
  let tail = state.balls[0]!.s;
  let count = state.balls.length;
  let stock = state.remainingToSpawn;
  let elapsed = 0;
  while (head < target) {
    const nextHead = stock ? head + Math.max(0, 56 - tail) : Infinity;
    const end = Math.min(target, nextHead);
    elapsed += segmentTime(head, end, { count, length, base });
    tail += end - head;
    head = end;
    if (head === target) {
      break;
    }
    tail = Math.max(0, tail - 56);
    stock -= 1;
    count += 1;
  }
  return elapsed;
}

export function normalAfter(state: NormalState, ms: number, length = LENGTH, base = BASE) {
  // This normal-flow oracle requires a nonempty live queue; callers supply a post-entry snapshot before terminal or a full clear.
  const origin = state.balls.at(-1)!.s;
  let head = origin,
    tail = state.balls[0]!.s,
    count = state.balls.length;
  let stock = state.remainingToSpawn,
    elapsed = 0;
  const births: { at: number; head: number }[] = [];
  while (elapsed < ms) {
    const context = { count, length, base };
    const birthHead = stock ? head + Math.max(0, 56 - tail) : Infinity;
    const birthAt = stock ? segmentTime(head, birthHead, context) : Infinity;
    const terminalAt = segmentTime(head, length, context);
    const step = Math.min(ms - elapsed, birthAt, terminalAt);
    const end = segmentAfter(head, step, context).head;
    tail += end - head;
    head = end;
    elapsed += step;
    if (terminalAt <= step) {
      head = length;
      break;
    }
    if (birthAt <= step) {
      head = birthHead;
      tail = Math.max(0, tail - 56);
      count += 1;
      stock -= 1;
      births.push({ at: elapsed, head });
    }
  }
  return { head, transport: head - origin, tail, count, stock, elapsed, births };
}

export function nextBirthMs(state: NormalState, length = LENGTH, base = BASE) {
  // This normal-flow oracle requires a nonempty live queue; callers supply a post-entry snapshot before terminal or a full clear.
  const head = state.balls.at(-1)!.s;
  return segmentTime(head, head + Math.max(0, 56 - state.balls[0]!.s), {
    count: state.balls.length,
    length,
    base,
  });
}
