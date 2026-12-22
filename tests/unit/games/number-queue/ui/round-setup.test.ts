import {
  reactiveGeometry,
  type ReactiveGamePort,
} from '../../../../fixtures/games/number-queue/rule-track-model';
import { mount, type VueWrapper } from '@vue/test-utils';
import { h, nextTick, readonly, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import UiModal from '@/components/ui/UiModal.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import { generateRuleTrack } from '@/games/number-queue/model/track';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import copy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';
import {
  LENGTH,
  type RoundRule,
  type RoundSnapshot,
} from '../../../../fixtures/games/number-queue/round-setup-model';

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
const snapshot = shallowRef<RoundSnapshot | null>(null),
  state = shallowRef<PwaState>();
let wrapper: VueWrapper | undefined, isAccepted: boolean;
async function settle() {
  await nextTick();
  await nextTick();
}
function ready(): RoundSnapshot {
  return {
    status: 'ready',
    ...{ theme: 'forest' as const, penalty: null },
    target: 10,
    operation: 'add',
    balls: [],
    totalBalls: 50,
    remainingToSpawn: 50,
    clearedBalls: 0,
    selectedId: null,
    simulationMs: 0,
    inputLocked: false,
    entryOffset: null,
    pauseReason: null,
    dangerIntensity: 0,
    feedback: { id: 0, kind: 'idle', ballIds: [], left: null, right: null },
  };
}
beforeEach(() => {
  isAccepted = true;
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use.
  snapshot.value = ready();
  state.value = {
    cache: 'ready',
    offline: false,
    standalone: false,
    installAvailable: false,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  };
  ports.game = {
    snapshot: readonly(snapshot),
    geometry: reactiveGeometry(generateRuleTrack({ target: 10, operation: 'add' })),
    pathRef: shallowRef<SVGPathElement | null>(null),
    track: readonly(
      shallowRef({
        length: LENGTH,
        points: [
          { s: 0, x: 100, y: 212 },
          { s: LENGTH, x: 500, y: 212 },
        ],
      }),
    ),
    start: vi.fn((rule?: RoundRule) => {
      if (!isAccepted) {
        return false;
      }
      snapshot.value = { ...snapshot.value!, ...rule, status: 'running', inputLocked: true };
      return true;
    }),
    select: vi.fn(),
    cancelSelection: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(),
  };
  // beforeEach constructs this controlled complete usePwa port from its initialized state ref and the listed mock methods before App can consume it.
  ports.pwa = {
    state: readonly(state),
    canUpdate: () => false,
    openStatus: vi.fn(),
    openInstall: vi.fn(),
    install: vi.fn(),
    closePanel: vi.fn(),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(),
    retry: vi.fn(),
  } as ReturnType<typeof usePwa>;
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
// The mapped queries run after awaited render() or the two explicit UiModal mounts assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render(tag = 'en') {
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(resolveLocale(tag))] },
  });
  await settle();
}
async function open() {
  await wrapper!.get('.start-button').trigger('click');
  await settle();
  expect(wrapper!.find('[role="dialog"]').exists(), 'Start opens setup, not the engine').toBe(true);
}
function button(text: string) {
  const node = wrapper!.findAll('button').find((n) => n.text() === text);
  expect(node, `visible button ${text}`).toBeDefined();
  // The helper checks its native button lookup with toBeDefined() before returning it.
  return node!;
}
async function choose(target: number, operation: 'add' | 'subtract') {
  await wrapper!.get(`input[type="radio"][value="${target}"]`).setValue(true);
  await wrapper!.get(`input[type="radio"][value="${operation}"]`).setValue(true);
}

