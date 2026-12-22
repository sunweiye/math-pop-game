import themeCopy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';
import {
  reactiveGeometry,
  type ReactiveGamePort,
} from '../../../../fixtures/games/number-queue/rule-track-model';
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, readonly, shallowRef, type ShallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import { createAppI18n } from '@/i18n';
import { generateRuleTrack } from '@/games/number-queue/model/track';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import {
  entryPositions,
  LENGTH,
  type EntrySnapshot,
} from '../../../../fixtures/games/number-queue/queue-entry-speed-model';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  game: ReactiveGamePort | undefined;
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
}

// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({
  game: undefined,
  pwa: undefined,
}));
vi.mock('@/games/number-queue/composables/useGame', () => ({ useGame: () => ports.game }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));
let snapshot: ShallowRef<EntrySnapshot | null>, wrapper: VueWrapper | undefined;
let isReducedMotion: boolean;
let mediaListeners: Set<(event: MediaQueryListEvent) => void>;
function ready(values = [7, 3, 6, 4, 5, 5], firstId = 801): EntrySnapshot {
  return {
    status: 'ready',
    ...{ theme: 'forest' as const, penalty: null },
    ...{ operation: 'add' as const },
    target: 10,
    clearedBalls: 0,
    totalBalls: 50,
    remainingToSpawn: 44,
    balls: values.map((value, i) => ({ id: firstId + i, value, s: i * 56 })),
    selectedId: null,
    simulationMs: 0,
    inputLocked: false,
    entryOffset: null,
    feedback: { id: 0, kind: 'idle', ballIds: [], left: null, right: null },
    pauseReason: null,
    dangerIntensity: 0,
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  isReducedMotion = false;
  mediaListeners = new Set();
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use.
  snapshot = shallowRef(ready());
  ports.game = {
    snapshot: readonly(snapshot),
    geometry: reactiveGeometry(generateRuleTrack({ target: 10, operation: 'add' })),
    pathRef: shallowRef<SVGPathElement | null>(null),
    // Public sampled track input only; real SVG curvature is independently tested in browser.
    track: readonly(
      shallowRef({
        length: LENGTH,
        points: [
          { s: 0, x: 100, y: 212 },
          { s: 150, x: 250, y: 212 },
          { s: 307, x: 250, y: 312 },
          { s: LENGTH, x: 191, y: 512 },
        ],
      }),
    ),
    start: vi.fn(),
    select: vi.fn(),
    cancelSelection: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(),
  };
  ports.pwa = {
    state: readonly(
      shallowRef<PwaState>({
        cache: 'ready',
        offline: false,
        standalone: false,
        installAvailable: true,
        updateAvailable: false,
        updating: false,
        panel: 'none',
      }),
    ),
    canUpdate: () => false,
    openStatus: vi.fn(),
    openInstall: vi.fn(),
    install: vi.fn(),
    closePanel: vi.fn(),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(),
    retry: vi.fn(),
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return query.includes('prefers-reduced-motion') && isReducedMotion;
      },
      media: query,
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
        mediaListeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
        mediaListeners.delete(listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  // The mock explicitly supplies every DOMRect coordinate/dimension and toJSON used here; it models a fixed rectangle, not native object identity.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 360,
    bottom: 640,
    width: 360,
    height: 640,
    toJSON: () => ({}),
  } as DOMRect);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
async function settled() {
  await nextTick();
  await nextTick();
}
// The mapped queries run after awaited render() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render() {
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
}
async function publish(state: Partial<EntrySnapshot>) {
  snapshot.value = { ...snapshot.value!, ...state };
  await settled();
}
async function entry(elapsed: number, firstId = 801) {
  const values = [7, 3, 6, 4, 5, 5],
    expected = entryPositions(6, elapsed);
  // values is the literal six-value batch and entryPositions(6, elapsed) returns six positions in matching order, so map index i addresses the corresponding position.
  await publish({
    status: 'running',
    simulationMs: elapsed,
    entryOffset: elapsed < 600 ? expected.offset : null,
    inputLocked: elapsed < 600,
    balls: values.map((value, i) => ({ id: firstId + i, value, s: expected.positions[i]! })),
  });
}
function realButtons() {
  return wrapper!.findAll('button[data-ball-id]');
}
function positions() {
  return wrapper!.findAll('.ball-position').map((node) => node.attributes('style'));
}
async function preference(shouldReduceMotion: boolean) {
  isReducedMotion = shouldReduceMotion;
  for (const listener of mediaListeners) {
    // The helper updates the distinct outer matchMedia state before dispatching the synthetic matches payload, the only event field read by the registered preference listener. The corrected shouldReduceMotion parameter does not shadow that outer state.
    listener({ matches: shouldReduceMotion } as MediaQueryListEvent);
  }
  await settled();
}

