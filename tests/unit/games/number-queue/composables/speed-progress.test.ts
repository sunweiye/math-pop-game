import { mount, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import {
  installClock,
  poolInput,
} from '../../../../fixtures/games/number-queue/rule-combination-balance-model';
import {
  ROWS60,
  ROUTES,
  SPEEDS,
  profile,
  useGame,
} from '../../../../fixtures/games/number-queue/speed-progress-model';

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
// awaited mounted(difficulty) attaches the literal native path and settles initialization before these track reads; the controlled length/point methods produce the sampled track.
// awaited mounted(difficulty) mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
// awaited mounted(difficulty) assigns wrapper before these mapped reads/unmount calls; teardown clears the variable after its last use. The retained object is not proof of a still-mounted component.
async function mounted(difficulty: (typeof SPEEDS)[keyof typeof SPEEDS]) {
  wrapper = mount(
    defineComponent({
      setup() {
        game = useGame(difficulty);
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
  // Each tick consumes the next slice of this one clock; await publication before advancing its following slice.
  for (let left = ms; left > 0; left -= Math.min(200, left)) {
    await clock.tick(Math.min(200, left));
  }
}
test('all 60 rule and speed combinations preserve route, inventory and batch on restart', async () => {
  // Each row reuses the clock/game/wrapper bindings; finish assertions, restart and unmount before mounting the next transaction.
  for (const row of ROWS60) {
    await mounted(SPEEDS[row.difficulty]);
    expect(game.snapshot.value).toMatchObject({ status: 'ready', clearedBalls: 0, totalBalls: 50 });
    // profile(row).turns is one of 0, 1, 2, 3 and ROUTES has all four literal entries; mounted(difficulty) initializes track/snapshot before these reads.
    const expected = profile(row),
      route = ROUTES[expected.turns]!;
    expect(game.start(row)).toBe(true);
    expect(game.geometry.value.path).toBe(route.path);
    expect(game.track.value!.length).toBeCloseTo(route.length, 7);
    expect(game.snapshot.value).toMatchObject({ totalBalls: expected.totalBalls, clearedBalls: 0 });
    expect(game.snapshot.value!.balls).toHaveLength(expected.batchSize);
    expect(clock.frames.size).toBe(1);
    await tick(120 + 80 * expected.batchSize);
    expect(game.snapshot.value!.inputLocked).toBe(false);
    game.pause();
    game.restart();
    expect(game.snapshot.value).toMatchObject({
      status: 'ready',
      clearedBalls: 0,
      totalBalls: expected.totalBalls,
      remainingToSpawn: expected.totalBalls,
      balls: [],
    });
    expect(game.geometry.value.path).toBe(route.path);
    expect(clock.frames.size).toBe(0);
    wrapper!.unmount();
    wrapper = undefined;
  }
});
test('easy mode counts only removed pairs, preserves progress during pause and resets on restart', async () => {
  vi.mocked(Math.random).mockImplementation(
    poolInput({ operation: 'add', target: 2 }, [0, 2, 1, 1], () => 0, 10),
  );
  await mounted(SPEEDS.easy);
  expect(game.start({ operation: 'add', target: 2 })).toBe(true);
  await tick(280);
  game.select(-1);
  expect(game.snapshot.value!.clearedBalls).toBe(0);
  // Accepted start supplies the first ball. Both bad and good candidate arrays are checked with toBeDefined() before their [0] pair values are dereferenced; each mapped [a,b] is a literal tuple.
  game.select(game.snapshot.value!.balls[0]!.id);
  game.cancelSelection();
  expect(game.snapshot.value!.clearedBalls).toBe(0);
  // Each poll tick advances the same model and publishes births before the loop rechecks its ball count.
  for (let i = 0; game.snapshot.value!.balls.length < 3 && i < 50; i += 1) {
    await tick(200);
  }
  const balls = game.snapshot.value!.balls;
  expect(balls.length).toBeGreaterThanOrEqual(3);
  const bad = balls.flatMap((a, i) =>
    balls
      .slice(i + 1)
      .filter((b) => a.value + b.value !== 2)
      .map((b) => [a, b] as const),
  )[0]!;
  expect(bad).toBeDefined();
  game.select(bad[0].id);
  game.select(bad[1].id);
  expect(game.snapshot.value).toMatchObject({ clearedBalls: 0, feedback: { kind: 'incorrect' } });
  await tick(1500);
  const eligible = game.snapshot.value!.balls;
  const good = eligible.flatMap((a, i) =>
    eligible
      .slice(i + 1)
      .filter((b) => a.value + b.value === 2)
      .map((b) => [a, b] as const),
  )[0]!;
  expect(good).toBeDefined();
  game.select(good[0].id);
  game.select(good[1].id);
  const state = game.snapshot.value!;
  expect(state).toMatchObject({ clearedBalls: 2, totalBalls: 10, feedback: { kind: 'correct' } });
  expect(state.balls.length + state.remainingToSpawn + state.clearedBalls).toBe(10);
  expect(state).not.toHaveProperty('score');
  expect(state.feedback).not.toHaveProperty('scoreDelta');
  game.pause();
  expect(game.snapshot.value!.clearedBalls).toBe(2);
  game.restart();
  expect(game.snapshot.value).toMatchObject({ status: 'ready', clearedBalls: 0, totalBalls: 10 });
});