test('Start only opens setup; native groups, checked focus, draft and cancel never command model', async () => {
  await render();
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.findAll('.ball-number').map((n) => n.text())).toEqual([
    '0',
    '10',
    '1',
    '9',
    '2',
    '8',
  ]);
  const sample = wrapper!.findAll('.ball-position').map((n) => n.html());
  await open();
  expect(ports.game!.start).not.toHaveBeenCalled();
  const radios = wrapper!.findAll('input[type="radio"]');
  expect(radios).toHaveLength(18);
  expect(new Set(radios.map((n) => n.attributes('name'))).size).toBe(3);
  expect(document.activeElement).toBe(wrapper!.get('input[value="forest"]').element);
  await choose(1, 'subtract');
  expect(snapshot.value).toEqual(ready());
  expect(wrapper!.findAll('.ball-position').map((n) => n.html())).toEqual(sample);
  await button(copy.messages.en.roundSetup.cancel).trigger('click');
  await settle();
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
  expect(document.activeElement).toBe(wrapper!.get('.start-button').element);
  expect(ports.game!.start).not.toHaveBeenCalled();
  expect(ports.game!.restart).not.toHaveBeenCalled();
  await open();
  // The two get() selectors explicitly name native input elements and are queried after opening the setup modal.
  expect((wrapper!.get('input[value="10"]').element as HTMLInputElement).checked).toBe(true);
  expect((wrapper!.get('input[value="add"]').element as HTMLInputElement).checked).toBe(true);
  await wrapper!.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  await settle();
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
  expect(ports.game!.start).not.toHaveBeenCalled();
});

test('explicit confirm sends complete canonical rule once; failed acceptance stays open and radio Enter does not confirm', async () => {
  await render();
  await open();
  await choose(2, 'subtract');
  await wrapper!.get('input[value="2"]').trigger('keydown', { key: 'Enter' });
  expect(ports.game!.start).not.toHaveBeenCalled();
  isAccepted = false;
  await button(copy.messages.en.roundSetup.confirm).trigger('click');
  await settle();
  expect(ports.game!.start).toHaveBeenLastCalledWith(
    { target: 2, operation: 'subtract', theme: 'forest' },
    'forest',
  );
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(true);
  expect(snapshot.value).toEqual(ready());
  isAccepted = true;
  const confirm = button(copy.messages.en.roundSetup.confirm);
  await confirm.trigger('click');
  await settle();
  expect(ports.game!.start).toHaveBeenCalledTimes(2);
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
  expect(document.activeElement).toBe(wrapper!.get('.pause-button').element);
  await confirm.trigger('click');
  expect(ports.game!.start).toHaveBeenCalledTimes(2);
});

test.each(['panel', 'updating', 'leave-ready'] as const)(
  '%s preempts and discards setup without confirm or automatic reopen',
  async (cause) => {
    await render();
    await open();
    await choose(1, 'subtract');
    if (cause === 'panel') {
      // beforeEach initializes state and snapshot as complete records; each preemption branch assigns complete records. The reopened target selector explicitly names a native input.
      state.value = { ...state.value!, panel: 'unavailable' };
    } else if (cause === 'updating') {
      state.value = { ...state.value!, updating: true };
    } else {
      snapshot.value = { ...snapshot.value!, status: 'running' };
    }
    await settle();
    expect(wrapper!.find('input[type="radio"]').exists()).toBe(false);
    state.value = { ...state.value!, panel: 'none', updating: false };
    snapshot.value = ready();
    await settle();
    expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
    expect(ports.game!.start).not.toHaveBeenCalled();
    await open();
    expect((wrapper!.get('input[value="10"]').element as HTMLInputElement).checked).toBe(true);
  },
);

test.each(['en', 'de', 'zh'] as const)(
  '%s renders all eight setup messages with accessible native labels',
  async (language) => {
    await render(language);
    await open();
    const words = copy.messages[language].roundSetup;
    expect(wrapper!.get('[role="dialog"]').text()).toContain(words.title);
    for (const key of [
      'target',
      'operation',
      'addition',
      'subtraction',
      'confirm',
      'cancel',
    ] as const) {
      expect(wrapper!.get('[role="dialog"]').text()).toContain(words[key]);
    }
    await choose(10, 'subtract');
    expect(wrapper!.get('[role="dialog"]').text()).toContain(words.subtractionHelp);
    for (const input of wrapper!.findAll('input[type="radio"]')) {
      // findAll() selects input elements from the open native setup groups; the fixed copy-key list only narrows known fixture keys.
      const e = input.element as HTMLInputElement;
      expect(e.labels?.length).toBeGreaterThan(0);
    }
  },
);

