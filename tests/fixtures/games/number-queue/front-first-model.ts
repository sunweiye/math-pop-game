import type { Ball } from '@/games/number-queue/model/types';
import type { GameEngine, GameSnapshot } from './speed-progress-model';

export function frontPair(
  balls: readonly Ball[],
): readonly [firstId: number, secondId: number] | null {
  const ordered = [...balls].sort((a, b) => b.s - a.s);
  for (const a of ordered) {
    for (const b of ordered) {
      if (a.id !== b.id && a.value + b.value === 10) {
        return [a.id, b.id];
      }
    }
  }
  return null;
}

export function advanceNormally(engine: GameEngine, deltaMs: number) {
  for (let remaining = deltaMs; remaining > 0;) {
    const step = Math.min(16, remaining);
    engine.advance(step);
    remaining -= step;
  }
}

// Public model only. The real browser, hook RAF and child suitability are separate acceptance.
export function playFrontFirst(engine: GameEngine, shouldStopBeforeFinalPair = false) {
  let pending: {
    ids: readonly [firstId: number, secondId: number];
    at: number;
    first: boolean;
  } | null = null;
  let maxLive = 0;
  let maxFront = 0;
  const seen = new Map<number, number>();
  const removed = new Set<number>();
  const violations = new Set<string>();
  let previous: GameSnapshot | null = null;
  function audit(state: GameSnapshot) {
    maxLive = Math.max(maxLive, state.balls.length);
    maxFront = Math.max(maxFront, ...state.balls.map(({ s }) => s));
    if (state.balls.length + state.remainingToSpawn + state.clearedBalls !== state.totalBalls) {
      violations.add('finite-ball conservation');
    }
    if (new Set(state.balls.map(({ id }) => id)).size !== state.balls.length) {
      violations.add('duplicate live ID');
    }
    for (const ball of state.balls) {
      if (seen.has(ball.id) && seen.get(ball.id) !== ball.value) {
        violations.add('survivor value changed');
      }
      if (removed.has(ball.id)) {
        violations.add('removed ID resurrected');
      }
      seen.set(ball.id, ball.value);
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
  for (let step = 0; step < 32_000; step += 1) {
    let state = engine.getSnapshot();
    audit(state);
    if (
      state.status !== 'running' ||
      (state.balls.length === 0 && state.remainingToSpawn === 0) ||
      (shouldStopBeforeFinalPair && state.balls.length === 2 && state.remainingToSpawn === 0)
    ) {
      return { state, maxLive, maxFront, removedIds: [...removed], violations: [...violations] };
    }
    if (!pending && !state.inputLocked) {
      const ids = frontPair(state.balls);
      if (ids) {
        pending = { ids, at: state.simulationMs, first: false };
      }
    }
    if (pending && !pending.first && state.simulationMs >= pending.at + 1500) {
      if (state.inputLocked) {
        throw new Error('Unexpected lock before committed first click');
      }
      engine.select(pending.ids[0]);
      pending.first = true;
    }
    if (pending && state.simulationMs >= pending.at + 3000) {
      if (state.inputLocked) {
        throw new Error('Unexpected lock before committed second click');
      }
      engine.select(pending.ids[1]);
      pending = null;
    }
    state = engine.getSnapshot();
    audit(state);
    let delta = 16;
    if (pending) {
      delta = Math.min(delta, pending.at + (pending.first ? 3000 : 1500) - state.simulationMs);
    }
    if (delta <= 0) {
      throw new Error('Strategy action deadline did not progress');
    }
    engine.advance(delta);
  }
  throw new Error('Bounded normal-step strategy did not terminate');
}
