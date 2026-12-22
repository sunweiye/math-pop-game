import {
  finishEntry,
  nextBirthMs,
  normalTime,
  segmentAfter,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { describe, expect, test } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { Ball } from '@/games/number-queue/model/types';
import type { GameEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { seededRandom, validPairIds } from '../../../../fixtures/games/number-queue/model';
import {
  pairedRandom,
  roundRandom,
} from '../../../../fixtures/games/number-queue/round-setup-model';

function running(random: () => number = seededRandom(42), trackLength = 10000): GameEngine {
  let randomCalls = 0;
  const engine = createEngine({
    trackLength,
    random: () => {
      randomCalls += 1;
      if (randomCalls > 1024) {
        throw new Error('Deterministic fixture detected an unbounded random retry loop');
      }
      return random();
    },
  });
  engine.start();
  finishEntry(engine);
  expect(engine.getSnapshot().status).toBe('running');
  expect(engine.getSnapshot().balls.length).toBe(6);
  return engine;
}

function popPair(engine: GameEngine) {
  const pair = validPairIds(engine.getSnapshot().balls);
  expect(pair, 'the current board must contain a legal pair').not.toBeNull();
  // The non-soft pair assertion above establishes both live IDs before either selection.
  engine.select(pair![0]);
  engine.select(pair![1]);
  return pair!;
}

function wrongPair(balls: readonly Ball[]): readonly [firstId: number, secondId: number] | null {
  for (let i = 0; i < balls.length; i += 1) {
    for (let j = i + 1; j < balls.length; j += 1) {
      // Both candidate indexes are protected by the nested loop bounds.
      const a = balls[i]!;
      const b = balls[j]!;
      if (a.value + b.value !== 10) {
        return [a.id, b.id];
      }
    }
  }
  return null;
}

describe('fixed-10 ready and atomic input', () => {
  test.each([1, 7, 42, 20261118])(
    'initializes lazy ready then six finite-round confirmed values, seed %i',
    (seed) => {
      const engine = createEngine({ trackLength: 10000, random: seededRandom(seed) });
      expect(engine.getSnapshot().balls).toHaveLength(0);
      engine.start();
      finishEntry(engine);
      const state = engine.getSnapshot();
      expect(state).toMatchObject({
        status: 'running',
        target: 10,
        clearedBalls: 0,
        selectedId: null,
        simulationMs: 600,
        inputLocked: false,
      });
      expect(state.balls).toHaveLength(6);
      expect(state.balls.map(({ s }) => s)).toEqual([32, 88, 144, 200, 256, 312]);
      expect(new Set(state.balls.map(({ id }) => id)).size).toBe(6);
      expect(
        state.balls.every(({ value }) => Number.isInteger(value) && value >= 0 && value <= 10),
      ).toBe(true);
      const expected: Record<number, number[]> = {
        1: [9, 1, 2, 5, 5, 4],
        7: [1, 8, 7, 3, 5, 5],
        42: [10, 10, 5, 5, 5, 5],
        20261118: [5, 5, 4, 5, 5, 5],
      };
      expect(state.balls.map(({ value }) => value)).toEqual(expected[seed]);
      expect(state).toMatchObject({ totalBalls: 50, remainingToSpawn: 44 });
      expect(validPairIds(state.balls)).not.toBeNull();
    },
  );

  test('ready accepts neither time progression nor ball selection', () => {
    const engine = createEngine({ trackLength: 10000, random: seededRandom(1) });
    const before = JSON.stringify(engine.getSnapshot());
    engine.advance(30000);
    expect(engine.getSnapshot().balls).toHaveLength(0);
    engine.select(0);
    expect(JSON.stringify(engine.getSnapshot())).toBe(before);
  });

  test('the same ID cancels; explicit cancel clears a selection without scoring', () => {
    const engine = running();
    // The running helper returned its asserted six-ball snapshot before this first selection.
    const id = engine.getSnapshot().balls[0]!.id;
    engine.select(id);
    expect(engine.getSnapshot().selectedId).toBe(id);
    engine.select(id);
    expect(engine.getSnapshot()).toMatchObject({ selectedId: null, clearedBalls: 0 });
    engine.select(id);
    engine.cancelSelection();
    expect(engine.getSnapshot()).toMatchObject({ selectedId: null, clearedBalls: 0 });
    expect(engine.getSnapshot().balls).toHaveLength(6);
  });

  test('a legal pair atomically removes two IDs and clears progress exactly once despite repeated input', () => {
    const engine = running(pairedRandom());
    const before = engine.getSnapshot().balls;
    const pair = popPair(engine);
    expect(engine.getSnapshot()).toMatchObject({
      clearedBalls: 2,
      selectedId: null,
      inputLocked: true,
      target: 10,
    });
    expect(engine.getSnapshot().balls.map(({ id }) => id)).toEqual(
      before.filter(({ id }) => !pair.includes(id)).map(({ id }) => id),
    );
    engine.select(pair[0]);
    engine.select(pair[1]);
    // One initial pair was removed from six balls; rejected closure inputs leave four live survivors.
    const survivor = engine.getSnapshot().balls[0]!;
    engine.select(survivor.id);
    expect(engine.getSnapshot()).toMatchObject({ clearedBalls: 2, selectedId: null });
    expect(engine.getSnapshot().balls).toHaveLength(4);
  });

  test('correct feedback describes the actual equation and +100 without UI mathematics', () => {
    const engine = running(pairedRandom());
    const before = engine.getSnapshot().balls;
    const ids = validPairIds(before);
    expect(ids).not.toBeNull();
    // The asserted pair IDs came from this same snapshot, so both ID lookups must find their original balls.
    const a = before.find(({ id }) => id === ids![0])!.value;
    const b = before.find(({ id }) => id === ids![1])!.value;
    popPair(engine);
    const feedback = engine.getSnapshot().feedback;
    expect(feedback.kind).toBe('correct');
    expect(feedback).toMatchObject({ left: a, right: b });
    expect(feedback).not.toHaveProperty('text');
  });

  test('an incorrect pair clears selection, preserves the board and cleared progress, and gives the actual sum', () => {
    const engine = running(() => 0.999999);
    const before = engine.getSnapshot().balls.map((ball) => ({ ...ball }));
    const pair = wrongPair(before);
    expect(pair, 'high-value deterministic fixture must have an incorrect pair').not.toBeNull();
    // The asserted wrong pair contains IDs from the unchanged before snapshot; both lookups refer to those same balls.
    const a = before.find(({ id }) => id === pair![0])!.value;
    const b = before.find(({ id }) => id === pair![1])!.value;
    engine.select(pair![0]);
    engine.select(pair![1]);
    const state = engine.getSnapshot();
    expect(state).toMatchObject({ clearedBalls: 0, selectedId: null, target: 10 });
    expect(state.balls).toEqual(before);
    expect(state.feedback.kind).toBe('incorrect');
    expect(state.feedback).toMatchObject({ left: a, right: b });
    expect(a + b).not.toBe(10);
  });

  test('success feedback and survivor values persist without repairing an unsolvable remainder', () => {
    const engine = running(roundRandom([1, 9, 2, 3, 4, 5]));
    const before = engine.getSnapshot().balls.map((ball) => ({ ...ball }));
    const pair = popPair(engine);
    const state = engine.getSnapshot();
    expect(state).toMatchObject({ clearedBalls: 2, target: 10, selectedId: null });
    expect(state.balls).toEqual(before.filter(({ id }) => !pair.includes(id)));
    expect(validPairIds(state.balls)).toBeNull();
    expect(state.feedback.kind).toBe('correct');
    expect(new Set(state.feedback.ballIds)).toEqual(new Set(pair));
    expect(state.feedback).toMatchObject({ left: 1, right: 9 });
    expect(state.feedback).not.toHaveProperty('text');
    engine.advance(999);
    expect(engine.getSnapshot().feedback).toEqual(state.feedback);
    engine.pause();
    engine.advance(30000);
    expect(engine.getSnapshot().feedback).toEqual(state.feedback);
    engine.resume();
    engine.advance(1);
    expect(engine.getSnapshot().feedback.kind).toBe('correct');
    engine.cancelSelection();
    expect(engine.getSnapshot().feedback.kind).toBe('idle');
    expect(engine.getSnapshot().clearedBalls).toBe(2);
  });
});

describe('movement, closure and spawning', () => {
  test.each(['cancel', 'second click'] as const)(
    'keeps an unsolvable single-to-two-ball board unchanged after %s',
    (finish) => {
      let draws = 0;
      const random = roundRandom([1, 9, 2, 8, 3, 7, 9, 9]);
      const engine = running(() => {
        draws += 1;
        return random();
      });
      engine.advance(nextBirthMs(engine.getSnapshot(), 10000));
      expect(engine.getSnapshot().balls).toHaveLength(7);
      for (const ids of [
        [0, 1],
        [2, 3],
        [4, 5],
      ]) {
        // Each declared row contains two IDs; the later length/value assertions establish the single survivor and then its second distinct live ball.
        engine.select(ids[0]!);
        engine.select(ids[1]!);
        engine.advance(300);
      }
      expect(engine.getSnapshot().balls).toHaveLength(1);
      const first = engine.getSnapshot().balls[0]!;
      expect(first.value).toBe(9);
      engine.select(first.id);
      engine.advance(nextBirthMs(engine.getSnapshot(), 10000));
      const waiting = engine.getSnapshot();
      expect(waiting.balls).toHaveLength(2);
      expect(waiting.selectedId).toBe(first.id);
      expect(waiting.balls.map(({ value }) => value)).toEqual([9, 9]);
      expect(validPairIds(waiting.balls)).toBeNull();
      const before = waiting.balls.map((ball) => ({ ...ball }));
      const beforeDraws = draws;
      if (finish === 'cancel') {
        engine.cancelSelection();
      } else {
        engine.select(before.find(({ id }) => id !== first.id)!.id);
      }
      const after = engine.getSnapshot();
      expect(after).toMatchObject({ target: 10, clearedBalls: 6, selectedId: null });
      expect(after.balls).toEqual(before);
      expect(draws).toBe(beforeDraws);
      expect(validPairIds(after.balls)).toBeNull();
      expect(after.feedback).not.toHaveProperty('text');
      if (finish === 'cancel') {
        expect(after.feedback.kind).toBe('idle');
      } else {
        expect(after.feedback.kind).toBe('incorrect');
        expect(after.feedback).toMatchObject({ left: 9, right: 9 });
      }
    },
  );

  test('integrates count/position speed and spawns at24 after entry with the preserved56 gap', () => {
    const engine = running();
    const before = engine.getSnapshot().balls.map((ball) => ({ ...ball }));
    const at = nextBirthMs(engine.getSnapshot(), 10000);
    engine.advance(at - 0.001);
    expect(engine.getSnapshot().balls).toHaveLength(6);
    engine.advance(0.001);
    const after = engine.getSnapshot();
    expect(after.balls).toHaveLength(7);
    // The asserted seven-ball birth retains every original ID, so the first ball and all original-ID lookups exist.
    expect(after.balls[0]!.s).toBeCloseTo(0, 6);
    for (const ball of before) {
      expect(after.balls.find(({ id }) => id === ball.id)!.s).toBeCloseTo(ball.s + 24, 7);
    }
    expect(after.simulationMs).toBeCloseTo(600 + at, 6);
  });

  test('closes ordered arc-length positions without overlap, unlocking by 300ms', () => {
    const engine = running(pairedRandom());
    // The six-ball fixture leaves four survivors; the indexed neighbor loop starts at one and remains within that asserted queue.
    const anchor = engine.getSnapshot().balls[0]!.s;
    popPair(engine);
    const survivors = engine.getSnapshot().balls.map((ball) => ({ ...ball }));
    for (let i = 0; i < 5; i += 1) {
      engine.advance(50);
      const state = engine.getSnapshot();
      expect(state.inputLocked).toBe(true);
      expect(state.balls.map(({ id }) => id)).toEqual(survivors.map(({ id }) => id));
      for (let j = 1; j < state.balls.length; j += 1) {
        expect(state.balls[j]!.s - state.balls[j - 1]!.s).toBeGreaterThanOrEqual(56 - 1e-7);
      }
    }
    engine.advance(50);
    expect(engine.getSnapshot().inputLocked).toBe(false);
    engine
      .getSnapshot()
      .balls.forEach((ball, i) =>
        expect(ball.s).toBeCloseTo(
          anchor +
            segmentAfter(312, 300, { count: 4, length: 10000, drift: -112 / 300 }).transport +
            i * 56,
          7,
        ),
      );
  });

  test('defers one pending spawn during closure and does not burst on unlock', () => {
    const engine = running(pairedRandom());
    engine.advance(nextBirthMs(engine.getSnapshot(), 10000) - 50);
    popPair(engine);
    engine.advance(100);
    expect(engine.getSnapshot()).toMatchObject({ inputLocked: true });
    expect(engine.getSnapshot().balls).toHaveLength(4);
    engine.advance(200);
    expect(engine.getSnapshot()).toMatchObject({ inputLocked: false });
    expect(engine.getSnapshot().balls).toHaveLength(5);
    engine.advance(1);
    expect(engine.getSnapshot().balls).toHaveLength(5);
  });

  test('a cleared board allocates one timed entry with unchanged cleared progress and newIDs before ordinary birth', () => {
    const engine = running(roundRandom([1, 9, 2, 8, 3, 7, 9, 9, 2, 3, 4, 5]));
    for (let i = 0; i < 3; i += 1) {
      popPair(engine);
      if (
        engine.getSnapshot().inputLocked &&
        Reflect.get(engine.getSnapshot(), 'entryOffset') === null
      ) {
        engine.advance(300);
      }
    }
    const batch = engine.getSnapshot();
    expect(batch.balls).toHaveLength(6);
    expect(batch).toMatchObject({
      clearedBalls: 6,
      target: 10,
      simulationMs: 1200,
      remainingToSpawn: 38,
      inputLocked: true,
      ...{ entryOffset: 344 },
    });
    expect(batch.balls.every(({ id }) => id >= 6)).toBe(true);
    expect(validPairIds(batch.balls)).not.toBeNull();
    const ids = batch.balls.map(({ id }) => id);
    finishEntry(engine);
    engine.advance(nextBirthMs(engine.getSnapshot(), 10000) - 0.001);
    expect(engine.getSnapshot().balls.map(({ id }) => id)).toEqual(ids);
    engine.advance(0.001);
    expect(engine.getSnapshot().balls).toHaveLength(7);
    expect(
      engine
        .getSnapshot()
        .balls.slice(1)
        .map(({ id }) => id),
    ).toEqual(ids);
    expect(engine.getSnapshot()).toMatchObject({
      clearedBalls: 6,
      target: 10,
      remainingToSpawn: 37,
    });
  });
});

describe('simulation lifecycle and terminal ordering', () => {
  test('pause freezes time, spawning, closure and feedback; resume does not catch up', () => {
    const engine = running(pairedRandom());
    popPair(engine);
    engine.advance(100);
    engine.pause('hidden');
    const paused = JSON.stringify(engine.getSnapshot());
    engine.advance(30000);
    expect(JSON.stringify(engine.getSnapshot())).toBe(paused);
    expect(engine.getSnapshot()).toMatchObject({
      status: 'paused',
      pauseReason: 'hidden',
      inputLocked: true,
    });
    engine.resume();
    expect(engine.getSnapshot().simulationMs).toBe(700);
    engine.advance(200);
    expect(engine.getSnapshot()).toMatchObject({ status: 'running', inputLocked: false });
    expect(engine.getSnapshot().simulationMs).toBe(900);
  });

  test('correct feedback persists through active and paused time until explicit cancellation', () => {
    const engine = running(pairedRandom());
    popPair(engine);
    engine.advance(999);
    expect(engine.getSnapshot().feedback.kind).toBe('correct');
    engine.pause();
    engine.advance(30000);
    expect(engine.getSnapshot().feedback.kind).toBe('correct');
    engine.resume();
    engine.advance(1);
    expect(engine.getSnapshot().feedback.kind).toBe('correct');
    engine.cancelSelection();
    expect(engine.getSnapshot().feedback.kind).toBe('idle');
  });

  test('accepts a valid click while the front center is still below L', () => {
    const engine = running(pairedRandom(), 313);
    engine.advance(normalTime(engine.getSnapshot(), 313, 313) - 0.1);
    expect(engine.getSnapshot().status).toBe('running');
    popPair(engine);
    expect(engine.getSnapshot()).toMatchObject({ status: 'running', clearedBalls: 2 });
  });

  test('at L it freezes before any later input and never moves, spawns or clears progress again', () => {
    const engine = running(pairedRandom(), 313);
    // The paired fixture contains three legal initial pairs before the terminal-time advance.
    const pair = validPairIds(engine.getSnapshot().balls)!;
    engine.advance(normalTime(engine.getSnapshot(), 313, 313));
    expect(engine.getSnapshot().status).toBe('gameOver');
    const ended = JSON.stringify(engine.getSnapshot());
    engine.select(pair[0]);
    engine.select(pair[1]);
    engine.advance(30000);
    engine.resume();
    expect(JSON.stringify(engine.getSnapshot())).toBe(ended);
  });

  test('restart returns ready with reset state and fresh monotonically increasing IDs', () => {
    const engine = running(pairedRandom());
    const oldIds = engine.getSnapshot().balls.map(({ id }) => id);
    popPair(engine);
    engine.restart();
    const state = engine.getSnapshot();
    expect(state).toMatchObject({
      status: 'ready',
      clearedBalls: 0,
      target: 10,
      selectedId: null,
      simulationMs: 0,
      inputLocked: false,
    });
    expect(state.balls).toHaveLength(0);
    expect(state.remainingToSpawn).toBe(50);
    engine.start();
    expect(engine.getSnapshot().balls).toHaveLength(6);
    expect(engine.getSnapshot().balls.every(({ id }) => id > Math.max(...oldIds))).toBe(true);
    finishEntry(engine);
    // oldIds was captured from the six-ball running round before restart; its first ID remains available as stale input data.
    engine.select(oldIds[0]!);
    expect(engine.getSnapshot()).toMatchObject({ selectedId: null, clearedBalls: 0 });
  });

  test('target stays 10 after five successful pairs and movement depends on head position rather than cleared progress', () => {
    const engine = running(pairedRandom());
    for (let round = 0; round < 5; round += 1) {
      if (engine.getSnapshot().balls.length < 2) {
        engine.advance(12000);
      }
      popPair(engine);
      if (Reflect.get(engine.getSnapshot(), 'entryOffset') !== null) {
        finishEntry(engine);
      } else {
        engine.advance(300);
      }
      expect(engine.getSnapshot()).toMatchObject({ target: 10, clearedBalls: (round + 1) * 2 });
    }
    if (!engine.getSnapshot().balls.length) {
      engine.advance(6000);
    }
    const before = engine.getSnapshot().balls.map((ball) => ({ ...ball }));
    engine.advance(100);
    for (const ball of before) {
      // This deterministic long-route scenario has a nonempty remainder; the next 100 ms advances transport without selecting or removing any saved ID.
      expect(engine.getSnapshot().balls.find(({ id }) => id === ball.id)!.s).toBeCloseTo(
        ball.s +
          segmentAfter(before.at(-1)!.s, 100, { count: before.length, length: 10000 }).transport,
        7,
      );
    }
  });
});
