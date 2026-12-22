import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, isReadonly, isRef, nextTick, unref, watch } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '@/games/number-queue/composables/useGame';
import type { RoundRule, TrackGeometry } from '@/games/number-queue/model/types';
import { generationDraws } from '../../../../fixtures/games/number-queue/round-setup-model';
import { segmentAfter } from '../../../../fixtures/games/number-queue/queue-entry-speed-model';
import {
  ROUTES,
  expectedRoute,
  geometryOf,
  installSvgHost,
} from '../../../../fixtures/games/number-queue/rule-track-model';

let now: number, serial: number, visibility: DocumentVisibilityState;
let frames: Map<number, FrameRequestCallback>, wrapper: VueWrapper | undefined;
let game: ReturnType<typeof useGame>, svg: ReturnType<typeof installSvgHost>;
let random: ReturnType<typeof vi.spyOn>;
async function settle() {
  await nextTick();
  await nextTick();
}
function state() {
  return game.snapshot.value!;
}
function readGeometry() {
  // This reflection reads the real useGame geometry ref returned during setup, after game is assigned; it is not a cast of an arbitrary reflected property.
  return unref(Reflect.get(game, 'geometry')) as TrackGeometry;
}
function confirm(rule?: unknown) {
  return Reflect.apply(game.start, game, [rule]);
}

