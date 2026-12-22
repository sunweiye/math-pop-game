import { dialogTitle } from '../../../../fixtures/shared/dialog-title';
import { mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, readonly, shallowRef } from 'vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import App from '@/app/App.vue';
import GameBoard from '@/games/number-queue/GameBoard.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import type { RoundRule } from '@/games/number-queue/model/types';
import type { PwaState } from '@/pwa/types';
import type { usePwa } from '@/services/pwa';
import { generationDraws } from '../../../../fixtures/games/number-queue/round-setup-model';
import {
  REPRESENTATIVES,
  ROUTES,
  expectedRoute,
  expectedProfile,
  installSvgHost,
  sampleExpected,
} from '../../../../fixtures/games/number-queue/rule-track-model';

/** Hoisted test state populated by the mocked hooks. */
interface MockPorts {
  /** Uninitialized until beforeEach assigns the adapter before component mount. */
  pwa: ReturnType<typeof usePwa> | undefined;
}

// beforeEach assigns each adapter before mounts or test/helper reads; mocked hooks read only when invoked.
const ports = vi.hoisted<MockPorts>(() => ({ pwa: undefined }));
vi.mock('@/services/pwa', () => ({ usePwa: () => ports.pwa }));
let wrapper: VueWrapper | undefined, svg: ReturnType<typeof installSvgHost>;
let now: number, serial: number, frames: Map<number, FrameRequestCallback>;
async function settle() {
  await nextTick();
  await nextTick();
}
function plugin() {
  return createAppI18n(resolveLocale('en'));
}
beforeEach(() => {
  now = serial = 0;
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
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const state = shallowRef<PwaState>({
    cache: 'ready',
    offline: false,
    standalone: false,
    installAvailable: false,
    updateAvailable: false,
    updating: false,
    panel: 'none',
  });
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
  };
  svg = installSvgHost();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  svg.restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
async function tick(ms: number) {
  now += ms;
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(now));
  await settle();
}
function button(text: string) {
  const found = wrapper!.findAll('button').find((node) => node.text() === text);
  expect(found, `real UI button ${text}`).toBeDefined();
  // The helper checks its matched real button with toBeDefined() before returning it.
  return found!;
}
async function choose(rule: RoundRule) {
  await wrapper!.get('.start-button').trigger('click');
  await settle();
  await wrapper!.get(`input[value="${rule.target}"]`).setValue(true);
  await wrapper!.get(`input[value="${rule.operation}"]`).setValue(true);
}
// The mapped queries run after awaited render()/board() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function render() {
  wrapper = mount(App, { attachTo: document.body, global: { plugins: [plugin()] } });
  await settle();
}
function center() {
  // theme-endpoint is an author HTML wrapper in the mounted board; the helper only reads its rendered style/position.
  const style = wrapper!.get('.theme-endpoint').element as HTMLElement;
  return {
    x: Number.parseFloat(style.style.left) + 44,
    y: Number.parseFloat(style.style.top) + 40,
  };
}

test.each(REPRESENTATIVES)(
  'actual App confirms $operation/$target path, theme endpoint and rule-sized real batch together',
  async (rule) => {
    await render();
    expect(wrapper!.get('path.track-highlight').attributes('d')).toBe(ROUTES[3].path);
    expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
    await choose(rule);
    expect(wrapper!.get('path.track-highlight').attributes('d')).toBe(ROUTES[3].path);
    expect(Math.random).not.toHaveBeenCalled();
    await button('Start game').trigger('click');
    await settle();
    const row = expectedRoute(rule);
    expect(
      wrapper!
        .findAll('path.track-edge, path.track-glass, path.track-highlight')
        .map((p) => p.attributes('d')),
    ).toEqual(Array(3).fill(row.path));
    expect(center()).toEqual(row.end);
    expect(Math.random).toHaveBeenCalledTimes(
      generationDraws(rule, expectedProfile(rule).totalBalls),
    );
    expect(frames.size).toBe(1);
    const count = expectedProfile(rule).batchSize;
    // Entry slices advance one shared model clock; await its publication before the next slice or DOM assertion.
    for (let remaining = 120 + 80 * count; remaining > 0; remaining -= Math.min(200, remaining)) {
      await tick(Math.min(200, remaining));
    }
    const balls = wrapper!.findAll('button[data-ball-id]');
    expect(balls).toHaveLength(count);
    expect(new Set(balls.map((b) => b.attributes('data-ball-id'))).size).toBe(count);
    // balls is a query of native button[data-ball-id] elements; the cast is only for their disabled property.
    expect(balls.every((b) => !(b.element as HTMLButtonElement).disabled)).toBe(true);
    expect(svg.calls.length).toBe(row.path === ROUTES[3].path ? 1 : 2);
  },
);

