import { DEFAULT_DIFFICULTY } from '@/games/number-queue/model/config';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { roundInput } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  LENGTH,
  segmentTime,
  type EntrySnapshot,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

let now: number, serial: number, visibility: DocumentVisibilityState;
let frames: Map<number, FrameRequestCallback>;
let wrapper: VueWrapper | undefined;
let game: ReturnType<typeof useGame>;
beforeEach(() => {
  now = 0;
  serial = 0;
  visibility = 'visible';
  frames = new Map();
  vi.spyOn(Math, 'random').mockImplementation(roundInput([1, 9, 2, 8, 3, 7]));
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      frames.set(++serial, callback);
      return serial;
    }),
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => frames.delete(id)),
  );
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
// awaited mountHook() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
// awaited mountHook() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
async function mountHook(length = LENGTH) {
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(DEFAULT_DIFFICULTY);
        return () =>
          h('svg', [
            h('path', {
              ref: (node: unknown) => {
                // This ref callback belongs to the literal h("path") SVG node and receives its SVGPathElement or null; the truthy branch installs the controlled native sampling methods.
                const path = node as SVGPathElement | null;
                if (path) {
                  Object.defineProperty(path, 'getTotalLength', {
                    configurable: true,
                    value: () => length,
                  });
                  Object.defineProperty(path, 'getPointAtLength', {
                    configurable: true,
                    value: (s: number) => ({ x: s, y: 0 }),
                  });
                }
                game.pathRef.value = path;
              },
            }),
          ]);
      },
    }),
    { attachTo: document.body },
  );
  await nextTick();
  await nextTick();
}
function state() {
  expect(game.snapshot.value).toHaveProperty('entryOffset');
  // The helper first checks the real snapshot for the entryOffset property; mountHook() has mounted the native path and published the initial record.
  return game.snapshot.value as EntrySnapshot;
}
async function frame(ms: number) {
  now += ms;
  expect(frames.size).toBeLessThanOrEqual(1);
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(now));
  await nextTick();
}

test('actual hook starts one model-driven entry RAF, and repeated start does not create another batch or clock', async () => {
  await mountHook();
  // mountHook() has initialized the real snapshot, and this test explicitly checks entryOffset and the six-ball entry before inspecting it as EntrySnapshot.
  const ready = game.snapshot.value as EntrySnapshot;
  expect(ready.balls).toHaveLength(0);
  game.start();
  expect(game.snapshot.value!.balls.map(({ s }) => s)).toEqual([-312, -256, -200, -144, -88, -32]);
  expect(ready.entryOffset).toBeNull();
  const first = state();
  expect(first).toMatchObject({
    status: 'running',
    entryOffset: 344,
    inputLocked: true,
    simulationMs: 0,
  });
  game.start();
  game.start();
  expect(state()).toEqual(first);
  expect(frames.size).toBe(1);
  await frame(200);
  expect(state().entryOffset).toBeCloseTo((344 * 2) / 3, 9);
  expect(state().balls.map(({ id, value }) => ({ id, value }))).toEqual(
    first.balls.map(({ id, value }) => ({ id, value })),
  );
  expect(state().simulationMs).toBe(200);
  expect(frames.size).toBe(1);
});

test('entry accepts 250 ms, caps the next frame and preserves 100 ms for manual resume', async () => {
  await mountHook();
  game.start();
  await frame(250);
  const before = state();
  await frame(250.001);
  expect(state()).toMatchObject({
    status: 'running',
    pauseReason: null,
    simulationMs: 500,
    inputLocked: true,
  });
  expect(state().entryOffset).toBeCloseTo(344 / 6, 9);
  expect(state().balls.map(({ id, value }) => ({ id, value }))).toEqual(
    before.balls.map(({ id, value }) => ({ id, value })),
  );
  expect(frames.size).toBe(1);
  game.pause('manual');
  const paused = state();
  expect(paused).toMatchObject({ status: 'paused', pauseReason: 'manual', simulationMs: 500 });
  expect(frames.size).toBe(0);
  await frame(30_000);
  expect(state()).toEqual(paused);
  game.resume();
  await frame(100);
  expect(state()).toMatchObject({
    status: 'running',
    simulationMs: 600,
    entryOffset: null,
    inputLocked: false,
  });
  expect(state().balls.map(({ s }) => s)).toEqual([32, 88, 144, 200, 256, 312]);
  expect(frames.size).toBe(1);
});

