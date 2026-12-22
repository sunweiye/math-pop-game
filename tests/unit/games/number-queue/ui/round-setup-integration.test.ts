import { dialogTitle } from '../../../../fixtures/shared/dialog-title';
import { expectedProfile } from '../../../../fixtures/games/number-queue/rule-track-model';
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, readonly, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import type { usePwa } from '@/services/pwa';
import type { PwaState } from '@/pwa/types';
import {
  ALL_RULES,
  LENGTH,
  domain,
  generationDraws,
  legal,
} from '../../../../fixtures/games/number-queue/round-setup-model';
import copy from '../../../../fixtures/games/number-queue/round-setup-copy.json';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
}

// Real App/useGame/engine/rules. Only external PWA, native geometry and wall/RAF inputs are controlled.
// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({ pwa: undefined }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));
let wrapper: VueWrapper | undefined,
  now: number,
  serial: number,
  frames: Map<number, FrameRequestCallback>;
async function settle() {
  await nextTick();
  await nextTick();
}
beforeEach(() => {
  now = 0;
  serial = 0;
  frames = new Map();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++serial, callback);
    return serial;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(SVGElement.prototype, 'getTotalLength', {
    configurable: true,
    value: () => LENGTH,
  });
  Object.defineProperty(SVGElement.prototype, 'getPointAtLength', {
    configurable: true,
    value: (s: number) => ({ x: 100 + s, y: 212 }),
  });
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(SVGElement.prototype, 'getTotalLength');
  Reflect.deleteProperty(SVGElement.prototype, 'getPointAtLength');
  document.body.innerHTML = '';
});
// The mapped queries run after awaited render() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render() {
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(resolveLocale('en'))] },
  });
  await settle();
}
async function tick(delta: number) {
  now += delta;
  const callbacks = [...frames.values()];
  frames.clear();
  callbacks.forEach((fn) => fn(now));
  await settle();
}
function button(text: string) {
  const found = wrapper!.findAll('button').find((n) => n.text() === text);
  expect(found, `actual button ${text}`).toBeDefined();
  // The button helper asserts its matched button is defined before returning the result.
  return found!;
}
function equation() {
  return wrapper!.get('.target-equation').text().replace(/\s/g, '');
}

