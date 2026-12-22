import { dialogTitle } from '../../../../fixtures/shared/dialog-title';
import themeCopy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';
import {
  reactiveGeometry,
  type ReactiveGamePort,
} from '../../../../fixtures/games/number-queue/rule-track-model';
import { createAppI18n } from '@/i18n';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { nextTick, readonly, shallowRef, type ShallowRef } from 'vue';
import App from '@/app/App.vue';
import type { usePwa } from '@/services/pwa';
import type { GameSnapshot } from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { PwaState } from '@/pwa/types';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  game: GamePort | undefined;
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: PwaPort | undefined;
}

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
let wrapper: VueWrapper | undefined;
function field(values: readonly number[], firstId = 100) {
  return values.map((value, i) => ({ id: firstId + i, value, s: i * 56 }));
}
function ready(): GameSnapshot {
  return {
    ...{ entryOffset: null },
    status: 'ready',
    ...{ theme: 'forest' as const, penalty: null },
    ...{ operation: 'add' as const },
    target: 10,
    totalBalls: 50,
    remainingToSpawn: 44,
    clearedBalls: 0,
    selectedId: null,
    balls: field([1, 9, 2, 8, 3, 7]),
    simulationMs: 0,
    inputLocked: false,
    feedback: { id: 0, kind: 'idle', left: null, right: null, ballIds: [] },
    pauseReason: null,
    dangerIntensity: 0,
  };
}

