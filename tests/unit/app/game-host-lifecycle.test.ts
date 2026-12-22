import { dialogTitle } from '../../fixtures/shared/dialog-title';
import { createAppI18n } from '@/i18n';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, expectTypeOf, test, vi } from 'vitest';
import {
  defineComponent,
  h,
  inject,
  nextTick,
  readonly,
  shallowRef,
  type Component,
  type DefineComponent,
  type ShallowRef,
} from 'vue';
import App from '@/app/App.vue';
import type { GameComponent, GameHostApi } from '@/contracts/game-host';
import type { SettingsExtension } from '@/contracts/settings';
import type NumberQueueGame from '@/games/number-queue/NumberQueueGame.vue';
import PwaDialogs from '@/components/pwa/PwaDialogs.vue';
import type { useGame } from '../../fixtures/games/number-queue/speed-progress-model';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import type * as UseGameModule from '@/games/number-queue/composables/useGame';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: PwaPort | undefined;
  /** Game adapters captured by the mock, cleared before each case. */
  games: GamePort[];
  /** Mock call count, reset before each case. */
  pwaCalls: number;
  /** Host options captured when the mock runs, initially undefined. */
  options: PwaOptions | undefined;
}

type GamePort = ReturnType<typeof useGame>;
type PwaPort = ReturnType<typeof usePwa>;
type PwaOptions = Parameters<typeof usePwa>[0];
// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
// Empty collection has no unchecked elements; undefined is allowed by the declared optional union. This is fixture initialization, not validation of external data.
const ports = vi.hoisted<MockPorts>(() => ({
  games: [] as GamePort[],
  pwaCalls: 0,
  pwa: undefined,
  options: undefined as PwaOptions | undefined,
}));
vi.mock('@/games/number-queue/composables/useGame', async (importOriginal) => {
  const actual = await importOriginal<typeof UseGameModule>();
  return {
    ...actual,
    useGame: (...args: Parameters<typeof actual.useGame>) => {
      const game = actual.useGame(...args);
      ports.games.push(game);
      return game;
    },
  };
});
vi.mock('@/services/pwa', () => ({
  usePwa: (options: PwaOptions) => {
    ports.pwaCalls += 1;
    ports.options = options;
    return ports.pwa;
  },
}));

const modules = import.meta.glob<{ default: Component }>([
  '@/games/number-queue/*.vue',
  '@/components/ui/*.vue',
]);
async function component(path: string) {
  const loader = modules[path];
  expect(loader, `CR production responsibility component: ${path}`).toBeTypeOf('function');
  // The glob loader is checked with toBeTypeOf("function") before it is invoked.
  return (await loader!()).default;
}
let wrapper: VueWrapper | undefined;
let now = 0,
  nextFrame = 0;
const frames = new Map<number, FrameRequestCallback>();
const observers: { disconnect: ReturnType<typeof vi.fn> }[] = [];
const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
const replacement = defineComponent({
  name: 'UnrelatedGameFixture',
  setup: () => () => h('p', { 'data-test-game': '' }, 'Another game boundary'),
});
let measure: ReturnType<typeof vi.fn>;
let state: ShallowRef<PwaState>;