test('real ready DOM is an inert independent sample, never hidden real round buttons/IDs/aria', async () => {
  await render();
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.findAll('button.ball')).toHaveLength(0);
  expect(wrapper!.findAll('.ball-number').map((n) => n.text())).toEqual([
    '0',
    '10',
    '1',
    '9',
    '2',
    '8',
  ]);
  const sample = wrapper!.findAll('.ball-position');
  expect(sample).toHaveLength(6);
  const before = sample.map((node) => node.html());
  // Dispatch click then Enter to each inert example on the same mounted wrapper in order, preserving the input sequence used to check that no model command is sent.
  for (const node of sample) {
    expect(node.element.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(node.findAll('button,[tabindex],[aria-label],[data-ball-id]')).toHaveLength(0);
    await node.trigger('click');
    await node.trigger('keydown', { key: 'Enter' });
  }
  expect(ports.game!.select).not.toHaveBeenCalled();
  expect(snapshot.value!.clearedBalls).toBe(0);
  await publish({ ...ready([8, 8, 3, 4, 5, 5], 901) });
  expect(wrapper!.findAll('.ball-position').map((node) => node.html())).toEqual(before);
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.get('.start-button').attributes('disabled')).toBeUndefined();
});

test('actual board removes sample, omits upstream batch, projects negative tangent and partial shell without selectable aria', async () => {
  await render();
  await entry(0);
  expect(wrapper!.findAll('.ball-position')).toHaveLength(0);
  expect(wrapper!.findAll('.ball-number')).toHaveLength(0);
  await entry(20);
  const nodes = wrapper!.findAll('.ball-position');
  expect(nodes).toHaveLength(1);
  // After entry(20), the test asserts exactly one visible partial node before nodes[0]. GameBoard authors its numeric translate style. entryPositions(6, 20) has six positions, so its last target exists; this is not a claim that six DOM nodes are visible yet.
  const style = nodes[0]!.attributes('style')!;
  const x = Number(style.match(/translate\(([-\d.e+]+)px/)![1]) + 26;
  expect(x).toBeCloseTo(100 + entryPositions(6, 20).positions.at(-1)!, 4);
  expect(x).toBeLessThan(100);
  expect(
    Boolean(nodes[0]!.element.closest('[aria-hidden="true"]')) ||
      nodes[0]!.find('[aria-hidden="true"]').exists(),
  ).toBe(true);
  expect(nodes[0]!.findAll('[aria-label]')).toHaveLength(0);
  for (const button of realButtons()) {
    expect(button.attributes('disabled')).toBeDefined();
  }
  expect(wrapper!.get('.pause-button').attributes('disabled')).toBeUndefined();
});

test('entry complete keeps real ID/value nodes, unlocks only then and never steals valid Pause focus', async () => {
  await render();
  await entry(400);
  const previous = realButtons().map((n) => ({
    id: n.attributes('data-ball-id'),
    node: n.element,
  }));
  for (const button of realButtons()) {
    expect(button.attributes('disabled')).toBeDefined();
  }
  // The pause-button query selects a native button. After entry(600), realButtons is asserted to contain six items before index zero is clicked.
  const pause = wrapper!.get('.pause-button').element as HTMLButtonElement;
  pause.focus();
  await entry(600);
  expect(realButtons()).toHaveLength(6);
  for (const button of realButtons()) {
    expect(button.attributes('disabled')).toBeUndefined();
  }
  for (const old of previous) {
    expect(wrapper!.get('[data-ball-id="' + old.id + '"]').element).toBe(old.node);
  }
  expect(document.activeElement).toBe(pause);
  await realButtons()[0]!.trigger('click');
  expect(ports.game!.select).toHaveBeenCalledWith(801);
  await publish(ready(undefined, 1001));
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.find('.start-button').exists()).toBe(true);
});

test.each(['body', 'pause'])(
  'after a focused pair disappears, unlocking respects focus on %s',
  async (destination) => {
    await render();
    await entry(600);
    // render mounts the game with the pause button and entry supplies the six real buttons.
    const board = wrapper!;
    const selected = board.get<HTMLButtonElement>('[data-ball-id="802"]').element;
    selected.focus();
    expect(document.activeElement).toBe(selected);
    await publish({ balls: ready().balls.slice(2), clearedBalls: 2, inputLocked: true });
    const survivor = board.get<HTMLButtonElement>('button[data-ball-id]').element;
    expect(survivor.disabled).toBe(true);
    expect(document.activeElement).toBe(document.body);

    const pause = board.get<HTMLButtonElement>('.pause-button').element;
    if (destination === 'pause') {
      pause.focus();
      expect(document.activeElement).toBe(pause);
    }
    await publish({ inputLocked: false });
    expect(survivor.disabled).toBe(false);
    expect(document.activeElement).toBe(destination === 'pause' ? pause : survivor);
  },
);

