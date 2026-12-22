import { dialogTitle } from '../../../../fixtures/shared/dialog-title';
import { mount, type VueWrapper } from '@vue/test-utils';
import { readonly, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale, resolveNumberLocale } from '@/i18n/locale';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import { installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import { installClock } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';
import copy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
}

// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({ pwa: undefined }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));
const LOCALE_PROGRESS_CASES = [
  { language: 'en', tag: 'en-US-u-nu-arab', reduced: false },
  { language: 'de', tag: 'de-DE-u-nu-arab', reduced: true },
  { language: 'zh', tag: 'zh-CN-u-nu-hanidec', reduced: false },
] as const;
let wrapper: VueWrapper | undefined,
  clock: ReturnType<typeof installClock>,
  svg: ReturnType<typeof installSvgHost>;
beforeEach(() => {
  vi.useFakeTimers();
  clock = installClock();
  svg = installSvgHost();
  localStorage.clear();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  ports.pwa = {
    state: readonly(
      shallowRef<PwaState>({
        cache: 'ready',
        offline: false,
        standalone: false,
        installAvailable: false,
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
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  svg.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});
function button(text: string) {
  const found = wrapper!.findAll('button').find((node) => node.text() === text);
  expect(found, text).toBeDefined();
  // The helper checks its matched native button with toBeDefined() before returning it.
  return found!;
}
test.each(LOCALE_PROGRESS_CASES)(
  'actual App $language localized progress/ARIA/restart/won and bounded success cleanup',
  async (row) => {
    const messages = copy.messages[row.language];
    vi.stubGlobal('matchMedia', () => ({
      matches: row.reduced,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    // The mapped queries run after the awaited local App mount in the test.each body assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
    wrapper = mount(App, {
      attachTo: document.body,
      global: { plugins: [createAppI18n(resolveLocale(row.tag))] },
    });
    await clock.settle();
    function formatNumber(value: number) {
      return new Intl.NumberFormat(resolveNumberLocale(row.tag), {
        useGrouping: false,
        maximumFractionDigits: 0,
      }).format(value);
    }
    function progress(cleared: number, total: number) {
      const nodes = wrapper!.findAll('[role="progressbar"]');
      expect(nodes).toHaveLength(1);
      // progress() asserts exactly one progressbar node before reading nodes[0].
      const node = nodes[0]!;
      expect(node.attributes('aria-valuemin')).toBe('0');
      expect(node.attributes('aria-valuemax')).toBe(String(total));
      expect(node.attributes('aria-valuenow')).toBe(String(cleared));
      expect(node.attributes('aria-valuetext')).toBe(
        messages.hud.clearedProgress
          .replace('{cleared}', formatNumber(cleared))
          .replace('{total}', formatNumber(total)),
      );
      const name =
        node.attributes('aria-label') ??
        node
          .attributes('aria-labelledby')
          ?.split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent)
          .join(' ');
      expect(name).toBe(messages.hud.clearedLabel);
      expect(node.text().replace(/\s/g, '')).toContain(
        `${formatNumber(cleared)}/${formatNumber(total)}`,
      );
      expect(node.findAll('[aria-live],[role="status"],[tabindex]')).toHaveLength(0);
      expect(node.attributes('aria-live')).toBeUndefined();
      expect(node.attributes('tabindex')).toBeUndefined();
      expect(wrapper!.findAll('.score-card,.balls-left,.score-flight,.result-score')).toHaveLength(
        0,
      );
    }
    async function choose() {
      await wrapper!.get('.start-button').trigger('click');
      await clock.settle();
      await wrapper!.get('input[value="1"]').setValue(true);
      await wrapper!.get('input[value="add"]').setValue(true);
      await button(messages.roundSetup.confirm).trigger('click');
      await clock.settle();
    }
    async function pop(before: number) {
      // The query is specifically button[data-ball-id]; only its native disabled field is read.
      // Each tick advances the same entry before the enabled-ball query runs again; do not overlap model frames.
      for (
        let i = 0;
        i < 10 &&
        !wrapper!
          .findAll('button[data-ball-id]')
          .some((b) => !(b.element as HTMLButtonElement).disabled);
        i += 1
      ) {
        await clock.tick(100);
      }
      const balls = wrapper!.findAll('button[data-ball-id]');
      expect(balls).toHaveLength(2);
      // The test first asserts two active balls, then checks the zero and one lookups individually with toBeDefined() before triggering either button; length alone is not used to infer their values.
      const zero = balls.find((b) => b.get('.ball-number').text() === formatNumber(0))!,
        one = balls.find((b) => b.get('.ball-number').text() === formatNumber(1))!;
      expect(zero).toBeDefined();
      expect(one).toBeDefined();
      await zero.trigger('click');
      await clock.settle();
      progress(before, 10);
      await one.trigger('click');
      await clock.settle();
      progress(before + 2, 10);
    }
    progress(0, 50);
    await choose();
    progress(0, 10);
    await pop(0);
    const pulse = row.reduced ? 'progress-static' : 'progress-pulse';
    expect(wrapper!.get('.progress-card').classes()).toContain(pulse);
    await vi.advanceTimersByTimeAsync((row.reduced ? 260 : 140) - 1);
    expect(wrapper!.get('.progress-card').classes()).toContain(pulse);
    await vi.advanceTimersByTimeAsync(1);
    expect(wrapper!.get('.progress-card').classes()).not.toContain(pulse);
    await wrapper!.get('.pause-button').trigger('click');
    await clock.settle();
    progress(2, 10);
    await button(messages.game.restart).trigger('click');
    await clock.settle();
    expect(dialogTitle(wrapper, '.round-setup-dialog')).toBe(messages.roundSetup.title);
    progress(0, 10);
    expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
    await button(messages.roundSetup.confirm).trigger('click');
    await clock.settle();
    // Each pop changes the same round’s cleared count; complete its assertions and cleanup before the next expected count.
    for (let i = 0; i < 5; i += 1) {
      await pop(i * 2);
    }
    progress(10, 10);
    expect(wrapper!.get('[role="dialog"]').text()).toContain(
      messages.game.wonBody.replace('{total}', formatNumber(10)),
    );
    expect(wrapper!.find('.result-score').exists()).toBe(false);
    await button(messages.game.replay).trigger('click');
    await clock.settle();
    progress(0, 10);
    await vi.advanceTimersByTimeAsync(1000);
    expect(wrapper!.get('.progress-card').classes()).not.toContain(pulse);
  },
);
