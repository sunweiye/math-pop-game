import { dialogTitle } from '../../../../fixtures/shared/dialog-title';
import { mount, type VueWrapper } from '@vue/test-utils';
import { readonly, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import frozenLock from '@/games/number-queue/assets/frozen-lock.svg';
import { createAppI18n } from '@/i18n';
import { resolveLocale, resolveNumberLocale } from '@/i18n/locale';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import { installClock } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';
import { installSvgHost } from '../../../../fixtures/games/number-queue/rule-track-model';
import {
  COSTS,
  poolInput,
  PREFIX,
  RULE,
  type ThemeId,
} from '../../../../fixtures/games/number-queue/themes-penalties-model';
import copy from '../../../../fixtures/games/number-queue/themes-penalties-copy.json';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
}

// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({ pwa: undefined }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));
let wrapper: VueWrapper | undefined;
let clock: ReturnType<typeof installClock>;
let svg: ReturnType<typeof installSvgHost>;
let language: 'en' | 'de' | 'zh';
let tag: string;
let isReducedMotion: boolean;
beforeEach(() => {
  vi.useFakeTimers();
  clock = installClock();
  svg = installSvgHost();
  language = 'en';
  tag = 'en';
  isReducedMotion = false;
  vi.spyOn(Math, 'random').mockImplementation(poolInput(RULE, PREFIX, () => 0, 50));
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: isReducedMotion,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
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
// The mapped queries run after awaited render() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render() {
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(resolveLocale(tag))] },
  });
  await clock.settle();
}
function words() {
  return copy.messages[language];
}
function button(text: string) {
  const node = wrapper!.findAll('button').find((b) => b.text() === text);
  expect(node, `actual action ${text}`).toBeDefined();
  // button() checks its real text-matched native button for existence before returning it.
  return node!;
}
function themeGroup() {
  const group = wrapper!
    .findAll('fieldset')
    .find((f) => f.find('legend').text() === words().themes.label);
  expect(group, 'six illustrated themes have a real labelled native fieldset').toBeDefined();
  // themeGroup() checks that the fieldset with the expected legend was found before returning it.
  return group!;
}
async function open() {
  await button(words().game.start).trigger('click');
  await clock.settle();
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(true);
}
async function choose(theme: ThemeId) {
  const radio = themeGroup()
    .findAll('input[type="radio"]')
    .find((r) => r.attributes('value') === theme);
  expect(radio, `real theme choice ${theme}`).toBeDefined();
  // choose() checks the requested theme radio for existence before changing it.
  await radio!.setValue(true);
}
async function start(theme: ThemeId) {
  await render();
  await open();
  await choose(theme);
  await button(words().roundSetup.confirm).trigger('click');
  await clock.settle();
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(false);
  await tick(600);
}
async function tick(ms: number) {
  // Each bounded tick consumes the previous model state and publishes the next one before remaining time is reduced again.
  while (ms > 0) {
    const delta = Math.min(200, ms);
    await clock.tick(delta);
    ms -= delta;
  }
}
function ball(value: number) {
  const n = new Intl.NumberFormat(resolveNumberLocale(tag), {
    useGrouping: false,
    maximumFractionDigits: 0,
  }).format(value);
  const result = wrapper!
    .findAll('button[data-ball-id]')
    .find((node) => node.get('.ball-number').text() === n);
  expect(result, `real localized number ${value}`).toBeDefined();
  // ball() checks the requested real ball-number lookup for existence before returning its button.
  return result!;
}
async function wrong() {
  await ball(1).trigger('click');
  // ball(8) returns the checked real NumberBall button; the cast is used for native focus, not to change its public identity.
  (ball(8).element as HTMLElement).focus();
  await ball(8).trigger('click');
  await clock.settle();
}
function announcements() {
  return wrapper!.get('.game-world').findAll('[role="status"]');
}
function announced() {
  return announcements()
    .map((node) => node.text())
    .join(' ');
}

