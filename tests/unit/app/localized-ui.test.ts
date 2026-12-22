import { dialogTitle } from '../../fixtures/shared/dialog-title';
import { controller } from '../../fixtures/shared/pwa-controller';
import statusCopy from '../../fixtures/shared/status-copy.json';
import settingsCopy from '../../fixtures/shared/settings-copy.json';
import themeCopy from '../../fixtures/games/number-queue/themes-penalties-copy.json';
import {
  reactiveGeometry,
  type ReactiveGamePort,
} from '../../fixtures/games/number-queue/rule-track-model';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { nextTick, readonly, shallowRef } from 'vue';
import { readFileSync } from 'node:fs';
import App from '@/app/App.vue';
import added from '../../fixtures/games/number-queue/round-setup-copy.json';
import GameDialogs from '@/games/number-queue/GameDialogs.vue';
import PwaDialogs from '@/components/pwa/PwaDialogs.vue';
import AppStatusButton from '@/components/pwa/AppStatusButton.vue';
import type { usePwa } from '@/services/pwa';
import type { GameSnapshot } from '../../fixtures/games/number-queue/speed-progress-model';
import type { PwaPanel, PwaState } from '@/pwa/types';

type Locale = 'en' | 'zh' | 'de';
import {
  selection,
  type Selection,
  type Plugin as LocalePlugin,
} from '../../fixtures/games/number-queue/locale-catalogs-api';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  game: ReactiveGamePort | undefined;
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
  /** Mock call count, reset before each case. */
  gameCalls: number;
  /** Mock call count, reset before each case. */
  pwaCalls: number;
}