beforeEach(() => {
  // Control the UI-owned decoration timeouts; keep jsdom focus/render host tasks native.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  now = 0;
  nextFrame = 0;
  frames.clear();
  observers.length = 0;
  ports.games = [];
  ports.pwaCalls = 0;
  ports.options = undefined;
  media.addEventListener.mockClear();
  media.removeEventListener.mockClear();
  state = shallowRef<PwaState>({
    cache: 'ready',
    offline: false,
    standalone: false,
    installAvailable: true,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  });
  ports.pwa = {
    state: readonly(state),
    canUpdate: () => ports.options?.isReady() === true && !state.value.updating,
    openStatus: vi.fn(() => {
      if (
        state.value.panel === 'install' ||
        (state.value.panel === 'none' &&
          (ports.options?.isReady() || ports.options?.pauseForStatus()))
      ) {
        state.value = { ...state.value, panel: 'status' };
      }
    }),
    openInstall: vi.fn(() => {
      if (state.value.panel === 'status') {
        state.value = { ...state.value, panel: 'install' };
      }
    }),
    install: vi.fn(),
    closePanel: vi.fn(() => {
      // The PWA state ref is assigned in beforeEach before mocked callbacks are invoked and is never reset to null in this suite.
      state.value = { ...state.value!, panel: 'none' };
    }),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(),
    retry: vi.fn(async () => {
      state.value = { ...state.value, cache: 'preparing' };
    }),
  };
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(Math, 'random').mockReturnValue(0.9999999999999999);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id);
  });
  vi.stubGlobal('matchMedia', () => media);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      constructor() {
        observers.push(this);
      }
    },
  );
  measure = vi.fn(() => 1000);
  // Control geometry sampling, frame delivery and randomness at browser boundaries.
  // The production hook, engine, track, and game component are not replaced.
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', {
    configurable: true,
    value: measure,
  });
  Object.defineProperty(SVGElement.prototype, 'getPointAtLength', {
    configurable: true,
    value: (s: number) => ({ x: s, y: 0 }),
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(SVGElement.prototype, 'getTotalLength');
  Reflect.deleteProperty(SVGElement.prototype, 'getPointAtLength');
  document.body.innerHTML = '';
});
async function settled() {
  await nextTick();
  await nextTick();
}

type GameEntry = NonNullable<InstanceType<typeof App>['$props']['gameComponent']>;

test('the public game entry requires both host input and exposed game capabilities', () => {
  const capabilities = { ready: true, obscured: false, pauseReason: null };
  const hostInput = { obscuredByHost: { type: Boolean, required: true } } as const;
  const minimal = defineComponent({ props: hostInput, setup: () => capabilities });
  const extraOptional = defineComponent({
    props: { ...hostInput, label: String },
    setup: () => capabilities,
  });
  const extraRequired = defineComponent({
    props: { ...hostInput, label: { type: String, required: true } },
    setup: () => capabilities,
  });
  type TrueOnly = DefineComponent<{ obscuredByHost: true }, GameHostApi>;
  const optionalInput = defineComponent({
    props: { obscuredByHost: Boolean },
    setup: () => capabilities,
  });
  const missingInput = defineComponent({ setup: () => capabilities });
  const wrongInput = defineComponent({
    props: { obscuredByHost: { type: String, required: true } },
    setup: () => capabilities,
  });
  const missingApi = defineComponent({ props: hostInput });
  const wrongApi = defineComponent({
    props: hostInput,
    setup: () => ({ ...capabilities, ready: 'yes' }),
  });
  const wrongPause = defineComponent({
    props: hostInput,
    setup: () => ({ ...capabilities, pauseForStatus: () => 'no' }),
  });
  expectTypeOf<GameEntry>().toEqualTypeOf<GameComponent>();
  expectTypeOf<Component>().not.toExtend<GameEntry>();
  expectTypeOf<typeof NumberQueueGame>().toExtend<GameEntry>();
  expectTypeOf<typeof minimal>().toExtend<GameEntry>();
  expectTypeOf<typeof extraOptional>().toExtend<GameEntry>();
  expectTypeOf<typeof extraRequired>().not.toExtend<GameEntry>();
  expectTypeOf<TrueOnly>().not.toExtend<GameEntry>();
  expectTypeOf<typeof optionalInput>().not.toExtend<GameEntry>();
  expectTypeOf<typeof wrongPause>().not.toExtend<GameEntry>();
  expectTypeOf<typeof missingInput>().not.toExtend<GameEntry>();
  expectTypeOf<typeof wrongInput>().not.toExtend<GameEntry>();
  expectTypeOf<typeof missingApi>().not.toExtend<GameEntry>();
  expectTypeOf<typeof wrongApi>().not.toExtend<GameEntry>();
  expectTypeOf<typeof replacement>().not.toExtend<GameEntry>();
});

