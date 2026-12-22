import { dialogTitle } from '../../fixtures/shared/dialog-title';
import {
  reactiveGeometry,
  type ReactiveGamePort,
} from '../../fixtures/games/number-queue/rule-track-model';
import { createAppI18n } from '@/i18n';
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, readonly, shallowRef, type ShallowRef } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { usePwa } from '@/services/pwa';
import type { Track } from '@/games/number-queue/model/types';
import type { GameSnapshot } from '../../fixtures/games/number-queue/speed-progress-model';
import type { PwaState } from '@/pwa/types';
import App from '@/app/App.vue';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  game: GamePort | undefined;
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: PwaPort | undefined;
  /** Host options captured when the mock runs, initially undefined. */
  options: PwaOptions | undefined;
}

type GamePort = ReactiveGamePort;
type PwaPort = ReturnType<typeof usePwa>;
type PwaOptions = Parameters<typeof usePwa>[0];
// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
// Empty collection has no unchecked elements; undefined is allowed by the declared optional union. This is fixture initialization, not validation of external data.
const ports = vi.hoisted<MockPorts>(() => ({
  game: undefined,
  pwa: undefined,
  options: undefined as PwaOptions | undefined,
}));
vi.mock('@/games/number-queue/composables/useGame', () => ({ useGame: () => ports.game }));
vi.mock('@/services/pwa', () => ({
  usePwa: (options: PwaOptions) => {
    ports.options = options;
    return ports.pwa;
  },
}));

let snapshot: ShallowRef<GameSnapshot | null>;
let pwaState: ShallowRef<PwaState>;
let wrapper: VueWrapper | undefined;

beforeEach(() => {
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use. The separate initial-null case is excluded from these mapped snapshot reads.
  snapshot = shallowRef<GameSnapshot | null>({
    ...{ entryOffset: null },
    status: 'ready',
    ...{ theme: 'forest' as const, penalty: null },
    ...{ operation: 'add' as const },
    target: 10,
    totalBalls: 50,
    remainingToSpawn: 44,
    clearedBalls: 0,
    selectedId: null,
    balls: [4, 6, 1, 9, 8, 2].map((value, i) => ({ id: 101 + i, value, s: i * 56 })),
    simulationMs: 0,
    inputLocked: false,
    feedback: { id: 0, kind: 'idle', left: null, right: null, ballIds: [] },
    pauseReason: null,
    dangerIntensity: 0,
  });
  const track = shallowRef<Track | null>({
    length: 1000,
    points: [
      { s: 0, x: 100, y: 212 },
      { s: 1000, x: 294, y: 458 },
    ],
  });
  ports.game = {
    geometry: reactiveGeometry({
      path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 250 A 50 50 0 0 1 250 512 H 191',
      start: { x: 100, y: 212 },
      end: { x: 191, y: 512 },
    }),
    snapshot: readonly(snapshot),
    track: readonly(track),
    pathRef: shallowRef<SVGPathElement | null>(null),
    start: vi.fn().mockReturnValue(true),
    select: vi.fn(),
    cancelSelection: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(),
  };
  pwaState = shallowRef<PwaState>({
    cache: 'preparing',
    offline: false,
    standalone: false,
    installAvailable: true,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  });
  ports.pwa = {
    state: readonly(pwaState),
    canUpdate: () => ports.options?.isReady() === true && !pwaState.value.updating,
    openStatus: vi.fn(() => {
      pwaState.value = { ...pwaState.value, panel: 'status' };
    }),
    openInstall: vi.fn(),
    install: vi.fn(),
    closePanel: vi.fn(() => {
      pwaState.value = { ...pwaState.value, panel: 'none' };
    }),
    requestUpdate: vi.fn(() => {
      pwaState.value = { ...pwaState.value, panel: 'update-confirm' };
    }),
    confirmUpdate: vi.fn(),
    retry: vi.fn(),
  };
  ports.options = undefined;
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
});

// The mapped queries run after awaited render() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render() {
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await nextTick();
  await nextTick();
}