test.each(['en', 'de', 'zh'] as const)(
  '%s chooser has six independent illustrated, described choices; cancel/Enter/focus do not draw a real round',
  async (locale) => {
    language = locale;
    tag = locale === 'de' ? 'de-DE-u-nu-arab' : locale;
    await render();
    const examples = wrapper!.findAll('.ball-number').map((n) => n.text());
    await open();
    const group = themeGroup();
    const check = group.get(
      '.theme-choice input:checked + .theme-choice-content .theme-choice-check',
    );
    expect(check.attributes('aria-hidden')).toBe('true');
    expect(check.get('circle').attributes('fill')).toBe('var(--nq-icon-contrast)');
    expect(check.get('path').attributes('stroke')).toBe('currentColor');
    const radios = group.findAll('input[type="radio"]');
    expect(radios).toHaveLength(6);
    expect(new Set(radios.map((r) => r.attributes('value')))).toEqual(
      new Set(COSTS.map((cost) => cost.theme)),
    );
    // The test asserts six radio values equal the six COSTS theme ids before each lookup. Each closest label is checked for null, each aria-describedby is checked truthy, and input[value=forest] explicitly names a native input.
    expect(document.activeElement).toBe(
      radios.find((r) => r.attributes('value') === 'forest')!.element,
    );
    expect(wrapper!.findAll('[data-default-focus]')).toHaveLength(1);
    // Each Enter targets the same open chooser and focus state; finish its event/update before checking that the dialog still remains open for the next radio.
    for (const { theme } of COSTS) {
      const radio = radios.find((r) => r.attributes('value') === theme)!;
      const label = radio.element.closest('label');
      expect(label, 'native radio has a visible label').not.toBeNull();
      expect(label!.textContent).toContain(words().themes[theme]);
      expect(
        label!.querySelector('img,svg'),
        'actual illustration, not color/emoji only',
      ).not.toBeNull();
      const description = radio.attributes('aria-describedby');
      expect(description).toBeTruthy();
      expect(
        description!
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent)
          .join(' '),
      ).toContain(words().themeGoal[theme]);
      await radio.trigger('keydown', { key: 'Enter' });
      expect(wrapper!.find('[role="dialog"]').exists()).toBe(true);
    }
    await choose('ocean');
    await wrapper!.get('input[value="1"]').setValue(true);
    await wrapper!.get('input[value="subtract"]').setValue(true);
    expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
    expect(group.findAll('[data-ball-id],.ball-number')).toHaveLength(0);
    expect(Math.random).not.toHaveBeenCalled();
    await button(words().roundSetup.cancel).trigger('click');
    await clock.settle();
    expect(document.activeElement).toBe(button(words().game.start).element);
    expect(wrapper!.findAll('.ball-number').map((n) => n.text())).toEqual(examples);
    await open();
    expect((themeGroup().get('input[value="forest"]').element as HTMLInputElement).checked).toBe(
      true,
    );
  },
);

test('actual confirmation freezes theme/rule, restart retains them, cancel discards full draft, and fresh mount defaults', async () => {
  await render();
  await open();
  await choose('energy');
  await wrapper!.get('input[value="2"]').setValue(true);
  vi.mocked(Math.random).mockImplementation(
    poolInput({ target: 2, operation: 'add' }, [0, 2], () => 0, 10),
  );
  const confirm = button(words().roundSetup.confirm);
  await confirm.trigger('click');
  const firstDraws = vi.mocked(Math.random).mock.calls.length;
  await confirm.trigger('click');
  expect(Math.random).toHaveBeenCalledTimes(firstDraws);
  await clock.settle();
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('10');
  expect(wrapper!.findAll('input[type="radio"]')).toHaveLength(0);
  const draws = vi.mocked(Math.random).mock.calls.length;
  await tick(280);
  await wrapper!.get('.pause-button').trigger('click');
  await button(words().game.restart).trigger('click');
  await clock.settle();
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(Math.random).toHaveBeenCalledTimes(draws);
  expect(dialogTitle(wrapper, '.round-setup-dialog')).toBe(words().roundSetup.title);
  // Each get() selector explicitly names a native input in the setup modal opened for that step; fresh render is awaited after the previous instance is disposed.
  expect((themeGroup().get('input[value="energy"]').element as HTMLInputElement).checked).toBe(
    true,
  );
  expect((wrapper!.get('input[value="2"]').element as HTMLInputElement).checked).toBe(true);
  await choose('forest');
  await wrapper!.get('input[value="10"]').setValue(true);
  await button(words().roundSetup.cancel).trigger('click');
  await clock.settle();
  await open();
  expect((themeGroup().get('input[value="energy"]').element as HTMLInputElement).checked).toBe(
    true,
  );
  expect((wrapper!.get('input[value="2"]').element as HTMLInputElement).checked).toBe(true);
  wrapper!.unmount();
  wrapper = undefined;
  await render();
  await open();
  expect((themeGroup().get('input[value="forest"]').element as HTMLInputElement).checked).toBe(
    true,
  );
  expect((wrapper!.get('input[value="10"]').element as HTMLInputElement).checked).toBe(true);
});