test('supplied game fixture uses the single app PWA service without the default engine', async () => {
  // Simulate an untyped caller supplying a component with no host contract.
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n()] },
    attrs: { 'game-component': replacement },
  });
  await settled();
  expect(wrapper.find('[data-test-game]').exists()).toBe(true);
  const header = wrapper.get('.app-shell > .game-stack > .app-header');
  expect(wrapper.findAll('h1')).toHaveLength(1);
  expect(header.get('h1.app-title > img.wordmark').attributes('alt')).toBe('MATH-POP');
  expect(header.findAll('.app-status-button')).toHaveLength(1);
  expect(wrapper.find('.game-frame').exists()).toBe(false);
  expect(ports.games).toHaveLength(0);
  expect(ports.pwaCalls).toBe(1);
  expect(ports.options?.isReady()).toBe(false);
  expect(frames.size).toBe(0);
});

test('a supplied game may extend the shell settings without owning the dialog or its persistence', async () => {
  const save = vi.fn();
  const { default: NumberQueueGame } = await import('@/games/number-queue/NumberQueueGame.vue');
  const extension = defineComponent({
    setup: () => ({ save }),
    render: () => h('input', { 'data-extra': '' }),
  });
  const requiredInput = defineComponent({
    props: { requiredValue: { type: String, required: true } },
    setup: () => ({ save }),
  });
  const missingSave = defineComponent({ setup: () => ({}) });
  expectTypeOf<typeof extension>().toExtend<SettingsExtension>();
  expectTypeOf<typeof requiredInput>().not.toExtend<SettingsExtension>();
  expectTypeOf<typeof missingSave>().not.toExtend<SettingsExtension>();
  const { APP_SETTINGS_KEY } = await import('@/contracts/settings');
  const hostGame = defineComponent({
    props: { obscuredByHost: { type: Boolean, required: true } },
    setup() {
      const settings = inject(APP_SETTINGS_KEY);
      if (!settings) {
        throw new Error('Missing host settings');
      }
      return {
        ready: true,
        obscured: false,
        pauseReason: null,
        open: () => settings.openSettings(extension),
      };
    },
    render() {
      return h('button', { 'data-settings': '', onClick: this.open }, 'Open');
    },
  });
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n()] },
    props: { gameComponent: hostGame },
  });
  await settled();
  const game = wrapper.getComponent(hostGame);
  const open = async () => {
    expect(game.vm.open()).toBe(true);
    await settled();
    expect(ports.options?.isReady()).toBe(false);
    expect(game.props('obscuredByHost')).toBe(true);
    expect(wrapper?.findAll('[role="dialog"]')).toHaveLength(1);
    expect(wrapper?.get('.app-settings [data-extra]').element).toBeInstanceOf(HTMLInputElement);
  };
  await open();
  await wrapper.get('[data-extra]').setValue('unsaved');
  await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  await settled();
  expect(save).not.toHaveBeenCalled();
  expect(ports.options?.isReady()).toBe(true);
  await open();
  expect(wrapper.get<HTMLInputElement>('[data-extra]').element.value).toBe('');
  await wrapper.get('[data-extra]').setValue('cancelled');
  await wrapper.get('.app-settings .secondary').trigger('click');
  await settled();
  expect(save).not.toHaveBeenCalled();
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  await open();
  expect(wrapper.get<HTMLInputElement>('[data-extra]').element.value).toBe('');
  await wrapper.get('[data-save]').trigger('click');
  await settled();
  expect(save).toHaveBeenCalledTimes(1);
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  await open();
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('Storage unavailable');
  });
  await wrapper.get('[data-save]').trigger('click');
  await settled();
  expect(save).toHaveBeenCalledTimes(2);
  expect(wrapper.find('.app-settings [role="alert"]').exists()).toBe(true);
  await wrapper.get('[data-save]').trigger('click');
  await settled();
  expect(storage).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledTimes(2);
  expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  await open();
  state.value = { ...state.value, panel: 'status' };
  await settled();
  expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
  expect(wrapper.find('[data-extra]').exists()).toBe(false);
  expect(wrapper.find('.app-status-dialog').exists()).toBe(true);
  state.value = { ...state.value, panel: 'none' };
  await settled();
  await open();
  await wrapper.setProps({ gameComponent: NumberQueueGame });
  await settled();
  expect(wrapper.find('[data-extra]').exists()).toBe(false);
  expect(save).toHaveBeenCalledTimes(2);
});

