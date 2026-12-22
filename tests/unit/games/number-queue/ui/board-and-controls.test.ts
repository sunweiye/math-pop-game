import { gameStyles, themeStyles } from '../../../../fixtures/games/number-queue/game-styles';
import { dialogTitle } from '../../../../fixtures/shared/dialog-title';
import themeCopy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';
import {
  reactiveGeometry,
  type ReactiveGamePort,
} from '../../../../fixtures/games/number-queue/rule-track-model';
import { createAppI18n } from '@/i18n';
import { mount, type VueWrapper } from '@vue/test-utils';
import { readFileSync } from 'node:fs';
import { nextTick, readonly, shallowRef, type ShallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { usePwa } from '@/services/pwa';
import type { TrackGeometry } from '@/games/number-queue/model/types';
import type { GameSnapshot } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { PwaState } from '@/pwa/types';
import App from '@/app/App.vue';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  game: GamePort | undefined;
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: PwaPort | undefined;
}

const gameCss = [
  readFileSync('src/styles/app.css', 'utf8').replace(
    /^@import ['"]@\/styles\/([^'"]+)['"];/gm,
    (_, file: string) => readFileSync('src/styles/' + file, 'utf8'),
  ),
  gameStyles,
  themeStyles,
].join('\n');

// Only public ports are mocked. Real model, native geometry and input run separately.
type GamePort = ReactiveGamePort;
type PwaPort = ReturnType<typeof usePwa>;
// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({
  game: undefined,
  pwa: undefined,
}));
vi.mock('@/games/number-queue/composables/useGame', () => ({ useGame: () => ports.game }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));

let snapshot: ShallowRef<GameSnapshot | null>;
let pwaState: ShallowRef<PwaState>;
let wrapper: VueWrapper | undefined;
let stylesheet: HTMLStyleElement;