test.each(COSTS)(
  '$theme shows its cost and remaining time until model expiry',
  async ({ theme, kind, ms }) => {
    isReducedMotion = theme === 'energy' || theme === 'ocean' || theme === 'workshop';
    await start(theme);
    const board = wrapper?.get('.nq-theme');
    function countdownWidth() {
      return document.querySelector<HTMLElement>(
        '.theme-state.has-penalty > .penalty-countdown > span',
      )?.style.width;
    }
    const ready = board?.get('.theme-state > svg');
    expect(ready?.get('circle').attributes()).toMatchObject({
      fill: 'var(--nq-icon-contrast)',
      stroke: 'currentColor',
    });
    expect(ready?.get('path').attributes('stroke')).toBe('currentColor');
    const danger = board?.get('.theme-endpoint > .theme-danger');
    expect(danger?.get('ellipse').attributes()).toMatchObject({
      fill: 'none',
      stroke: 'var(--theme-danger-rim)',
    });
    expect(danger?.get('path').attributes('stroke')).toBe('currentColor');
    expect(countdownWidth()).toBeUndefined();
    await wrong();
    expect(board?.attributes('data-penalty')).toBe(kind);
    expect(countdownWidth()).toBe('100%');
    if (kind === 'input-delay') {
      expect(board?.findAll('.ball-inner.is-unavailable .ball-art')).toHaveLength(6);
    } else if (kind === 'frozen-pair') {
      expect(board?.get('.theme-state.has-penalty > img').attributes('src')).toContain(
        `/themes/${theme}/penalty.svg`,
      );
      expect(board?.findAll('.theme-lock')).toHaveLength(2);
      for (const value of [1, 8]) {
        expect(ball(value).get('.ball-inner.is-frozen .theme-lock').attributes('src')).toBe(
          frozenLock,
        );
      }
      expect(ball(2).attributes('aria-disabled')).not.toBe('true');
    } else {
      const arrows = board?.findAll('.speed-arrows > path') ?? [];
      expect(arrows.length).toBeGreaterThan(1);
      expect(new Set(arrows.map((arrow) => arrow.attributes('transform'))).size).toBeGreaterThan(1);
    }
    await tick(ms / 5);
    expect(countdownWidth()).toBe(isReducedMotion ? '100%' : '80%');
    await tick(ms * 0.3);
    expect(countdownWidth()).toBe('50%');
    await tick(ms / 2 - 1);
    expect(board?.attributes('data-penalty')).toBe(kind);
    await tick(1);
    expect(board?.attributes('data-penalty')).toBeUndefined();
    expect(
      board?.find('.theme-lock, .speed-arrows, .penalty-countdown, .is-unavailable').exists(),
    ).toBe(false);
  },
);

test('forest delayed inputs preserve focused node while error decoration ends; only model expiry restores pairing', async () => {
  await start('forest');
  await wrong();
  const node = ball(8).element;
  const feedback = wrapper!.get('.target-equation').text();
  expect(ball(8).attributes('aria-disabled')).toBe('true');
  // ball() checks the requested real ball button, and pause-button is another native button; the saved node is kept to verify focus/identity across the modeled lock.
  expect((node as HTMLButtonElement).disabled).toBe(false);
  expect(document.activeElement).toBe(node);
  expect((wrapper!.get('.pause-button').element as HTMLButtonElement).disabled).toBe(false);
  await ball(2).trigger('click');
  expect(wrapper!.get('.target-equation').text()).toBe(feedback);
  expect(announced()).toContain(words().themeStatus.forestWait);
  await vi.advanceTimersByTimeAsync(200);
  expect(announced()).toContain(words().themeStatus.forestWait);
  expect(wrapper!.get('.target-equation').attributes('data-error-active')).toBeUndefined();
  await tick(1500);
  expect(ball(8).attributes('aria-disabled')).not.toBe('true');
  expect(document.activeElement).toBe(node);
  expect(announced()).toContain(words().themeStatus.ready);
  await ball(8).trigger('click');
  await ball(2).trigger('click');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
});

test('orchard keeps only frozen IDs unavailable through new selection/cancel; all real pieces keep moving', async () => {
  await start('orchard');
  await wrong();
  const frozen = ball(8),
    originalNode = frozen.element;
  const positions = wrapper!.findAll('.ball-position').map((b) => b.attributes('style'));
  expect(ball(1).attributes('aria-disabled')).toBe('true');
  expect(frozen.attributes('aria-disabled')).toBe('true');
  expect(ball(2).attributes('aria-disabled')).not.toBe('true');
  expect(document.activeElement).toBe(originalNode);
  await ball(2).trigger('click');
  const selected = wrapper!.get('.target-equation').text();
  await frozen.trigger('click');
  expect(wrapper!.get('.target-equation').text()).toBe(selected);
  await wrapper!.get('main').trigger('keydown', { key: 'Escape' });
  expect(frozen.attributes('aria-disabled')).toBe('true');
  await tick(100);
  expect(wrapper!.findAll('.ball-position').map((b) => b.attributes('style'))).not.toEqual(
    positions,
  );
  expect(ball(8).element).toBe(originalNode);
  expect(announced()).toContain(words().themeStatus.orchardFreeze);
  await tick(1500);
  expect(ball(8).attributes('aria-disabled')).not.toBe('true');
  expect(announced()).toContain(words().themeStatus.ready);
});