test('ordinary nonempty s0 birth retains complete number/aria and selectable semantics without batch mask', async () => {
  await render();
  await entry(600);
  await publish({
    remainingToSpawn: 43,
    entryOffset: null,
    balls: [
      { id: 900, value: 1, s: 0 },
      ...snapshot.value!.balls.map((b) => ({ ...b, s: b.s + 24 })),
    ],
  });
  const newborn = wrapper!.get('button[data-ball-id="900"]');
  expect(newborn.get('.ball-number').text()).toBe('1');
  expect(newborn.attributes('aria-label')).toBe(
    themeCopy.messages.en.game.ballLabel.replace('{value}', '1'),
  );
  expect(newborn.attributes('disabled')).toBeUndefined();
  expect(newborn.attributes('aria-hidden')).not.toBe('true');
  await newborn.trigger('click');
  expect(ports.game!.select).toHaveBeenCalledWith(900);
});

test('reduced motion displays same authoritative real targets at start/mid/end with unchanged lock and no time-based renderer motion', async () => {
  isReducedMotion = true;
  await render();
  await entry(0);
  expect(realButtons()).toHaveLength(6);
  const targets = positions();
  expect(realButtons().map((b) => Number(b.attributes('data-ball-id')))).toEqual([
    801, 802, 803, 804, 805, 806,
  ]);
  for (const button of realButtons()) {
    expect(button.attributes('disabled')).toBeDefined();
  }
  await entry(240);
  expect(positions()).toEqual(targets);
  await vi.advanceTimersByTimeAsync(10_000);
  await settled();
  expect(positions()).toEqual(targets);
  await publish({ status: 'paused', pauseReason: 'manual' });
  const paused = positions();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(positions()).toEqual(paused);
  await publish({ status: 'running', pauseReason: null });
  await entry(600);
  expect(positions()).toEqual(targets);
  for (const button of realButtons()) {
    expect(button.attributes('disabled')).toBeUndefined();
  }
});

test('preference-on latches static targets until this batch ends, off never jumps back, next batch uses current preference', async () => {
  await render();
  await entry(200);
  await preference(true);
  expect(realButtons()).toHaveLength(6);
  const targets = positions();
  await preference(false);
  await entry(300);
  expect(positions()).toEqual(targets);
  await entry(600);
  expect(positions()).toEqual(targets);
  await entry(0, 1801);
  expect(wrapper!.findAll('.ball-position')).toHaveLength(0);
});

test('the drop duration belongs to the game world without modifying document styles', async () => {
  await render();
  await entry(600);
  await publish({ status: 'gameOver', entryOffset: null, inputLocked: false });
  const world = document.querySelector<HTMLElement>('.game-world');
  expect(world?.style.getPropertyValue('--nq-fall-drop-duration')).toBe('185ms');
  expect(document.documentElement.style.getPropertyValue('--nq-fall-drop-duration')).toBe('');
});

test('loss sweeps all visible pieces from their current positions before the result gets focus', async () => {
  await render();
  await entry(600);
  const balls = ready().balls.map((ball, i) => ({ ...ball, s: LENGTH - 26 - (5 - i) * 56 }));
  await publish({ status: 'gameOver', balls, entryOffset: null, inputLocked: false });
  const board = wrapper?.get('.game-world');
  expect(board?.attributes()).toHaveProperty('inert');
  expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
  expect(wrapper?.get('.app-status-button').attributes()).toHaveProperty('disabled');
  expect(wrapper?.find('.pwa-utilities').exists()).toBe(false);
  const pieces = board?.findAll('.ball-position.is-falling') ?? [];
  expect(pieces).toHaveLength(6);
  expect(pieces.map((piece) => piece.get('.ball-number').text())).toEqual([
    '7',
    '3',
    '6',
    '4',
    '5',
    '5',
  ]);
  for (const [index, piece] of pieces.entries()) {
    expect(piece.attributes('style')).toContain(String(balls[index]?.s) + 'px');
    expect(piece.get('button').attributes()).toHaveProperty('disabled');
    // Five equal gaps remain between the tail and the piece at the rim.
    expect(getComputedStyle(piece.element).getPropertyValue('--fall-delay')).toBe(
      `${1050 * ((5 - index) / 5)}ms`,
    );
  }
  await pieces[0]?.trigger('animationend', { animationName: 'nq-pull' });
  expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
  await pieces.at(-1)?.trigger('animationend', { animationName: 'nq-drop' });
  expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
  await pieces[0]?.trigger('animationend', { animationName: 'nq-drop' });
  await settled();
  expect(wrapper?.findAll('.ball-position')).toHaveLength(0);
  expect(wrapper?.get('[role="dialog"] button').text()).toBe('Play again');
  expect(document.activeElement).toBe(wrapper?.get('[role="dialog"] button').element);
  expect(ports.game?.restart).not.toHaveBeenCalled();
  expect(snapshot.value?.balls).toEqual(balls);
});