test('cancel preserves the route, restart keeps the example and a fresh game uses three turns', async () => {
  await render();
  await choose({ target: 1, operation: 'subtract' });
  await button('Cancel').trigger('click');
  await settle();
  expect(wrapper!.get('path.track-highlight').attributes('d')).toBe(ROUTES[3].path);
  expect(svg.calls).toHaveLength(1);
  expect(Math.random).not.toHaveBeenCalled();
  await choose({ target: 1, operation: 'subtract' });
  await button('Start game').trigger('click');
  await tick(200);
  await tick(80);
  const ids = wrapper!.findAll('[data-ball-id]').map((b) => Number(b.attributes('data-ball-id')));
  await wrapper!.get('.pause-button').trigger('click');
  await settle();
  await button('Restart game').trigger('click');
  await settle();
  expect(dialogTitle(wrapper, '.round-setup-dialog')).toBe('Choose your game');
  expect(wrapper!.get('path.track-highlight').attributes('d')).toBe(ROUTES[3].path);
  expect(center()).toEqual(ROUTES[3].end);
  expect(wrapper!.findAll('[data-ball-id]')).toHaveLength(0);
  expect(wrapper!.findAll('.ball-number').map((n) => Number(n.text()))).toEqual([0, 1, 1, 2, 2, 3]);
  const draws = vi.mocked(Math.random).mock.calls.length;
  await wrapper?.get('input[value="10"]').setValue(true);
  await wrapper?.get('input[value="add"]').setValue(true);
  await button('Cancel').trigger('click');
  await settle();
  expect(wrapper!.get('path.track-highlight').attributes('d')).toBe(ROUTES[3].path);
  expect(Math.random).toHaveBeenCalledTimes(draws);
  await choose({ target: 1, operation: 'subtract' });
  await button('Start game').trigger('click');
  await tick(200);
  await tick(80);
  expect(
    wrapper!
      .findAll('[data-ball-id]')
      .every((b) => Number(b.attributes('data-ball-id')) > Math.max(...ids)),
  ).toBe(true);
  expect(svg.calls).toHaveLength(1);
  wrapper!.unmount();
  wrapper = undefined;
  await render();
  expect(wrapper!.get('path.track-highlight').attributes('d')).toBe(ROUTES[3].path);
});