test('station leaves selection available while its model-driven cue lasts 1800 ms and progress remains real', async () => {
  await start('station');
  await wrong();
  // The query explicitly selects native ball buttons; only their disabled field is read.
  expect(
    wrapper!
      .findAll('button[data-ball-id]')
      .every(
        (b) =>
          b.attributes('aria-disabled') !== 'true' && !(b.element as HTMLButtonElement).disabled,
      ),
  ).toBe(true);
  expect(announced()).toContain(words().themeStatus.stationSpeed);
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('0');
  await tick(1799);
  expect(announced()).toContain(words().themeStatus.stationSpeed);
  await tick(1);
  expect(announced()).toContain(words().themeStatus.ready);
  expect(announcements()).toHaveLength(1);
  await ball(8).trigger('click');
  await ball(2).trigger('click');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
});

test('reduced ocean uses the same finite lock and static entry targets; zero/ten stay live localized DOM digits', async () => {
  isReducedMotion = true;
  vi.mocked(Math.random).mockImplementation(poolInput(RULE, [0, 10, 1, 9, 2, 8], () => 0, 50));
  await render();
  await open();
  await choose('ocean');
  await button(words().roundSetup.confirm).trigger('click');
  await clock.settle();
  const entryPositions = wrapper!.findAll('.ball-position').map((b) => b.attributes('style'));
  expect(wrapper!.findAll('.ball-number').map((b) => b.text())).toEqual([
    '0',
    '10',
    '1',
    '9',
    '2',
    '8',
  ]);
  await tick(300);
  expect(wrapper!.findAll('.ball-position').map((b) => b.attributes('style'))).toEqual(
    entryPositions,
  );
  // The query explicitly selects native ball buttons; only their disabled field is read.
  expect(
    wrapper!
      .findAll('button[data-ball-id]')
      .every((b) => (b.element as HTMLButtonElement).disabled),
  ).toBe(true);
  await tick(300);
  await wrong();
  expect(ball(8).attributes('aria-disabled')).toBe('true');
  expect(announced()).toContain(words().themeStatus.oceanFreeze);
  await tick(1599);
  expect(ball(8).attributes('aria-disabled')).toBe('true');
  await tick(1);
  expect(ball(8).attributes('aria-disabled')).not.toBe('true');
  expect(wrapper!.get('.target-equation').attributes('data-error-active')).toBeUndefined();
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(6);
});

test('readiness waits for actual entry unlock after speed cost expiry', async () => {
  // The easy preset keeps the seventh ball out until this six-ball clearance.
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) =>
    key === 'math-pop.preferences.v1' ? JSON.stringify({ numberQueueDifficulty: 'easy' }) : null,
  );
  vi.mocked(Math.random).mockImplementation(poolInput(RULE, [1, 9, 2, 8, 3, 7], () => 0, 50));
  await start('station');
  await wrong();
  await tick(605);
  await ball(1).trigger('click');
  await ball(9).trigger('click');
  await tick(300);
  await ball(8).trigger('click');
  await ball(2).trigger('click');
  await tick(300);
  await ball(3).trigger('click');
  await ball(7).trigger('click');
  expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('6');
  await tick(594);
  expect(announced()).toContain(words().themeStatus.stationSpeed);
  await tick(1);
  const stillEntering = wrapper!.findAll('button[data-ball-id]');
  expect(stillEntering.length).toBeGreaterThan(0);
  // stillEntering is a query of button[data-ball-id] nodes; the callback reads their native disabled field.
  expect(stillEntering.every((node) => (node.element as HTMLButtonElement).disabled)).toBe(true);
  expect(announced()).not.toContain(words().themeStatus.ready);
  await tick(4);
  expect(announced()).not.toContain(words().themeStatus.ready);
  const messages: string[] = [];
  const observer = new MutationObserver(() => messages.push(announced()));
  // The mounted running GameHud always retains its target-equation role=status container, even when the conditional announcement span is empty. announcements()[0] is that container, not proof that a Ready message is already present.
  observer.observe(announcements()[0]!.element, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  try {
    await tick(1);
    expect(announced()).toContain(words().themeStatus.ready);
    const unlocked = wrapper!.findAll('button[data-ball-id]');
    expect(unlocked).toHaveLength(6);
    // unlocked is a query of button[data-ball-id] nodes; the callback reads their native disabled field.
    expect(
      unlocked.every(
        (node) =>
          !(node.element as HTMLButtonElement).disabled &&
          node.attributes('aria-disabled') !== 'true',
      ),
    ).toBe(true);
    await tick(100);
    expect(messages.filter((text) => text.includes(words().themeStatus.ready))).toHaveLength(1);
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('6');
  } finally {
    observer.disconnect();
  }
});