test.each([false, true])(
  'a loss while hidden skips fall feedback and shows the result immediately (reduced motion: %s)',
  async (reduced) => {
    await render();
    await entry(600);
    await preference(reduced);
    expect(realButtons()).toHaveLength(6);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await publish({ status: 'gameOver' });
    expect(wrapper?.findAll('.ball-position, .fall-marker')).toHaveLength(0);
    expect(wrapper?.get('[role="dialog"] button').text()).toBe('Play again');
  },
);

test.each(['reduced', 'change', 'fallback'])(
  'loss cannot block the result with %s motion',
  async (mode) => {
    await render();
    await entry(600);
    if (mode === 'reduced') {
      await preference(true);
    }
    await publish({ status: 'gameOver', entryOffset: null, inputLocked: false });
    if (mode === 'reduced') {
      expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
      expect(wrapper?.get('.game-world').attributes()).toHaveProperty('inert');
      expect(
        wrapper?.find('.nq-theme.is-static-fall .theme-endpoint > .fall-marker').exists(),
      ).toBe(true);
      const marker = wrapper?.get('.fall-marker');
      expect(marker?.get('path:first-child').attributes()).toMatchObject({
        fill: 'currentColor',
        stroke: 'var(--nq-icon-contrast)',
      });
      expect(marker?.get('path:last-child').attributes('stroke')).toBe('var(--nq-icon-contrast)');
      expect(wrapper?.find('.theme-state').exists()).toBe(false);
      expect(wrapper?.get('.app-status-button').attributes()).toHaveProperty('disabled');
      expect(wrapper?.findAll('.ball-position.is-falling')).toHaveLength(0);
      expect(realButtons()).toHaveLength(6);
      expect(realButtons().every((ball) => ball.attributes('disabled') !== undefined)).toBe(true);
      const frozenPositions = positions();
      await wrapper?.get('.ball-position').trigger('animationend', { animationName: 'nq-drop' });
      await vi.advanceTimersByTimeAsync(1199);
      expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
      expect(positions()).toEqual(frozenPositions);
      expect(wrapper?.find('.fall-marker').exists()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper?.find('.fall-marker').exists()).toBe(false);
      expect(document.activeElement).toBe(wrapper?.get('[role="dialog"] button').element);
    }
    if (mode === 'change') {
      expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
      await preference(true);
    }
    if (mode === 'fallback') {
      await vi.advanceTimersByTimeAsync(1399);
      expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
      expect(wrapper?.findAll('.ball-position.is-falling')).toHaveLength(6);
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper?.get('[role="dialog"] button').text()).toBe('Play again');
      expect(wrapper?.findAll('.ball-position')).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(wrapper?.get('[role="dialog"] button').text()).toBe('Play again');
    expect(wrapper?.findAll('.ball-position')).toHaveLength(0);
  },
);

test('terminal clears entry presentation without clamping pending negative balls to the mouth', async () => {
  await render();
  await entry(20);
  await publish({ status: 'gameOver', entryOffset: null, inputLocked: false, pauseReason: null });
  expect(wrapper!.findAll('.ball-position')).toHaveLength(0);
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(true);
});

test('pause observation reflects the public reason and omits it outside pause', async () => {
  await render();
  function reason() {
    return wrapper!.get('.app-shell').attributes('data-pause-reason');
  }
  expect(reason()).toBeUndefined();
  // Each publication replaces the same snapshot; assert its paused reason and subsequent removal before publishing the next reason.
  for (const pauseReason of ['manual', 'hidden', 'long-frame', 'pwa'] as const) {
    await publish({ status: 'paused', pauseReason });
    expect(reason()).toBe(pauseReason);
    await publish({ status: 'running', pauseReason: null });
    expect(reason()).toBeUndefined();
  }
  await publish({ status: 'ready', pauseReason: null });
  expect(reason()).toBeUndefined();
});