test('the same PWA callbacks follow the active game and stop targeting replaced games', async () => {
  const ready = shallowRef(true);
  const pauseForStatus = vi.fn(() => !ready.value);
  const hostGame = defineComponent({
    props: { obscuredByHost: { type: Boolean, required: true } },
    setup: () => ({ ready, obscured: false, pauseReason: null, pauseForStatus }),
    render: () => h('p', 'Active fixture'),
  });
  expectTypeOf<typeof hostGame>().toExtend<GameEntry>();
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n()] },
    props: { gameComponent: hostGame },
  });
  await settled();
  const options = ports.options;
  if (!options) {
    throw new Error('The application must initialize one PWA service');
  }
  expect(options.isReady()).toBe(true);
  const game = wrapper.getComponent(hostGame);
  expect(game.props('obscuredByHost')).toBe(false);
  const header = wrapper.get('.app-header');
  const opener = header.get('.app-status-button');
  const logo = header.get('h1.app-title > img.wordmark');
  await opener.trigger('click');
  await settled();
  expect(wrapper.findAll('.app-status-dialog')).toHaveLength(1);
  expect(game.props('obscuredByHost')).toBe(true);
  expect(wrapper.findAll('h1')).toHaveLength(1);
  expect(game.attributes()).not.toHaveProperty('blocked');
  expect(header.attributes()).toHaveProperty('inert');
  expect(header.attributes('aria-hidden')).toBe('true');
  expect(opener.attributes()).toHaveProperty('disabled');
  await wrapper.get('.app-status-dialog [data-default-focus]').trigger('click');
  await settled();
  expect(document.activeElement).toBe(opener.element);
  expect(header.attributes()).not.toHaveProperty('inert');
  expect(header.attributes('aria-hidden')).toBeUndefined();
  expect(game.props('obscuredByHost')).toBe(false);
  state.value = { ...state.value, updating: true };
  await settled();
  expect(game.props('obscuredByHost')).toBe(true);
  state.value = { ...state.value, updating: false };
  await settled();
  expect(game.props('obscuredByHost')).toBe(false);
  ready.value = false;
  expect(options.isReady()).toBe(false);
  expect(options.pauseForStatus()).toBe(true);
  ready.value = true;
  expect(options.isReady()).toBe(true);
  await wrapper.setProps({ gameComponent: replacement });
  await settled();
  expect(options.isReady()).toBe(false);
  expect(options.pauseForStatus()).toBe(false);
  expect(wrapper.get('.app-header .app-status-button').element).toBe(opener.element);
  expect(wrapper.get('.app-header .wordmark').element).toBe(logo.element);
  expect(pauseForStatus).toHaveBeenCalledOnce();
  expect(ports.options).toBe(options);
  expect(ports.pwaCalls).toBe(1);
  expect(ports.games).toHaveLength(0);
});

