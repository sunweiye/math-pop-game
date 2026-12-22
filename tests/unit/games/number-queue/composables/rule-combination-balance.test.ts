import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, unref } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { DifficultyProfile } from '../../../../fixtures/games/number-queue/speed-progress-model';
import { ROUTES, installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import { segmentAfter } from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import { installClock } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';

let wrapper: VueWrapper | undefined, game: ReturnType<typeof useGame>;
let clock: ReturnType<typeof installClock>, svg: ReturnType<typeof installSvgHost>;
beforeEach(() => {
  clock = installClock();
  svg = installSvgHost();
  vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  svg.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
// awaited mounted() attaches the literal native path and settles initialization before these track reads; the controlled length/point methods produce the sampled track.
// awaited mounted() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
// awaited mounted() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
async function mounted(difficulty?: DifficultyProfile) {
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(difficulty);
        return () =>
          h('svg', [
            h('path', {
              d: unref(game.geometry).path,
              ref: (node: unknown) => {
                // This ref callback belongs to the literal h("path") SVG node and receives its SVGPathElement or null; the truthy branch installs the controlled native sampling methods.
                game.pathRef.value = node as SVGPathElement | null;
              },
            }),
          ]);
      },
    }),
    { attachTo: document.body },
  );
  await clock.settle();
}
test('ready starts with three turns and 50 ungenerated balls', async () => {
  await mounted();
  expect(unref(game.geometry).path).toBe(ROUTES[3].path);
  expect(game.track.value!.length).toBe(ROUTES[3].length);
  expect(game.snapshot.value).toMatchObject({
    status: 'ready',
    totalBalls: 50,
    remainingToSpawn: 50,
    balls: [],
  });
  expect(Math.random).not.toHaveBeenCalled();
  expect(clock.frames.size).toBe(0);
});
test('the short round reserves ten balls and rejects duplicate or invalid starts', async () => {
  await mounted();
  const before = game.snapshot.value,
    geometry = game.geometry.value,
    track = game.track.value;
  expect(game.start({ target: 12, operation: 'add' })).toBe(false);
  expect(game.snapshot.value).toBe(before);
  expect(game.geometry.value).toBe(geometry);
  expect(game.track.value).toBe(track);
  expect(Math.random).not.toHaveBeenCalled();
  expect(game.start({ target: 10, operation: 'subtract' })).toBe(true);
  expect(game.geometry.value.path).toBe(ROUTES[0].path);
  expect(game.track.value!.length).toBe(212);
  expect(game.snapshot.value).toMatchObject({
    totalBalls: 10,
    remainingToSpawn: 8,
    entryOffset: 120,
  });
  const current = game.snapshot.value,
    count = vi.mocked(Math.random).mock.calls.length;
  expect(game.start({ target: 1, operation: 'subtract' })).toBe(false);
  expect(game.snapshot.value).toBe(current);
  expect(Math.random).toHaveBeenCalledTimes(count);
  expect(clock.frames.size).toBe(1);
});
test('restart retains the ten-ball rule and a stale frame cannot affect a fresh game', async () => {
  await mounted();
  game.start({ target: 2, operation: 'add' });
  // The accepted start has queued a RAF before it is copied; the test keeps that callback for the deliberate stale-generation check.
  const stale = [...clock.frames.values()][0]!;
  const count = vi.mocked(Math.random).mock.calls.length;
  game.pause();
  game.restart();
  const ready = game.snapshot.value;
  stale(9000);
  expect(game.snapshot.value).toBe(ready);
  expect(ready).toMatchObject({
    target: 2,
    totalBalls: 10,
    remainingToSpawn: 10,
    balls: [],
    status: 'ready',
  });
  expect(Math.random).toHaveBeenCalledTimes(count);
  expect(clock.frames.size).toBe(0);
  wrapper!.unmount();
  wrapper = undefined;
  await mounted();
  expect(game.geometry.value.path).toBe(ROUTES[3].path);
  expect(game.snapshot.value).toMatchObject({ target: 10, totalBalls: 50, remainingToSpawn: 50 });
  expect(Math.random).toHaveBeenCalledTimes(count);
});
test('speed 12 preserves the ten-ball budget, two-ball batch and frame cap', async () => {
  await mounted({ baseSpeed: 12 });
  const geometry = game.geometry.value;
  expect(game.start({ target: 10, operation: 'subtract' })).toBe(true);
  expect(game.geometry.value).not.toBe(geometry);
  expect(game.geometry.value.path).toBe(ROUTES[0].path);
  expect(game.track.value!.length).toBe(212);
  expect(game.snapshot.value).toMatchObject({ totalBalls: 10, remainingToSpawn: 8 });
  expect(game.snapshot.value!.balls).toHaveLength(2);
  await clock.tick(200);
  await clock.tick(80);
  await clock.tick(100);
  // The accepted short rule is asserted to have two balls; no removal happens before reading its last ball.
  expect(game.snapshot.value!.balls.at(-1)!.s).toBeCloseTo(
    segmentAfter(88, 100, { count: 2, length: 212, base: 12 }).head,
    7,
  );
  await clock.tick(250);
  const time = game.snapshot.value!.simulationMs;
  await clock.tick(250.001);
  expect(game.snapshot.value).toMatchObject({
    status: 'running',
    pauseReason: null,
    simulationMs: time + 250,
  });
  expect(clock.frames.size).toBe(1);
  await clock.tick(16);
  expect(game.snapshot.value!.simulationMs).toBeCloseTo(time + 266, 7);
  game.restart();
  expect(game.snapshot.value).toMatchObject({
    totalBalls: 10,
    remainingToSpawn: 10,
    balls: [],
    status: 'ready',
  });
});