function button(name: string | RegExp) {
  const found = wrapper!
    .findAll('button')
    .find((entry) => (typeof name === 'string' ? entry.text() === name : name.test(entry.text())));
  expect(found, `required real button: ${name}`).toBeDefined();
  // The button helper explicitly checks the result of its text/RegExp lookup before returning it.
  return found!;
}

function activeButtons(name: RegExp) {
  return wrapper!
    .findAll('button')
    .filter(
      (entry) => name.test(entry.text()) && entry.isVisible() && !entry.element.closest('[inert]'),
    );
}

describe('real game DOM consuming public ports', () => {
  test('mounts the actual path ref even while the initial snapshot is null', async () => {
    snapshot.value = null;
    ports.game = { ...ports.game!, track: readonly(shallowRef<Track | null>(null)) };
    await render();
    expect(ports.game!.pathRef.value?.tagName.toLowerCase()).toBe('path');
  });

  test('ready shows the fixed addition equation, six inert example balls and no excluded product entries', async () => {
    await render();
    expect(wrapper!.get('.target-card strong').text()).toBe('10');
    expect(wrapper!.get('.target-card').text().replace(/\s/g, '')).toContain('_+_=10');
    expect(wrapper!.text()).not.toContain('Add to make 10');
    expect(wrapper!.findAll('button[aria-label^="Number "]')).toHaveLength(0);
    expect(wrapper!.findAll('.ball-position')).toHaveLength(6);
    expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
    expect(button('Tap to start').isVisible()).toBe(true);
    expect(wrapper!.text()).not.toMatch(/Settings|Choose your level|Hint|Shuffle|BEST/);
  });

  test('start is a single public command, not a UI-owned clock', async () => {
    await render();
    await button('Tap to start').trigger('click');
    expect(ports.game!.start).not.toHaveBeenCalled();
    await button('Start game').trigger('click');
    expect(ports.game!.start).toHaveBeenCalledTimes(1);
    expect(ports.game!.resume).not.toHaveBeenCalled();
  });

  test('native pointer and keyboard activation each send exactly one stable ball ID', async () => {
    snapshot.value = { ...snapshot.value!, status: 'running' };
    await render();
    const ball = wrapper!.find('button[aria-label="Number 4"]');
    expect(ball.exists()).toBe(true);
    await ball.trigger('pointerdown');
    await ball.trigger('pointerup');
    await ball.trigger('click');
    expect(ports.game!.select).toHaveBeenCalledExactlyOnceWith(101);
    vi.mocked(ports.game!.select).mockClear();
    await ball.trigger('keydown', { key: ' ' });
    await ball.trigger('keyup', { key: ' ' });
    await ball.trigger('click');
    expect(ports.game!.select).toHaveBeenCalledExactlyOnceWith(101);
  });

  test('inputLocked disables balls while pause remains available', async () => {
    snapshot.value = { ...snapshot.value!, status: 'running', inputLocked: true };
    await render();
    const ball = wrapper!.find('button[aria-label="Number 4"]');
    expect(ball.exists()).toBe(true);
    expect(
      ball.attributes('disabled') !== undefined || ball.attributes('aria-disabled') === 'true',
    ).toBe(true);
    await ball.trigger('click');
    expect(ports.game!.select).not.toHaveBeenCalled();
    await button('Pause').trigger('click');
    expect(ports.game!.pause).toHaveBeenCalledExactlyOnceWith('manual');
  });

  test.each([
    ['error', true, true, 'error'],
    ['error', true, false, 'error'],
    ['ready', true, false, 'update'],
    ['ready', true, true, 'update'],
    ['ready', false, false, 'install'],
    ['preparing', false, false, 'install'],
    ['ready', false, true, 'installed'],
    ['preparing', false, true, 'installed'],
  ] as const)(
    'ready: cache %s, update %s, standalone %s shows one %s status button',
    async (cache, updateAvailable, standalone, expected) => {
      pwaState.value = { ...pwaState.value, cache, updateAvailable, standalone };
      await render();
      const status = wrapper?.get('.app-status-button');
      expect(status?.attributes('data-status')).toBe(expected);
      expect(status?.attributes('title')).toBeTruthy();
      expect(status?.attributes('aria-label')).toBe(status?.attributes('title'));
      expect(status?.find('svg').exists()).toBe(true);
      expect(wrapper?.findAll('.app-status-button')).toHaveLength(1);
      expect(wrapper?.find('.pwa-utilities').exists()).toBe(false);
    },
  );

  test.each(['running', 'paused', 'gameOver', 'won'] as const)(
    'the %s game keeps one shortcut and hides direct actions even when all are available',
    async (status) => {
      snapshot.value = { ...snapshot.value!, status };
      pwaState.value = { ...pwaState.value, cache: 'error', updateAvailable: true };
      await render();
      const icon = wrapper?.get('.app-status-button');
      expect(wrapper?.findAll('.app-status-button')).toHaveLength(1);
      expect(icon?.attributes('data-status')).toBe('error');
      expect(icon?.attributes('disabled') !== undefined).toBe(status !== 'running');
      expect(icon?.element.closest('[inert]') !== null).toBe(status !== 'running');
      expect(wrapper?.findAll('.pwa-utilities, [data-install], [data-update]')).toHaveLength(0);
      expect(activeButtons(/Update|Install|Try again|How to install/)).toHaveLength(0);
      expect(wrapper?.text()).not.toContain('Update ready');
      expect(ports.pwa?.confirmUpdate).not.toHaveBeenCalled();
      if (status === 'paused') {
        expect(wrapper?.findAll('[role="dialog"] button').map((entry) => entry.text())).toEqual([
          'Keep playing',
          'Restart game',
          'Settings',
        ]);
      }
    },
  );

  test('host availability follows the current ready state and game overlays', async () => {
    pwaState.value = { ...pwaState.value, updateAvailable: true };
    await render();
    const trigger = wrapper?.get('.app-status-button');
    for (const selector of ['.start-button', '[data-settings]']) {
      expect(ports.options?.isReady()).toBe(true);
      expect(trigger?.attributes('data-status')).toBe('update');
      await wrapper?.get(selector).trigger('click');
      expect(ports.options?.isReady()).toBe(false);
      expect(trigger?.attributes()).toHaveProperty('disabled');
      expect(trigger?.attributes('data-status')).toBe('install');
      expect(trigger?.attributes('aria-label')).not.toContain('Update ready');
      expect(trigger?.element.closest('[inert]')).not.toBeNull();
      await wrapper?.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
      expect(ports.options?.isReady()).toBe(true);
      expect(wrapper?.get('.app-status-button').element).toBe(trigger?.element);
      expect(trigger?.attributes('data-status')).toBe('update');
    }
    snapshot.value = { ...snapshot.value!, status: 'running' };
    expect(ports.options?.isReady()).toBe(false);
    snapshot.value = { ...snapshot.value!, status: 'paused' };
    expect(ports.options?.isReady()).toBe(false);
  });
});