test('real default entry mounts the actual path before its sole hook initializes', async () => {
  const Entry = await component('/src/games/number-queue/NumberQueueGame.vue');
  // the explicit real App mount and settled() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
  expect(wrapper.findComponent(Entry).exists()).toBe(true);
  expect(wrapper.findAll('.app-header .wordmark')).toHaveLength(1);
  expect(wrapper.findAll('.app-header .app-status-button')).toHaveLength(1);
  expect(
    wrapper.find('.game-frame .wordmark, .game-frame .app-status-button, .shell-actions').exists(),
  ).toBe(false);
  expect(ports.games).toHaveLength(1);
  expect(ports.pwaCalls).toBe(1);
  // The test asserts exactly one captured game before index zero; mounting captures PWA options, confirm is asserted defined, and native path mounting initializes that game snapshot.
  const game = ports.games[0]!;
  expect(game.pathRef.value).toBe(wrapper.get('path.track-highlight').element);
  expect(game.snapshot.value).toMatchObject({
    status: 'ready',
    totalBalls: 50,
    remainingToSpawn: 50,
    clearedBalls: 0,
  });
  expect(game.track.value).not.toBeNull();
  expect(measure).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
  expect(ports.options!.isReady()).toBe(true);
  await wrapper.get('.start-button').trigger('click');
  await settled();
  expect(wrapper.find('[role="dialog"] input[type="radio"]').exists()).toBe(true);
  const confirm = wrapper.findAll('button').find((n) => n.text() === 'Start game');
  expect(confirm).toBeDefined();
  await confirm!.trigger('click');
  await settled();
  expect(game.snapshot.value!.status).toBe('running');
  expect(ports.options!.isReady()).toBe(false);
  expect(frames.size).toBe(1);
  await wrapper.get('.pause-button').trigger('click');
  await settled();
  expect(game.snapshot.value).toMatchObject({ status: 'paused', pauseReason: 'manual' });
  expect(frames.size).toBe(0);
});

test('replacing a running game clears path, RAF, decoration timers and subscriptions', async () => {
  // The mounted real App is the dynamic component. Exactly one hook is captured; confirm is checked defined; the deterministic six-ball fixture contains a legal pair. The sole scheduled RAF is captured after start and settled frames, before replacement removes it.
  // the explicit real App mount and settled() mounts the path and publishes the initial real snapshot before these mapped reads. Later pause/restart/dispose checks retain a snapshot record; they do not imply the hook is still mounted or that its ball list is nonempty.
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n()] },
  });
  await settled();
  expect(ports.games).toHaveLength(1);
  const game = ports.games[0]!;
  await wrapper.get('.start-button').trigger('click');
  await settled();
  expect(wrapper.find('[role="dialog"] input[type="radio"]').exists()).toBe(true);
  const confirm = wrapper.findAll('button').find((n) => n.text() === 'Start game');
  expect(confirm).toBeDefined();
  await confirm!.trigger('click');
  await settled();
  // The real entry finishes under the same hook RAF before this decoration-disposal scenario.
  // Each manual frame consumes the previous RAF queue and Vue update; settle before copying the next scheduled callbacks.
  for (let i = 0; i < 3; i += 1) {
    expect(frames.size).toBeLessThanOrEqual(1);
    now += 200;
    const current = [...frames.values()];
    frames.clear();
    current.forEach((callback) => callback(now));
    await settled();
  }
  const balls = game.snapshot.value!.balls;
  const first = balls.find((a) => balls.some((b) => b.id !== a.id && a.value + b.value === 10))!;
  const second = balls.find((b) => b.id !== first.id && b.value + first.value === 10)!;
  await wrapper.get(`[data-ball-id="${first.id}"]`).trigger('click');
  await wrapper.get(`[data-ball-id="${second.id}"]`).trigger('click');
  await settled();
  expect(game.snapshot.value!.clearedBalls).toBe(2);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  expect(frames.size).toBe(1);
  const stale = [...frames.values()][0]!;
  const snapshot = game.snapshot.value;
  await wrapper.setProps({ gameComponent: replacement });
  await settled();
  expect(wrapper.find('[data-test-game]').exists()).toBe(true);
  const header = wrapper.get('.app-shell > .game-stack > .app-header');
  expect(wrapper.findAll('h1')).toHaveLength(1);
  expect(header.get('h1.app-title > img.wordmark').attributes('alt')).toBe('MATH-POP');
  expect(header.findAll('.app-status-button')).toHaveLength(1);
  expect(ports.pwaCalls).toBe(1);
  expect(ports.options?.isReady()).toBe(false);
  expect(game.pathRef.value).toBeNull();
  expect(frames.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  expect(observers.length).toBeGreaterThan(0);
  expect(observers.every((observer) => observer.disconnect.mock.calls.length === 1)).toBe(true);
  expect(media.removeEventListener.mock.calls).toEqual(media.addEventListener.mock.calls);
  now += 16;
  stale(now);
  game.start();
  game.resume();
  game.restart();
  await settled();
  expect(frames.size).toBe(0);
  expect(game.snapshot.value).toBe(snapshot);
  expect(wrapper.find('.score-flight').exists()).toBe(false);
});