beforeEach(() => {
  now = serial = 0;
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
  svg = installSvgHost();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  svg.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
// awaited mounted() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
// awaited mounted() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
// awaited mounted() attaches the literal native path and settles initialization before these track reads; the controlled length/point methods produce the sampled track.
async function mounted() {
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(); // Use the default speed profile.
        return () =>
          h('svg', [
            h('path', {
              d: readGeometry().path,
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
  await settle();
}
async function tick(ms: number) {
  now += ms;
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(now));
  await settle();
}

test('mount samples the default three-turn path without random draws or animation frames', async () => {
  await mounted();
  expect(wrapper!.get('path').attributes('d')).toBe(ROUTES[3].path);
  expect(isRef(Reflect.get(game, 'geometry'))).toBe(true);
  expect(isReadonly(Reflect.get(game, 'geometry'))).toBe(true);
  expect(geometryOf(game).end).toEqual(ROUTES[3].end);
  expect(game.track.value!.length).toBe(ROUTES[3].length);
  expect(svg.calls).toEqual([ROUTES[3].path]);
  expect(state()).toMatchObject({
    status: 'ready',
    target: 10,
    operation: 'add',
    balls: [],
    remainingToSpawn: 50,
  });
  expect(random).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});

test('snapshot commit/start return/render see same candidate; same-path rules reuse native samples and stable IDs', async () => {
  await mounted();
  const commits: { rule: RoundRule; geometry: string; length: number }[] = [];
  const stop = watch(
    game.snapshot,
    (value) => {
      if (value) {
        commits.push({
          rule: value,
          geometry: readGeometry().path,
          length: game.track.value!.length,
        });
      }
    },
    { flush: 'sync' },
  );
  const rule: RoundRule = { target: 1, operation: 'add' };
  expect(confirm(rule)).toBe(true);
  expect(state()).toMatchObject({ remainingToSpawn: 8, entryOffset: 120, inputLocked: true });
  expect(state().balls).toHaveLength(2);
  expect(commits.at(-1)).toMatchObject({
    rule,
    geometry: ROUTES[0].path,
    length: ROUTES[0].length,
  });
  expect(geometryOf(game).path).toBe(ROUTES[0].path);
  await settle();
  expect(wrapper!.get('path').attributes('d')).toBe(ROUTES[0].path);
  const geometry = geometryOf(game),
    track = game.track.value;
  const ids = state().balls.map((b) => b.id);
  expect(confirm({ target: 10, operation: 'subtract' })).toBe(false);
  expect(frames.size).toBe(1);
  expect(svg.calls).toHaveLength(2);
  await tick(200);
  await tick(80);
  expect(state().entryOffset).toBeNull();
  await tick(200);
  // The accepted short start has two balls, checked before its tail is inspected; wrapper was assigned by mounted().
  expect(state().balls.at(-1)!.s).toBeCloseTo(
    segmentAfter(88, 200, { count: 2, length: ROUTES[0].length }).head,
    7,
  );
  expect(svg.calls).toHaveLength(2);
  game.pause();
  game.restart();
  expect(geometryOf(game)).toBe(geometry);
  expect(game.track.value).toBe(track);
  expect(state()).toMatchObject({
    status: 'ready',
    target: 1,
    operation: 'add',
    balls: [],
    remainingToSpawn: 10,
  });
  const draws = random.mock.calls.length;
  expect(confirm({ target: 10, operation: 'subtract' })).toBe(true);
  expect(geometryOf(game)).toBe(geometry);
  expect(game.track.value).toBe(track);
  expect(svg.calls).toHaveLength(2);
  expect(random.mock.calls.length - draws).toBe(
    generationDraws({ target: 10, operation: 'subtract' }, 10),
  );
  expect(state().balls.every((b) => b.id > Math.max(...ids))).toBe(true);
  stop();
});

test('invalid/hidden ready commands leave snapshot and geometry/track refs, native sampling, RNG and RAF unchanged', async () => {
  await mounted();
  const before = game.snapshot.value,
    geometry = readGeometry(),
    track = game.track.value;
  for (const bad of [
    null,
    [],
    false,
    '',
    1,
    {},
    { target: 0, operation: 'add' },
    { target: 12, operation: 'add' },
    { target: 1, operation: 'both' },
  ]) {
    expect(confirm(bad)).toBe(false);
    expect(game.snapshot.value).toBe(before);
    expect(readGeometry()).toBe(geometry);
    expect(game.track.value).toBe(track);
  }
  visibility = 'hidden';
  expect(confirm({ target: 1, operation: 'add' })).toBe(false);
  expect(game.snapshot.value).toBe(before);
  expect(svg.calls).toHaveLength(1);
  expect(random).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
});

test('entry manual/hidden pause and running long-frame cap preserve short route and stale callback isolation', async () => {
  await mounted();
  confirm({ target: 1, operation: 'add' });
  const geometry = readGeometry(),
    track = game.track.value;
  await tick(250);
  expect(state().simulationMs).toBe(250);
  game.pause('manual');
  const manual = state();
  expect(manual).toMatchObject({ status: 'paused', pauseReason: 'manual', simulationMs: 250 });
  await tick(250.001);
  expect(state()).toEqual(manual);
  game.resume();
  await tick(20);
  expect(state().inputLocked).toBe(true);
  visibility = 'hidden';
  document.dispatchEvent(new Event('visibilitychange'));
  const paused = state();
  await tick(30_000);
  expect(state()).toEqual(paused);
  visibility = 'visible';
  document.dispatchEvent(new Event('visibilitychange'));
  expect(frames.size).toBe(0);
  game.resume();
  await tick(10);
  expect(state().entryOffset).toBeNull();
  await tick(1000);
  expect(state()).toMatchObject({ status: 'running', pauseReason: null, simulationMs: 530 });
  expect(frames.size).toBe(1);
  // The test saves the active entry RAF before pause/restart removes it, then deliberately calls that saved old reference.
  const stale = [...frames.values()][0]!;
  game.pause();
  game.restart();
  const ready = state();
  now += 9000;
  stale(now);
  expect(state()).toEqual(ready);
  expect(frames.size).toBe(0);
  expect(readGeometry()).toBe(geometry);
  expect(game.track.value).toBe(track);
  expect(svg.calls).toHaveLength(2);
  expect(confirm()).toBe(true);
  expect(frames.size).toBe(1);
  stale(now + 100);
  expect(state().simulationMs).toBe(0);
  expect(frames.size).toBe(1);
});

test('a disposed game refuses sampling and a fresh instance uses the three-turn path', async () => {
  await mounted();
  confirm({ target: 10, operation: 'subtract' });
  const path = readGeometry().path;
  expect(path).toBe(expectedRoute({ target: 10, operation: 'subtract' }).path);
  const oldGame = game,
    count = svg.calls.length,
    draws = random.mock.calls.length;
  wrapper!.unmount();
  wrapper = undefined;
  expect(oldGame.start({ target: 1, operation: 'add' })).toBe(false);
  expect(svg.calls).toHaveLength(count);
  expect(random).toHaveBeenCalledTimes(draws);
  await mounted();
  expect(readGeometry().path).toBe(ROUTES[3].path);
  expect(state()).toMatchObject({ status: 'ready', target: 10, operation: 'add', balls: [] });
});
