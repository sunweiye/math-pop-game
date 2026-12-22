import { mount, type VueWrapper } from '@vue/test-utils';
import { readonly, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import GameDialogs from '@/games/number-queue/GameDialogs.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import copy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';
import { installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import { installClock } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
}

// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({ pwa: undefined }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));
let wrapper: VueWrapper | undefined,
  clock: ReturnType<typeof installClock>,
  svg: ReturnType<typeof installSvgHost>;
beforeEach(() => {
  clock = installClock();
  svg = installSvgHost();
  localStorage.clear();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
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
  document.body.innerHTML = '';
});
// The mapped queries run after awaited render() or the local GameDialogs mount assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render() {
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(resolveLocale('en'))] },
  });
  await clock.settle();
}
function button(text: string) {
  const result = wrapper!.findAll('button').find((b) => b.text() === text);
  expect(result, text).toBeDefined();
  // The helper checks its text-matched button with toBeDefined() before returning it.
  return result!;
}
async function choose(target: number, operation: 'add' | 'subtract') {
  await wrapper!.get('.start-button').trigger('click');
  await clock.settle();
  await wrapper!.get(`input[value="${target}"]`).setValue(true);
  await wrapper!.get(`input[value="${operation}"]`).setValue(true);
  await button('Start game').trigger('click');
  await clock.settle();
}
async function unlocked() {
  // Recheck enabled buttons only after the preceding shared-clock tick has published its snapshot.
  for (let i = 0; i < 10; i += 1) {
    // findAll("button[data-ball-id]") produces native HTML buttons, so disabled is read from the matching element type.
    if (
      wrapper!
        .findAll('button[data-ball-id]')
        .some((b) => !(b.element as HTMLButtonElement).disabled)
    ) {
      return;
    }
    await clock.tick(100);
  }
  throw new Error('Actual App entry/closure did not unlock within its declared duration');
}
async function pop(operation: 'add' | 'subtract', target: number, seen: Set<number>) {
  await unlocked();
  // Advance this shared board only after the current pair search finishes; each retry needs the newly published birth state.
  for (let waited = 0; waited <= 12100; waited += 100) {
    const balls = wrapper!.findAll('button[data-ball-id]');
    balls.forEach((b) => seen.add(Number(b.attributes('data-ball-id'))));
    for (let i = 0; i < balls.length; i += 1) {
      // Await the first click and its settled formula before the second click resolves the pair; both act on the same current board.
      for (let j = i + 1; j < balls.length; j += 1) {
        // Both search indices are bounded by the current balls.length, and the pair is used only after its values satisfy this rule; the two click/settle steps deliberately preserve first-selection feedback.
        const a = Number(balls[i]!.get('.ball-number').text()),
          b = Number(balls[j]!.get('.ball-number').text());
        if ((operation === 'add' ? a + b : Math.abs(a - b)) !== target) {
          continue;
        }
        await balls[i]!.trigger('click');
        await clock.settle();
        const equation = wrapper!.get('.target-equation').text().replace(/\s/g, '');
        let expectedEquation: string;
        if (operation === 'add') {
          expectedEquation = `${a}+_=${target}`;
        } else if (a >= target) {
          expectedEquation = `${a}−_=${target}`;
        } else {
          expectedEquation = `_−${a}=${target}`;
        }
        expect(equation).toBe(expectedEquation);
        await balls[j]!.trigger('click');
        await clock.settle();
        return;
      }
    }
    if (waited === 12100) {
      break;
    }
    await clock.tick(100);
  }
  throw new Error('No real legal visible pair within two baseline birth intervals plus100ms');
}
test('the victory total reacts to regional number formatting and uses translated text', async () => {
  const tag = 'de-DE-u-nu-arab',
    plugin = createAppI18n(resolveLocale(tag));
  // The mapped queries run after awaited render() or the local GameDialogs mount assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
  wrapper = mount(GameDialogs, {
    attachTo: document.body,
    props: {
      modal: 'won',
      totalBalls: 10,
      standalone: false,
      installAvailable: false,
      updateAvailable: false,
      updating: false,
    },
    global: { plugins: [plugin] },
  });
  function text() {
    return wrapper!.get('.dialog-content > p').text();
  }
  function expected(template: string, value: number, locale: string) {
    return template.replace(
      '{total}',
      new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 }).format(value),
    );
  }
  expect(text()).toBe(expected(copy.messages.de.game.wonBody, 10, tag));
  await wrapper.setProps({ totalBalls: 50 });
  expect(text()).toBe(expected(copy.messages.de.game.wonBody, 50, tag));
  plugin.global.locale.value = 'en';
  await clock.settle();
  expect(text()).toBe(expected(copy.messages.en.game.wonBody, 50, 'en'));
  plugin.global.locale.value = tag;
  await clock.settle();
  expect(text()).toBe(expected(copy.messages.de.game.wonBody, 50, tag));
  expect(wrapper.find('.result-score').exists()).toBe(false);
});
test('a ten-ball round counts all ten once and replay followed by cancel keeps the budget', async () => {
  await render();
  await choose(2, 'add');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('10');
  const seen = new Set<number>();
  // Each pop removes the next pair from this same finite round; the following iteration depends on that removal and refill.
  for (let i = 0; i < 5; i += 1) {
    await pop('add', 2, seen);
  }
  expect(seen.size).toBe(10);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('10');
  expect(wrapper!.get('[role="dialog"]').text()).toContain(
    copy.messages.en.game.wonBody.replace('{total}', '10'),
  );
  await button(copy.messages.en.game.replay).trigger('click');
  await clock.settle();
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('10');
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  const draws = vi.mocked(Math.random).mock.calls.length;
  await wrapper!.get('.start-button').trigger('click');
  await clock.settle();
  await wrapper!.get('input[value="10"]').setValue(true);
  await button('Cancel').trigger('click');
  await clock.settle();
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('10');
  expect(Math.random).toHaveBeenCalledTimes(draws);
});
test('progress, IDs and entry stay continuous across the 24-to-26 ball pool boundary', async () => {
  await render();
  await choose(1, 'subtract');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('50');
  const seen = new Set<number>();
  // Each pop changes progress and ids in this one round; assert its settled nonterminal result before choosing another pair.
  for (let i = 0; i < 12; i += 1) {
    await pop('subtract', 1, seen);
    expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
    expect(Number(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow'))).toBe(
      2 * (i + 1),
    );
  }
  expect(seen.size).toBe(24);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('24');
  expect(
    Number(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')) -
      Number(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')),
  ).toBe(26);
  expect(wrapper!.findAll('button[data-ball-id]')).toHaveLength(6);
  expect(
    wrapper!
      .findAll('button[data-ball-id]')
      .every((b) => Number(b.attributes('data-ball-id')) > Math.max(...seen)),
  ).toBe(true);
  await unlocked();
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
});