type Plugin = LocalePlugin;
// This is the committed frozen speed-progress-copy fixture with en/de/zh message trees; no network or user-supplied JSON enters this expected-copy value.
const approved = JSON.parse(
  readFileSync('tests/fixtures/games/number-queue/speed-progress-copy.json', 'utf8'),
) as {
  messages: Record<Locale, Record<string, unknown>>;
};
const modules = import.meta.glob<{ createAppI18n(locale: Selection): Plugin }>('@/i18n/index.ts');
// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({
  game: undefined,
  pwa: undefined,
  gameCalls: 0,
  pwaCalls: 0,
}));
vi.mock('@/games/number-queue/composables/useGame', () => ({
  useGame: () => {
    ports.gameCalls += 1;
    return ports.game;
  },
}));
vi.mock('@/services/pwa', () => ({
  usePwa: () => {
    ports.pwaCalls += 1;
    return ports.pwa;
  },
}));
const LOCALES: Locale[] = ['en', 'zh', 'de'] as const;
const snapshot = shallowRef<GameSnapshot | null>(null);
const state = shallowRef<PwaState>(pwaState());
let wrapper: VueWrapper | undefined;
let plugin: Plugin;
let selectedLocale: Locale;
function pwaState(overrides: Partial<PwaState> = {}): PwaState {
  return {
    cache: 'ready',
    offline: false,
    standalone: false,
    installAvailable: false,
    updateAvailable: false,
    updating: false,
    panel: 'none',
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
    totalBalls: 50,
    remainingToSpawn: 44,
    clearedBalls: 0,
    selectedId: null,
    simulationMs: 0,
    inputLocked: false,
    pauseReason: null,
    dangerIntensity: 0,
    balls: [4, 6, 1, 9, 8, 2].map((value, index) => ({ id: 101 + index, value, s: index * 56 })),
    feedback: { id: 0, kind: 'idle', left: null, right: null, ballIds: [] },
  };
}
beforeEach(() => {
  // beforeEach initializes this ref with the complete ready snapshot; the mapped non-null reads and mock callbacks only replace it with complete records before use.
  snapshot.value = ready();
  state.value = pwaState();
  ports.gameCalls = ports.pwaCalls = 0;
  ports.game = {
    snapshot: readonly(snapshot),
    geometry: reactiveGeometry({
      path: 'M 100 212 H 250',
      start: { x: 100, y: 212 },
      end: { x: 250, y: 212 },
    }),
    track: readonly(
      shallowRef({
        length: 1000,
        points: [
          { s: 0, x: 100, y: 212 },
          { s: 1000, x: 250, y: 212 },
        ],
      }),
    ),
    pathRef: shallowRef<SVGPathElement | null>(null),
    start: vi.fn(() => {
      snapshot.value = { ...snapshot.value!, status: 'running' };
      return true;
    }),
    select: vi.fn(),
    cancelSelection: vi.fn(),
    pause: vi.fn(() => {
      snapshot.value = { ...snapshot.value!, status: 'paused', pauseReason: 'manual' };
    }),
    resume: vi.fn(() => {
      snapshot.value = { ...snapshot.value!, status: 'running', pauseReason: null };
    }),
    restart: vi.fn(() => {
      snapshot.value = ready();
    }),
  };
  ports.pwa = {
    state: readonly(state),
    canUpdate: () => snapshot.value?.status === 'ready' && !state.value.updating,
    openStatus: vi.fn(() => {
      state.value = { ...state.value, panel: 'status' };
    }),
    openInstall: vi.fn(() => {
      state.value = { ...state.value, panel: 'unavailable' };
    }),
    closePanel: vi.fn(() => {
      state.value = { ...state.value, panel: 'none' };
    }),
    install: vi.fn(),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(),
    retry: vi.fn(),
  };
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
async function create(locale: string) {
  const loader = modules['/src/i18n/index.ts'];
  expect(loader, 'I18N real production factory must exist').toBeTypeOf('function');
  // The loader is checked to be a function before invocation. selection() resolves available catalog ids en/de/zh used by the frozen fixture, even when the requested number-locale tag is regional or falls back from an untranslated language.
  const { createAppI18n } = await loader!();
  expect(createAppI18n).toBeTypeOf('function');
  const selected = await selection(locale);
  plugin = createAppI18n(selected);
  selectedLocale = selected.catalog.id as Locale;
  return plugin;
}
async function settle() {
  await nextTick();
  await nextTick();
}
function flatten(value: Record<string, unknown>, prefix = ''): [key: string, text: string][] {
  return Object.entries(value).flatMap(([key, entry]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    // This branch accepts a truthy object from the committed nested message fixture before recursing with Object.entries; scalar leaves take the string branch.
    return entry && typeof entry === 'object'
      ? flatten(entry as Record<string, unknown>, path)
      : [[path, String(entry)]];
  });
}
// Expected translations are independent of the catalogs used by the mounted components.
function translated(english: string, values: Record<string, number> = {}) {
  const keys = [...flatten(approved.messages.en), ...flatten(statusCopy.en)].filter(
    ([, value]) => value === english,
  );
  expect(keys.length, `English baseline copy present: ${english}`).toBeGreaterThan(0);
  const expected = new Map([
    ...flatten(themeCopy.messages[selectedLocale]),
    ...flatten(statusCopy[selectedLocale]),
  ]);
  // The frozen baseline English leaf keys are present in every en/de/zh theme-copy message tree, verified for these exact fixture bytes. The earlier keys-length assertion finds the requested English text; interpolation parameters each have their own toBeDefined() check.
  return keys.map(([key]) =>
    expected.get(key)!.replace(/\{(\w+)\}/g, (_, parameter: string) => {
      expect(values[parameter], `independent interpolation ${key}.${parameter}`).toBeDefined();
      return String(values[parameter]);
    }),
  );
}
function copy(actual: string, english: string, values: Record<string, number> = {}) {
  expect(translated(english, values)).toContain(actual);
}
function expectDialogTitle(root: VueWrapper, titleId: string) {
  const dialog = root.get('[role="dialog"]');
  const id = dialog.attributes('aria-labelledby');
  expect(id).toBe(titleId);
  const title = dialog.get(`[id="${id}"]`);
  expect(title.element.tagName).toBe('H2');
  expect(title.classes()).toContain('dialog-title');
  expect(title.attributes('role')).toBeUndefined();
  return title;
}
function button(english: string) {
  const labels = translated(english);
  const found = wrapper!.findAll('button').find((node) => labels.includes(node.text()));
  expect(found, `real translated button ${english}`).toBeDefined();
  // button() checks the result of its real mounted button-text lookup with toBeDefined() before returning it.
  return found!;
}

test.each(LOCALES)(
  '%s real App localizes ready HUD, running aria and app status once',
  async (locale) => {
    // The mapped queries run after the local mount(App/PwaDialogs) statements assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
    wrapper = mount(App, { attachTo: document.body, global: { plugins: [await create(locale)] } });
    await settle();
    expect(ports.gameCalls).toBe(1);
    expect(ports.pwaCalls).toBe(1);
    copy(wrapper.get('.start-button').text(), 'Tap to start');
    expect(wrapper.get('[data-settings]').attributes('aria-label')).toBe(
      settingsCopy[locale].title,
    );
    // These get() queries address the real progressbar, app status button and ball 101; their component contracts explicitly supply aria-label. The test verifies their localized text rather than accepting unlabeled arbitrary nodes.
    copy(wrapper.get('[role="progressbar"]').attributes('aria-label')!, 'CLEARED');
    copy(
      wrapper.get('.landscape-note').text(),
      'Portrait works best. Scroll to see the whole game.',
    );
    const trigger = wrapper.get('.app-status-button');
    const label = statusCopy[locale].pwa.statusLabel.replace(
      '{status}',
      themeCopy.messages[locale].pwa.howToInstall,
    );
    expect(trigger.attributes('title')).toBe(label);
    expect(trigger.attributes('aria-label')).toBe(label);
    expect(wrapper.get('.target-equation').text().replace(/\s/g, '')).toBe('_+_=10');
    expect(wrapper.get('.wordmark').attributes('alt')).toBe('MATH-POP');
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('50');
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('0');
    await trigger.trigger('click');
    await settle();
    expectDialogTitle(wrapper, 'pwa-dialog-title');
    copy(dialogTitle(wrapper, '.dialog'), 'App status');
    copy(wrapper.get('.cache-status').text(), 'Ready for offline play');
    copy(button('How to install').text(), 'How to install');
    const help = button('How to install');
    help.element.focus();
    await help.trigger('click');
    await settle();
    copy(dialogTitle(wrapper, '.pwa-dialog'), 'Install from your browser');
    await wrapper.get('.pwa-dialog').trigger('keydown', { key: 'Escape' });
    await settle();
    expect(dialogTitle(wrapper, '.app-status-dialog')).toBe(statusCopy[locale].pwa.statusTitle);
    expect(document.activeElement).toBe(button('How to install').element);
    await wrapper.get('.app-status-dialog').trigger('keydown', { key: 'Escape' });
    await settle();
    expect(document.activeElement).toBe(trigger.element);
    expect(wrapper.findAll('[data-ball-id]')).toHaveLength(0);
    snapshot.value = { ...snapshot.value!, status: 'running' };
    await settle();
    copy(wrapper.get('.pause-button').text(), 'Pause');
    copy(wrapper.get('[data-ball-id="101"]').attributes('aria-label')!, 'Ball {value}', {
      value: 4,
    });
    expect(wrapper.findAll('[data-ball-id]')).toHaveLength(6);
  },
);

test.each(LOCALES)('%s keeps translated pause focus and restart actions', async (locale) => {
  // The mapped queries run after the local mount(App/PwaDialogs) statements assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [await create(locale)] } });
  await wrapper.get('.start-button').trigger('click');
  await settle();
  const confirm = wrapper
    .findAll('button')
    .find((n) => n.text() === added.messages[locale].roundSetup.confirm);
  expect(confirm).toBeDefined();
  // The localized setup confirm lookup has an explicit toBeDefined() assertion before its click; the mounted App captures the initialized public adapters.
  await confirm!.trigger('click');
  await wrapper.get('.pause-button').trigger('click');
  await settle();
  expect(ports.game!.pause).toHaveBeenCalledTimes(1);
  expect(wrapper.get('.game-world').attributes()).toHaveProperty('inert');
  expectDialogTitle(wrapper, 'game-dialog-title');
  copy(dialogTitle(wrapper, '.dialog'), 'Take a little break');
  copy(wrapper.get('.dialog p').text(), 'Your game is paused.');
  expect(document.activeElement).toBe(button('Keep playing').element);
  expect(wrapper.findAll('.dialog button')).toHaveLength(3);
  expect(wrapper.get('.app-status-button').attributes()).toHaveProperty('disabled');
  expect(wrapper.find('[data-install], [data-update]').exists()).toBe(false);
  expect(snapshot.value!.status).toBe('paused');
  expect(ports.game!.resume).not.toHaveBeenCalled();
  await button('Restart game').trigger('click');
  await settle();
  expect(dialogTitle(wrapper, '.round-setup-dialog')).toBe(added.messages[locale].roundSetup.title);
  expect(document.activeElement).toBe(wrapper.get('input[name="round-theme"]:checked').element);
  expect(ports.game!.restart).toHaveBeenCalledTimes(1);
  expect(snapshot.value!.status).toBe('ready');
  expect(wrapper.findComponent(GameDialogs).exists()).toBe(false);
  expect(ports.gameCalls).toBe(1);
  expect(ports.pwaCalls).toBe(1);
});

test.each(LOCALES)(
  '%s shows interpolated win, loss and localized cleared progress',
  async (locale) => {
    // The mapped queries run after the local mount(App/PwaDialogs) statements assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
    wrapper = mount(App, { attachTo: document.body, global: { plugins: [await create(locale)] } });
    snapshot.value = {
      ...ready(),
      status: 'won',
      remainingToSpawn: 0,
      balls: [],
      clearedBalls: 50,
    };
    await settle();
    expectDialogTitle(wrapper, 'game-dialog-title');
    copy(dialogTitle(wrapper, '.dialog'), 'All cleared!');
    copy(wrapper.get('.dialog-content p').text(), 'You popped all {total} balls.', { total: 50 });
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('50');
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('50');
    expect(wrapper.find('.result-score').exists()).toBe(false);
    copy(button('Play again').text(), 'Play again');
    snapshot.value = { ...ready(), status: 'gameOver', clearedBalls: 2 };
    await settle();
    expectDialogTitle(wrapper, 'game-dialog-title');
    copy(dialogTitle(wrapper, '.dialog'), 'Reached the abyss');
    copy(wrapper.get('.dialog-content p').text(), "Let's try again.");
    await button('Play again').trigger('click');
    expect(ports.game!.restart).toHaveBeenCalledTimes(1);
  },
);

const PWA_PANEL_CASES: {
  panel: Exclude<PwaPanel, 'none'>;
  title: string;
  body: string;
  primary: string;
  command: 'openStatus' | 'closePanel' | 'confirmUpdate' | 'install';
  secondary?: string;
}[] = [
  {
    panel: 'install',
    title: 'Install MATH-POP',
    body: 'Add the game to your home screen for easy play.',
    primary: 'Install',
    command: 'install',
    secondary: 'Back',
  },
  {
    panel: 'ios',
    title: 'Add to Home Screen',
    body: 'Open Share, then Add to Home Screen in Safari.',
    primary: 'Got it',
    command: 'closePanel',
    secondary: 'Back',
  },
  {
    panel: 'unavailable',
    title: 'Install from your browser',
    body: 'Look for Install app or Add to Home Screen in your browser menu. If neither is available, keep playing in this tab.',
    primary: 'Got it',
    command: 'closePanel',
    secondary: 'Back',
  },
  {
    panel: 'installed',
    title: 'Opened as an app',
    body: 'You can keep playing here.',
    primary: 'Back',
    command: 'openStatus',
  },
  {
    panel: 'update-confirm',
    title: 'Ready to update?',
    body: 'A new round will be ready after the update.',
    primary: 'Update now',
    command: 'confirmUpdate',
    secondary: 'Later',
  },
  {
    panel: 'other-tab',
    title: 'Another game tab is open',
    body: 'Close other game tabs, then try again.',
    primary: 'Check again',
    command: 'confirmUpdate',
    secondary: 'Later',
  },
  {
    panel: 'update-failed',
    title: 'The update did not finish',
    body: 'You can keep playing this version. Try again when you are online.',
    primary: 'Try again',
    command: 'confirmUpdate',
    secondary: 'Later',
  },
] as const;

test('one live PWA dialog translates only its visible panel across locale and panel changes', async () => {
  const i18n = await create('en');
  const translate = vi.spyOn(i18n.global, 't');
  const pwa = controller(pwaState({ panel: 'status' }));
  wrapper = mount(PwaDialogs, { props: { pwa }, global: { plugins: [i18n] } });
  const keys = new Map(
    [...flatten(themeCopy.messages.en), ...flatten(statusCopy.en)]
      .filter(([key]) => key.startsWith('pwa.') || key.startsWith('common.'))
      .map(([key, text]) => [text, key]),
  );
  function visibleCopy(...labels: string[]) {
    const expected = new Set(labels.map((label) => keys.get(label)));
    expect(expected).not.toContain(undefined);
    expect(new Set(translate.mock.calls.map(([key]) => key))).toEqual(expected);
    translate.mockClear();
  }
  visibleCopy('App status', 'Ready for offline play', 'How to install', 'Close');
  // Each transition and locale change must finish rendering before the next sample.
  for (const item of PWA_PANEL_CASES) {
    pwa.state.value = pwaState({ panel: item.panel });
    for (const locale of ['en', 'de', 'zh'] as const) {
      selectedLocale = locale;
      i18n.global.locale.value = locale;
      await nextTick();
      const actions = item.secondary ? [item.primary, item.secondary] : [item.primary];
      visibleCopy('Install & offline', item.title, item.body, ...actions);
      copy(dialogTitle(wrapper), item.title);
      copy(wrapper.get('.pwa-content p').text(), item.body);
      const buttons = wrapper.findAll('button');
      expect(buttons).toHaveLength(actions.length);
      buttons.forEach((node, index) => {
        expect(translated(actions[index] ?? '')).toContain(node.text());
      });
      expect(wrapper.get('[data-default-focus]').element).toBe(buttons.at(-1)?.element);
    }
    const dismiss = item.command === 'confirmUpdate' ? pwa.closePanel : pwa.openStatus;
    dismiss.mockClear();
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    expect(dismiss).toHaveBeenCalledOnce();
  }
  pwa.state.value = pwaState({ updating: true });
  await nextTick();
  visibleCopy('Updating…');
});

test.each(LOCALES)('%s all PWA panels translate copy and dispatch commands', async (locale) => {
  // Each panel shares wrapper and locale/plugin state; finish its click/update assertions and unmount before replacing it with the next panel.
  for (const item of PWA_PANEL_CASES) {
    // The mapped queries run after the local mount(App/PwaDialogs) statements assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
    const pwa = controller(pwaState({ panel: item.panel }));
    wrapper = mount(PwaDialogs, {
      props: { pwa },
      global: { plugins: [await create(locale)] },
    });
    expectDialogTitle(wrapper, 'pwa-dialog-title');
    copy(dialogTitle(wrapper), item.title);
    copy(wrapper.get('.pwa-context').text(), 'Install & offline');
    copy(wrapper.get('.pwa-content p').text(), item.body);
    const buttons = wrapper.findAll('button');
    const icons = {
      install: 'install',
      closePanel: 'check',
      openStatus: 'back',
      confirmUpdate: 'update',
    };
    const primary = icons[item.command];
    expect(buttons.map((node) => node.get('svg').attributes('data-icon'))).toEqual(
      item.secondary ? [primary, 'back'] : [primary],
    );
    // Each declared PWA panel renders its mandatory primary action at index zero; only rows with secondary copy access index one. The updating-only mount has no indexed button access.
    copy(buttons[0]!.text(), item.primary);
    await buttons[0]!.trigger('click');
    expect(pwa[item.command]).toHaveBeenCalledOnce();
    if (item.secondary) {
      copy(buttons[1]!.text(), item.secondary);
      await buttons[1]!.trigger('click');
      const command = item.secondary === 'Back' ? pwa.openStatus : pwa.closePanel;
      expect(command).toHaveBeenCalledOnce();
    }
    pwa.state.value = pwaState({ panel: item.panel, updating: true });
    await nextTick();
    copy(wrapper.get('[role="status"]').text(), 'Updating…');
    expect(
      wrapper.findAll('button').every((node) => node.attributes('disabled') !== undefined),
    ).toBe(true);
    wrapper.unmount();
    wrapper = undefined;
  }
  // The mapped queries run after the local mount(App/PwaDialogs) statements assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
  wrapper = mount(PwaDialogs, {
    props: { pwa: controller(pwaState({ updating: true })) },
    global: { plugins: [await create(locale)] },
  });
  const title = expectDialogTitle(wrapper, 'pwa-dialog-title');
  copy(dialogTitle(wrapper), 'Updating…');
  const status = title.get(':scope > span[role="status"]');
  copy(status.text(), 'Updating…');
  expect(status.attributes('id')).toBeTruthy();
  expect(title.attributes('aria-labelledby')).toBe(status.attributes('id'));
  expect(wrapper.findAll('button')).toHaveLength(0);
});

test.each(LOCALES)(
  '%s translates every status, cache, install and update state',
  async (locale) => {
    const texts = themeCopy.messages[locale].pwa;
    wrapper = mount(AppStatusButton, {
      props: { state: pwaState() },
      global: { plugins: [await create(locale)] },
    });
    for (const [options, text] of [
      [{ cache: 'error' }, texts.cacheNotReady],
      [{ updateAvailable: true }, texts.updateReady],
      [{ installAvailable: true }, texts.installGame],
      [{ standalone: true }, texts.installedTitle],
    ] as const) {
      await wrapper.setProps({ state: pwaState(options) });
      const label = statusCopy[locale].pwa.statusLabel.replace('{status}', text);
      expect(wrapper.attributes('title')).toBe(label);
      expect(wrapper.attributes('aria-label')).toBe(label);
    }
    wrapper.unmount();
    const pwa = controller(pwaState({ panel: 'status', cache: 'preparing' }));
    wrapper = mount(PwaDialogs, {
      props: { pwa },
      global: { plugins: [await create(locale)] },
    });
    copy(wrapper.get('.cache-status').text(), 'Preparing offline play…');
    pwa.state.value = pwaState({
      panel: 'status',
      cache: 'ready',
      offline: true,
      installAvailable: true,
      updateAvailable: true,
    });
    await nextTick();
    copy(wrapper.get('.cache-status').text(), 'Offline · ready to play');
    copy(button('Install game').text(), 'Install game');
    await button('Update ready').trigger('click');
    expect(pwa.requestUpdate).toHaveBeenCalledOnce();
    await button('Install game').trigger('click');
    expect(pwa.openInstall).toHaveBeenCalledOnce();
    pwa.state.value = pwaState({ panel: 'status', cache: 'error' });
    await nextTick();
    copy(wrapper.get('.cache-status').text(), 'Offline play is not ready');
    expect(wrapper.text()).toContain(texts.cacheFailedBody);
    await button('Try again').trigger('click');
    expect(pwa.retry).toHaveBeenCalledOnce();
    await button('Close').trigger('click');
    expect(pwa.closePanel).toHaveBeenCalledOnce();
  },
);

test.each(['de-CH', 'zh-DE', 'de-CN', 'de-DE-u-nu-arab', 'fr-FR'])(
  'actual progress component follows full native number locale %s',
  async (tag) => {
    snapshot.value = {
      ...ready(),
      status: 'won',
      remainingToSpawn: 0,
      balls: [],
      clearedBalls: 50,
    };
    // The mapped queries run after the local mount(App/PwaDialogs) statements assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
    wrapper = mount(App, { attachTo: document.body, global: { plugins: [await create(tag)] } });
    await settle();
    const expected = new Intl.NumberFormat(tag, {
      useGrouping: false,
      maximumFractionDigits: 0,
    }).format(50);
    expect(wrapper.get('[role="progressbar"]').text().replace(/\s/g, '')).toContain(
      `${expected}/${expected}`,
    );
    expect(wrapper.find('.result-score').exists()).toBe(false);
    plugin.global.locale.value = 'de-DE-u-nu-arab';
    await settle();
    const next = new Intl.NumberFormat('de-DE-u-nu-arab', {
      useGrouping: false,
      maximumFractionDigits: 0,
    }).format(50);
    expect(wrapper.get('[role="progressbar"]').text().replace(/\s/g, '')).toContain(
      `${next}/${next}`,
    );
  },
);