describe('pause, focus and replay', () => {
  test('pause traps focus, isolates background and Escape does not resume', async () => {
    snapshot.value = { ...snapshot.value!, status: 'paused', pauseReason: 'manual' };
    await render();
    const keepPlaying = button('Keep playing');
    expect(document.activeElement).toBe(keepPlaying.element);
    const ball = wrapper!.find('button[aria-label="Number 4"]');
    expect(ball.exists()).toBe(true);
    expect(ball.element.closest('[inert]')).not.toBeNull();
    const dialog = wrapper!.find('[role="dialog"],dialog');
    expect(dialog.exists()).toBe(true);
    const actions = dialog
      .findAll('button')
      .filter((entry) => entry.isVisible() && entry.attributes('disabled') === undefined);
    expect(actions.length).toBeGreaterThan(0);
    // The filtered dialog actions length is explicitly asserted greater than zero before first/last access. Those actions come from a button selector and are native HTML buttons.
    (actions.at(-1)!.element as HTMLButtonElement).focus();
    await actions.at(-1)!.trigger('keydown', { key: 'Tab' });
    expect(document.activeElement).toBe(actions[0]!.element);
    await dialog.trigger('keydown', { key: 'Escape' });
    expect(ports.game!.resume).not.toHaveBeenCalled();
    await keepPlaying.trigger('click');
    expect(ports.game!.resume).toHaveBeenCalledTimes(1);
  });

  test('a loss under the host panel skips the fall and focuses replay only on release', async () => {
    const current = snapshot.value;
    if (!current) {
      throw new Error('Expected the initialized round');
    }
    snapshot.value = { ...current, status: 'running' };
    await render();
    pwaState.value = { ...pwaState.value, panel: 'status' };
    await nextTick();
    await nextTick();
    expect(document.visibilityState).not.toBe('hidden');
    expect(wrapper?.findAll('.ball-position')).toHaveLength(6);
    snapshot.value = { ...current, status: 'gameOver' };
    await nextTick();
    expect(wrapper?.findAll('.ball-position')).toHaveLength(0);
    expect(wrapper?.find('.is-static-fall').exists()).toBe(false);
    expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
    expect(document.activeElement).toBe(button('Close').element);
    await button('Close').trigger('click');
    await nextTick();
    expect(document.activeElement).toBe(button('Play again').element);
    expect(ports.game?.restart).not.toHaveBeenCalled();
  });

  test('gameOver exposes only replay; waiting update becomes reachable after ready', async () => {
    snapshot.value = { ...snapshot.value!, status: 'gameOver', clearedBalls: 48 };
    pwaState.value = { ...pwaState.value, updateAvailable: true };
    await render();
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('48');
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('50');
    expect(activeButtons(/Update|Install|Try again|How to install/)).toHaveLength(0);
    expect(document.activeElement).toBe(button('Play again').element);
    await button('Play again').trigger('click');
    expect(ports.game!.restart).toHaveBeenCalledTimes(1);
    expect(ports.pwa!.requestUpdate).not.toHaveBeenCalled();
    snapshot.value = { ...snapshot.value!, status: 'ready', clearedBalls: 0 };
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(button('Tap to start').element);
    await wrapper?.get('.app-status-button').trigger('click');
    await button('Update ready').trigger('click');
    expect(ports.pwa!.requestUpdate).toHaveBeenCalledTimes(1);
    expect(ports.game!.start).not.toHaveBeenCalled();
  });
});

