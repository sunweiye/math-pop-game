import { controller } from '../../fixtures/shared/pwa-controller';
import statusCopy from '../../fixtures/shared/status-copy.json';
import themeCopy from '../../fixtures/games/number-queue/themes-penalties-copy.json';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import PwaDialogs from '@/components/pwa/PwaDialogs.vue';
import AppStatusButton from '@/components/pwa/AppStatusButton.vue';
import { createAppI18n } from '@/i18n';
import type { PwaState } from '@/pwa/types';

let wrapper: VueWrapper | undefined;
function state(overrides: Partial<PwaState> = {}): PwaState {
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

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

test('the live status label reads installation capability only for an install shortcut', async () => {
  const i18n = createAppI18n();
  const translate = vi.spyOn(i18n.global, 't');
  wrapper = mount(AppStatusButton, {
    props: { state: state() },
    global: { plugins: [i18n] },
  });
  // Each transition must render on the same button before observing the next state or locale.
  for (const [values, kind, key] of [
    [state({ cache: 'error', updateAvailable: true }), 'error', 'cacheNotReady'],
    [state({ updateAvailable: true, standalone: true }), 'update', 'updateReady'],
    [state({ standalone: true }), 'installed', 'installedTitle'],
    [state(), 'install', 'howToInstall'],
    [state({ installAvailable: true }), 'install', 'installGame'],
  ] as const) {
    const readCapability = vi.fn(() => values.installAvailable);
    translate.mockClear();
    await wrapper.setProps({
      state: {
        ...values,
        get installAvailable() {
          return readCapability();
        },
      },
    });
    for (const locale of ['en', 'de', 'zh'] as const) {
      i18n.global.locale.value = locale;
      await nextTick();
      const label = statusCopy[locale].pwa.statusLabel.replace(
        '{status}',
        themeCopy.messages[locale].pwa[key],
      );
      expect(wrapper.get('button').attributes()).toMatchObject({
        'data-status': kind,
        title: label,
        'aria-label': label,
      });
      expect(new Set(translate.mock.calls.map(([name]) => name))).toEqual(
        new Set(['pwa.statusLabel', `pwa.${key}`]),
      );
      translate.mockClear();
    }
    expect.soft(readCapability.mock.calls.length > 0, kind).toBe(kind === 'install');
  }
  translate.mockRestore();
});

const STATUS_PATHS = {
  error: 'M17 35A7 7 0 0 1 16 21A10 10 0 0 1 36 22A6.5 6.5 0 0 1 35 35Z',
  update: 'M14 24A12 12 0 0 1 36 19M36 13V20H29M38 27A12 12 0 0 1 16 32M16 38V31H23',
  install: 'M26 12V28M18 20L26 28L34 20M14 29V36H38V29',
  installed: 'M19 25L24 30L33 20',
} as const;

test.each([
  ['error', true, true, 'error', 'Offline play is not ready'],
  ['error', true, false, 'error', 'Offline play is not ready'],
  ['preparing', true, false, 'update', 'Update ready'],
  ['ready', true, true, 'update', 'Update ready'],
  ['preparing', false, false, 'install', 'How to install'],
  ['ready', false, false, 'install', 'How to install'],
  ['ready', false, true, 'installed', 'Opened as an app'],
] as const)(
  'one status trigger for %s / update %s / installed %s',
  async (cache, updateAvailable, standalone, kind, description) => {
    wrapper = mount(AppStatusButton, {
      props: { state: state({ cache, updateAvailable, standalone }) },
      global: { plugins: [createAppI18n()] },
    });
    expect(wrapper.findAll('button')).toHaveLength(1);
    const button = wrapper.get('button');
    expect(button.attributes()).toMatchObject({
      'data-status': kind,
      type: 'button',
      'aria-haspopup': 'dialog',
      title: `App status: ${description}`,
      'aria-label': `App status: ${description}`,
    });
    expect(button.attributes('disabled')).toBeUndefined();
    const svg = button.get('svg');
    expect(svg.attributes()).toMatchObject({
      viewBox: '0 0 52 50',
      'aria-hidden': 'true',
      stroke: 'currentColor',
      'stroke-width': '3.2',
    });
    const paths = svg.findAll('path');
    expect(paths.map((path) => path.attributes('d'))).toEqual(
      kind === 'error' ? [STATUS_PATHS.error, 'M42 5v5m0 4v.1'] : [STATUS_PATHS[kind]],
    );
    expect(svg.findAll('circle')).toHaveLength(kind === 'install' ? 0 : 1);
    if (kind === 'error') {
      expect(svg.get('circle').attributes()).toMatchObject({
        cx: '42',
        cy: '10',
        r: '9',
        fill: 'currentColor',
        stroke: 'var(--status-badge-contrast)',
        'stroke-width': '1.5',
      });
      expect(paths[1]?.attributes('stroke')).toBe('var(--status-badge-contrast)');
    } else if (kind === 'update') {
      expect(svg.get('circle').attributes()).toMatchObject({
        cx: '44',
        cy: '8',
        r: '6',
        fill: 'var(--status-update-dot)',
        'stroke-width': '2',
      });
    } else if (kind === 'installed') {
      expect(svg.get('circle').attributes()).toMatchObject({ cx: '26', cy: '25', r: '13' });
    }
    await button.trigger('click');
    expect(wrapper.emitted('open')).toHaveLength(1);
    const enabled = button.attributes();
    const glyph = svg.html();
    await wrapper.setProps({ disabled: true });
    expect(button.attributes()).toMatchObject({ ...enabled, disabled: '' });
    expect(button.get('svg').html()).toBe(glyph);
    await button.trigger('click');
    expect(wrapper.emitted('open')).toHaveLength(1);
  },
);

test('retry, update and installation remain available together in priority order', async () => {
  const values = state({
    panel: 'status',
    cache: 'error',
    updateAvailable: true,
    installAvailable: true,
  });
  const pwa = controller(values);
  wrapper = mount(PwaDialogs, {
    props: { pwa },
    global: { plugins: [createAppI18n()] },
  });
  const actions = () => wrapper?.findAll('button').map((button) => button.text());
  expect(actions()).toEqual(['Try again', 'Update ready', 'Install game', 'Close']);
  expect(wrapper.get('[role="status"]').text()).toBe('Offline play is not ready');
  await wrapper.get('[data-retry]').trigger('click');
  expect(pwa.retry).toHaveBeenCalledOnce();
  await wrapper.get('[data-update]').trigger('click');
  expect(pwa.requestUpdate).toHaveBeenCalledOnce();
  expect(pwa.confirmUpdate).not.toHaveBeenCalled();
  await wrapper.get('[data-install]').trigger('click');
  expect(pwa.openInstall).toHaveBeenCalledOnce();
  expect(pwa.install).not.toHaveBeenCalled();
  pwa.state.value = { ...values, standalone: true };
  await nextTick();
  expect(actions()).toEqual(['Try again', 'Update ready', 'Close']);
  pwa.state.value = state({ panel: 'status', standalone: true });
  await nextTick();
  expect(actions()).toEqual(['Close']);
  expect(wrapper.get('[role="status"]').text()).toBe('Ready for offline play');
  await wrapper.get('button').trigger('click');
  expect(pwa.closePanel).toHaveBeenCalledOnce();
});

test('a waiting worker does not advertise an update until the host is ready', async () => {
  const values = state({ panel: 'status', updateAvailable: true });
  const pwa = controller(values);
  const ready = shallowRef(false);
  pwa.canUpdate.mockImplementation(() => ready.value);
  wrapper = mount(PwaDialogs, { props: { pwa }, global: { plugins: [createAppI18n()] } });
  expect(wrapper.find('[data-update]').exists()).toBe(false);
  expect(pwa.state.value.updateAvailable).toBe(true);
  ready.value = true;
  await nextTick();
  expect(wrapper.get('[data-update]').text()).toBe('Update ready');
  expect(pwa.requestUpdate).not.toHaveBeenCalled();
});

test('the panel owns Back, Escape and acknowledgement', async () => {
  const values = state({ panel: 'unavailable' });
  const pwa = controller(values);
  wrapper = mount(PwaDialogs, { props: { pwa }, global: { plugins: [createAppI18n()] } });
  await wrapper.get('[data-default-focus]').trigger('click');
  expect(pwa.openStatus).toHaveBeenCalledOnce();
  await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  expect(pwa.openStatus).toHaveBeenCalledTimes(2);
  expect(pwa.closePanel).not.toHaveBeenCalled();
  await wrapper.get('.dialog-actions button').trigger('click');
  expect(pwa.closePanel).toHaveBeenCalledOnce();
});

test('the retry promise rejection reaches Vue without a host event bridge', async () => {
  const pwa = controller(state({ panel: 'status', cache: 'error' }));
  const onError = vi.fn();
  let rejectRetry: ((reason: Error) => void) | undefined;
  const pending = new Promise<void>((_, reject) => {
    rejectRetry = reject;
  });
  pwa.retry.mockImplementation(() => pending);
  wrapper = mount(PwaDialogs, {
    props: { pwa },
    global: { plugins: [createAppI18n()], config: { errorHandler: onError } },
  });
  await wrapper.get('[data-retry]').trigger('click');
  expect(pwa.retry).toHaveBeenCalledOnce();
  const failure = new Error('cache retry failed');
  rejectRetry?.(failure);
  await flushPromises();
  expect(onError).toHaveBeenCalledOnce();
  expect(onError.mock.calls[0]?.[0]).toBe(failure);
});

test('Vue observes a rejected primary update action exactly once', async () => {
  const pwa = controller(state({ panel: 'update-confirm', updateAvailable: true }));
  const failure = new Error('activation failed');
  const onError = vi.fn();
  pwa.confirmUpdate.mockRejectedValue(failure);
  wrapper = mount(PwaDialogs, {
    props: { pwa },
    global: { plugins: [createAppI18n()], config: { errorHandler: onError } },
  });
  await wrapper.get('.dialog-actions button').trigger('click');
  await flushPromises();
  expect(pwa.confirmUpdate).toHaveBeenCalledOnce();
  expect(onError).toHaveBeenCalledOnce();
  expect(onError.mock.calls[0]?.[0]).toBe(failure);
});