test('pending installation stays silent during play and cannot replace the pause menu', async () => {
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
  await wrapper.get('.start-button').trigger('click');
  await wrapper.get('.setup-actions .green').trigger('click');
  await settled();
  expect(ports.options?.isReady()).toBe(false);
  expect(frames.size).toBe(1);
  expect(wrapper.get('.app-status-button').attributes()).not.toHaveProperty('disabled');
  expect(ports.pwa?.openInstall).not.toHaveBeenCalled();
  await wrapper.get('.pause-button').trigger('click');
  await settled();
  expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
  expect(dialogTitle(wrapper)).toBe('Take a little break');
  expect(ports.games[0]?.snapshot.value).toMatchObject({ status: 'paused', pauseReason: 'manual' });
  expect(frames.size).toBe(0);
  expect(wrapper.get('.app-status-button').attributes()).toHaveProperty('disabled');
  expect(wrapper.find('[data-install], [data-update]').exists()).toBe(false);
  expect(document.activeElement).toBe(wrapper.get('[role="dialog"] [data-default-focus]').element);
});

test('status pauses the real game and keeps retry, installation and return focus inside the current dialog', async () => {
  state.value = { ...state.value, updateAvailable: true };
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
  const opener = wrapper.get('.app-status-button');
  expect(opener.attributes('data-status')).toBe('update');
  await wrapper.get('.start-button').trigger('click');
  await wrapper.get('.setup-actions .green').trigger('click');
  await settled();
  expect(opener.attributes('data-status')).toBe('install');
  expect(wrapper.get('.app-status-button').element).toBe(opener.element);
  expect(frames.size).toBe(1);
  await opener.trigger('click');
  await settled();
  expect(ports.games[0]?.snapshot.value).toMatchObject({ status: 'paused', pauseReason: 'pwa' });
  expect(frames.size).toBe(0);
  expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
  const props = wrapper.getComponent(PwaDialogs).props();
  expect(Object.keys(props)).toEqual(['pwa']);
  expect(props.pwa).toBe(ports.pwa);
  expect(wrapper.get('.app-header[inert]').attributes('aria-hidden')).toBe('true');
  expect(wrapper.get('.game-world').attributes()).toHaveProperty('inert');
  expect(dialogTitle(wrapper, '.app-status-dialog')).toBe('App status');
  expect(wrapper.find('[data-update]').exists()).toBe(false);
  expect(opener.attributes()).toHaveProperty('disabled');
  expect(opener.element.closest('[inert]')).not.toBeNull();
  state.value = { ...state.value, cache: 'error' };
  await settled();
  await wrapper.get('[data-retry]').trigger('click');
  await settled();
  expect(ports.pwa?.retry).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(wrapper.get('.cache-status').element);
  await wrapper.get('[data-install]').trigger('click');
  await settled();
  expect(dialogTitle(wrapper)).toBe('Install MATH-POP');
  await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  await settled();
  expect(document.activeElement).toBe(wrapper.get('[data-install]').element);
  expect(wrapper.find('[data-update]').exists()).toBe(false);
  await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  await settled();
  expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
  expect(dialogTitle(wrapper)).toBe('Take a little break');
  expect(document.activeElement).toBe(wrapper.get('[data-default-focus]').element);
  expect(document.activeElement?.textContent?.trim()).toBe('Keep playing');
  expect(wrapper.get('.app-status-button').element).toBe(opener.element);
  expect(opener.attributes()).toHaveProperty('disabled');
  expect(ports.games[0]?.snapshot.value?.status).toBe('paused');
  expect(frames.size).toBe(0);
  await wrapper.get('[data-default-focus]').trigger('click');
  await settled();
  expect(ports.games[0]?.snapshot.value?.status).toBe('running');
  expect(frames.size).toBe(1);
  expect(opener.attributes()).not.toHaveProperty('disabled');
});

