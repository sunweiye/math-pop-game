import { unref } from 'vue';
import { DEFAULT_DIFFICULTY } from '@/games/number-queue/model/config';
import { FLOW_LENGTH } from '../../../../fixtures/games/number-queue/round-flow-model';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { frontPair } from '../../../../fixtures/games/number-queue/front-first-model';

let now = 0;
let frameId = 0;
let frames: Map<number, FrameRequestCallback>;
let wrapper: VueWrapper | undefined;

beforeEach(() => {
  now = 0;
  frameId = 0;
  frames = new Map();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(Math, 'random').mockReturnValue(0.9999999999999999);
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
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

function frame(delta: number) {
  now += delta;
  expect(frames.size).toBeLessThanOrEqual(1);
  const current = [...frames.values()];
  frames.clear();
  current.forEach((callback) => callback(now));
}

test('victory stops animation and cached callbacks cannot revive it or overwrite a restart', async () => {
  let game!: ReturnType<typeof useGame>;
  const measure = vi.fn(() => FLOW_LENGTH);
  // the local SVG-path mount and awaited nextTick() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(DEFAULT_DIFFICULTY);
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
  const geometry = unref(game.geometry);
  game.start();
  let pending: {
    ids: readonly [firstId: number, secondId: number];
    at: number;
    first: boolean;
  } | null = null;
  let stale: FrameRequestCallback | undefined;
  for (let step = 0; step < 32_000; step += 1) {
    let state = game.snapshot.value!;
    if (state.status !== 'running' || (!state.balls.length && !state.remainingToSpawn)) {
      break;
    }
    if (!pending && !state.inputLocked) {
      const ids = frontPair(state.balls);
      if (ids) {
        pending = { ids, at: state.simulationMs, first: false };
      }
    }
    if (pending && !pending.first && state.simulationMs >= pending.at + 1500) {
      game.select(pending.ids[0]);
      pending.first = true;
    }
    if (pending && state.simulationMs >= pending.at + 3000) {
      stale = [...frames.values()][0];
      game.select(pending.ids[1]);
      pending = null;
    }
    state = game.snapshot.value!;
    let delta = 16;
    if (pending) {
      delta = Math.min(delta, pending.at + (pending.first ? 3000 : 1500) - state.simulationMs);
    }
    frame(delta);
  }
  const won = game.snapshot.value!;
  expect(won).toMatchObject({
    status: 'won',
    clearedBalls: 50,
    remainingToSpawn: 0,
  });
  expect(won.balls).toHaveLength(0);
  expect(frames.size).toBe(0);
  expect(stale).toBeTypeOf('function');
  now += 16;
  // The real mounted hook publishes snapshots through winning/restart; stale is checked to be a function before use. Callback copies are taken while a RAF exists, including the fresh start, not after the won loop has emptied it.
  stale!(now);
  expect(game.snapshot.value).toEqual(won);
  expect(frames.size).toBe(0);
  game.restart();
  expect(game.snapshot.value).toMatchObject({
    status: 'ready',
    clearedBalls: 0,
    remainingToSpawn: 50,
    simulationMs: 0,
  });
  expect(game.snapshot.value!.balls).toHaveLength(0);
  expect(unref(game.geometry)).toBe(geometry);
  expect(measure).toHaveBeenCalledTimes(1);
  game.start();
  expect(game.snapshot.value!.balls).toHaveLength(6);
  const ready = game.snapshot.value;
  stale!(now);
  expect(game.snapshot.value).toEqual(ready);
  expect(frames.size).toBe(1);
  frame(16);
  expect(game.snapshot.value!.simulationMs).toBe(16);
  const afterRestart = game.snapshot.value;
  const afterUnmount = [...frames.values()][0]!;
  wrapper.unmount();
  wrapper = undefined;
  expect(frames.size).toBe(0);
  now += 16;
  afterUnmount(now);
  expect(game.snapshot.value).toEqual(afterRestart);
  expect(frames.size).toBe(0);
});
