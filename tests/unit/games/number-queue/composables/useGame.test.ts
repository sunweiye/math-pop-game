import { DEFAULT_DIFFICULTY } from '@/games/number-queue/model/config';
import * as engineModule from '@/games/number-queue/model/engine';
import {
  segmentAfter,
  segmentTime,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { validPairIds } from '../../../../fixtures/games/number-queue/model';
import { pairedRandom } from '../../../../fixtures/games/number-queue/round-setup-model';

let now: number;
let nextFrameId: number;
let visibility: DocumentVisibilityState;
let frames: Map<number, FrameRequestCallback>;
let wrapper: VueWrapper | undefined;

beforeEach(() => {
  now = 0;
  nextFrameId = 0;
  visibility = 'visible';
  frames = new Map();
  vi.spyOn(Math, 'random').mockImplementation(pairedRandom());
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      nextFrameId += 1;
      frames.set(nextFrameId, callback);
      return nextFrameId;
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
});

async function frame(deltaMs: number) {
  now += deltaMs;
  const pending = [...frames.values()];
  frames.clear();
  for (const callback of pending) {
    callback(now);
  }
  await nextTick();
}

// awaited mountGame() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
// awaited mountGame() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
async function mountGame(length = 1000) {
  let game!: ReturnType<typeof useGame>;
  const measureLength = vi.fn(() => length);
  const measurePoint = vi.fn((s: number) => ({ x: s, y: 0 }));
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
                    value: measureLength,
                    configurable: true,
                  });
                  Object.defineProperty(path, 'getPointAtLength', {
                    value: measurePoint,
                    configurable: true,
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
  expect(game.snapshot.value, 'a real mounted path must initialize the model').not.toBeNull();
  expect(game.track.value?.length).toBe(length);
  expect(game.snapshot.value?.status).toBe('ready');
  return { game, measureLength };
}

describe('one browser clock and lifecycle', () => {
  test('each running frame publishes exactly one real engine snapshot', async () => {
    const create = engineModule.createEngine;
    const reads = vi.fn();
    vi.spyOn(engineModule, 'createEngine').mockImplementation((options) => {
      const engine = create(options);
      const snapshot = engine.getSnapshot;
      vi.spyOn(engine, 'getSnapshot').mockImplementation(() => {
        reads();
        return snapshot();
      });
      return engine;
    });
    const { game } = await mountGame();
    game.start();
    await frame(200);
    await frame(200);
    expect(reads).toHaveBeenCalled();
    reads.mockClear();
    // Run each queued callback against the previous frame's actual engine state.
    for (let i = 1; i <= 60; i += 1) {
      await frame(16);
      expect(game.snapshot.value?.simulationMs).toBeCloseTo(400 + i * 16);
    }
    expect(reads).toHaveBeenCalledTimes(60);
  });
  test('initial null refs do not prevent path mounting and one-time track initialization', async () => {
    const { game, measureLength } = await mountGame();
    expect(wrapper!.find('path').exists()).toBe(true);
    expect(game.pathRef.value).not.toBeNull();
    expect(game.snapshot.value!.balls).toHaveLength(0);
    expect(measureLength).toHaveBeenCalledTimes(1);
  });

  test('repeated start does not create a second RAF loop', async () => {
    const { game } = await mountGame();
    game.start();
    game.start();
    game.start();
    await frame(0);
    expect(game.snapshot.value!.status).toBe('running');
    expect(frames.size).toBe(1);
    await frame(100);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(100, 6);
    expect(frames.size).toBe(1);
  });

  test('manual pause freezes, and resume rebases rather than catching up 30 seconds', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(0);
    await frame(100);
    game.pause('manual');
    const paused = JSON.stringify(game.snapshot.value);
    await frame(30000);
    expect(JSON.stringify(game.snapshot.value)).toBe(paused);
    game.resume();
    await frame(100);
    expect(game.snapshot.value!.status).toBe('running');
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(200, 6);
    expect(frames.size).toBe(1);
  });

  test('hidden freezes the model and becoming visible still requires explicit resume', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(0);
    await frame(100);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(game.snapshot.value).toMatchObject({ status: 'paused', pauseReason: 'hidden' });
    const paused = JSON.stringify(game.snapshot.value);
    await frame(30000);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(JSON.stringify(game.snapshot.value)).toBe(paused);
    game.resume();
    await frame(100);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(200, 6);
  });

  test('pagehide pauses without resuming on a later pageshow', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(game.snapshot.value!.status).toBe('paused');
    window.dispatchEvent(new Event('pageshow'));
    expect(game.snapshot.value!.status).toBe('paused');
  });

  test('a 250ms frame advances and a longer frame is capped without pausing or catch-up', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(0);
    await frame(250);
    expect(game.snapshot.value).toMatchObject({ status: 'running' });
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(250, 6);
    await frame(251);
    expect(game.snapshot.value).toMatchObject({ status: 'running', pauseReason: null });
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(500, 6);
    expect(frames.size).toBe(1);
    await frame(16);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(516, 6);
    const afterShort = game.snapshot.value;
    await frame(0);
    expect(game.snapshot.value).toEqual(afterShort);
    expect(frames.size).toBe(1);
  });

  test('input consumes a sub-step remainder and reaching the rim precedes the second click', async () => {
    const { game } = await mountGame(339);
    game.start();
    expect(game.snapshot.value!.balls).toHaveLength(6);
    const pair = validPairIds(game.snapshot.value!.balls);
    expect(pair).not.toBeNull();
    await frame(0);
    await frame(200);
    await frame(200);
    await frame(200);
    const terminalAt = 600 + segmentTime(312, 313, { count: 6, length: 339 });
    now = terminalAt - 0.1;
    // The started batch is asserted to contain six balls and validPairIds is checked with not.toBeNull() before either pair id is used.
    game.select(pair![0]);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(terminalAt - 0.1, 7);
    expect(game.snapshot.value!.selectedId).toBe(pair![0]);
    now = terminalAt;
    game.select(pair![1]);
    expect(game.snapshot.value).toMatchObject({
      status: 'gameOver',
      clearedBalls: 0,
      dangerIntensity: 1,
    });
    expect(game.snapshot.value?.balls.at(-1)?.s).toBeCloseTo(339 - 52 / 2, 7);
  });

  test('a pair clicked before the rim resolves immediately in the same clock', async () => {
    const { game } = await mountGame(339);
    game.start();
    expect(game.snapshot.value!.balls).toHaveLength(6);
    const pair = validPairIds(game.snapshot.value!.balls);
    expect(pair).not.toBeNull();
    await frame(0);
    await frame(200);
    await frame(200);
    await frame(200);
    const terminalAt = 600 + segmentTime(312, 313, { count: 6, length: 339 });
    now = terminalAt - 0.1;
    // validPairIds is checked for null after the six-ball start assertion and before selecting its two tuple entries.
    game.select(pair![0]);
    game.select(pair![1]);
    expect(game.snapshot.value).toMatchObject({
      status: 'running',
      clearedBalls: 2,
      inputLocked: true,
    });
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(terminalAt - 0.1, 7);
  });

  test('resize and scrolling do not reinitialize the model or remeasure the logical path', async () => {
    const { game, measureLength } = await mountGame();
    game.start();
    await frame(0);
    await frame(100);
    const before = JSON.stringify(game.snapshot.value);
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('scroll'));
    await nextTick();
    expect(JSON.stringify(game.snapshot.value)).toBe(before);
    expect(measureLength).toHaveBeenCalledTimes(1);
  });

  test('restart rebases time and never leaves duplicate RAF or old listeners', async () => {
    const { game } = await mountGame();
    // Each iteration starts, advances, pauses and restarts the same hook; do not overlap its frame queue or generation reset with the next cycle.
    for (let i = 0; i < 20; i += 1) {
      game.start();
      await frame(0);
      await frame(100);
      game.pause();
      now += 30000;
      game.restart();
      expect(game.snapshot.value).toMatchObject({
        status: 'ready',
        simulationMs: 0,
        clearedBalls: 0,
      });
      expect(frames.size).toBeLessThanOrEqual(1);
    }
    game.start();
    await frame(0);
    await frame(100);
    expect(game.snapshot.value).toMatchObject({ status: 'running' });
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(100, 6);
    expect(frames.size).toBe(1);
    wrapper!.unmount();
    wrapper = undefined;
    expect(frames.size).toBe(0);
    const unmounted = JSON.stringify(game.snapshot.value);
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    expect(JSON.stringify(game.snapshot.value)).toBe(unmounted);
  });

  // Every case awaits mountGame(), which publishes a real snapshot before these reads.
  test.each([
    { gap: 0, simulated: 0 },
    { gap: 249.999, simulated: 249.999 },
    { gap: 250, simulated: 250 },
    { gap: 250.001, simulated: 250 },
    { gap: 1000, simulated: 250 },
  ])(
    'entry gap $gap advances exactly $simulated without pause or debt',
    async ({ gap, simulated }) => {
      const { game } = await mountGame();
      game.start();
      const identity = game.snapshot.value!.balls.map(({ id, value }) => ({ id, value }));
      expect(identity).toHaveLength(6);
      await frame(gap);
      expect(game.snapshot.value).toMatchObject({
        status: 'running',
        pauseReason: null,
        inputLocked: true,
      });
      expect(game.snapshot.value!.simulationMs).toBeCloseTo(simulated, 7);
      expect(game.snapshot.value!.balls.map(({ id, value }) => ({ id, value }))).toEqual(identity);
      expect(frames.size).toBe(1);
      await frame(16);
      expect(game.snapshot.value!.simulationMs).toBeCloseTo(simulated + 16, 7);
      const sameTime = game.snapshot.value;
      await frame(0);
      expect(game.snapshot.value).toEqual(sameTime);
      expect(frames.size).toBe(1);
    },
  );

  test('each long frame consumes 250 ms and the next 16 ms frame consumes exactly 16 ms', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(200);
    await frame(200);
    await frame(200);
    const identities = game.snapshot.value!.balls.map(({ id, value }) => ({ id, value }));
    expect(identities).toHaveLength(6);
    let simulated = 600;
    // Each RAF must publish before the next deliberately long wall interval is supplied.
    for (const gap of [1000, 250.001, 1000]) {
      await frame(gap);
      simulated += 250;
      expect(game.snapshot.value).toMatchObject({ status: 'running', pauseReason: null });
      expect(game.snapshot.value!.simulationMs).toBeCloseTo(simulated, 7);
      expect(game.snapshot.value!.balls.map(({ id, value }) => ({ id, value }))).toEqual(
        identities,
      );
      // The six accepted entry balls remain present: less than one normal birth spacing has elapsed.
      expect(
        Math.abs(
          game.snapshot.value!.balls.at(-1)!.s -
            segmentAfter(312, simulated - 600, { count: 6, length: 1000 }).head,
        ),
      ).toBeLessThanOrEqual(1e-6);
      expect(frames.size).toBe(1);
    }
    await frame(16);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(1366, 7);
    expect(frames.size).toBe(1);
  });

  test('an earlier sampled clock cannot retreat the baseline or recount covered time', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(200);
    const before = game.snapshot.value;
    await frame(-50);
    expect(game.snapshot.value).toEqual(before);
    expect(frames.size).toBe(1);
    await frame(66);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(216, 7);
    expect(game.snapshot.value).toMatchObject({ status: 'running', pauseReason: null });
    expect(frames.size).toBe(1);
  });

  test('a public input followed by the same-time RAF cannot spend the discarded gap twice', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(200);
    await frame(200);
    await frame(200);
    now += 1000;
    game.select(-1);
    expect(game.snapshot.value).toMatchObject({
      status: 'running',
      pauseReason: null,
      simulationMs: 850,
      selectedId: null,
      clearedBalls: 0,
    });
    const afterInput = game.snapshot.value;
    expect(frames.size).toBe(1);
    await frame(0);
    expect(game.snapshot.value).toEqual(afterInput);
    expect(frames.size).toBe(1);
    await frame(16);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(866, 7);
  });

  test.each(['manual', 'pwa'] as const)(
    'real %s pause synchronizes a gap once then freezes and rebases resume',
    async (reason) => {
      const { game } = await mountGame();
      game.start();
      now += 1000;
      game.pause(reason);
      expect(game.snapshot.value).toMatchObject({
        status: 'paused',
        pauseReason: reason,
        simulationMs: 250,
      });
      const paused = game.snapshot.value;
      expect(frames.size).toBe(0);
      await frame(30000);
      expect(game.snapshot.value).toEqual(paused);
      game.resume();
      await frame(16);
      expect(game.snapshot.value).toMatchObject({ status: 'running', pauseReason: null });
      expect(game.snapshot.value!.simulationMs).toBeCloseTo(266, 7);
      expect(frames.size).toBe(1);
    },
  );

  test('hidden event after an unsynchronized gap freezes without adding a capped advance', async () => {
    const { game } = await mountGame();
    game.start();
    await frame(100);
    now += 1000;
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(game.snapshot.value).toMatchObject({
      status: 'paused',
      pauseReason: 'hidden',
      simulationMs: 100,
    });
    const paused = game.snapshot.value;
    await frame(30000);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(game.snapshot.value).toEqual(paused);
    expect(frames.size).toBe(0);
    game.resume();
    await frame(16);
    expect(game.snapshot.value!.simulationMs).toBeCloseTo(116, 7);
    expect(frames.size).toBe(1);
  });

  test('a capped frame still publishes a natural terminal and stops the only RAF', async () => {
    const { game } = await mountGame(339);
    game.start();
    await frame(200);
    await frame(200);
    await frame(200);
    await frame(1000);
    expect(game.snapshot.value).toMatchObject({
      status: 'gameOver',
      pauseReason: null,
      clearedBalls: 0,
    });
    expect(game.snapshot.value!.simulationMs).toBeGreaterThan(600);
    expect(game.snapshot.value!.simulationMs).toBeLessThanOrEqual(850);
    expect(frames.size).toBe(0);
  });
});
