import { unref } from 'vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { DifficultyProfile } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { FLOW_BASE, FLOW_LENGTH } from '../../../../fixtures/games/number-queue/round-flow-model';
import { ROUTES } from '../../../../fixtures/games/number-queue/rule-track-model';
import { segmentAfter } from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

let now = 0,
  serial = 0;
let frames: Map<number, FrameRequestCallback>;
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  now = 0;
  serial = 0;
  frames = new Map();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(Math, 'random').mockReturnValue(0.9999999999999999);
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

function frame(ms: number) {
  now += ms;
  expect(frames.size).toBeLessThanOrEqual(1);
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach((callback) => callback(now));
}

test.each([{ baseSpeed: FLOW_BASE }, { baseSpeed: 12 }])(
  'the clock uses $baseSpeed with measured geometry and resets safely on restart',
  async (difficulty: DifficultyProfile) => {
    let game!: ReturnType<typeof useGame>;
    // Only the native sampling APIs are controlled; engine/useGame/track remain real.
    const measured = FLOW_LENGTH + 0.067,
      measure = vi.fn(() => measured);
    // the local SVG-path mount and awaited nextTick() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
    wrapper = mount(
      defineComponent({
        setup() {
          // Pass the speed profile through the same hook as the game.
          // Reflect.apply invokes the imported real useGame during setup with this case’s documented difficulty argument; the result is that hook’s actual public return value.
          game = Reflect.apply(useGame, undefined, [difficulty]) as ReturnType<typeof useGame>;
          return () =>
            h('svg', [
              h('path', {
                d: unref(game.geometry).path,
                ref: (node: unknown) => {
                  // This ref callback belongs to the literal h("path") SVG node and receives its SVGPathElement or null; the truthy branch installs the controlled native sampling methods.
                  const path = node as SVGPathElement | null;
                  if (path) {
                    Object.defineProperty(path, 'getTotalLength', {
                      configurable: true,
                      value: measure,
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
    expect(game.snapshot.value).toMatchObject({
      status: 'ready',
      totalBalls: 50,
      remainingToSpawn: 50,
      clearedBalls: 0,
    });
    expect(unref(game.geometry).path).toBe(ROUTES[3].path);
    expect(game.snapshot.value!.balls).toHaveLength(0);
    game.start();
    const geometry = unref(game.geometry);
    const oldIds = game.snapshot.value!.balls.map(({ id }) => id);
    expect(oldIds).toHaveLength(6);
    // Initial six-ball entry/ready shape is checked before tail and ready reads. Saved callbacks are captured after active start scheduling and before the invalidation they are meant to test.
    const stale = [...frames.values()][0]!;
    for (let i = 0; i < 4; i += 1) {
      frame(250);
    }
    expect(
      Math.abs(
        game.snapshot.value!.balls.at(-1)!.s -
          segmentAfter(312, 400, { count: 6, length: measured, base: difficulty.baseSpeed }).head,
      ),
    ).toBeLessThanOrEqual(1e-6);
    expect(measure).toHaveBeenCalledTimes(1);
    frame(250.001);
    expect(game.snapshot.value).toMatchObject({
      status: 'running',
      pauseReason: null,
      simulationMs: 1250,
    });
    expect(frames.size).toBe(1);
    expect(
      Math.abs(
        game.snapshot.value!.balls.at(-1)!.s -
          segmentAfter(312, 650, { count: 6, length: measured, base: difficulty.baseSpeed }).head,
      ),
    ).toBeLessThanOrEqual(1e-6);
    game.pause('manual');
    const paused = game.snapshot.value;
    expect(paused).toMatchObject({ status: 'paused', pauseReason: 'manual' });
    expect(frames.size).toBe(0);
    now += 30_000;
    expect(game.snapshot.value).toEqual(paused);
    game.resume();
    frame(16);
    expect(game.snapshot.value!.simulationMs).toBe(1266);
    game.restart();
    const ready = game.snapshot.value;
    expect(ready).toMatchObject({
      status: 'ready',
      totalBalls: 50,
      remainingToSpawn: 50,
      clearedBalls: 0,
      simulationMs: 0,
    });
    expect(ready!.balls).toHaveLength(0);
    expect(unref(game.geometry)).toBe(geometry);
    expect(measure).toHaveBeenCalledTimes(1);
    stale(now);
    expect(game.snapshot.value).toEqual(ready);
    expect(frames.size).toBe(0);
    game.start();
    expect(game.snapshot.value!.balls).toHaveLength(6);
    expect(game.snapshot.value!.balls.every(({ id }) => id > Math.max(...oldIds))).toBe(true);
    expect(frames.size).toBe(1);
    const afterStart = game.snapshot.value,
      afterUnmount = [...frames.values()][0]!;
    wrapper.unmount();
    wrapper = undefined;
    afterUnmount(now + 16);
    expect(game.snapshot.value).toEqual(afterStart);
    expect(frames.size).toBe(0);
  },
);
