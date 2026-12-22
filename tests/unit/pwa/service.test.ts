import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { defineComponent, h, nextTick, ref } from 'vue';
import PwaDialogs from '@/components/pwa/PwaDialogs.vue';
import { createAppI18n } from '@/i18n';
import { afterEach, assert, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest';
import type { GameStatus } from '@/games/number-queue/model/types';

let phase: GameStatus;
let isCacheHealthy: boolean;
let hasOtherTabs: boolean;
let isStandalone: boolean;
let isOnline: boolean;
let active: TestWorker;
let waiting: TestWorker;
let wrapper: VueWrapper | undefined;
let channels: MessageChannel[];
let navigatorDescriptors: Map<string, PropertyDescriptor | undefined>;

function latestChannel(): MessageChannel {
  const channel = channels.at(-1);
  assert.isDefined(channel, 'The service must have opened a message channel');
  return channel;
}

class TestWorker extends EventTarget {
  autoReply = true;
  requests: { type: string; port: MessagePort }[] = [];
  scriptURL = new URL('/sw.js', location.href).href;
  constructor(
    public buildId: string,
    public state: ServiceWorkerState,
  ) {
    super();
  }
  postMessage = vi.fn((message: { type: string }, transfer: unknown) => {
    // A sender can supply either a transfer list or an options object with a transfer field.
    const ports = Array.isArray(transfer)
      ? transfer
      : ((transfer as { transfer?: unknown[] })?.transfer ?? []);
    const port = ports[0] as MessagePort | undefined;
    if (!port) {
      return;
    }
    this.requests.push({ type: message.type, port });
    if (this.autoReply) {
      this.reply(message.type, port);
    }
  });
  reply(type: string, port: MessagePort) {
    port.postMessage(
      type === 'APPLY_UPDATE'
        ? {
            type,
            buildId: this.buildId,
            ok: !hasOtherTabs,
            ...(hasOtherTabs ? { reason: 'other-tab' } : {}),
          }
        : {
            type,
            buildId: this.buildId,
            ready: isCacheHealthy,
            missing: isCacheHealthy ? [] : ['/assets/app.js'],
          },
    );
  }
}

function navigatorProperty(name: string, descriptor: PropertyDescriptor) {
  navigatorDescriptors.set(name, Object.getOwnPropertyDescriptor(navigator, name));
  Object.defineProperty(navigator, name, { configurable: true, ...descriptor });
}

beforeEach(() => {
  phase = 'ready';
  isCacheHealthy = true;
  hasOtherTabs = false;
  isStandalone = false;
  isOnline = true;
  channels = [];
  navigatorDescriptors = new Map();
  active = new TestWorker('qa-unit-build', 'activated');
  waiting = new TestWorker('qa-next-build', 'installed');
  const registration = Object.assign(new EventTarget(), {
    active,
    waiting,
    installing: null,
    scope: new URL('/', location.href).href,
    update: vi.fn(async () => undefined),
    unregister: vi.fn(async () => true),
  });
  const serviceWorker = Object.assign(new EventTarget(), {
    controller: active,
    register: vi.fn(async () => registration),
    getRegistration: vi.fn(async () => registration),
    ready: Promise.resolve(registration),
  });
  navigatorProperty('serviceWorker', { value: serviceWorker });
  navigatorProperty('onLine', { get: () => isOnline });
  navigatorProperty('standalone', { value: false });
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
  vi.stubEnv('PROD', true);
  vi.stubGlobal('__BUILD_ID__', 'qa-unit-build');
  vi.stubGlobal(
    'MessageChannel',
    class extends MessageChannel {
      constructor() {
        super();
        channels.push(this);
      }
    },
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) =>
      Object.assign(new EventTarget(), {
        matches: isStandalone && query.includes('standalone'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }),
    ),
  );
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  for (const channel of channels) {
    channel.port1.close();
    channel.port2.close();
  }
  for (const [name, descriptor] of navigatorDescriptors) {
    if (descriptor) {
      Object.defineProperty(navigator, name, descriptor);
    } else {
      // Only temporary navigator properties recorded by this fixture are deleted after restoration.
      delete (navigator as Navigator & Record<string, unknown>)[name];
    }
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function service(pauseForStatus = () => false, isReady = () => phase === 'ready') {
  const { usePwa } = await import('@/services/pwa');
  expectTypeOf<keyof Parameters<typeof usePwa>[0]>().toEqualTypeOf<'isReady' | 'pauseForStatus'>();
  expectTypeOf<Parameters<typeof usePwa>[0]['pauseForStatus']>().toEqualTypeOf<() => boolean>();
  let result!: ReturnType<typeof usePwa>;
  wrapper = mount(
    defineComponent({
      setup() {
        const options = { isReady, pauseForStatus };
        result = usePwa(options);
        return () => h('div');
      },
    }),
  );
  await flushPromises();
  return result;
}

describe('PWA service using controlled browser and worker API fixtures', () => {
  test.each(['register', 'update'])(
    'offline %s failure preserves a verified cache',
    async (step) => {
      phase = 'running';
      isOnline = false;
      const container = navigator.serviceWorker;
      const registration = await container.getRegistration();
      if (!registration) {
        throw new Error('Missing fixture registration');
      }
      if (step === 'register') {
        vi.mocked(container.register).mockRejectedValue(new Error('offline registration request'));
      } else {
        vi.mocked(registration.update).mockRejectedValue(new Error('offline update request'));
      }
      const pause = vi.fn(() => false);
      const pwa = await service(pause);
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
      expect(container.register).toHaveBeenCalledTimes(1);
      expect(registration.update).toHaveBeenCalledTimes(step === 'update' ? 1 : 0);
      expect(pwa.state.value.offline).toBe(true);
      expect(pwa.state.value.panel).toBe('none');
      expect(phase).toBe('running');
      expect(pause).not.toHaveBeenCalled();
    },
  );

  test('retrying failed registrations observes controller changes only once per container', async () => {
    const container = navigator.serviceWorker;
    const listen = vi.spyOn(container, 'addEventListener');
    vi.mocked(container.getRegistration).mockResolvedValue(undefined);
    vi.mocked(container.register).mockRejectedValueOnce(new Error('offline'));
    const pwa = await service();
    expect(pwa.state.value.cache).toBe('error');
    await pwa.retry();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    expect(container.register).toHaveBeenCalledTimes(2);
    expect(listen.mock.calls.filter(([name]) => name === 'controllerchange')).toHaveLength(1);
  });

  test('a denied service-worker getter permits a later retry', async () => {
    const container = navigator.serviceWorker;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      get() {
        throw new Error('denied');
      },
    });
    const pwa = await service();
    expect(pwa.state.value.cache).toBe('error');
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
    await pwa.retry();
    expect(container.register).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
  });

  test.each(['reject', 'listener'])('readiness failure (%s) permits retry', async (fault) => {
    const container = navigator.serviceWorker;
    const registration = await container.getRegistration();
    if (!registration) {
      throw new Error('Missing fixture registration');
    }
    Object.assign(registration, { active: null, waiting: null });
    const broken = new EventTarget();
    const add = vi.spyOn(broken, 'addEventListener').mockImplementation(() => {
      throw new Error('listener failure');
    });
    Object.defineProperty(container, 'ready', {
      configurable: true,
      get: () =>
        fault === 'reject' ? Promise.reject(new Error('ready failed')) : Promise.resolve(broken),
    });
    const pwa = await service();
    expect(add).toHaveBeenCalledTimes(fault === 'listener' ? 1 : 0);
    expect(pwa.state.value.cache).toBe('error');
    Object.assign(registration, { active });
    Object.defineProperty(container, 'ready', { value: Promise.resolve(registration) });
    await pwa.retry();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    expect(container.register).toHaveBeenCalledTimes(1);
    expect(active.requests.map((request) => request.type)).toEqual(['PREPARE_OFFLINE']);
  });

  test.each(['pending', 'verified', 'disposed'])(
    'a failing observer respects %s state',
    async (phase) => {
      let finish!: (value: EventTarget) => void;
      Object.assign(navigator.serviceWorker, {
        ready: new Promise<EventTarget>((resolve) => {
          finish = resolve;
        }),
      });
      const broken = new EventTarget();
      const add = vi.spyOn(broken, 'addEventListener').mockImplementation(() => {
        throw new Error('listener failure');
      });
      active.autoReply = phase !== 'pending';
      const pwa = await service();
      if (phase !== 'pending') {
        await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
      }
      if (phase === 'disposed') {
        // The service helper mounted this wrapper before resolving.
        wrapper!.unmount();
        wrapper = undefined;
      }
      finish(broken);
      await flushPromises();
      expect(add).toHaveBeenCalledTimes(phase === 'disposed' ? 0 : 1);
      if (phase === 'pending') {
        expect(pwa.state.value.cache).toBe('preparing');
        const [request] = active.requests;
        assert.isDefined(request);
        active.reply(request.type, request.port);
      }
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    },
  );

  test('cache ready requires the active worker response through the requested MessagePort', async () => {
    active.autoReply = false;
    const pwa = await service();
    await vi.waitFor(() =>
      expect(active.requests.some(({ type }) => type === 'CACHE_STATUS')).toBe(true),
    );
    expect(pwa.state.value.cache).not.toBe('ready');
    // The awaited some assertion requires the CACHE_STATUS request to be recorded before the same request list is searched.
    const request = active.requests.find(({ type }) => type === 'CACHE_STATUS')!;
    active.reply(request.type, request.port);
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
  });

  test.each(['timeout', 'messageerror', 'unmount'] as const)(
    'a pending cache check releases both ports and its timer on %s',
    async (reason) => {
      active.autoReply = false;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const pwa = await service();
        expect(active.requests.map(({ type }) => type)).toEqual(['CACHE_STATUS']);
        expect(channels).toHaveLength(1);
        const { port1, port2 } = latestChannel();
        const closeReceiver = vi.spyOn(port1, 'close');
        const closeSender = vi.spyOn(port2, 'close');
        await vi.advanceTimersByTimeAsync(6999);
        expect(pwa.state.value.cache).toBe('preparing');
        expect(closeReceiver).not.toHaveBeenCalled();
        expect(closeSender).not.toHaveBeenCalled();
        if (reason === 'unmount') {
          wrapper?.unmount();
          wrapper = undefined;
          const prompt = new Event('beforeinstallprompt', { cancelable: true });
          window.dispatchEvent(prompt);
          expect(prompt.defaultPrevented).toBe(false);
          expect(pwa.state.value.installAvailable).toBe(false);
        } else if (reason === 'messageerror') {
          port1.emit('messageerror', new Error('Unreadable worker reply'));
        } else {
          vi.advanceTimersByTime(1);
        }
        await flushPromises();
        expect(closeReceiver).toHaveBeenCalledTimes(1);
        expect(closeSender).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
        expect(pwa.state.value.cache).toBe(reason === 'unmount' ? 'preparing' : 'error');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test('a different-build active reply cannot declare the current app offline-ready', async () => {
    active.buildId = 'another-build';
    const pwa = await service();
    await vi.waitFor(() =>
      expect(active.requests.some(({ type }) => type === 'CACHE_STATUS')).toBe(true),
    );
    await flushPromises();
    expect(pwa.state.value.cache).not.toBe('ready');
  });

  test('a retry without the Service Worker API renders preparing before the error returns', async () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    expect('serviceWorker' in navigator).toBe(false);
    const pwa = await service();
    expect(pwa.state.value.cache).toBe('error');
    pwa.openStatus();
    const dialog = mount(
      defineComponent({
        setup: () => () => h(PwaDialogs, { pwa }),
      }),
      { global: { plugins: [createAppI18n()] } },
    );
    try {
      const status = dialog.get('.cache-status[role="status"]');
      expect(status.text()).toBe('Offline play is not ready');
      dialog.get<HTMLButtonElement>('[data-retry]').element.click();
      await nextTick();
      expect(status.text()).toBe('Preparing offline play…');
      await flushPromises();
      expect(dialog.get('.cache-status[role="status"]').element).toBe(status.element);
      expect(status.text()).toBe('Offline play is not ready');
    } finally {
      dialog.unmount();
    }
  });

  test.each(['success', 'failure', 'silence'] as const)(
    'a slow offline repair with no progress messages reports the final outcome (%s)',
    async (outcome) => {
      isCacheHealthy = false;
      const pwa = await service();
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
      active.autoReply = false;
      pwa.openStatus();
      const dialog = mount(PwaDialogs, { props: { pwa }, global: { plugins: [createAppI18n()] } });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const status = dialog.get('.cache-status[role="status"]');
        await dialog.get('[data-retry]').trigger('click');
        const requests = active.requests.filter(({ type }) => type === 'PREPARE_OFFLINE');
        expect(requests).toHaveLength(1);
        const [repair] = requests;
        assert.isDefined(repair);
        const { port1, port2 } = latestChannel();
        const closeReceiver = vi.spyOn(port1, 'close');
        const closeSender = vi.spyOn(port2, 'close');

        await vi.advanceTimersByTimeAsync(8000);
        expect(status.text()).toBe('Preparing offline play…');
        expect(dialog.find('[data-retry]').exists()).toBe(false);
        if (outcome === 'silence') {
          await vi.advanceTimersByTimeAsync(51999);
          expect(pwa.state.value.cache).toBe('preparing');
          await vi.advanceTimersByTimeAsync(1);
        } else {
          isCacheHealthy = outcome === 'success';
          active.reply(repair.type, repair.port);
          await flushPromises();
        }
        await nextTick();
        expect(pwa.state.value.cache).toBe(outcome === 'success' ? 'ready' : 'error');
        expect(status.text()).toBe(
          outcome === 'success' ? 'Ready for offline play' : 'Offline play is not ready',
        );
        expect(dialog.find('[data-retry]').exists()).toBe(outcome !== 'success');
        expect(closeReceiver).toHaveBeenCalledTimes(1);
        expect(closeSender).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        dialog.unmount();
        vi.useRealTimers();
      }
    },
  );

  test.each(['finish', 'stall'] as const)(
    'only increasing repair progress extends the idle deadline (%s)',
    async (outcome) => {
      isCacheHealthy = false;
      const pwa = await service();
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
      active.autoReply = false;
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const pending = pwa.retry();
        expect(active.postMessage.mock.lastCall?.[0]).toEqual({
          type: 'PREPARE_OFFLINE',
          progress: true,
        });
        const { port2 } = latestChannel();
        const report = async (completed: number, total: number) => {
          port2.postMessage({ type: 'PREPARE_OFFLINE_PROGRESS', completed, total });
          await flushPromises();
        };
        await vi.advanceTimersByTimeAsync(50000);
        await report(2, 60);
        await vi.advanceTimersByTimeAsync(50000);
        expect(pwa.state.value.cache).toBe('preparing');
        if (outcome === 'finish') {
          await report(60, 60);
          await vi.advanceTimersByTimeAsync(50000);
          expect(pwa.state.value.cache).toBe('preparing');
          isCacheHealthy = true;
          active.reply('PREPARE_OFFLINE', port2);
        } else {
          for (const [completed, total] of [
            [2, 60],
            [1, 60],
            [3, 61],
            [61, 60],
            [3.5, 60],
          ] as const) {
            await report(completed, total);
          }
          await vi.advanceTimersByTimeAsync(9999);
          expect(pwa.state.value.cache).toBe('preparing');
          await vi.advanceTimersByTimeAsync(1);
          expect(pwa.state.value.cache).toBe('error');
        }
        await pending;
        expect(pwa.state.value.cache).toBe(outcome === 'finish' ? 'ready' : 'error');
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test('repair progress cannot extend the seven-second update deadline', async () => {
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    waiting.autoReply = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      pwa.requestUpdate();
      const pending = pwa.confirmUpdate();
      expect(waiting.postMessage.mock.lastCall?.[0]).toEqual({ type: 'APPLY_UPDATE' });
      await vi.advanceTimersByTimeAsync(6999);
      expect(pwa.state.value.updating).toBe(true);
      latestChannel().port2.postMessage({
        type: 'PREPARE_OFFLINE_PROGRESS',
        completed: 1,
        total: 2,
      });
      await flushPromises();
      await vi.advanceTimersByTimeAsync(1);
      expect(pwa.state.value.panel).toBe('update-failed');
      await pending;
      expect(pwa.state.value.updating).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('failed cache stays non-modal; retry sends PREPARE_OFFLINE and never changes the game', async () => {
    phase = 'running';
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    expect(pwa.state.value.panel).toBe('none');
    isCacheHealthy = true;
    await pwa.retry();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    expect(active.requests.some(({ type }) => type === 'PREPARE_OFFLINE')).toBe(true);
    expect(phase).toBe('running');
    expect(pwa.state.value.panel).toBe('none');
  });

  test('opening status pauses once, allows installation help but not an update, and returns one level', async () => {
    phase = 'running';
    const pause = vi.fn(() => {
      phase = 'paused';
      return true;
    });
    const pwa = await service(pause);
    await vi.waitFor(() => expect(pwa.state.value.updateAvailable).toBe(true));
    pwa.openStatus();
    expect(pause).toHaveBeenCalledOnce();
    expect(pwa.state.value.panel).toBe('status');
    expect(phase).toBe('paused');
    await pwa.requestUpdate();
    await pwa.confirmUpdate();
    expect(pwa.state.value.panel).toBe('status');
    expect(waiting.requests.some(({ type }) => type === 'APPLY_UPDATE')).toBe(false);
    pwa.openInstall();
    expect(pwa.state.value.panel).toBe('unavailable');
    pwa.openStatus();
    expect(pwa.state.value.panel).toBe('status');
    expect(pause).toHaveBeenCalledOnce();
    pwa.closePanel();
    expect(pwa.state.value.panel).toBe('none');
    expect(phase).toBe('paused');
  });

  test('a fall during synchronization prevents opening status', async () => {
    phase = 'running';
    const pwa = await service(() => {
      phase = 'gameOver';
      return false;
    });
    pwa.openStatus();
    expect(phase).toBe('gameOver');
    expect(pwa.state.value.panel).toBe('none');
  });

  test('installation is only reachable through the status panel, even at ready', async () => {
    const pwa = await service();
    pwa.openInstall();
    expect(pwa.state.value.panel).toBe('none');
  });

  test('retains the prompt until ready, prompts only on Install, and respects dismissal', async () => {
    phase = 'running';
    const pwa = await service();
    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
    });
    window.dispatchEvent(event);
    pwa.openInstall();
    expect(pwa.state.value.panel).toBe('none');
    expect(phase).toBe('running');
    phase = 'ready';
    pwa.openStatus();
    expect(pwa.state.value.panel).toBe('status');
    pwa.openInstall();
    expect(pwa.state.value.panel).toBe('install');
    expect(phase).toBe('ready');
    pwa.openStatus();
    expect(pwa.state.value.panel).toBe('status');
    pwa.openInstall();
    expect(pwa.state.value.panel).toBe('install');
    expect(prompt).not.toHaveBeenCalled();
    await pwa.install();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(pwa.state.value.standalone).toBe(false);
    expect(pwa.state.value.panel).not.toBe('installed');
    pwa.closePanel();
    expect(phase).toBe('ready');
  });

  test('appinstalled does not turn the current browser tab into standalone', async () => {
    const pwa = await service();
    window.dispatchEvent(new Event('appinstalled'));
    await flushPromises();
    expect(pwa.state.value.standalone).toBe(false);
    expect(pwa.state.value.installAvailable).toBe(false);
  });

  test('actual standalone display mode is reported separately from an install event', async () => {
    isStandalone = true;
    const pwa = await service();
    expect(pwa.state.value.standalone).toBe(true);
    pwa.openStatus();
    expect(pwa.state.value.panel).toBe('status');
    expect(pwa.state.value.standalone).toBe(true);
  });

  test('online/offline events do not manufacture a cache verification result', async () => {
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    isOnline = false;
    window.dispatchEvent(new Event('offline'));
    expect(pwa.state.value.offline).toBe(true);
    expect(pwa.state.value.cache).toBe('error');
    isOnline = true;
    window.dispatchEvent(new Event('online'));
    expect(pwa.state.value.offline).toBe(false);
    expect(pwa.state.value.cache).not.toBe('ready');
  });

  test.each(['running', 'paused', 'won', 'gameOver'] as const)(
    '%s cannot open or activate a waiting update',
    async (status) => {
      phase = status;
      const pwa = await service();
      await vi.waitFor(() => expect(pwa.state.value.updateAvailable).toBe(true));
      expect(pwa.canUpdate()).toBe(false);
      pwa.openStatus();
      expect(pwa.state.value.panel).toBe('none');
      pwa.openInstall();
      expect(pwa.state.value.panel).toBe('none');
      expect(phase).toBe(status);
      await pwa.requestUpdate();
      await pwa.confirmUpdate();
      expect(pwa.state.value.panel).not.toBe('update-confirm');
      expect(pwa.state.value.updating).toBe(false);
      expect(waiting.requests.some(({ type }) => type === 'APPLY_UPDATE')).toBe(false);
    },
  );

  test.each(['running', 'paused', 'won', 'gameOver'] as const)(
    'confirmation rechecks the current %s state after a ready snapshot',
    async (status) => {
      phase = 'ready';
      const pwa = await service();
      await vi.waitFor(() => expect(pwa.state.value.updateAvailable).toBe(true));
      expect(pwa.canUpdate()).toBe(true);
      await pwa.requestUpdate();
      expect(pwa.state.value.panel).toBe('update-confirm');
      phase = status;
      expect(pwa.canUpdate()).toBe(false);
      await pwa.confirmUpdate();
      expect(pwa.state.value.updating).toBe(false);
      expect(waiting.requests.some(({ type }) => type === 'APPLY_UPDATE')).toBe(false);
    },
  );

  test('closePanel cannot dismiss a confirmed update while activation is pending', async () => {
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.updateAvailable).toBe(true));
    pwa.requestUpdate();
    await pwa.confirmUpdate();
    expect(pwa.state.value).toMatchObject({ panel: 'update-confirm', updating: true });
    pwa.closePanel();
    expect(pwa.state.value).toMatchObject({ panel: 'update-confirm', updating: true });
  });

  test('the waiting worker other-tab response clears the update transaction and reports the block', async () => {
    phase = 'ready';
    hasOtherTabs = true;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.updateAvailable).toBe(true));
    await pwa.requestUpdate();
    await pwa.confirmUpdate();
    await vi.waitFor(() => expect(pwa.state.value.panel).toBe('other-tab'));
    expect(pwa.state.value.updating).toBe(false);
    expect(waiting.requests.some(({ type }) => type === 'APPLY_UPDATE')).toBe(true);
    expect(phase).toBe('ready');
  });

  test('offline cache failure cannot open a blocking layer over a running game', async () => {
    phase = 'running';
    isOnline = false;
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    expect(pwa.state.value.offline).toBe(true);
    expect(pwa.state.value.panel).toBe('none');
    expect(phase).toBe('running');
  });

  test('a registration lookup resolving after unmount cannot add listeners or register', async () => {
    const container = navigator.serviceWorker;
    const existing = await container.getRegistration();
    expect(existing).toBeDefined();
    // The registration is checked above; service mounts wrapper before returning, so unmount precedes resolving the deliberately delayed lookup.
    const add = vi.spyOn(existing!, 'addEventListener');
    let resolveLookup!: (registration: ServiceWorkerRegistration | undefined) => void;
    vi.mocked(container.getRegistration).mockReturnValue(
      new Promise((resolve) => {
        resolveLookup = resolve;
      }),
    );
    vi.mocked(container.getRegistration).mockClear();
    await service();
    expect(container.getRegistration).toHaveBeenCalledTimes(1);
    expect(container.getRegistration).toHaveBeenCalledWith('/');
    wrapper!.unmount();
    wrapper = undefined;
    resolveLookup(existing);
    await flushPromises();
    expect(add).not.toHaveBeenCalled();
    expect(container.register).not.toHaveBeenCalled();
    expect(active.requests).toHaveLength(0);
  });

  test('a second retry while preparing cannot send another request or overwrite the latest ready', async () => {
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    active.autoReply = false;
    const first = pwa.retry();
    const second = pwa.retry();
    await flushPromises();
    const repairs = active.requests.filter(({ type }) => type === 'PREPARE_OFFLINE');
    expect(repairs.length).toBeGreaterThan(0);
    isCacheHealthy = true;
    // The preceding positive-length assertion guarantees a latest repair request before it is replied to.
    const latest = repairs.at(-1)!;
    active.reply(latest.type, latest.port);
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    isCacheHealthy = false;
    for (const request of repairs.slice(0, -1)) {
      active.reply(request.type, request.port);
    }
    await Promise.allSettled([first, second]);
    await flushPromises();
    expect(repairs.length).toBe(1);
    expect(pwa.state.value.cache).toBe('ready');
    expect(pwa.state.value.panel).toBe('none');
  });

  test('explicit retry rereads the real network API when an online event was not delivered', async () => {
    phase = 'running';
    isOnline = false;
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    expect(pwa.state.value.offline).toBe(true);
    isOnline = true;
    isCacheHealthy = true;
    await pwa.retry();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    expect(pwa.state.value.offline).toBe(false);
    expect(pwa.state.value.panel).toBe('none');
    expect(phase).toBe('running');
  });
});