test.each(ALL_RULES)(
  'actual App $operation/$target confirms lazy real rule, entry and a real legal pair without math/model mocks',
  async (rule) => {
    await render();
    expect(Math.random).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
    await wrapper!.get('.start-button').trigger('click');
    await settle();
    expect(wrapper!.find('[role="dialog"]').exists()).toBe(true);
    expect(Math.random).not.toHaveBeenCalled();
    await wrapper!.get(`input[type="radio"][value="${rule.target}"]`).setValue(true);
    await wrapper!.get(`input[type="radio"][value="${rule.operation}"]`).setValue(true);
    expect(Math.random).not.toHaveBeenCalled();
    await button(copy.messages.en.roundSetup.confirm).trigger('click');
    await settle();
    expect(Math.random).toHaveBeenCalledTimes(
      generationDraws(rule, expectedProfile(rule).totalBalls),
    );
    expect(frames.size).toBe(1);
    const batch = expectedProfile(rule).batchSize;
    // Each slice advances the single entry clock and settles Vue before the next slice; parallel ticks would observe the wrong remaining entry time.
    for (let remaining = 120 + 80 * batch; remaining > 0; remaining -= Math.min(200, remaining)) {
      await tick(Math.min(200, remaining));
    }
    const balls = wrapper!.findAll('button[data-ball-id]');
    expect(balls).toHaveLength(batch);
    const [lo, hi] = domain(rule);
    const values = balls.map((n) => Number(n.get('.ball-number').text()));
    expect(values.every((v) => Number.isInteger(v) && v >= lo && v <= hi)).toBe(true);
    expect(balls.every((n) => n.attributes('disabled') === undefined)).toBe(true);
    let pair: readonly [firstIndex: number, secondIndex: number] | undefined;
    for (let i = 0; i < batch && !pair; i += 1) {
      for (let j = i + 1; j < batch; j += 1) {
        if (legal(values[i], values[j], rule)) {
          pair = [i, j];
          break;
        }
      }
    }
    expect(pair).toBeDefined();
    // The accepted batch length is asserted before values is mapped from those same balls. Both search indices are bounded by batch; pair is checked defined before destructuring its ids and issuing sequential clicks.
    const [i, j] = pair!,
      a = values[i]!,
      b = values[j]!,
      ids = balls.map((n) => n.attributes('data-ball-id'));
    await balls[i]!.trigger('click');
    const actualEquation = equation();
    let expectedEquation: string;
    if (rule.operation === 'add') {
      expectedEquation = `${a}+_=${rule.target}`;
    } else if (a < rule.target) {
      expectedEquation = `_−${a}=${rule.target}`;
    } else {
      expectedEquation = `${a}−_=${rule.target}`;
    }
    expect(actualEquation).toBe(expectedEquation);
    await balls[j]!.trigger('click');
    await settle();
    expect(equation()).toBe(
      rule.operation === 'add'
        ? `${a}+${b}=${rule.target}`
        : `${Math.max(a, b)}−${Math.min(a, b)}=${rule.target}`,
    );
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
    expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')).toBe(
      String(expectedProfile(rule).totalBalls),
    );
    if (batch === 6) {
      expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(4);
      for (let k = 0; k < batch; k += 1) {
        if (k !== i && k !== j) {
          expect(wrapper!.get(`[data-ball-id="${ids[k]}"] .ball-number`).text()).toBe(
            String(values[k]),
          );
        }
      }
    } else {
      for (const id of ids) {
        expect(wrapper!.find(`[data-ball-id="${id}"]`).exists()).toBe(false);
      }
      expect(Math.random).toHaveBeenCalledTimes(
        generationDraws(rule, expectedProfile(rule).totalBalls),
      );
      await tick(200);
      await tick(80);
      const next = wrapper!.findAll('button[data-ball-id]');
      expect(next).toHaveLength(2);
      expect(
        next.every(
          (ball) => Number(ball.attributes('data-ball-id')) > Math.max(...ids.map(Number)),
        ),
      ).toBe(true);
      expect(
        Number(wrapper!.get('[role="progressbar"]').attributes('aria-valuemax')) -
          Number(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')) -
          next.length,
      ).toBe(expectedProfile(rule).totalBalls - 4);
      expect(wrapper!.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('2');
    }
    expect(Math.random).toHaveBeenCalledTimes(
      generationDraws(rule, expectedProfile(rule).totalBalls),
    );
  },
);

test('cancel draws nothing, double confirmation generates one bag and a fresh mount uses defaults', async () => {
  await render();
  await wrapper!.get('.start-button').trigger('click');
  await settle();
  expect(wrapper!.find('[role="dialog"]').exists()).toBe(true);
  await wrapper!.get('input[value="1"]').setValue(true);
  await wrapper!.get('input[value="subtract"]').setValue(true);
  await button(copy.messages.en.roundSetup.cancel).trigger('click');
  await settle();
  expect(Math.random).not.toHaveBeenCalled();
  expect(equation()).toBe('_+_=10');
  await wrapper!.get('.start-button').trigger('click');
  await settle();
  await wrapper!.get('input[value="1"]').setValue(true);
  await wrapper!.get('input[value="subtract"]').setValue(true);
  const confirm = button(copy.messages.en.roundSetup.confirm);
  // The confirm lookup comes from button(), which checks existence. Each input[value] selector explicitly selects a native input; re-render is awaited after the prior wrapper is cleared.
  (confirm.element as HTMLButtonElement).click();
  (confirm.element as HTMLButtonElement).click();
  await settle();
  expect(Math.random).toHaveBeenCalledTimes(63);
  expect(equation()).toBe('_−_=1');
  await wrapper!.get('.pause-button').trigger('click');
  await settle();
  await button('Restart game').trigger('click');
  await settle();
  expect(dialogTitle(wrapper, '.round-setup-dialog')).toBe('Choose your game');
  expect(equation()).toBe('_−_=1');
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.findAll('.ball-number').map((n) => n.text())).toEqual([
    '0',
    '1',
    '1',
    '2',
    '2',
    '3',
  ]);
  expect(Math.random).toHaveBeenCalledTimes(63);
  expect((wrapper!.get('input[value="1"]').element as HTMLInputElement).checked).toBe(true);
  expect((wrapper!.get('input[value="subtract"]').element as HTMLInputElement).checked).toBe(true);
  await wrapper!.get('input[value="10"]').setValue(true);
  await wrapper!.get('input[value="add"]').setValue(true);
  await button(copy.messages.en.roundSetup.cancel).trigger('click');
  await settle();
  expect(equation()).toBe('_−_=1');
  expect(wrapper!.findAll('.ball-number').map((n) => n.text())).toEqual([
    '0',
    '1',
    '1',
    '2',
    '2',
    '3',
  ]);
  expect(Math.random).toHaveBeenCalledTimes(63);
  await wrapper!.get('.start-button').trigger('click');
  await settle();
  expect((wrapper!.get('input[value="1"]').element as HTMLInputElement).checked).toBe(true);
  expect((wrapper!.get('input[value="subtract"]').element as HTMLInputElement).checked).toBe(true);
  wrapper!.unmount();
  wrapper = undefined;
  const draws = vi.mocked(Math.random).mock.calls.length;
  await render();
  expect(equation()).toBe('_+_=10');
  expect(Math.random).toHaveBeenCalledTimes(draws);
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
});
