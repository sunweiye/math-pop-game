import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installClock } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';
import { installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import {
  COSTS,
  poolInput,
  PREFIX,
  RULE,
  useGame,
  type GamePort,
} from '../../../../fixtures/games/number-queue/themes-penalties-model';

let wrapper: VueWrapper | undefined;
let game: GamePort;
let clock: ReturnType<typeof installClock>;
let svg: ReturnType<typeof installSvgHost>;
beforeEach(() => {
  vi.useFakeTimers();
  clock = installClock();
  svg = installSvgHost();
  vi.spyOn(Math, 'random').mockImplementation(poolInput(RULE, PREFIX, () => 0, 50));
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  svg.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});
// awaited mounted() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
// awaited mounted() assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
async function mounted() {
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame();
        return () =>
          h('svg', [
            h('path', {
              d: game.geometry.value.path,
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
async function tick(ms: number) {
  // Consume the single model clock in bounded slices; each next tick depends on the prior snapshot/RAF publication.
  while (ms > 0) {
    const delta = Math.min(200, ms);
    await clock.tick(delta);
    ms -= delta;
  }
}
function wrong() {
  const balls = game.snapshot.value!.balls;
  for (const value of [1, 8]) {
    const ball = balls.find((b) => b.value === value);
    expect(ball, 'legal deterministic real hook stock').toBeDefined();
    // wrong() is called after mounted()/accepted start on the controlled PREFIX fixture. Each value lookup is checked with toBeDefined() before its ball id is selected.
    game.select(ball!.id);
  }
}

test('hook validates theme before native sampling/RNG and atomically retains accepted session values', async () => {
  await mounted();
  const before = game.snapshot.value;
  const geometry = game.geometry.value;
  const samples = svg.calls.length;
  expect(Reflect.apply(game.start, game, [{ target: 1, operation: 'add' }, 'invalid'])).toBe(false);
  expect(game.snapshot.value).toEqual(before);
  expect(game.geometry.value).toBe(geometry);
  expect(svg.calls).toHaveLength(samples);
  expect(Math.random).not.toHaveBeenCalled();
  expect(game.start(RULE, 'ocean')).toBe(true);
  expect(game.snapshot.value!.theme).toBe('ocean');
  expect(clock.frames.size).toBe(1);
  expect(game.start(RULE, 'station')).toBe(false);
  await tick(600);
  game.pause();
  game.restart();
  const draws = vi.mocked(Math.random).mock.calls.length;
  expect(game.snapshot.value).toMatchObject({
    theme: 'ocean',
    penalty: null,
    status: 'ready',
    balls: [],
    simulationMs: 0,
  });
  expect(clock.frames.size).toBe(0);
  expect(Math.random).toHaveBeenCalledTimes(draws);
});

test.each(['forest', 'orchard', 'station'] as const)(
  '%s cost uses the sole RAF; true pauses freeze and running long-frame consumes only 250',
  async (theme) => {
    await mounted();
    expect(game.start(RULE, theme)).toBe(true);
    await tick(600);
    const timerCount = vi.getTimerCount();
    wrong();
    await tick(100);
    expect(game.snapshot.value!.penalty).toBeTruthy();
    // The test.each themes forest/orchard/station each have a COSTS row. The initial penalty is checked truthy before remainingMs is read; real paused/hidden updates preserve that pending cost, while a running long frame consumes its capped simulation delta. hidden is captured from the mounted hook’s retained non-null snapshot, not checked by a separate local null assertion. Pause reason literals only narrow the two intended reasons.
    const remaining = COSTS.find((cost) => cost.theme === theme)!.ms - 100;
    expect(game.snapshot.value!.penalty!.remainingMs).toBeCloseTo(remaining, 6);
    expect(clock.frames.size).toBe(1);
    expect(vi.getTimerCount()).toBe(timerCount);
    // Each pause reason freezes and resumes the same pending penalty; complete that reason’s clock checks before pausing it again.
    for (const reason of ['manual', 'pwa'] as const) {
      game.pause(reason);
      const paused = game.snapshot.value;
      await clock.tick(30000);
      expect(game.snapshot.value).toEqual(paused);
      expect(clock.frames.size).toBe(0);
      game.resume();
      expect(clock.frames.size).toBe(1);
    }
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    const hidden = game.snapshot.value;
    await clock.tick(30000);
    expect(game.snapshot.value).toEqual(hidden);
    expect(hidden!.pauseReason).toBe('hidden');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(game.snapshot.value!.status).toBe('paused');
    game.resume();
    await clock.tick(251);
    expect(game.snapshot.value).toMatchObject({ status: 'running', pauseReason: null });
    expect(game.snapshot.value!.penalty!.remainingMs).toBeCloseTo(remaining - 250, 6);
    expect(clock.frames.size).toBe(1);
    await clock.tick(16);
    expect(game.snapshot.value!.penalty!.remainingMs).toBeCloseTo(remaining - 266, 6);
    await tick(remaining - 266);
    expect(game.snapshot.value!.penalty).toBeNull();
    expect(clock.frames.size).toBe(1);
  },
);

test('restart and unmount invalidate queued cost-era callbacks without resetting confirmed theme or leaking timers', async () => {
  await mounted();
  game.start(RULE, 'orchard');
  await tick(600);
  wrong();
  expect(game.snapshot.value!.penalty).toBeTruthy();
  // The cost-era RAF is copied after accepted start schedules it and before restart/unmount invalidates it; final snapshot values remain available after disposal.
  const stale = [...clock.frames.values()][0]!;
  game.restart();
  const ready = game.snapshot.value;
  stale(performance.now() + 100);
  expect(game.snapshot.value).toEqual(ready);
  expect(ready).toMatchObject({ status: 'ready', theme: 'orchard', penalty: null });
  expect(clock.frames.size).toBe(0);
  game.start();
  expect(clock.frames.size).toBe(1);
  const pending = [...clock.frames.values()][0]!;
  wrapper!.unmount();
  wrapper = undefined;
  const final = game.snapshot.value;
  pending(performance.now() + 100);
  expect(game.snapshot.value).toEqual(final);
  expect(clock.frames.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
