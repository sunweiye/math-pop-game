import type { Ball } from '@/games/number-queue/model/types';
import type { GameEngine, GameSnapshot } from './speed-progress-model';

export const FLOW_LENGTH = 489 + 150 * Math.PI;
export const FLOW_BASE = 28 / 3;

// Independent closed-form oracle in milliseconds; no production speed/helper is used.
function coefficients(head: number, length: number, base: number, drift: number) {
  const bend = 0.75 * length;
  const isAtSlowBoundary = Math.abs(head - bend) < 1e-9;
  const isMovingForward = base / 1000 + drift >= 0;
  const isBeforeSlowZone = isAtSlowBoundary ? !isMovingForward : head < bend;
  return isBeforeSlowZone
    ? { a: -(4 * base) / (15 * length * 1000), b: (1.2 * base) / 1000, lower: isBeforeSlowZone }
    : { a: (-0.8 * base) / (length * 1000), b: (1.6 * base) / 1000, lower: isBeforeSlowZone };
}

export function flowTime(from: number, to: number, length = FLOW_LENGTH, base = FLOW_BASE) {
  if (to < from) {
    throw new Error('Free-flow time requires a forward destination');
  }
  const bend = 0.75 * length;
  const points = [from, ...(from < bend && to > bend ? [bend] : []), to];
  let ms = 0;
  for (let i = 1; i < points.length; i += 1) {
    // The interval list contains both endpoints; the loop bounds provide the current and preceding point.
    const start = points[i - 1]!,
      end = points[i]!;
    if (start === end) {
      continue;
    }
    const { a, b } = coefficients((start + end) / 2, length, base, 0);
    ms += Math.log((a * end + b) / (a * start + b)) / a;
  }
  return ms;
}

export function flowAfter(
  head: number,
  ms: number,
  length = FLOW_LENGTH,
  base = FLOW_BASE,
  drift = 0,
) {
  const origin = head;
  let remaining = ms;
  for (let piece = 0; piece < 3 && remaining > 0; piece += 1) {
    const { a, b, lower: isBeforeSlowZone } = coefficients(head, length, base, drift);
    const velocity = a * head + b + drift;
    const predicted = head + (velocity * Math.expm1(a * remaining)) / a;
    const bend = 0.75 * length;
    const shouldCrossBoundary = isBeforeSlowZone ? predicted > bend : predicted < bend;
    if (!shouldCrossBoundary) {
      head = predicted;
      remaining = 0;
      break;
    }
    const boundaryMs = Math.log1p((a * (bend - head)) / velocity) / a;
    if (!(boundaryMs >= 0 && boundaryMs <= remaining)) {
      throw new Error('Oracle bend root is unreachable');
    }
    remaining -= boundaryMs;
    head = bend;
  }
  if (remaining > 1e-7) {
    throw new Error('Oracle did not finish the finite piecewise flow');
  }
  return { head, transport: head - origin - drift * ms };
}

export function matchingIds(
  balls: readonly Ball[],
  shouldIncludeHead = false,
): readonly [firstId: number, secondId: number] | null {
  const ordered = shouldIncludeHead ? [...balls].sort((a, b) => b.s - a.s) : balls;
  for (const a of ordered) {
    for (const b of ordered) {
      if (a.id !== b.id && a.value + b.value === 10) {
        return [a.id, b.id];
      }
    }
  }
  return null;
}

export function clearPair(engine: GameEngine, ids: readonly [firstId: number, secondId: number]) {
  engine.select(ids[0]);
  engine.select(ids[1]);
}

// Fixed committed IDs at t0+1500/+3000; a birth never resets the action deadline.
export function play50(engine: GameEngine) {
  let pending: {
    ids: readonly [firstId: number, secondId: number];
    at: number;
    first: boolean;
  } | null = null;
  let maxLive = 0,
    maxHead = 0;
  const values = new Map<number, number>(),
    removed = new Set<number>(),
    violations = new Set<string>();
  let previous: GameSnapshot | null = null;
  function audit(state: GameSnapshot) {
    maxLive = Math.max(maxLive, state.balls.length);
    maxHead = Math.max(maxHead, ...state.balls.map(({ s }) => s));
    if (state.balls.length + state.remainingToSpawn + state.clearedBalls !== state.totalBalls) {
      violations.add('finite conservation');
    }
    if (new Set(state.balls.map(({ id }) => id)).size !== state.balls.length) {
      violations.add('duplicate live ID');
    }
    for (const ball of state.balls) {
      if (values.has(ball.id) && values.get(ball.id) !== ball.value) {
        violations.add('survivor value changed');
      }
      if (removed.has(ball.id)) {
        violations.add('removed ID resurrected');
      }
      values.set(ball.id, ball.value);
    }
    if (previous) {
      const gone = previous.balls.filter((a) => !state.balls.some((b) => a.id === b.id));
      if (gone.length && (gone.length !== 2 || state.clearedBalls - previous.clearedBalls !== 2)) {
        violations.add('removal outside one scored pair');
      }
      gone.forEach(({ id }) => removed.add(id));
    }
    previous = state;
  }
  engine.start();
  for (let step = 0; step < 6000; step += 1) {
    let state = engine.getSnapshot();
    audit(state);
    if (state.status !== 'running' || state.simulationMs >= 500_000) {
      break;
    }
    if (!pending && !state.inputLocked) {
      const ids = matchingIds(state.balls, true);
      if (ids) {
        pending = { ids, at: state.simulationMs, first: false };
      }
    }
    if (pending && !pending.first && state.simulationMs >= pending.at + 1500) {
      if (state.inputLocked) {
        violations.add('lock at committed first click');
      }
      engine.select(pending.ids[0]);
      pending.first = true;
    }
    if (pending && state.simulationMs >= pending.at + 3000) {
      if (state.inputLocked) {
        violations.add('lock at committed second click');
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
      violations.add('nonprogressing deadline');
      break;
    }
    engine.advance(delta);
  }
  const state = engine.getSnapshot();
  audit(state);
  return { state, maxLive, maxHead, removed: [...removed], violations: [...violations] };
}
