import { unref } from 'vue';
import { DEFAULT_DIFFICULTY } from '@/games/number-queue/model/config';
import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { TrackGeometry } from '@/games/number-queue/model/types';
import { pairedRandom } from '../../../../fixtures/games/number-queue/round-setup-model';

let now = 0;
let nextId = 0;
let frames: Map<number, FrameRequestCallback>;
let wrapper: VueWrapper | undefined;

beforeEach(() => {
  now = 0;
  nextId = 0;
  frames = new Map();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(Math, 'random').mockImplementation(pairedRandom());
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((callback: FrameRequestCallback) => {
      frames.set(++nextId, callback);
      return nextId;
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

// awaited mounted() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
// awaited mounted() attaches the literal native path and settles initialization before these track reads; the controlled length/point methods produce the sampled track.
// awaited mounted() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
async function mounted() {
  let game!: ReturnType<typeof useGame>;
  let setupGeometry: TrackGeometry | undefined;
  const measure = vi.fn(() => 800);
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(DEFAULT_DIFFICULTY);
        // Public reflection keeps a missing port an assertion failure, not an import error.
        setupGeometry = unref(Reflect.get(game, 'geometry')) as TrackGeometry | undefined;
        expect(game.snapshot.value).toBeNull();
        expect(game.track.value).toBeNull();
        return () =>
          h('svg', [
            h('path', {
              d: setupGeometry?.path,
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
  return { game, setupGeometry, measure };
}

test('public geometry exists during setup and the mounted path is sampled only once', async () => {
  const { game, setupGeometry, measure } = await mounted();
  expect(setupGeometry, 'fixed geometry before mounted native sampling').toBeDefined();
  // The case checks setupGeometry with toBeDefined() before reading it; awaited mounted() has initialized the wrapper and sampled track.
  expect(setupGeometry!.start).toEqual({ x: 100, y: 212 });
  expect(setupGeometry!.end).toEqual({ x: 191, y: 512 });
  expect(wrapper!.get('path').attributes('d')).toBe(setupGeometry!.path);
  expect(unref(Reflect.get(game, 'geometry'))).toBe(setupGeometry);
  expect(game.track.value!.length).toBe(800);
  expect(measure).toHaveBeenCalledTimes(1);
  const track = game.track.value;
  window.dispatchEvent(new Event('resize'));
  window.dispatchEvent(new Event('scroll'));
  game.restart();
  await nextTick();
  expect(unref(Reflect.get(game, 'geometry'))).toBe(setupGeometry);
  expect(game.track.value).toBe(track);
  expect(measure).toHaveBeenCalledTimes(1);
});

test('an already-dequeued old RAF cannot mutate a restarted game or replace its new RAF', async () => {
  const { game } = await mounted();
  game.start();
  // Each timestamp consumes the previous RAF queue; nextTick publishes that frame before the following timestamp is delivered.
  for (const timestamp of [200, 400, 600]) {
    now = timestamp;
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) {
      callback(now);
    }
    await nextTick();
  }
  expect(game.snapshot.value!.entryOffset).toBeNull();
  // The accepted initial batch has six ids. The queued callback is captured before restart; ready is checked as the new ready record before reading it, and the replacement RAF is captured only after the next start.
  const stale = [...frames.values()][0]!;
  expect(stale).toBeDefined();
  now = 700;
  const ids = game.snapshot.value!.balls.map(({ id }) => id);
  game.select(ids[0]!);
  game.select(ids[1]!);
  expect(game.snapshot.value).toMatchObject({ clearedBalls: 2, inputLocked: true });
  game.pause();
  game.restart();
  const ready = game.snapshot.value;
  expect(ready).toMatchObject({
    status: 'ready',
    clearedBalls: 0,
    simulationMs: 0,
    selectedId: null,
    inputLocked: false,
    feedback: { kind: 'idle', left: null, right: null },
  });
  expect(ready!.balls).toHaveLength(0);
  now = 9000;
  stale(now);
  expect(game.snapshot.value).toEqual(ready);
  expect(frames.size).toBe(0);
  game.start();
  expect(game.snapshot.value!.balls).toHaveLength(6);
  expect(game.snapshot.value!.balls.every(({ id }) => id > Math.max(...ids))).toBe(true);
  const fresh = [...frames.values()][0]!;
  now = 9010;
  stale(now);
  expect(frames.size).toBe(1);
  expect(game.snapshot.value!.simulationMs).toBe(0);
  frames.clear();
  fresh(now);
  await nextTick();
  expect(game.snapshot.value).toMatchObject({ status: 'running', simulationMs: 10 });
  expect(frames.size).toBe(1);
});

test('a dequeued callback after unmount cannot publish or schedule another RAF', async () => {
  const { game } = await mounted();
  game.start();
  // The queued callback is copied before unmount and deliberately invoked afterward; it is not fetched from a queue already cleared by disposal.
  const stale = [...frames.values()][0]!;
  wrapper!.unmount();
  wrapper = undefined;
  const disposed = game.snapshot.value;
  now = 30_000;
  stale(now);
  document.dispatchEvent(new Event('visibilitychange'));
  window.dispatchEvent(new Event('pagehide'));
  await nextTick();
  expect(game.snapshot.value).toEqual(disposed);
  expect(frames.size).toBe(0);
});
