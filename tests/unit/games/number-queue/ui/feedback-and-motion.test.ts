import { themeStyles } from '../../../../fixtures/games/number-queue/game-styles';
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
import type {
  Feedback,
  GameSnapshot,
} from '../../../../fixtures/games/number-queue/speed-progress-model';
import type { PwaState } from '@/pwa/types';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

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
let pwaState: ShallowRef<PwaState>;
let wrapper: VueWrapper | undefined;
let isReducedMotion = false;
function field(values = [7, 1, 4, 3, 5, 6], firstId = 100) {
  return values.map((value, i) => ({ id: firstId + i, value, s: i * 56 }));
}
function feedback(overrides: Partial<Feedback> = {}): Feedback {
  return {
    id: 0,
    kind: 'idle',
    left: null,
    right: null,
    ballIds: [],
    ...overrides,
  };
}
function ready(): GameSnapshot {
  return {
    ...{ entryOffset: null },
    status: 'ready',
    ...{ theme: 'forest' as const, penalty: null },
    ...{ operation: 'add' as const },
    target: 10,
    clearedBalls: 0,
    totalBalls: 50,
    remainingToSpawn: 44,
    balls: field(),
    selectedId: null,
    simulationMs: 0,
    inputLocked: false,
    feedback: feedback(),
    pauseReason: null,
    dangerIntensity: 0,
  };
}
function correct(id = 2): Partial<GameSnapshot> {
  return {
    status: 'running',
    clearedBalls: 2,
    selectedId: null,
    balls: field().filter(({ id }) => id !== 100 && id !== 103),
    feedback: feedback({
      id,
      kind: 'correct',
      left: 7,
      right: 3,
      ballIds: [100, 103],
    }),
  };
}
function incorrect(id = 2): Partial<GameSnapshot> {
  return {
    status: 'running',
    selectedId: null,
    feedback: feedback({ id, kind: 'incorrect', left: 7, right: 5, ballIds: [100, 104] }),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  isReducedMotion = false;
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use.
  snapshot = shallowRef<GameSnapshot | null>(ready());
  pwaState = shallowRef<PwaState>({
    cache: 'ready',
    offline: false,
    standalone: false,
    installAvailable: true,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  });
  ports.game = {
    snapshot: readonly(snapshot),
    geometry: reactiveGeometry({
      path: 'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 250 A 50 50 0 0 1 250 512 H 191',
      start: { x: 100, y: 212 },
      end: { x: 191, y: 512 },
    }),
    // Public geometry port only. Native SVG and flight endpoints need real-browser acceptance.
    track: readonly(
      shallowRef({
        length: 489 + 150 * Math.PI,
        points: [
          { s: 0, x: 100, y: 212 },
          { s: 489 + 150 * Math.PI, x: 191, y: 512 },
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
      snapshot.value = { ...ready(), balls: field(undefined, 300) };
    }),
  };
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
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion') && isReducedMotion,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rect = this.matches('.target-equation') ? [16, 60, 264, 60] : [0, 0, 360, 640];
    // Both local rect branches are four explicit [x,y,width,height] values; the returned mock supplies all DOMRect coordinates, dimensions and toJSON.
    const [x, y, width, height] = rect as [x: number, y: number, width: number, height: number];
    return {
      x,
      y,
      left: x,
      top: y,
      width,
      height,
      right: x + width,
      bottom: y + height,
      toJSON: () => ({ x, y, width, height }),
    } as DOMRect;
  });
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
async function render(overrides: Partial<GameSnapshot> = {}) {
  snapshot.value = { ...snapshot.value!, ...overrides };
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
}
async function publish(overrides: Partial<GameSnapshot>) {
  snapshot.value = { ...snapshot.value!, ...overrides };
  await settled();
}
function equation() {
  return wrapper!.get('.target-equation').text().replace(/\s/g, '');
}
function flights() {
  return wrapper!.findAll('[data-score-flight]');
}
function highlights() {
  return wrapper!.findAll('.progress-pulse, .progress-static');
}
function errors() {
  return wrapper!.findAll('[data-error-active]');
}
function expectWrongPair(expectedIds: readonly string[]): void {
  expect(document.querySelector('.target-card.is-error')).not.toBeNull();
  const marked = document.querySelectorAll('.ball-inner.is-error');
  const ids = Array.from(marked, (node) => node.closest('button')?.dataset.ballId);
  expect(ids).toHaveLength(expectedIds.length);
  expect(ids).toEqual(expect.arrayContaining([...expectedIds]));
}
async function success(id = 2) {
  await publish(correct(id));
  expect(equation()).toBe('7+3=10');
}

test('real SFC fills selected operands and uses structured results after their balls disappear', async () => {
  await render({ status: 'running' });
  expect(equation()).toBe('_+_=10');
  await publish({
    selectedId: 103,
    feedback: feedback({ id: 1, kind: 'selected', left: 3, ballIds: [103] }),
  });
  expect(equation()).toBe('3+_=10');
  await success();
  expect(wrapper!.find('[data-ball-id="100"]').exists()).toBe(false);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(equation()).toBe('7+3=10');
  expect(ports.game!.cancelSelection).not.toHaveBeenCalled();
});

test('wrong operands show persistent inequality and preserve cleared progress and ball positions', async () => {
  await render({ status: 'running' });
  const positions = wrapper!.findAll('.ball-position').map((node) => node.attributes('style'));
  await publish(incorrect());
  expect(equation()).toBe('7+5≠10');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('0');
  expect(wrapper!.findAll('.ball-position').map((node) => node.attributes('style'))).toEqual(
    positions,
  );
  expect(wrapper!.findAll('.ball')).toHaveLength(6);
  await vi.advanceTimersByTimeAsync(2000);
  expect(equation()).toBe('7+5≠10');
});

test('new selection replaces the old right operand; Escape delegates cancellation once', async () => {
  await render({ status: 'running' });
  await success();
  await publish({
    selectedId: 101,
    feedback: feedback({ id: 3, kind: 'selected', left: 1, ballIds: [101] }),
  });
  expect(equation()).toBe('1+_=10');
  expect(flights()).toHaveLength(0);
  await wrapper!.get('main').trigger('keydown', { key: 'Escape' });
  expect(ports.game!.cancelSelection).toHaveBeenCalledTimes(1);
  await publish({ selectedId: null, feedback: feedback({ id: 4 }) });
  expect(equation()).toBe('_+_=10');
});

test.each([
  { name: 'ready', stock: 44, balls: field(), clearedBalls: 0, count: 50 },
  { name: 'one removal', stock: 44, balls: field([1, 4, 5, 6]), clearedBalls: 2, count: 48 },
  { name: 'atomic batch', stock: 38, balls: field(undefined, 200), clearedBalls: 6, count: 44 },
  { name: 'tail two', stock: 0, balls: field([1, 9]), clearedBalls: 48, count: 2 },
])(
  'authoritative cleared progress is shown for $name without duplicate remaining or NEXT',
  async (item) => {
    await render({
      remainingToSpawn: item.stock,
      balls: item.balls,
      clearedBalls: item.clearedBalls,
    });
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe(
      String(item.clearedBalls),
    );
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('50');
    expect(wrapper!.find('.balls-left').exists()).toBe(false);
    expect(
      wrapper!.findAll('progress, .next-ball, .feedback, .danger, .instructions, .abyss-label'),
    ).toHaveLength(0);
    expect(wrapper!.text()).not.toMatch(
      /MAKE TEN|Add to make|NEXT|ALL BALLS OUT|ROUND ENDED|Careful|Try again!/,
    );
    expect(wrapper!.findAll('.target-card input, .target-card button, select')).toHaveLength(0);
  },
);

test.each([
  ['--nq-progress-pulse-duration', '140ms'],
  ['--nq-error-shake-duration', '180ms'],
])('the game world provides %s without changing the document root', async (property, value) => {
  await render({ status: 'running' });
  const world = document.querySelector<HTMLElement>('.game-world');
  expect(world?.style.getPropertyValue(property)).toBe(value);
  expect(document.documentElement.style.getPropertyValue(property)).toBe('');
});

test('one new success id highlights once for 140 ms without deferring progress or locking inputs', async () => {
  await render({ status: 'running' });
  await success();
  expect(highlights()).toHaveLength(1);
  expect(flights()).toHaveLength(0);
  // The success highlight list is asserted to have exactly one item before index zero is saved for animationend.
  const card = highlights()[0]!.element;
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
  expect(wrapper!.get('.ball').attributes('disabled')).toBeUndefined();
  await wrapper!.get('.ball').trigger('click');
  expect(ports.game!.select).toHaveBeenCalledTimes(1);
  await publish({ simulationMs: 16 });
  expect(highlights()[0]!.element).toBe(card);
  await vi.advanceTimersByTimeAsync(139);
  expect(highlights()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(highlights()).toHaveLength(0);
  await publish({ simulationMs: 32 });
  expect(highlights()).toHaveLength(0);
  expect(equation()).toBe('7+3=10');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
});

test('an old animationend or 140 ms deadline cannot clear a later success generation', async () => {
  await render({ status: 'running' });
  await success();
  expect(highlights()).toHaveLength(1);
  // The highlight list is asserted to have one item before its first element is saved; that saved node is intentionally reused for the stale-generation event check.
  const card = highlights()[0]!.element;
  await vi.advanceTimersByTimeAsync(100);
  await publish({
    ...correct(4),
    clearedBalls: 4,
    feedback: feedback({ id: 4, kind: 'correct', left: 4, right: 6, ballIds: [102, 105] }),
    balls: field().filter(({ id }) => id === 101 || id === 104),
  });
  expect(highlights()).toHaveLength(1);
  card.dispatchEvent(new Event('animationend', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(40);
  expect(highlights()).toHaveLength(1);
  expect(equation()).toBe('4+6=10');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('4');
  await vi.advanceTimersByTimeAsync(100);
  expect(highlights()).toHaveLength(0);
  expect(equation()).toBe('4+6=10');
});

test('error shakes only equation and the two ball inner layers for 180 ms', async () => {
  await render({ status: 'running' });
  const positions = wrapper!.findAll('.ball-position').map((node) => node.attributes('style'));
  await publish(incorrect());
  expect(equation()).toBe('7+5≠10');
  expect(wrapper!.get('.target-equation').attributes('data-error-active')).toBeDefined();
  const active = wrapper!.findAll('.ball-inner[data-error-active]');
  expect(active).toHaveLength(2);
  // active contains real ball-inner layers inside NumberBall button shells in this running fixture; closest(button) refers to those author shells, not the inert example decorations.
  expect(
    active.map((node) => node.element.closest('button')!.getAttribute('data-ball-id')).sort(),
  ).toEqual(['100', '104']);
  expect(
    wrapper!.findAll('.ball-position[data-error-active], .ball[data-error-active]'),
  ).toHaveLength(0);
  expect(wrapper!.findAll('.ball-position').map((node) => node.attributes('style'))).toEqual(
    positions,
  );
  await vi.advanceTimersByTimeAsync(179);
  expect(errors()).toHaveLength(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(errors()).toHaveLength(0);
  expect(equation()).toBe('7+5≠10');
});

test.each(['pause', 'pwa', 'update', 'hidden', 'resize', 'scroll', 'restart', 'terminal'] as const)(
  '%s invalidates progress highlight; returning to the same held result never replays it',
  async (cause) => {
    await render({ status: 'running' });
    await success();
    expect(highlights()).toHaveLength(1);
    if (cause === 'pause') {
      await publish({ status: 'paused', pauseReason: 'manual' });
    }
    if (cause === 'pwa') {
      pwaState.value = { ...pwaState.value, panel: 'install' };
      await settled();
    }
    if (cause === 'update') {
      pwaState.value = { ...pwaState.value, updating: true };
      await settled();
    }
    if (cause === 'hidden') {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      await settled();
    }
    if (cause === 'resize' || cause === 'scroll') {
      window.dispatchEvent(new Event(cause));
      await settled();
    }
    if (cause === 'restart') {
      ports.game!.restart();
      await settled();
    }
    if (cause === 'terminal') {
      await publish({ status: 'gameOver' });
    }
    expect(highlights()).toHaveLength(0);
    if (cause !== 'restart') {
      expect(equation()).toBe('7+3=10');
    } else {
      expect(equation()).toBe('_+_=10');
    }
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    pwaState.value = { ...pwaState.value, panel: 'none', updating: false };
    await publish({ status: cause === 'restart' ? 'ready' : 'running', pauseReason: null });
    await vi.advanceTimersByTimeAsync(1000);
    expect(highlights()).toHaveLength(0);
  },
);

test('only a measured width change invalidates active and pending cues on observer notifications', async () => {
  let width = 320;
  vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(
    () => new DOMRect(0, 0, width, 640),
  );
  const observe = vi.fn();
  const disconnect = vi.fn();
  const observer = vi.fn(function (_notify: () => void) {
    return { observe, disconnect };
  });
  vi.stubGlobal('ResizeObserver', observer);
  await render({ status: 'running' });
  const frame = document.querySelector<HTMLElement>('.game-frame');
  function scale(): number {
    return Number(frame?.style.getPropertyValue('--game-scale'));
  }
  expect(observe).toHaveBeenCalledWith(frame);
  expect(scale()).toBeCloseTo(320 / 360);
  const notify = observer.mock.calls[0]?.[0];
  if (!notify || !wrapper) {
    throw new Error('Expected the mounted board to observe its frame');
  }
  await success();
  for (const observedWidth of [320, 0]) {
    width = observedWidth;
    notify();
    await settled();
    expect(scale()).toBeCloseTo(320 / 360);
    expect(highlights()).toHaveLength(1);
  }
  width = 480;
  notify();
  await settled();
  expect(scale()).toBeCloseTo(480 / 360);
  expect(highlights()).toHaveLength(0);
  expect(equation()).toBe('7+3=10');

  // Change width before the pending decoration can resume after nextTick.
  const pending = publish(correct(3));
  width = 360;
  notify();
  await pending;
  expect(scale()).toBe(1);
  expect(highlights()).toHaveLength(0);
  wrapper.unmount();
  wrapper = undefined;
  expect(disconnect).toHaveBeenCalledOnce();
});

test('window resize measures without an observer and cancels pending feedback even at the same width', async () => {
  vi.stubGlobal('ResizeObserver', undefined);
  const events: EventTarget = window;
  const added = vi.spyOn(events, 'addEventListener');
  const removed = vi.spyOn(events, 'removeEventListener');
  await render({ status: 'running' });
  const frame = document.querySelector<HTMLElement>('.game-frame');
  if (!frame || !wrapper) {
    throw new Error('Expected a mounted board frame');
  }
  const measure = vi
    .spyOn(frame, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 420, 640));
  window.dispatchEvent(new Event('resize'));
  await settled();
  expect(Number(frame.style.getPropertyValue('--game-scale'))).toBeCloseTo(420 / 360);
  const pending = publish(correct());
  window.dispatchEvent(new Event('resize'));
  await pending;
  expect(highlights()).toHaveLength(0);
  expect(equation()).toBe('7+3=10');
  wrapper.unmount();
  wrapper = undefined;
  expect(measure).toHaveBeenCalled();
  const listeners = added.mock.calls.filter(([name]) => name === 'resize');
  expect(listeners.length).toBeGreaterThan(0);
  for (const [, listener] of listeners) {
    expect(removed.mock.calls.some(([name, fn]) => name === 'resize' && fn === listener)).toBe(
      true,
    );
  }
});

test('mounting a held correct result does not replay a historical reward', async () => {
  await render(correct());
  expect(equation()).toBe('7+3=10');
  expect(flights()).toHaveLength(0);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
});

test('simultaneous success and victory show one terminal dialog and restore start focus on replay', async () => {
  await render({ status: 'running', remainingToSpawn: 0, balls: field([7, 3]), clearedBalls: 48 });
  await publish({
    ...correct(),
    status: 'won',
    balls: [],
    remainingToSpawn: 0,
    clearedBalls: 50,
    feedback: feedback({
      id: 2,
      kind: 'correct',
      left: 7,
      right: 3,
      ballIds: [100, 101],
    }),
  });
  expect(equation()).toBe('7+3=10');
  expect(flights()).toHaveLength(0);
  const dialog = wrapper!.get('[role="dialog"]');
  expect(wrapper!.findAll('[role="dialog"]')).toHaveLength(1);
  expect(dialog.text()).toContain(themeCopy.messages.en.game.wonBody.replace('{total}', '50'));
  expect(dialog.find('.result-score').exists()).toBe(false);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('50');
  const actions = dialog.findAll('button');
  expect(actions).toHaveLength(1);
  // The test asserts one terminal action before actions[0]. Replay returns ready and the final lookup expects its Start button, without a separate defined check; that lookup tests the ready-DOM contract.
  expect(actions[0]!.text()).toBe('Play again');
  expect(document.activeElement).toBe(actions[0]!.element);
  await actions[0]!.trigger('click');
  await settled();
  expect(snapshot.value).toMatchObject({
    status: 'ready',
    totalBalls: 50,
    remainingToSpawn: 44,
    clearedBalls: 0,
  });
  expect(equation()).toBe('_+_=10');
  const start = wrapper!.findAll('button').find((node) => node.text() === 'Tap to start')!;
  expect(document.activeElement).toBe(start.element);
  expect(ports.game!.start).not.toHaveBeenCalled();
});

test('reduced motion keeps immediate progress and inequality with no flight or error transforms', async () => {
  isReducedMotion = true;
  await render({ status: 'running' });
  await success();
  expect(flights()).toHaveLength(0);
  expect(document.querySelector('.progress-card.progress-static')).not.toBeNull();
  expect(document.querySelector('.progress-pulse')).toBeNull();
  expect(equation()).toBe('7+3=10');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
  await publish({
    feedback: feedback({ id: 3, kind: 'incorrect', left: 1, right: 4, ballIds: [101, 102] }),
  });
  expect(equation()).toBe('1+4≠10');
  expectWrongPair(['101', '102']);
  expect(errors()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(2000);
  expect(equation()).toBe('1+4≠10');
  expectWrongPair(['101', '102']);
  expect(errors()).toHaveLength(0);
  await publish({
    selectedId: 104,
    feedback: feedback({ id: 4, kind: 'selected', left: 5, ballIds: [104] }),
  });
  expect(equation()).toBe('5+_=10');
  expect(document.querySelector('.target-card.is-error, .ball-inner.is-error')).toBeNull();
});

test('changing motion preferences stops the shake without clearing or replaying the error', async () => {
  const motion = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => motion);
  await render({ status: 'running' });
  await publish(incorrect());
  expect(errors()).toHaveLength(3);
  for (const matches of [true, false]) {
    motion.matches = matches;
    motion.dispatchEvent(Object.assign(new Event('change'), { matches }));
    await settled();
    expect(errors()).toHaveLength(0);
    expect(equation()).toBe('7+5≠10');
    expectWrongPair(['100', '104']);
  }
});

test('unmount disposes decoration deadlines without calling game commands', async () => {
  await render({ status: 'running' });
  await success();
  expect(highlights()).toHaveLength(1);
  wrapper!.unmount();
  wrapper = undefined;
  await vi.advanceTimersByTimeAsync(1000);
  expect(document.querySelectorAll('.progress-pulse,.progress-static')).toHaveLength(0);
  expect(ports.game!.cancelSelection).not.toHaveBeenCalled();
  expect(ports.game!.pause).not.toHaveBeenCalled();
  expect(ports.game!.restart).not.toHaveBeenCalled();
});

function color(node: Element, property: 'stroke' | 'fill' | 'opacity') {
  let value = (
    node.getAttribute(property) || getComputedStyle(node).getPropertyValue(property)
  ).trim();
  const variable = value.match(/^var\((--[\w-]+)(?:,\s*([^)]*))?\)$/);
  if (variable) {
    let current: Element | null = node;
    value = '';
    while (current && !value) {
      // The ancestor walk visits SVG and HTML style-bearing Elements. The cast is only an optional .style lookup and does not prove every ancestor is an HTMLElement. After the var() regex matches, capture 1 is the mandatory custom-property name; capture 2 remains optional.
      value = (current as HTMLElement).style?.getPropertyValue(variable[1]!)?.trim() || '';
      current = current.parentElement;
    }
    value ||= variable[2] || '';
  }
  if (property === 'opacity') {
    return Number(value);
  }
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}
function mix(safe: string, danger: string, intensity: number) {
  const channels = [1, 3, 5].map((offset) =>
    Math.round(
      Number.parseInt(safe.slice(offset, offset + 2), 16) * (1 - intensity) +
        Number.parseInt(danger.slice(offset, offset + 2), 16) * intensity,
    ),
  );
  return `rgb(${channels.join(', ')})`;
}

test('all track strokes and inline abyss share supplied continuous danger colors and immediately revert', async () => {
  const stylesheet = document.createElement('style');
  stylesheet.textContent = themeStyles;
  document.head.append(stylesheet);
  try {
    await render({ status: 'running' });
    const before = wrapper!.findAll('.ball-position').map((node) => node.attributes('style'));
    const path = ports.game!.geometry.value.path;
    // Each publish replaces the same reactive snapshot; finish the rendered color/position assertions before the next intensity update.
    for (const intensity of [0, 0.5, 1, 0]) {
      await publish({ dangerIntensity: intensity });
      const endpoint = wrapper!.find('.theme-endpoint');
      expect(endpoint.exists()).toBe(true);
      expect(endpoint.get('img').attributes('src')).toBeTruthy();
      for (const [selector, safe, danger] of [
        ['.track-edge', '#71965B', '#D66A75'],
        ['.track-glass', '#E8ECC4', '#FFE1DB'],
        ['.track-highlight', '#FFFFED', '#FFFAE8'],
      ]) {
        // Each literal track-color row contains exactly selector, safe and danger strings; the loop does not consume external variable-length rows.
        const stroke = wrapper!.get(selector!);
        expect(stroke.attributes('d')).toBe(path);
        expect(color(stroke.element, 'stroke')).toBe(mix(safe!, danger!, intensity));
      }
      // Use the forest palette as a reference independent of the component.
      expect(color(endpoint.get('.theme-danger ellipse').element, 'stroke')).toBe(
        mix('#FFD13B', '#F27564', intensity),
      );
      expect(color(endpoint.get('.theme-danger').element, 'opacity')).toBe(intensity);
      expect(wrapper!.findAll('.ball-position').map((node) => node.attributes('style'))).toEqual(
        before,
      );
      expect(wrapper!.findAll('img.abyss, .danger')).toHaveLength(0);
      expect(ports.game!.select).not.toHaveBeenCalled();
    }
  } finally {
    stylesheet.remove();
  }
});

test.each([
  ['src/assets/logo.svg', 'b34a74f47c100b17727238a033af5cb124e5f819b902a4ccd1044a2cbf18aa4e'],
])('runtime %s matches the reference asset hash', (runtime, hash) => {
  expect(existsSync(runtime)).toBe(true);
  const bytes = readFileSync(runtime);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(hash);
});

test('the logo exposes the accessible name MATH-POP', async () => {
  await render();
  const image = wrapper!.find('img[alt="MATH-POP"]');
  const inline = wrapper!.find(
    '.wordmark svg[aria-label="MATH-POP"], svg.wordmark[aria-label="MATH-POP"]',
  );
  expect(image.exists() || inline.exists()).toBe(true);
  if (image.exists()) {
    expect(image.attributes('src')).toContain('logo.svg');
  }
  if (inline.exists()) {
    expect(inline.findAll('path').length).toBeGreaterThan(0);
  }
});