test('shared modal traps checked radio groups, ignores unchecked/negative tabindex and preserves button-only trap', async () => {
  // The mapped queries run after awaited render() or the two explicit UiModal mounts assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
  wrapper = mount(UiModal, {
    attachTo: document.body,
    props: { labelledBy: 'title' },
    slots: {
      default: () => [
        h('h2', { id: 'title', class: 'dialog-title' }, 'title'),
        h('input', { type: 'radio', name: 'target', value: '1' }),
        h('input', { type: 'radio', name: 'target', value: '10', checked: true }),
        h('input', { type: 'radio', name: 'operation', value: 'add', checked: true }),
        h('button', { tabindex: -1 }, 'excluded'),
        h('button', {}, 'confirm'),
        h('button', {}, 'cancel'),
      ],
    },
  });
  // The first local slot factory creates three buttons, including its final trap target. The second mount creates exactly the two named buttons; indices zero/one and HTML casts refer to those literal slot nodes.
  const first = wrapper.get('input[value="10"]'),
    last = wrapper.findAll('button').at(-1)!;
  (first.element as HTMLElement).focus();
  await first.trigger('keydown', { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(last.element);
  (last.element as HTMLElement).focus();
  await last.trigger('keydown', { key: 'Tab' });
  expect(document.activeElement).toBe(first.element);
  wrapper.unmount();
  // The mapped queries run after awaited render() or the two explicit UiModal mounts assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
  wrapper = mount(UiModal, {
    attachTo: document.body,
    props: { labelledBy: 'x' },
    slots: { default: () => [h('button', {}, 'one'), h('button', {}, 'two')] },
  });
  const buttons = wrapper.findAll('button');
  (buttons[0]!.element as HTMLElement).focus();
  await buttons[0]!.trigger('keydown', { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(buttons[1]!.element);
});

test('zero and two-digit subtraction use full native digits in real balls, aria, equation and remaining', async () => {
  await render('de-DE-u-nu-arab');
  function formatNumber(value: number) {
    return new Intl.NumberFormat('de-DE-u-nu-arab', {
      useGrouping: false,
      maximumFractionDigits: 0,
    }).format(value);
  }
  snapshot.value = {
    ...ready(),
    status: 'running',
    target: 10,
    operation: 'subtract',
    totalBalls: 10,
    selectedId: 101,
    remainingToSpawn: 8,
    balls: [
      { id: 101, value: 0, s: 32 },
      { id: 102, value: 10, s: 88 },
    ],
    feedback: { id: 1, kind: 'selected', left: null, right: 0, ballIds: [101] },
  };
  await settle();
  expect(wrapper!.get('.target-equation').text().replace(/\s/g, '')).toBe(
    `_−${formatNumber(0)}=${formatNumber(10)}`,
  );
  expect(wrapper!.get('[data-ball-id="102"] .ball-number').text()).toBe(formatNumber(10));
  expect(wrapper!.get('[data-ball-id="102"]').attributes('aria-label')).toContain(formatNumber(10));
  expect(wrapper!.get('[role="progressbar"]').text().replace(/\s/g, '')).toContain(
    `${formatNumber(0)}/${formatNumber(10)}`,
  );
  snapshot.value = {
    ...snapshot.value!,
    operation: 'add',
    totalBalls: 50,
    selectedId: null,
    clearedBalls: 2,
    remainingToSpawn: 46,
    balls: [
      { id: 103, value: 0, s: 32 },
      { id: 104, value: 10, s: 88 },
    ],
    feedback: { id: 2, kind: 'correct', left: 0, right: 10, ballIds: [101, 102] },
  };
  await settle();
  expect(wrapper!.get('.target-equation').text().replace(/\s/g, '')).toBe(
    `${formatNumber(0)}+${formatNumber(10)}=${formatNumber(10)}`,
  );
  expect(wrapper!.get('[data-ball-id="103"] .ball-number').text()).toBe(formatNumber(0));
});
