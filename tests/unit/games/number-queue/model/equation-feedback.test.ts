import { finishEntry } from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { expect, test } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { GameEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { seededRandom } from '../../../../fixtures/games/number-queue/model';

function running() {
  const engine = createEngine({ trackLength: 489 + 150 * Math.PI, random: seededRandom(9) });
  engine.start();
  finishEntry(engine);
  return engine;
}

function pair(engine: GameEngine, isCorrect: boolean) {
  const balls = engine.getSnapshot().balls;
  for (const a of balls) {
    for (const b of balls) {
      if (a.id !== b.id && (a.value + b.value === 10) === isCorrect) {
        return [a, b] as const;
      }
    }
  }
  throw new Error(`Declared legal RNG fixture lacks a ${isCorrect ? 'correct' : 'wrong'} pair`);
}

function answer(engine: GameEngine, isCorrect = true) {
  const [a, b] = pair(engine, isCorrect);
  engine.select(a.id);
  engine.select(b.id);
  return [a, b] as const;
}

test('idle feedback has blank operands and no text', () => {
  const feedback = running().getSnapshot().feedback;
  expect(feedback).toMatchObject({
    kind: 'idle',
    left: null,
    right: null,
    ballIds: [],
  });
  expect(feedback).not.toHaveProperty('text');
});

test('real first selection publishes its actual left value and stable ball ID', () => {
  const engine = running();
  // The running helper completes entry for the six-ball seed 9 round before this first ID is selected.
  const ball = engine.getSnapshot().balls[0]!;
  engine.select(ball.id);
  expect(engine.getSnapshot().feedback).toMatchObject({
    kind: 'selected',
    left: ball.value,
    right: null,
    ballIds: [ball.id],
  });
});

test('correct feedback preserves both removed values and counts the pair once', () => {
  const engine = running();
  const before = engine.getSnapshot();
  const [a, b] = answer(engine);
  const state = engine.getSnapshot();
  expect(state.clearedBalls).toBe(2);
  expect(state.balls).toEqual(before.balls.filter((ball) => ball.id !== a.id && ball.id !== b.id));
  engine.select(a.id);
  engine.select(b.id);
  expect(engine.getSnapshot().clearedBalls).toBe(2);
  expect(state.feedback).toMatchObject({
    kind: 'correct',
    left: a.value,
    right: b.value,
    ballIds: [a.id, b.id],
  });
});

test('incorrect feedback preserves both values without removing balls or increasing progress', () => {
  const engine = running();
  const before = engine.getSnapshot();
  const [a, b] = answer(engine, false);
  const state = engine.getSnapshot();
  expect(state.clearedBalls).toBe(0);
  expect(state.balls).toEqual(before.balls);
  expect(state.feedback).toMatchObject({
    kind: 'incorrect',
    left: a.value,
    right: b.value,
    ballIds: [a.id, b.id],
  });
});

test.each([true, false])(
  'the completed equation persists until another interaction, correct=%s',
  (isCorrect) => {
    const engine = running();
    answer(engine, isCorrect);
    const result = engine.getSnapshot().feedback;
    engine.advance(2000);
    expect(engine.getSnapshot().feedback).toEqual(result);
    engine.pause('hidden');
    engine.advance(30000);
    expect(engine.getSnapshot().feedback).toEqual(result);
    engine.resume();
    engine.advance(25);
    expect(engine.getSnapshot().feedback).toEqual(result);
  },
);

test.each([0, 300])(
  'cancel clears a completed correct result at %s ms without changing physical lock or cleared progress',
  (elapsed) => {
    const engine = running();
    answer(engine);
    engine.advance(elapsed);
    const before = engine.getSnapshot();
    expect(before.selectedId).toBeNull();
    expect(before.inputLocked).toBe(elapsed < 300);
    engine.cancelSelection();
    const after = engine.getSnapshot();
    expect(after.feedback.kind).toBe('idle');
    expect(after.balls).toEqual(before.balls);
    expect(after.clearedBalls).toBe(before.clearedBalls);
    expect(after.inputLocked).toBe(before.inputLocked);
    expect(after.simulationMs).toBe(before.simulationMs);
  },
);

test('cancel clears a completed wrong result even with no selectedId', () => {
  const engine = running();
  answer(engine, false);
  const before = engine.getSnapshot();
  expect(before.selectedId).toBeNull();
  engine.cancelSelection();
  const after = engine.getSnapshot();
  expect(after.feedback.kind).toBe('idle');
  expect(after.clearedBalls).toBe(0);
  expect(after.balls).toEqual(before.balls);
});

test('selected result survives paused time and resume without a new choice', () => {
  const engine = running();
  // The running helper completes entry for the six-ball seed 9 round before this first ID is selected.
  engine.select(engine.getSnapshot().balls[0]!.id);
  const selected = engine.getSnapshot().feedback;
  engine.pause('pwa');
  engine.advance(30000);
  expect(engine.getSnapshot().feedback).toEqual(selected);
  engine.resume();
  expect(engine.getSnapshot().feedback).toEqual(selected);
});

test('same-ID cancel and restart keep blank state and never reuse a result ID', () => {
  const engine = running();
  // The running helper completes entry for the six-ball seed 9 round before this first ID is selected.
  const id = engine.getSnapshot().balls[0]!.id;
  engine.select(id);
  const selected = engine.getSnapshot().feedback;
  engine.select(id);
  expect(engine.getSnapshot().feedback.kind).toBe('idle');
  expect(engine.getSnapshot().balls).toHaveLength(6);
  engine.restart();
  const ready = engine.getSnapshot();
  expect(ready).toMatchObject({ status: 'ready', clearedBalls: 0, selectedId: null });
  expect(ready.feedback.kind).toBe('idle');
  expect(ready.feedback.id).toBeGreaterThan(selected.id);
});