describe('installation and activation recovery', () => {
  async function installingWorker(hasActive: boolean) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      throw new Error('Missing fixture registration');
    }
    const installing = new TestWorker('qa-unit-build', 'installing');
    Object.assign(registration, { active: hasActive ? active : null, installing, waiting: null });
    Object.assign(navigator.serviceWorker, {
      controller: hasActive ? active : null,
      ready: hasActive ? Promise.resolve(registration) : new Promise(() => {}),
    });
    const pwa = await service();
    return { registration, installing, pwa };
  }

  describe('offline preparation deadlines', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    test.each(['lookup', 'register'])(
      'a stalled %s allows retry and cannot replace a newer registration',
      async (step) => {
        const container = navigator.serviceWorker;
        const registration = await container.getRegistration();
        assert.isDefined(registration);
        const stale = new TestWorker('stale-build', 'activated');
        const obsolete = Object.assign(new EventTarget(), { ...registration });
        Object.assign(obsolete, { active: stale, waiting: null });
        let finish!: () => void;
        const delayed = new Promise<ServiceWorkerRegistration>((resolve) => {
          finish = () => resolve(obsolete);
        });
        if (step === 'lookup') {
          vi.mocked(container.getRegistration).mockReturnValueOnce(delayed);
        } else {
          vi.mocked(container.getRegistration).mockResolvedValueOnce(undefined);
          vi.mocked(container.register).mockReturnValueOnce(delayed);
        }

        const pwa = await service();
        await vi.advanceTimersByTimeAsync(14_999);
        expect(pwa.state.value.cache).toBe('preparing');
        await vi.advanceTimersByTimeAsync(1);
        expect(pwa.state.value.cache).toBe('error');
        await pwa.retry();
        await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
        finish();
        await flushPromises();
        expect(stale.postMessage).not.toHaveBeenCalled();
        expect(pwa.state.value.cache).toBe('ready');
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    test('a stalled registration on retry releases the pending action', async () => {
      const container = navigator.serviceWorker;
      vi.mocked(container.getRegistration).mockResolvedValue(undefined);
      vi.mocked(container.register)
        .mockRejectedValueOnce(new Error('offline'))
        .mockReturnValueOnce(
          new Promise(() => {
            /* Registration never finishes. */
          }),
        );
      const pwa = await service();
      expect(pwa.state.value.cache).toBe('error');
      const retried = pwa.retry().then(() => true);
      await flushPromises();
      expect(container.register).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await Promise.race([retried, false])).toBe(true);
      expect(pwa.state.value.cache).toBe('error');
    });

    test('a stuck first install becomes retryable and a later activation is verified', async () => {
      const { registration, installing, pwa } = await installingWorker(false);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(pwa.state.value.cache).toBe('preparing');
      await vi.advanceTimersByTimeAsync(1);
      expect(pwa.state.value.cache).toBe('error');
      await pwa.retry();
      expect(pwa.state.value.cache).toBe('preparing');
      Object.assign(registration, { installing: null, active: installing });
      installing.state = 'activated';
      installing.dispatchEvent(new Event('statechange'));
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
      expect(installing.requests).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(pwa.state.value.cache).toBe('ready');
      expect(vi.getTimerCount()).toBe(0);
    });

    test('an unresponsive update check preserves offline readiness', async () => {
      vi.mocked(navigator.serviceWorker.register).mockReturnValue(
        new Promise(() => {
          /* The cached worker responds while the browser waits on the network. */
        }),
      );
      const pwa = await service();
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
      await vi.advanceTimersByTimeAsync(75_000);
      expect(pwa.state.value.cache).toBe('ready');
      expect(vi.getTimerCount()).toBe(0);
    });

    test('unmount cancels the installation timer', async () => {
      await installingWorker(false);
      assert.isDefined(wrapper);
      wrapper.unmount();
      wrapper = undefined;
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  test('a waiting first install must not insert an update above the focused install guide', async () => {
    const { registration, installing, pwa } = await installingWorker(false);
    pwa.openStatus();
    expect(pwa.state.value.panel).toBe('status');
    expect(pwa.state.value.updateAvailable).toBe(false);
    Object.assign(registration, { installing: null, waiting: installing });
    installing.state = 'installed';
    installing.dispatchEvent(new Event('statechange'));
    await flushPromises();
    expect.soft(pwa.state.value.updateAvailable).toBe(false);
    pwa.requestUpdate();
    expect.soft(pwa.state.value.panel).toBe('status');
    Object.assign(registration, { waiting: null, active: installing });
    installing.state = 'activated';
    installing.dispatchEvent(new Event('statechange'));
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    expect(pwa.state.value.updateAvailable).toBe(false);
    Object.assign(registration, { waiting });
    registration.dispatchEvent(new Event('updatefound'));
    expect(pwa.state.value.updateAvailable).toBe(true);
    pwa.requestUpdate();
    expect(pwa.state.value.panel).toBe('update-confirm');
  });

  test('an oversized progress total cannot keep a stalled repair alive', async () => {
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    active.autoReply = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const pending = pwa.retry();
      await vi.advanceTimersByTimeAsync(59999);
      expect(pwa.state.value.cache).toBe('preparing');
      latestChannel().port2.postMessage({
        type: 'PREPARE_OFFLINE_PROGRESS',
        completed: 1,
        total: 257,
      });
      await flushPromises();
      await vi.advanceTimersByTimeAsync(1);
      expect(pwa.state.value.cache).toBe('error');
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });

  test('a failed first installation retries a slow repair without a competing cache check', async () => {
    const { registration, installing, pwa } = await installingWorker(false);
    Object.assign(registration, { installing: null });
    installing.state = 'redundant';
    installing.dispatchEvent(new Event('statechange'));
    expect(pwa.state.value.cache).toBe('error');
    Object.assign(registration, { installing: active });
    active.state = 'installing';
    active.autoReply = false;
    await pwa.retry();
    registration.dispatchEvent(new Event('updatefound'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      Object.assign(registration, { active, installing: null });
      active.state = 'activated';
      active.dispatchEvent(new Event('statechange'));
      await vi.advanceTimersByTimeAsync(12000);
      expect(pwa.state.value.cache).toBe('preparing');
      expect(active.requests.map(({ type }) => type)).toEqual(['PREPARE_OFFLINE']);
      assert.isDefined(active.requests[0]);
      active.reply('PREPARE_OFFLINE', active.requests[0].port);
      await flushPromises();
      expect(pwa.state.value.cache).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });

  test('a replaced worker timing out cannot interrupt the current cache check', async () => {
    isCacheHealthy = false;
    const pwa = await service();
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
    active.autoReply = false;
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      throw new Error('Missing fixture registration');
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const pending = pwa.retry();
      await vi.advanceTimersByTimeAsync(59000);
      const replacement = new TestWorker('qa-unit-build', 'activated');
      replacement.autoReply = false;
      Object.assign(registration, { active: replacement });
      registration.dispatchEvent(new Event('updatefound'));
      await vi.advanceTimersByTimeAsync(1000);
      await pending;
      expect(pwa.state.value.cache).toBe('preparing');
      expect(replacement.requests.map(({ type }) => type)).toEqual(['CACHE_STATUS']);
      isCacheHealthy = true;
      assert.isDefined(replacement.requests[0]);
      replacement.reply('CACHE_STATUS', replacement.requests[0].port);
      await flushPromises();
      expect(pwa.state.value.cache).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ['missing', 'timeout'],
    ['missing', 'reply'],
    ['unverified replacement', 'timeout'],
    ['unverified replacement', 'reply'],
  ] as const)(
    'an outstanding repair becomes retryable with a %s worker on %s',
    async (condition, result) => {
      isCacheHealthy = false;
      const pwa = await service();
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('error'));
      active.autoReply = false;
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        throw new Error('Missing fixture registration');
      }
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const pending = pwa.retry();
        await vi.advanceTimersByTimeAsync(8000);
        expect(pwa.state.value.cache).toBe('preparing');
        const replacement =
          condition === 'missing' ? null : new TestWorker('qa-unit-build', 'activated');
        Object.assign(registration, { active: replacement, installing: null, waiting: null });
        if (result === 'timeout') {
          await vi.advanceTimersByTimeAsync(52000);
        } else {
          isCacheHealthy = true;
          active.reply('PREPARE_OFFLINE', latestChannel().port2);
        }
        await pending;
        expect(pwa.state.value.cache).toBe('error');
        Object.assign(registration, { active });
        active.autoReply = true;
        isCacheHealthy = true;
        await pwa.retry();
        expect(pwa.state.value.cache).toBe('ready');
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test('a failed first installation can be retried without a page reload', async () => {
    const { registration, installing, pwa } = await installingWorker(false);
    expect(pwa.state.value.cache).toBe('preparing');
    Object.assign(registration, { installing: null });
    installing.state = 'redundant';
    installing.dispatchEvent(new Event('statechange'));
    await flushPromises();
    expect(pwa.state.value.cache).toBe('error');
    expect(pwa.state.value.panel).toBe('none');
    Object.assign(registration, { installing: active });
    active.state = 'installing';
    await pwa.retry();
    registration.dispatchEvent(new Event('updatefound'));
    expect(navigator.serviceWorker.register).toHaveBeenCalledTimes(2);
    expect(pwa.state.value.cache).toBe('preparing');
    Object.assign(registration, { active, installing: null });
    active.state = 'activated';
    active.dispatchEvent(new Event('statechange'));
    await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
    expect(active.requests.map(({ type }) => type)).toEqual(['PREPARE_OFFLINE']);
    expect(active.postMessage.mock.lastCall?.[0]).toEqual({
      type: 'PREPARE_OFFLINE',
      progress: true,
    });
  });

  test.each([false, true])(
    'redundancy cannot overwrite a replacement or a healthy cache (active: %s)',
    async (hasActive) => {
      const { registration, installing, pwa } = await installingWorker(hasActive);
      if (hasActive) {
        await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
        Object.assign(registration, { installing: null });
      } else {
        Object.assign(registration, { installing: new TestWorker('qa-unit-build', 'installing') });
        registration.dispatchEvent(new Event('updatefound'));
      }
      installing.state = 'redundant';
      installing.dispatchEvent(new Event('statechange'));
      await flushPromises();
      expect(pwa.state.value.cache).toBe(hasActive ? 'ready' : 'preparing');
    },
  );

  test.each(['activation', 'controllerchange', 'playing'] as const)(
    'a confirmed update arriving after timeout reloads once when safe (%s)',
    async (signal) => {
      const isReady = ref(true);
      const reload = vi.fn();
      vi.stubGlobal('location', { reload });
      const container = navigator.serviceWorker;
      const registration = await container.getRegistration();
      if (!registration) {
        throw new Error('Missing fixture registration');
      }
      const pwa = await service(undefined, () => isReady.value);
      await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
      pwa.requestUpdate();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await pwa.confirmUpdate();
        expect(pwa.state.value.updating).toBe(true);
        vi.advanceTimersByTime(15000);
        expect(pwa.state.value.panel).toBe('update-failed');
        expect(pwa.state.value.updating).toBe(false);
        if (signal === 'playing') {
          pwa.closePanel();
          isReady.value = false;
          await nextTick();
        }
        container.dispatchEvent(new Event('controllerchange'));
        expect(reload).not.toHaveBeenCalled();
        Object.assign(registration, { active: waiting, waiting: null });
        Object.assign(container, { controller: waiting });
        waiting.state = 'activated';
        if (signal === 'controllerchange') {
          container.dispatchEvent(new Event('controllerchange'));
        } else {
          waiting.dispatchEvent(new Event('statechange'));
        }
        await nextTick();
        if (signal === 'playing') {
          expect(reload).not.toHaveBeenCalled();
          isReady.value = true;
          await nextTick();
        }
        expect(reload).toHaveBeenCalledTimes(1);
        waiting.dispatchEvent(new Event('statechange'));
        container.dispatchEvent(new Event('controllerchange'));
        await nextTick();
        expect(reload).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

test('Try again waits another bounded interval for the approved activating worker without resending', async () => {
  const reload = vi.fn();
  vi.stubGlobal('location', { reload });
  const container = navigator.serviceWorker;
  const registration = await container.getRegistration();
  if (!registration) {
    throw new Error('Missing fixture registration');
  }
  const pwa = await service();
  await vi.waitFor(() => expect(pwa.state.value.cache).toBe('ready'));
  pwa.requestUpdate();
  const dialog = mount(defineComponent({ setup: () => () => h(PwaDialogs, { pwa }) }), {
    global: { plugins: [createAppI18n()] },
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await pwa.confirmUpdate();
    Object.assign(registration, { active: waiting, waiting: null });
    waiting.state = 'activating';
    waiting.dispatchEvent(new Event('statechange'));
    vi.advanceTimersByTime(15000);
    await nextTick();
    expect(pwa.state.value.panel).toBe('update-failed');
    const retry = dialog.get<HTMLButtonElement>('.dialog-actions button');
    expect(retry.text()).toBe('Try again');
    await retry.trigger('click');
    expect(pwa.state.value.updating).toBe(true);
    expect(retry.element.disabled).toBe(true);
    expect(dialog.get('[role="status"]').text()).toBe('Updating…');
    vi.advanceTimersByTime(14999);
    expect(pwa.state.value.updating).toBe(true);
    vi.advanceTimersByTime(1);
    await nextTick();
    expect(pwa.state.value.updating).toBe(false);
    expect(retry.element.disabled).toBe(false);
    expect(waiting.requests.map(({ type }) => type)).toEqual(['APPLY_UPDATE']);
    expect(reload).not.toHaveBeenCalled();
    waiting.state = 'activated';
    waiting.dispatchEvent(new Event('statechange'));
    Object.assign(container, { controller: waiting });
    container.dispatchEvent(new Event('controllerchange'));
    expect(reload).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    dialog.unmount();
  }
});