test('the HUD exposes progress on a native div with its label and values', async () => {
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
  const progress = wrapper.get('header.hud > div.progress-card');
  expect(progress.attributes()).toMatchObject({
    role: 'progressbar',
    'aria-label': 'CLEARED',
    'aria-valuemin': '0',
    'aria-valuemax': '50',
    'aria-valuenow': '0',
    'aria-valuetext': '0 of 50 balls',
  });
  expect(progress.get('.progress-value').text()).toBe('0/50');
});

test.each(['Back', 'Escape'])(
  '%s returns to the installation action before closing status',
  async (action) => {
    wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
    await settled();
    const opener = wrapper.get('.app-status-button');
    expect(opener.attributes('aria-label')).toBe('App status: Install game');
    await opener.trigger('click');
    await settled();
    expect(ports.pwa?.openStatus).toHaveBeenCalledOnce();
    expect(wrapper.get('.app-status-button').attributes()).toHaveProperty('disabled');
    expect(wrapper.get('.cache-status').attributes('role')).toBe('status');
    await wrapper.get('[data-install]').trigger('click');
    await settled();
    expect(ports.pwa?.openInstall).toHaveBeenCalledOnce();
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
    expect(dialogTitle(wrapper)).toBe('Install MATH-POP');
    if (action === 'Back') {
      await wrapper.get('[data-default-focus]').trigger('click');
    } else {
      await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    }
    await settled();
    expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
    expect(dialogTitle(wrapper, '.app-status-dialog')).toBe('App status');
    expect(document.activeElement).toBe(wrapper.get('[data-install]').element);
    expect(ports.pwa?.closePanel).not.toHaveBeenCalled();
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    await settled();
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    const reopened = wrapper.get('.app-status-button');
    expect(reopened.element).toBe(opener.element);
    expect(document.activeElement).toBe(reopened.element);
  },
);

test('pause keeps its common modal when installation is not allowed', async () => {
  const Modal = await component('/src/components/ui/UiModal.vue');
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [createAppI18n()] } });
  await settled();
  await wrapper.get('.start-button').trigger('click');
  await settled();
  expect(wrapper.find('[role="dialog"] input[type="radio"]').exists()).toBe(true);
  const confirm = wrapper.findAll('button').find((n) => n.text() === 'Start game');
  expect(confirm).toBeDefined();
  // The test mounts the real App, then checks the confirmation button before use; its captured game and PWA adapter are initialized by those mounts. Snapshot reads refer to that initialized hook.
  await confirm!.trigger('click');
  await settled();
  await wrapper.get('.pause-button').trigger('click');
  await settled();
  expect(wrapper.findComponent(Modal).exists()).toBe(true);
  expect(wrapper.get('div.progress-card').attributes('role')).toBe('progressbar');
  expect(wrapper.get('.app-status-button').attributes()).toHaveProperty('disabled');
  expect(dialogTitle(wrapper)).toBe('Take a little break');
  ports.pwa!.openInstall();
  await settled();
  expect(wrapper.findComponent(Modal).exists()).toBe(true);
  expect(dialogTitle(wrapper)).toBe('Take a little break');
  expect(wrapper.findAll('[role="dialog"]')).toHaveLength(1);
  ports.pwa!.closePanel();
  await settled();
  expect(wrapper.findComponent(Modal).exists()).toBe(true);
  expect(ports.games[0]!.snapshot.value!.status).toBe('paused');
  expect(frames.size).toBe(0);
});
