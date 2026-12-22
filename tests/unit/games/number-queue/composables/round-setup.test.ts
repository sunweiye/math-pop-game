import { installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import { DEFAULT_DIFFICULTY } from '@/games/number-queue/model/config';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import {
  DEFAULT_RULE,
  LENGTH,
  generationDraws,
  validPairIds,
  type RoundRule,
  type RoundSnapshot,
} from '../../../../fixtures/games/number-queue/round-setup-model';

let now: number, serial: number, visibility: DocumentVisibilityState;
let svg: ReturnType<typeof installSvgHost>;
let frames: Map<number, FrameRequestCallback>, wrapper: VueWrapper | undefined;
let game: ReturnType<typeof useGame>, random: MockInstance<() => number>;
// Every state() read follows awaited mounted(), which publishes the snapshot before reads.
function state(): RoundSnapshot {
  return game.snapshot.value!;
}
function start(rule?: unknown) {
  return Reflect.apply(game.start, game, rule === undefined ? [] : [rule]);
}
async function settled() {
  await nextTick();
  await nextTick();
}
beforeEach(() => {
  svg = installSvgHost();
  now = 0;
  serial = 0;
  visibility = 'visible';
  frames = new Map();
  random = vi.spyOn(Math, 'random').mockReturnValue(0);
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
  svg.restore();
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
async function tick(delta: number) {
  now += delta;
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) {
    callback(now);
  }
  await settled();
}
// awaited mounted() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
async function mounted(length = LENGTH, duringSetup?: () => void) {
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(DEFAULT_DIFFICULTY);
        duringSetup?.();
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
  await settled();
}

test('the clock consumes no random draws or animation frames before confirmation', async () => {
  let beforeMount: unknown;
  await mounted(LENGTH, () => {
    beforeMount = start(DEFAULT_RULE);
  });
  expect(beforeMount).toBe(false);
  expect(state()).toMatchObject({
    status: 'ready',
    target: 10,
    operation: 'add',
    balls: [],
    remainingToSpawn: 50,
    simulationMs: 0,
  });
  expect(random).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});

test('hook invalid ready confirmation does not publish, move wall baseline, draw or schedule', async () => {
  await mounted();
  const before = game.snapshot.value;
  now = 25_000;
  const rejected = start({ target: 0, operation: 'add' });
  expect(game.snapshot.value).toBe(before);
  expect(rejected).toBe(false);
  expect(frames.size).toBe(0);
  expect(random).not.toHaveBeenCalled();
  expect(start({ target: 1, operation: 'add' })).toBe(true);
  expect(random).toHaveBeenCalledTimes(generationDraws({ target: 1, operation: 'add' }, 10));
  expect(frames.size).toBe(1);
  await tick(200);
  expect(state().simulationMs).toBeCloseTo(200, 7);
});

test('hook accepted rule starts one clock, duplicate/entry input do not replace it, pause resumes remaining entry only', async () => {
  const rule: RoundRule = { target: 1, operation: 'subtract' };
  await mounted();
  expect(start(rule)).toBe(true);
  const id = [...frames.keys()][0];
  expect(start(DEFAULT_RULE)).toBe(false);
  expect([...frames.keys()]).toEqual([id]);
  expect(random).toHaveBeenCalledTimes(63);
  await tick(200);
  const entry = state();
  // Accepted start creates the six-ball entry used in this test before its first ball is inspected; no selection/removal occurs before that read.
  game.select(entry.balls[0]!.id);
  game.cancelSelection();
  expect(state()).toEqual(entry);
  game.pause();
  const paused = state();
  await tick(30_000);
  expect(state()).toEqual(paused);
  expect(frames.size).toBe(0);
  game.resume();
  await tick(200);
  await tick(200);
  expect(state()).toMatchObject({
    status: 'running',
    target: 1,
    operation: 'subtract',
    simulationMs: 600,
    entryOffset: null,
    inputLocked: false,
  });
  expect(state().balls.map((b) => b.s)).toEqual([32, 88, 144, 200, 256, 312]);
  expect(frames.size).toBe(1);
  expect(random).toHaveBeenCalledTimes(63);
});

test.each(['visibilitychange', 'pagehide'])(
  'configured hook freezes on real %s event and visible/pageshow never confirms or auto-resumes',
  async (event) => {
    await mounted();
    start({ target: 3, operation: 'subtract' });
    await tick(200);
    if (event === 'visibilitychange') {
      visibility = 'hidden';
      document.dispatchEvent(new Event(event));
    } else {
      window.dispatchEvent(new Event(event));
    }
    const paused = state();
    expect(paused).toMatchObject({
      status: 'paused',
      target: 3,
      operation: 'subtract',
      pauseReason: 'hidden',
    });
    await tick(30_000);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pageshow'));
    expect(state()).toEqual(paused);
    expect(frames.size).toBe(0);
    game.resume();
    await tick(100);
    expect(state().simulationMs).toBeCloseTo(300, 7);
    expect(frames.size).toBe(1);
  },
);

test('hidden ready confirmation is false/no RNG and later visibility needs a fresh explicit confirmation', async () => {
  await mounted();
  visibility = 'hidden';
  const before = state();
  expect(start({ target: 1, operation: 'add' })).toBe(false);
  expect(state()).toEqual(before);
  expect(random).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  await settled();
  expect(state()).toEqual(before);
  expect(frames.size).toBe(0);
  expect(start({ target: 1, operation: 'add' })).toBe(true);
  expect(random).toHaveBeenCalledTimes(generationDraws({ target: 1, operation: 'add' }, 10));
});

test('a configured round caps frames above 250 ms before manual pause and resume', async () => {
  await mounted();
  start(DEFAULT_RULE);
  await tick(250);
  expect(state()).toMatchObject({ status: 'running', simulationMs: 250 });
  await tick(250.001);
  expect(state()).toMatchObject({
    status: 'running',
    simulationMs: 500,
    pauseReason: null,
    target: 10,
    operation: 'add',
  });
  expect(frames.size).toBe(1);
  game.pause('manual');
  const paused = state();
  expect(paused).toMatchObject({ status: 'paused', pauseReason: 'manual' });
  await tick(30_000);
  expect(state()).toEqual(paused);
  game.resume();
  await tick(100);
  expect(state().simulationMs).toBeCloseTo(600, 7);
  expect(frames.size).toBe(1);
});

test('restart lazy IDs are checked after actual next acceptance, and stale RAF cannot publish/schedule across generations', async () => {
  const rule: RoundRule = { target: 2, operation: 'add' };
  await mounted();
  start(rule);
  await tick(200);
  await tick(200);
  await tick(200);
  // start() has queued the entry RAF before the callback is copied; restart invalidates that saved callback afterward.
  const ids = state().balls.map((b) => b.id),
    stale = [...frames.values()][0]!;
  expect(ids).toHaveLength(2);
  expect(stale).toBeDefined();
  game.pause();
  const count = random.mock.calls.length;
  game.restart();
  const ready = state();
  expect(ready).toMatchObject({
    status: 'ready',
    target: 2,
    operation: 'add',
    balls: [],
    remainingToSpawn: 10,
    simulationMs: 0,
    entryOffset: null,
    selectedId: null,
    clearedBalls: 0,
  });
  expect(random).toHaveBeenCalledTimes(count);
  now += 9000;
  stale(now);
  expect(state()).toEqual(ready);
  expect(frames.size).toBe(0);
  expect(start()).toBe(true);
  const fresh = [...frames.values()][0]!;
  const nextIds = state().balls.map((b) => b.id);
  expect(nextIds).toHaveLength(2);
  expect(nextIds.every((id) => id > Math.max(...ids))).toBe(true);
  now += 10;
  stale(now);
  expect(frames.size).toBe(1);
  expect(state().simulationMs).toBe(0);
  frames.clear();
  fresh(now);
  await settled();
  expect(state().simulationMs).toBeCloseTo(10, 7);
  expect(frames.size).toBe(1);
  expect(random).toHaveBeenCalledTimes(2 * generationDraws(rule, 10));
});

test('configured sub-step input synchronizes and terminal still precedes the second committed click', async () => {
  const rule: RoundRule = DEFAULT_RULE;
  await mounted(339);
  start(rule);
  await tick(200);
  await tick(200);
  await tick(200);
  const pair = validPairIds(state().balls, rule);
  expect(pair).not.toBeNull();
  const terminal = 600 + 1000 / (28 / 3);
  now = terminal - 0.1;
  // The legal pair is explicitly checked with not.toBeNull() before either tuple element is selected.
  game.select(pair![0]);
  expect(state().selectedId).toBe(pair![0]);
  now = terminal;
  game.select(pair![1]);
  expect(state()).toMatchObject({
    status: 'gameOver',
    clearedBalls: 0,
    target: 10,
    operation: 'add',
  });
  expect(state().simulationMs).toBeCloseTo(terminal, 7);
  expect(frames.size).toBe(0);
});

test('disposed hook refuses confirmation and stale callbacks/events cannot recreate its round', async () => {
  await mounted();
  start({ target: 1, operation: 'add' });
  // The accepted start queues the callback before it is saved; after unmount the test invokes the saved reference and inspects the retained final snapshot, not a mounted instance.
  const stale = [...frames.values()][0]!;
  wrapper!.unmount();
  wrapper = undefined;
  const disposed = state(),
    count = random.mock.calls.length;
  expect(start(DEFAULT_RULE)).toBe(false);
  now = 30_000;
  stale(now);
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  expect(state()).toEqual(disposed);
  expect(frames.size).toBe(0);
  expect(random).toHaveBeenCalledTimes(count);
});