beforeEach(() => {
  // Both entry points are expanded before injecting styles into jsdom.
  stylesheet = document.createElement('style');
  stylesheet.textContent = gameCss;
  document.head.append(stylesheet);
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use. The separate initial-null case is excluded from these mapped snapshot reads.
  snapshot = shallowRef<GameSnapshot | null>({
    ...{ entryOffset: null },
    status: 'paused',
    ...{ theme: 'forest' as const, penalty: null },
    ...{ operation: 'add' as const },
    target: 10,
    totalBalls: 50,
    remainingToSpawn: 42,
    clearedBalls: 2,
    selectedId: null,
    balls: [1, 9, 2, 8, 3, 7].map((value, i) => ({ id: 100 + i, value, s: i * 56 })),
    simulationMs: 5990,
    inputLocked: false,
    feedback: { id: 1, kind: 'idle', left: null, right: null, ballIds: [] },
    pauseReason: 'manual',
    dangerIntensity: 0,
  });
  // A supported internal length1020 fixture proves consumption without adding a UI selector.
  const geometry: TrackGeometry = {
    path: 'M 100 212 H 259.9601836602552 A 50 50 0 0 1 259.9601836602552 312 H 100.0398163397448 A 50 50 0 0 0 100.0398163397448 412 H 259.9601836602552 A 50 50 0 0 1 259.9601836602552 512 H 191',
    start: { x: 100, y: 212 },
    end: { x: 191, y: 512 },
  };
  ports.game = {
    geometry: reactiveGeometry(geometry),
    snapshot: readonly(snapshot),
    track: readonly(
      shallowRef({
        length: 1020,
        points: [
          { s: 0, x: 100, y: 212 },
          { s: 1020, x: 191, y: 512 },
        ],
      }),
    ),
    pathRef: shallowRef<SVGPathElement | null>(null),
    start: vi.fn(),
    select: vi.fn(),
    cancelSelection: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(() => {
      if (!snapshot.value) {
        throw new Error('Restart requires an active snapshot');
      }
      snapshot.value = {
        ...snapshot.value,
        status: 'ready',
        clearedBalls: 0,
        remainingToSpawn: 50,
        balls: [],
        simulationMs: 0,
        pauseReason: null,
      };
    }),
  };
  pwaState = shallowRef<PwaState>({
    cache: 'ready',
    offline: false,
    standalone: false,
    installAvailable: true,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  });
  ports.pwa = {
    state: readonly(pwaState),
    canUpdate: () => false,
    openStatus: vi.fn(() => {
      pwaState.value = { ...pwaState.value, panel: 'status' };
    }),
    openInstall: vi.fn(),
    install: vi.fn(),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(),
    retry: vi.fn(),
    closePanel: vi.fn(() => {
      pwaState.value = { ...pwaState.value, panel: 'none' };
    }),
  };
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  stylesheet.remove();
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
function button(text: string) {
  const result = wrapper!
    .findAll('button')
    .find(
      (entry) => entry.text() === text && entry.isVisible() && !entry.element.closest('[inert]'),
    );
  expect(result, `active button ${text}`).toBeDefined();
  // The helper checks its matched real button with toBeDefined() before returning it.
  return result!;
}
async function openRestart() {
  await button('Restart game').trigger('click');
  await settled();
}

test('ready displays the default addition equation without an inline difficulty picker', async () => {
  snapshot.value = { ...snapshot.value!, status: 'ready', clearedBalls: 0, remainingToSpawn: 44 };
  await render();
  expect(wrapper!.get('.target-card').text().replace(/\s/g, '')).toContain('_+_=10');
  expect(wrapper!.text()).not.toContain('Add to make 10');
  expect(wrapper!.text()).not.toMatch(/New pair|Easy|Normal|Hard|Choose your level/);
  expect(wrapper!.findAll('select')).toHaveLength(0);
});

test('all three real SVG strokes use public geometry before a snapshot exists', async () => {
  snapshot.value = null;
  await render();
  const paths = wrapper!.findAll('path.track-edge, path.track-glass, path.track-highlight');
  expect(paths).toHaveLength(3);
  expect(paths.map((path) => path.attributes('d'))).toEqual(
    Array(3).fill(ports.game!.geometry.value.path),
  );
  // The test asserts all three real SVG strokes before reading paths[2]; the separate null snapshot does not remove public geometry.
  expect(ports.game!.pathRef.value).toBe(paths[2]!.element);
  expect(wrapper!.get('path.theme-track-material').attributes('d')).toBe(
    ports.game!.geometry.value.path,
  );
});

test('decoration coordinates consume the same start/end anchors', async () => {
  await render();
  expect(getComputedStyle(wrapper!.get('.game-stack').element).position).toBe('relative');
  function position(selector: string) {
    const style = getComputedStyle(wrapper!.get(selector).element);
    return [Number.parseFloat(style.left), Number.parseFloat(style.top)];
  }
  expect(position('.theme-entrance')).toEqual([0, 152]);
  expect(position('.theme-endpoint')).toEqual([147, 472]);
  expect(wrapper!.find('.abyss-label').exists()).toBe(false);
});

test('stable IDs preserve actual button nodes/text through movement, one ball and zero balls', async () => {
  snapshot.value = { ...snapshot.value!, status: 'running' };
  await render();
  const original = wrapper!.get('button[data-ball-id="102"]').element;
  snapshot.value = {
    ...snapshot.value!,
    balls: snapshot.value!.balls.slice(2).map((ball, i) => ({ ...ball, s: 2.8 + i * 56 })),
  };
  await settled();
  expect(wrapper!.get('button[data-ball-id="102"]').element).toBe(original);
  expect(wrapper!.get('button[data-ball-id="102"]').attributes('aria-label')).toBe(
    themeCopy.messages.en.game.ballLabel.replace('{value}', '2'),
  );
  // beforeEach supplies the explicit six-ball field; balls[0] is saved before replacing the list to verify the same surviving button identity.
  snapshot.value = { ...snapshot.value!, clearedBalls: 6, balls: [snapshot.value!.balls[0]!] };
  await settled();
  expect(wrapper!.findAll('button[data-ball-id]')).toHaveLength(1);
  expect(wrapper!.get('button[data-ball-id="102"]').isVisible()).toBe(true);
  snapshot.value = { ...snapshot.value!, balls: [] };
  await settled();
  expect(wrapper!.findAll('button[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('6');
  expect(wrapper!.get('.target-card strong').text()).toBe('10');
  expect(ports.game!.restart).not.toHaveBeenCalled();
});

test.each(['button', 'Escape'])(
  'restart opens setup directly and %s cancellation returns focus to start',
  async (method) => {
    await render();
    const geometry = ports.game?.geometry.value;
    await openRestart();
    expect(ports.game?.restart).toHaveBeenCalledTimes(1);
    expect(ports.game?.geometry.value).toBe(geometry);
    expect(snapshot.value).toMatchObject({ status: 'ready', clearedBalls: 0, target: 10 });
    expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
    expect(dialogTitle(wrapper)).toBe('Choose your game');
    const first = wrapper?.get<HTMLInputElement>('input[name="round-theme"]:checked');
    expect(document.activeElement).toBe(first?.element);
    const cancel = button('Cancel');
    await first?.trigger('keydown', { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel.element);
    await cancel.trigger('keydown', { key: 'Tab' });
    expect(document.activeElement).toBe(first?.element);
    if (method === 'button') {
      await cancel.trigger('click');
    } else {
      await wrapper?.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    }
    await settled();
    expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(0);
    expect(document.activeElement).toBe(button('Tap to start').element);
    expect(ports.game?.start).not.toHaveBeenCalled();
    expect(ports.game?.resume).not.toHaveBeenCalled();
  },
);

test('PWA takeover closes the restart chooser without starting a game', async () => {
  await render();
  await openRestart();
  pwaState.value = { ...pwaState.value, panel: 'install' };
  await settled();
  expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
  expect(wrapper?.get('[role="dialog"]').text()).toContain('Install MATH-POP');
  await button('Back').trigger('click');
  await settled();
  expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
  expect(dialogTitle(wrapper, '.app-status-dialog')).toBe('App status');
  expect(document.activeElement).toBe(wrapper?.get('[data-install]').element);
  await button('Close').trigger('click');
  await settled();
  expect(wrapper?.find('[role="dialog"]').exists()).toBe(false);
  expect(document.activeElement).toBe(wrapper?.get('.app-status-button').element);
  expect(ports.game?.restart).toHaveBeenCalledTimes(1);
  expect(ports.game?.start).not.toHaveBeenCalled();
  expect(ports.game?.resume).not.toHaveBeenCalled();
});

test('hidden/visible leaves the restarted round in setup without drawing', async () => {
  await render();
  await openRestart();
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  for (const state of ['hidden', 'visible'] as const) {
    visibility.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
    await settled();
    expect(dialogTitle(wrapper)).toBe('Choose your game');
  }
  expect(ports.game?.restart).toHaveBeenCalledTimes(1);
  expect(ports.game?.resume).not.toHaveBeenCalled();
  expect(ports.game?.start).not.toHaveBeenCalled();
  expect(snapshot.value?.status).toBe('ready');
});