// The mapped queries run after awaited render()/board() assigns wrapper; cleanup clears it only after those queries. A saved wrapper used for unmount is not claimed to remain mounted.
async function board(
  s: number,
  entryOffset: number | null,
  isReducedMotion = false,
  isExample = false,
) {
  const row = ROUTES[0];
  const i18n = plugin();
  const format = vi.spyOn(i18n.global, 'n');
  const updated = vi.fn();
  const mounted = mount(GameBoard, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      mixins: [
        {
          updated() {
            if (this.$el instanceof HTMLButtonElement && this.$el.hasAttribute('data-ball-id')) {
              updated();
            }
          },
        },
      ],
    },
    props: {
      geometry: { path: row.path, start: row.start, end: row.end },
      falling: false,
      track: sampleExpected(0),
      balls: [{ id: 501, value: 0, s }],
      example: isExample,
      exampleValues: isExample ? [0, 1] : [],
      entryOffset,
      reducedMotion: isReducedMotion,
      selectedId: null,
      disabled: entryOffset !== null,
      feedback: null,
      errorActive: false,
      dangerIntensity: 0,
      theme: 'forest',
      penalty: null,
      successActive: false,
    },
  });
  wrapper = mounted;
  await settle();
  return { mounted, i18n, updated, format };
}
test('motion updates the wrapper but not the ball or its number formatter', async () => {
  const { mounted, i18n, updated, format } = await board(30, null);
  const ball = mounted.get('[data-ball-id="501"]');
  const original = ball.element;
  expect(format).toHaveBeenCalled();
  const positions = new Set<number>();
  const html = ball.html();
  format.mockClear();
  updated.mockClear();
  // Flush each position separately so Vue cannot batch the 60 frames into one render.
  for (let frame = 1; frame <= 60; frame += 1) {
    await mounted.setProps({ balls: [{ id: 501, value: 0, s: 30 + frame }] });
    positions.add(position().x);
    expect(mounted.get('[data-ball-id="501"]').element).toBe(original);
    expect(ball.html()).toBe(html);
  }
  expect(positions.size).toBe(60);
  expect.soft(updated).not.toHaveBeenCalled();
  expect.soft(format).not.toHaveBeenCalled();
  await mounted.setProps({ selectedId: 501 });
  expect(ball.attributes('aria-pressed')).toBe('true');
  expect(updated).toHaveBeenCalled();
  format.mockClear();
  await mounted.setProps({ balls: [{ id: 501, value: 4, s: 90 }] });
  expect(ball.text()).toBe('4');
  expect(format).toHaveBeenCalled();
  i18n.global.locale.value = 'de';
  await settle();
  expect(ball.attributes('aria-label')).toBe('Zahl 4');
  await ball.trigger('click');
  expect(mounted.emitted('select')).toEqual([[501]]);
});
function position() {
  // board() mounts the real GameBoard using finite sampled coordinates. ball-position is an HTML div whose authored translate(xpx, ypx) string contains both numeric coordinates consumed by this regex.
  const transform = (wrapper!.get('.ball-position').element as HTMLElement).style.transform;
  const [x, y] = transform.match(/[-+]?\d*\.?\d+(?:e[-+]?\d+)?/gi)!.map(Number);
  return { x: x! + 26, y: y! + 26 };
}
test('actual Board negative batch entry follows horizontal mouth, hides partial glyph and has no button', async () => {
  await board(-16, 48);
  const row = ROUTES[0],
    actual = position();
  expect(actual.x).toBeCloseTo(100 - 16, 3);
  expect(actual.y).toBeCloseTo(212, 3);
  expect(wrapper!.find('[data-ball-id]').exists()).toBe(false);
  expect(wrapper!.find('.ball-number').exists()).toBe(false);
  expect(wrapper!.get('.ball-position').attributes('aria-hidden')).toBe('true');
  // board() has mounted the real entrance HTML image element before this position read; this is a native HTML node, not an SVG path cast.
  const entrance = wrapper!.get('.theme-entrance').element as HTMLElement;
  expect(Number.parseFloat(entrance.style.left) + 100).toBe(row.start.x);
  expect(Number.parseFloat(entrance.style.top) + 60).toBe(row.start.y);
  expect(['', 'none']).toContain(entrance.style.transform);
  expect(center()).toEqual(row.end);
});
test('reduced entry shows static target on same sampled route; ordinary birth 0 is fully labelled/selectable', async () => {
  await board(-16, 48, true);
  const row = ROUTES[0],
    actual = position();
  expect(actual.x).toBeCloseTo(100 + 32, 3);
  expect(actual.y).toBeCloseTo(212, 3);
  expect(wrapper!.find('.ball-number').exists()).toBe(true);
  wrapper!.unmount();
  wrapper = undefined;
  await board(0, null);
  expect(position()).toEqual(row.start);
  expect(wrapper!.get('button[data-ball-id="501"]').attributes('aria-label')).toContain('0');
  expect(wrapper!.get('.ball-number').text()).toBe('0');
  expect(wrapper!.get('.ball-position').attributes('aria-hidden')).toBeUndefined();
});