beforeEach(() => {
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use.
  snapshot = shallowRef<GameSnapshot | null>(ready());
  ports.game = {
    snapshot: readonly(snapshot),
    geometry: reactiveGeometry({
      path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 250 A 50 50 0 0 1 250 512 H 191',
      start: { x: 100, y: 212 },
      end: { x: 191, y: 512 },
    }),
    // Public port fixture only: native geometry/motion is independently browser-tested.
    track: readonly(
      shallowRef({
        length: 640,
        points: [
          { s: 0, x: 100, y: 212 },
          { s: 640, x: 191, y: 512 },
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
      snapshot.value = { ...ready(), balls: field([1, 9, 2, 8, 3, 7], 300) };
    }),
  };
  const pwaState = shallowRef<PwaState>({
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
    openStatus: vi.fn(),
    openInstall: vi.fn(),
    install: vi.fn(),
    closePanel: vi.fn(),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(),
    retry: vi.fn(),
  };
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
});

async function settled() {
  await nextTick();
  await nextTick();
}
// The mapped queries run after awaited render() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render(overrides: Partial<GameSnapshot> = {}) {
  snapshot.value = { ...snapshot.value!, ...overrides };
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
}

test('HUD DOM reads fixed _ + _ = 10 with right-hand result, with selected operands', async () => {
  await render();
  function equation() {
    return wrapper!.get('.target-card').text().replace(/\s/g, '');
  }
  expect(equation()).toContain('_+_=10');
  snapshot.value = {
    ...snapshot.value!,
    status: 'running',
    selectedId: 100,
    feedback: { id: 1, kind: 'selected', left: 1, right: null, ballIds: [100] },
  };
  await settled();
  expect(equation()).toContain('1+_=10');
  expect(wrapper!.findAll('.target-card input, .target-card button, select')).toHaveLength(0);
});

test.each([
  { name: 'ready', values: [1, 9, 2, 8, 3, 7], stock: 44, clearedBalls: 0, expected: 50 },
  { name: 'normal birth', values: [5, 1, 9, 2, 8, 3, 7], stock: 43, clearedBalls: 0, expected: 50 },
  { name: 'one matched pair', values: [2, 8, 3, 7], stock: 44, clearedBalls: 2, expected: 48 },
])('cleared progress consumes the authoritative ports in $name', async (example) => {
  await render({
    balls: field(example.values),
    remainingToSpawn: example.stock,
    clearedBalls: example.clearedBalls,
  });
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe(
    String(example.clearedBalls),
  );
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('50');
});

test('real SFC displays the supplied incorrect addition without recomputing it', async () => {
  await render({
    status: 'running',
    balls: field([1, 4, 7, 9, 6, 3]),
    feedback: {
      id: 1,
      kind: 'incorrect',
      left: 4,
      right: 7,
      ballIds: [101, 102],
    },
  });
  expect(wrapper!.get('.target-equation').text().replace(/\s/g, '')).toBe('4+7≠10');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('0');
});

test('atomic six-ball refill stays in the same round without a win or reset', async () => {
  await render({
    status: 'running',
    balls: field([2, 7, 5, 8, 1, 6], 200),
    remainingToSpawn: 38,
    clearedBalls: 6,
  });
  expect(wrapper!.findAll('[role="dialog"]')).toHaveLength(0);
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(6);
  expect(wrapper!.text()).not.toContain('More balls are coming');
  expect(ports.game!.restart).not.toHaveBeenCalled();
  expect(ports.game!.start).not.toHaveBeenCalled();
  expect(ports.game!.resume).not.toHaveBeenCalled();
});

test('exhausted stock with live balls has no NEXT row and remains playable', async () => {
  await render({
    status: 'running',
    balls: field([5, 2, 8, 5]),
    remainingToSpawn: 0,
    clearedBalls: 46,
  });
  expect.soft(wrapper!.text()).not.toContain('ALL BALLS OUT');
  expect.soft(wrapper!.findAll('progress')).toHaveLength(0);
  expect(wrapper!.findAll('[role="dialog"]')).toHaveLength(0);
  expect(wrapper!.find('button[data-ball-id]').attributes('disabled')).toBeUndefined();
  expect(wrapper!.text()).not.toContain('Clear the track!');
});

test('one unspawned ball shows finite total without any countdown row', async () => {
  await render({
    status: 'running',
    balls: field([2, 8, 5]),
    remainingToSpawn: 1,
    clearedBalls: 46,
  });
  expect(wrapper!.text()).not.toContain('LAST BALL NEXT');
  expect(wrapper!.findAll('progress, .next-ball')).toHaveLength(0);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('46');
});

test('loss with unspawned stock keeps necessary terminal copy without a NEXT row', async () => {
  await render({
    status: 'gameOver',
    balls: field([1, 4, 7, 9, 6, 3, 2, 8, 5, 5]),
    remainingToSpawn: 6,
    clearedBalls: 34,
  });
  expect.soft(wrapper!.text()).not.toContain('ROUND ENDED');
  expect.soft(wrapper!.text()).not.toContain('ALL BALLS OUT');
  expect.soft(wrapper!.findAll('progress')).toHaveLength(0);
  expect(wrapper!.findAll('[role="dialog"]')).toHaveLength(1);
  expect(dialogTitle(wrapper)).toBe(themeCopy.messages.en.game.lostTitle);
});

test('explicit won opens one victory dialog and Play again returns safe ready focus', async () => {
  await render({
    status: 'won',
    balls: [],
    remainingToSpawn: 0,
    clearedBalls: 50,
  });
  expect(wrapper!.findAll('[role="dialog"]')).toHaveLength(1);
  const dialog = wrapper!.get('[role="dialog"]');
  expect(dialogTitle(wrapper)).toBe('All cleared!');
  expect(dialog.text()).toContain(themeCopy.messages.en.game.wonBody.replace('{total}', '50'));
  expect(dialog.find('.result-score').exists()).toBe(false);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('50');
  const actions = dialog.findAll('button');
  expect(actions).toHaveLength(1);
  // The won state renders a terminal action which is checked to be the Replay action; restart returns the ready Start button. The final find has no separate defined check, so existence rests on the post-restart ready-DOM contract under test.
  expect(actions[0]!.text()).toBe('Play again');
  expect(document.activeElement).toBe(actions[0]!.element);
  const geometry = ports.game!.geometry.value;
  await actions[0]!.trigger('click');
  await settled();
  await settled();
  expect(ports.game!.restart).toHaveBeenCalledTimes(1);
  expect(ports.game!.geometry.value).toBe(geometry);
  expect(snapshot.value).toMatchObject({
    status: 'ready',
    clearedBalls: 0,
    totalBalls: 50,
    remainingToSpawn: 44,
  });
  expect(wrapper!.findAll('[role="dialog"]')).toHaveLength(0);
  const start = wrapper!.findAll('button').find((button) => button.text() === 'Tap to start')!;
  expect(document.activeElement).toBe(start.element);
  expect(ports.game!.start).not.toHaveBeenCalled();
});
