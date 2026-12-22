import { describe, expect, test, vi } from 'vitest';
import { createEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { GameEngine } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { roundRandom } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  finishEntry,
  nextBirthMs,
  segmentAfter,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

const INITIAL_VALUES: number[] = [1, 9, 2, 8, 3, 7] as const;
const length = 100_000; // Pure-model stress fixture, not a visible profile.
const tolerance = 1e-7;
function running(values = INITIAL_VALUES, later = [4, 6]) {
  const random = vi.fn(roundRandom([...values, ...later]));
  const engine = createEngine({ trackLength: length, random });
  expect(engine.getSnapshot().balls).toHaveLength(0);
  engine.start();
  expect(engine.getSnapshot().balls.map(({ value }) => value)).toEqual(values);
  finishEntry(engine);
  return { engine, random };
}
function selectValues(engine: GameEngine, a: number, b: number) {
  const balls = engine.getSnapshot().balls;
  const first = balls.find(({ value }) => value === a);
  const second = balls.find(({ value, id }) => value === b && id !== first?.id);
  expect(first, `fixture value ${a}`).toBeDefined();
  expect(second, `fixture value ${b}`).toBeDefined();
  // Both fixture-value assertions above establish the two distinct live balls before selection and return.
  engine.select(first!.id);
  engine.select(second!.id);
  return [first!.id, second!.id];
}
function close(actual: number, expected: number) {
  expect(Math.abs(actual - expected), `${actual} versus ${expected}`).toBeLessThanOrEqual(
    tolerance,
  );
}

describe('pre-removal anchor and visible arc-length closure', () => {
  test.each([
    { name: 'front', values: [1, 9, 2, 3, 4, 5] },
    { name: 'middle adjacent', values: [2, 3, 1, 9, 4, 5] },
    { name: 'tail adjacent', values: [2, 3, 4, 5, 1, 9] },
    { name: 'non-adjacent', values: [1, 2, 3, 9, 4, 5] },
    { name: 'across the first curve', values: [2, 1, 3, 4, 5, 9] },
    { name: 'both ends', values: [1, 2, 3, 4, 5, 9] },
  ])('$name: preserves IDs/values/order through four frames and closes every gap', ({ values }) => {
    const { engine, random } = running(values);
    // running checks the six declared values; removing 1 + 9 leaves four nonempty survivors for the saved anchors.
    const before = engine.getSnapshot(),
      anchor = before.balls[0]!.s;
    const removed = selectValues(engine, 1, 9);
    const survivors = before.balls.filter(({ id }) => !removed.includes(id));
    const head = survivors.at(-1)!.s,
      drift = (anchor + (survivors.length - 1) * 56 - head) / 300;
    expect(engine.getSnapshot().balls).toEqual(survivors);
    expect(engine.getSnapshot()).toMatchObject({ clearedBalls: 2, inputLocked: true });
    for (const elapsed of [75, 150, 225, 300]) {
      engine.advance(75);
      const state = engine.getSnapshot(),
        q = segmentAfter(head, elapsed, { count: survivors.length, length, drift }).transport;
      expect(state.balls.map(({ id, value }) => ({ id, value }))).toEqual(
        survivors.map(({ id, value }) => ({ id, value })),
      );
      state.balls.forEach((ball, i) => {
        // The survivor ID/value arrays were asserted equal; the i>0 branch protects the preceding live index.
        const originalOffset = survivors[i]!.s - anchor;
        close(ball.s, anchor + q + (1 - elapsed / 300) * originalOffset + (elapsed / 300) * i * 56);
        if (i > 0) {
          expect(ball.s - state.balls[i - 1]!.s).toBeGreaterThanOrEqual(56 - tolerance);
        }
      });
      expect(state.inputLocked).toBe(elapsed < 300);
      expect(state.clearedBalls).toBe(2);
      expect(random).toHaveBeenCalledTimes(68);
    }
    engine.advance(nextBirthMs(engine.getSnapshot(), length));
    const state = engine.getSnapshot();
    // slice(1) supplies one fewer item, so index i also exists in the original full queue.
    state.balls.slice(1).forEach((ball, i) => close(ball.s - state.balls[i]!.s, 56));
  });

  test.each([false, true])(
    'pending birth keeps original transport phase and age, pause=%s',
    (shouldPause) => {
      const { engine, random } = running();
      engine.advance(nextBirthMs(engine.getSnapshot(), length) - 10);
      // The checked six-ball fixture loses one pair, then its due birth is asserted to give five balls; later transport removes no IDs.
      const before = engine.getSnapshot(),
        head = before.balls.at(-1)!.s,
        q0 = head - 280;
      selectValues(engine, 1, 9);
      engine.advance(10);
      expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 44 });
      expect(random).toHaveBeenCalledTimes(68);
      if (shouldPause) {
        engine.pause('manual');
        const paused = engine.getSnapshot();
        engine.advance(30_000);
        expect(engine.getSnapshot()).toEqual(paused);
        engine.resume();
      }
      engine.advance(289);
      expect(engine.getSnapshot()).toMatchObject({ inputLocked: true, remainingToSpawn: 44 });
      expect(random).toHaveBeenCalledTimes(68);
      engine.advance(1);
      const state = engine.getSnapshot(),
        q = segmentAfter(head, 300, { count: 4, length, drift: -112 / 300 }).transport;
      expect(state).toMatchObject({ inputLocked: false, remainingToSpawn: 43, clearedBalls: 2 });
      close(state.simulationMs, before.simulationMs + 300);
      expect(state.balls).toHaveLength(5);
      expect(state.balls[0]!.value).toBe(4);
      close(state.balls[0]!.s, q0 + q - 56);
      state.balls.slice(1).forEach((ball, i) => {
        // The asserted five-ball state contains one new tail followed by the four original survivors at before indexes i+2.
        close(ball.s, before.balls[0]!.s + q + i * 56);
        expect(ball).toMatchObject({
          id: before.balls[i + 2]!.id,
          value: before.balls[i + 2]!.value,
        });
        close(ball.s - state.balls[i]!.s, 56);
      });
      expect(random).toHaveBeenCalledTimes(69);
      engine.advance(1);
      const later = engine.getSnapshot();
      expect(later).toMatchObject({ remainingToSpawn: 43, clearedBalls: 2 });
      close(later.simulationMs, state.simulationMs + 1);
      expect(later.balls.map(({ id }) => id)).toEqual(state.balls.map(({ id }) => id));
      const nextQ = segmentAfter(state.balls.at(-1)!.s, 1, {
        count: state.balls.length,
        length,
      }).transport;
      // The preceding ID-array equality establishes the same indexed ball in the later and earlier snapshots.
      later.balls.forEach((ball, i) => close(ball.s, state.balls[i]!.s + nextQ));
      expect(random).toHaveBeenCalledTimes(69);
      engine.advance(nextBirthMs(later, length));
      expect(engine.getSnapshot()).toMatchObject({ remainingToSpawn: 42 });
      close(engine.getSnapshot().balls[0]!.s, 0);
    },
  );

  test('an ordinary unblocked birth moves exactly one spacing per transport period', () => {
    const { engine, random } = running();
    const due = nextBirthMs(engine.getSnapshot(), length);
    engine.advance(due - 0.001);
    expect(engine.getSnapshot().balls).toHaveLength(6);
    engine.advance(0.001);
    const state = engine.getSnapshot();
    expect(state.balls).toHaveLength(7);
    // The exact normal-birth assertion establishes seven live balls including the new tail.
    close(state.balls[0]!.s, 0);
    // The slice starts after the tail, so its callback index remains in range in the full state array.
    state.balls.slice(1).forEach((ball, i) => close(ball.s - state.balls[i]!.s, 56));
    expect(random).toHaveBeenCalledTimes(69);
  });

  test('clearing the last pair allocates one locked six-ball entry before the next normal birth', () => {
    const { engine, random } = running();
    for (const pair of [
      [1, 9],
      [2, 8],
    ]) {
      // Each literal removal row has two values; after the full clear and completed entry, the ordinary birth is asserted to produce seven balls.
      selectValues(engine, pair[0]!, pair[1]!);
      engine.advance(300);
    }
    selectValues(engine, 3, 7);
    const batch = engine.getSnapshot();
    expect(batch).toMatchObject({
      status: 'running',
      clearedBalls: 6,
      target: 10,
      simulationMs: 1200,
      inputLocked: true,
      ...{ entryOffset: 344 },
      selectedId: null,
      remainingToSpawn: 38,
    });
    expect(batch.balls).toHaveLength(6);
    expect(batch.balls.map(({ s }) => s)).toEqual([-312, -256, -200, -144, -88, -32]);
    expect(batch.balls.every(({ id }) => id > 5)).toBe(true);
    expect(random).toHaveBeenCalledTimes(68);
    finishEntry(engine);
    expect(engine.getSnapshot().balls.map(({ s }) => s)).toEqual([32, 88, 144, 200, 256, 312]);
    engine.advance(nextBirthMs(engine.getSnapshot(), length) - 0.001);
    expect(engine.getSnapshot().balls).toHaveLength(6);
    engine.advance(0.001);
    const state = engine.getSnapshot();
    expect(state.balls).toHaveLength(7);
    expect(state.balls.slice(1).map(({ id, value }) => ({ id, value }))).toEqual(
      batch.balls.map(({ id, value }) => ({ id, value })),
    );
    close(state.balls[0]!.s, 0);
    expect(state).toMatchObject({
      status: 'running',
      clearedBalls: 6,
      target: 10,
      remainingToSpawn: 37,
    });
    expect(state.feedback).not.toHaveProperty('text');
    expect(random).toHaveBeenCalledTimes(69);
  });

  test('the last survivor closes visibly, freezes paused and keeps ID/value through the next birth', () => {
    const { engine, random } = running(INITIAL_VALUES, [7, 9]);
    engine.advance(nextBirthMs(engine.getSnapshot(), length));
    for (const pair of [
      [1, 9],
      [2, 8],
    ]) {
      // The declared prefix leaves one asserted survivor after the removals; it persists through closure/pause, and the final birth is asserted to give two balls.
      selectValues(engine, pair[0]!, pair[1]!);
      engine.advance(300);
    }
    const before = engine.getSnapshot(),
      anchor = before.balls[0]!.s;
    const removed = selectValues(engine, 3, 7);
    const survivor = before.balls.find(({ id }) => !removed.includes(id))!;
    expect(engine.getSnapshot().balls).toEqual([survivor]);
    const drift = (anchor - survivor.s) / 300;
    engine.advance(150);
    const middle = engine.getSnapshot();
    expect(middle.inputLocked).toBe(true);
    close(
      middle.balls[0]!.s,
      anchor +
        segmentAfter(survivor.s, 150, { count: 1, length, drift }).transport +
        (survivor.s - anchor) / 2,
    );
    expect(middle.balls[0]!.s).toBeLessThan(survivor.s);
    engine.pause('manual');
    const paused = engine.getSnapshot();
    engine.advance(30_000);
    expect(engine.getSnapshot()).toEqual(paused);
    engine.resume();
    engine.advance(150);
    const closed = engine.getSnapshot();
    expect(closed).toMatchObject({ status: 'running', clearedBalls: 6, inputLocked: false });
    close(closed.simulationMs, before.simulationMs + 300);
    close(
      closed.balls[0]!.s,
      anchor + segmentAfter(survivor.s, 300, { count: 1, length, drift }).transport,
    );
    engine.advance(nextBirthMs(closed, length) - 0.001);
    expect(engine.getSnapshot().balls).toHaveLength(1);
    expect(engine.getSnapshot().balls[0]).toMatchObject({ id: survivor.id, value: survivor.value });
    engine.advance(0.001);
    const state = engine.getSnapshot();
    expect(state.balls).toHaveLength(2);
    expect(state.balls.find(({ id }) => id === survivor.id)).toMatchObject({
      value: survivor.value,
    });
    close(state.balls[1]!.s - state.balls[0]!.s, 56);
    expect(state.feedback).not.toHaveProperty('text');
    expect(random).toHaveBeenCalledTimes(70);
  });
});