test.each(['manual', 'hidden', 'pagehide'])(
  'entry %s pause freezes real scalar/positions; visible pageshow never auto-resumes',
  async (cause) => {
    await mountHook();
    game.start();
    await frame(200);
    if (cause === 'manual') {
      game.pause('manual');
    } else if (cause === 'hidden') {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    } else {
      window.dispatchEvent(new Event('pagehide'));
    }
    const paused = state();
    expect(paused.status).toBe('paused');
    expect(frames.size).toBe(0);
    await frame(30_000);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    expect(state()).toEqual(paused);
    game.resume();
    await frame(200);
    await frame(200);
    expect(state()).toMatchObject({ status: 'running', simulationMs: 600, entryOffset: null });
  },
);

test('input cannot queue during entry but is accepted on the exact completion frame in the same clock', async () => {
  await mountHook();
  game.start();
  await frame(200);
  const before = state();
  game.select(0);
  game.select(1);
  game.cancelSelection();
  expect(state()).toEqual(before);
  await frame(200);
  await frame(200);
  expect(state()).toMatchObject({ selectedId: null, clearedBalls: 0, entryOffset: null });
  game.select(0);
  game.select(1);
  expect(state()).toMatchObject({ clearedBalls: 2, simulationMs: 600, inputLocked: true });
});

test('restart/unmount inside entry invalidate old dequeued RAF and retain only the new ready round', async () => {
  await mountHook();
  game.start();
  await frame(100);
  const oldIds = state().balls.map(({ id }) => id);
  // The callback is saved while the accepted entry has one queued RAF; ready is checked against the restarted ready record before its balls are read. The saved callback is invoked deliberately after invalidation, not looked up in an empty queue.
  const stale = [...frames.values()][0]!;
  game.restart();
  const ready = state();
  expect(ready).toMatchObject({
    status: 'ready',
    entryOffset: null,
    simulationMs: 0,
    clearedBalls: 0,
    remainingToSpawn: 50,
  });
  expect(ready!.balls).toHaveLength(0);
  now += 30_000;
  stale(now);
  expect(state()).toEqual(ready);
  expect(frames.size).toBe(0);
  game.start();
  expect(game.snapshot.value!.balls).toHaveLength(6);
  expect(game.snapshot.value!.balls.every(({ id }) => id > Math.max(...oldIds))).toBe(true);
  const entry = state(),
    queued = [...frames.values()][0]!;
  wrapper!.unmount();
  wrapper = undefined;
  queued(now + 200);
  visibility = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  expect(state()).toEqual(entry);
  expect(frames.size).toBe(0);
});

test.each([false, true])(
  'real synchronized input at the 313 rim of a 339-unit path preserves sub-ms terminal priority, before-terminal pair=%s',
  async (shouldPairBefore) => {
    await mountHook(339);
    game.start();
    await frame(200);
    await frame(200);
    await frame(200);
    const terminalTime = 600 + segmentTime(312, 313, { count: 6, length: 339 });
    now = terminalTime - 0.1;
    game.select(0);
    expect(state().selectedId).toBe(0);
    expect(state().simulationMs).toBeCloseTo(terminalTime - 0.1, 7);
    if (!shouldPairBefore) {
      now = terminalTime;
    }
    game.select(1);
    expect(state()).toMatchObject(
      shouldPairBefore
        ? { status: 'running', clearedBalls: 2, inputLocked: true }
        : { status: 'gameOver', clearedBalls: 0, entryOffset: null },
    );
  },
);