describe('PWA controls and panel state', () => {
  test.each([false, true])(
    'retry remains in the panel with an accessible status, standalone=%s',
    async (standalone) => {
      pwaState.value = { ...pwaState.value, panel: 'status', cache: 'error', standalone };
      await render();
      const pwa = ports.pwa;
      if (!pwa || !wrapper) {
        throw new Error('Expected the mounted application and PWA adapter');
      }
      let complete: (() => void) | undefined;
      vi.mocked(pwa.retry).mockImplementation(() => {
        pwaState.value = { ...pwaState.value, cache: 'preparing' };
        return new Promise<void>((resolve) => {
          complete = resolve;
        });
      });
      const status = wrapper.get('[role="dialog"] .cache-status');
      expect(status.attributes('role')).toBe('status');
      expect(status.attributes('tabindex')).toBe('-1');
      expect(status.text()).toBe('Offline play is not ready');
      await button('Try again').trigger('click');
      await nextTick();
      expect(pwa.retry).toHaveBeenCalledOnce();
      expect(status.text()).toBe('Preparing offline play…');
      expect(document.activeElement).toBe(status.element);
      expect(activeButtons(/^Try again$/)).toHaveLength(0);
      pwaState.value = { ...pwaState.value, cache: 'ready' };
      complete?.();
      await nextTick();
      await nextTick();
      expect(status.text()).toBe('Ready for offline play');
      expect(document.activeElement).toBe(status.element);
      await status.trigger('keydown', { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(button('Close').element);
      expect(pwa.openInstall).not.toHaveBeenCalled();
      expect(ports.game?.pause).not.toHaveBeenCalled();
      expect(ports.game?.resume).not.toHaveBeenCalled();
      expect(ports.game?.restart).not.toHaveBeenCalled();
      expect(ports.game?.start).not.toHaveBeenCalled();
      expect(pwaState.value.panel).toBe('status');
      await button('Close').trigger('click');
      await nextTick();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(document.activeElement).toBe(wrapper.get('.app-status-button').element);
    },
  );

  test.each(['ios', 'unavailable', 'installed'] as const)(
    'Escape from %s returns to the available status action',
    async (panel) => {
      pwaState.value = {
        ...pwaState.value,
        panel,
        standalone: panel === 'installed',
        installAvailable: false,
      };
      await render();
      await wrapper?.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
      await nextTick();
      await nextTick();
      expect(pwaState.value.panel).toBe('status');
      const target = panel === 'installed' ? '[data-default-focus]' : '[data-install]';
      expect(document.activeElement).toBe(wrapper?.get(target).element);
      expect(ports.pwa?.closePanel).not.toHaveBeenCalled();
    },
  );

  test('failed preparation leaves the game playable and status opens exactly one panel', async () => {
    pwaState.value = { ...pwaState.value, cache: 'error', offline: true };
    await render();
    expect(wrapper?.get('.app-status-button').attributes('data-status')).toBe('error');
    expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
    await wrapper?.get('.app-status-button').trigger('click');
    await nextTick();
    expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
    expect(wrapper?.get('.app-status-button').attributes()).toHaveProperty('disabled');
    expect(wrapper?.get('.game-world').attributes()).toHaveProperty('inert');
    expect(button('Try again').isVisible()).toBe(true);
    await wrapper?.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    expect(ports.pwa?.closePanel).toHaveBeenCalledOnce();
    await button('Tap to start').trigger('click');
    expect(dialogTitle(wrapper)).toBe('Choose your game');
    expect(ports.pwa?.retry).not.toHaveBeenCalled();
  });

  test('only ready allows update review and Later focuses the persistent trigger', async () => {
    pwaState.value = { ...pwaState.value, updateAvailable: true };
    await render();
    await wrapper?.get('.app-status-button').trigger('click');
    expect(activeButtons(/^Update ready$/)).toHaveLength(1);
    await button('Update ready').trigger('click');
    await nextTick();
    expect(ports.pwa?.requestUpdate).toHaveBeenCalledOnce();
    expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
    expect(document.activeElement).toBe(button('Later').element);
    await button('Later').trigger('click');
    await nextTick();
    expect(ports.pwa?.closePanel).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(wrapper?.get('.app-status-button').element);
    expect(ports.game?.resume).not.toHaveBeenCalled();
    expect(ports.pwa?.confirmUpdate).not.toHaveBeenCalled();
  });

  test.each([false, true])(
    'background failure never interrupts running play, standalone=%s',
    async (standalone) => {
      snapshot.value = { ...snapshot.value!, status: 'running' };
      await render();
      pwaState.value = {
        ...pwaState.value,
        cache: 'error',
        standalone,
      };
      await nextTick();
      expect(wrapper?.text()).not.toContain('Offline play is not ready');
      expect(wrapper?.find('[role="dialog"],dialog').exists()).toBe(false);
      expect(wrapper?.get('.app-status-button').attributes('data-status')).toBe('error');
      expect(ports.game?.pause).not.toHaveBeenCalled();
      expect(ports.pwa?.openInstall).not.toHaveBeenCalled();
      expect(ports.pwa?.retry).not.toHaveBeenCalled();
      expect(pwaState.value.panel).toBe('none');
    },
  );

  test('updates wait silently through play and pause, and are not applied by Later', async () => {
    snapshot.value = { ...snapshot.value!, status: 'running' };
    pwaState.value = { ...pwaState.value, updateAvailable: true };
    await render();
    const trigger = wrapper?.get('.app-status-button');
    expect(trigger?.attributes('data-status')).toBe('install');
    expect(trigger?.attributes('aria-label')).not.toContain('Update ready');
    expect(wrapper?.text()).not.toContain('Update ready');
    expect(activeButtons(/^Update ready$|^Update now$/)).toHaveLength(0);
    snapshot.value = { ...snapshot.value!, status: 'paused' };
    await nextTick();
    expect(activeButtons(/^Update ready$|^Update now$/)).toHaveLength(0);
    expect(ports.pwa?.requestUpdate).not.toHaveBeenCalled();
    expect(ports.pwa?.confirmUpdate).not.toHaveBeenCalled();
  });
});
