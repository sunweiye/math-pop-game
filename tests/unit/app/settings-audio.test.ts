import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { shallowRef } from 'vue';
import { createEngine } from '@/games/number-queue/model/engine';
import { useAudio } from '@/games/number-queue/composables/useAudio';
import App from '@/app/App.vue';
import { createAppI18n } from '@/i18n';
import { resolveLocale } from '@/i18n/locale';
import { installClock } from '../../fixtures/games/number-queue/rule-combination-balance-model';
import { installSvgHost } from '../../fixtures/games/number-queue/rule-track-model';
import { settingsCatalog } from '../../fixtures/games/number-queue/settings-catalog';
import settingsCopy from '../../fixtures/shared/settings-copy.json';

let wrapper: VueWrapper | undefined;
let clock: ReturnType<typeof installClock>;
let svg: ReturnType<typeof installSvgHost>;
const tones = vi.fn();
const pitches = vi.fn();
const close = vi.fn(async () => {});
const audio = vi.fn(function () {
  const param = {
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
  };
  return {
    currentTime: 0,
    state: 'running',
    destination: {},
    close,
    createGain: () => ({ connect: vi.fn(), gain: param }),
    createOscillator: () => ({
      connect: vi.fn(),
      frequency: { ...param, setValueAtTime: pitches },
      start: tones,
      stop: vi.fn(),
    }),
  };
});
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  clock = installClock();
  svg = installSvgHost();
  vi.stubGlobal('AudioContext', audio);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  svg.restore();
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
async function render() {
  wrapper = mount(App, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(resolveLocale('en'))] },
  });
  await clock.settle();
  return wrapper;
}

async function startRound(game: VueWrapper): Promise<void> {
  await game.get('.start-button').trigger('click');
  await game.get('.setup-actions .green').trigger('click');
  await clock.settle();
}

async function openPauseSettings(game: VueWrapper): Promise<void> {
  await game.get('.pause-button').trigger('click');
  await game.get('[role="dialog"] [data-settings]').trigger('click');
}

function expectUnavailable(
  game: VueWrapper,
  language: keyof typeof settingsCopy,
  isEnabled: boolean,
): void {
  const toggle = game.get<HTMLButtonElement>('button[role="switch"]');
  expect(toggle.element.disabled).toBe(true);
  expect(toggle.attributes('aria-checked')).toBe(String(isEnabled));
  const description = toggle.attributes('aria-describedby');
  expect(description).toBeTruthy();
  const hint = game.get(`.app-settings #${description}`);
  expect(hint.isVisible()).toBe(true);
  expect(hint.text()).toBe(settingsCopy[language].soundUnavailable);
}

function expectAvailable(game: VueWrapper): void {
  const toggle = game.get<HTMLButtonElement>('button[role="switch"]');
  expect(toggle.element.disabled).toBe(false);
  expect(toggle.attributes('aria-describedby')).toBeUndefined();
  expect(game.get('.app-settings').text()).not.toContain(settingsCopy.en.soundUnavailable);
}

test.each([true, false])(
  'missing Web Audio preserves sound=%s across settings changes',
  async (sound) => {
    const key = 'math-pop.preferences.v1';
    localStorage.setItem(key, JSON.stringify({ sound }));
    vi.stubGlobal('AudioContext', undefined);
    const game = await render();
    await game.get('[data-settings]').trigger('click');
    expectUnavailable(game, 'en', sound);
    for (const language of ['zh', 'de'] as const) {
      game.get<HTMLButtonElement>('button[role="switch"]').element.click();
      await game.get('input[value="hard"]').setValue(true);
      await game.get('select[name="language"]').setValue(language);
      await game.get('[data-save]').trigger('click');
      expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toMatchObject({
        difficulty: 'hard',
        language,
        sound,
      });
      await game.get('[data-settings]').trigger('click');
      expectUnavailable(game, language, sound);
    }
  },
);

test.each(['constructor', 'tone', 'resume'])(
  'a %s failure allows play and a fresh attempt on continue',
  async (failure) => {
    const brokenAudio = vi.fn(function () {
      const error = new Error('Audio blocked');
      if (failure === 'constructor') {
        throw error;
      }
      if (failure === 'resume') {
        return { ...audio(), state: 'suspended', resume: vi.fn().mockRejectedValue(error) };
      }
      return {
        ...audio(),
        createOscillator() {
          throw error;
        },
      };
    });
    vi.stubGlobal('AudioContext', brokenAudio);
    const game = await render();
    await startRound(game);
    await clock.tick(100);
    expect(clock.frames.size).toBe(1);
    await openPauseSettings(game);
    expect(brokenAudio).toHaveBeenCalledTimes(1);
    expectUnavailable(game, 'en', true);
    await game.get('[data-save]').trigger('click');
    audio.mockClear();
    vi.stubGlobal('AudioContext', audio);
    await game.get('[data-default-focus]').trigger('click');
    expect(audio).toHaveBeenCalledTimes(1);
    await openPauseSettings(game);
    expectAvailable(game);
  },
);

test('a late resume rejection from a paused context cannot disable a healthy replacement', async () => {
  let rejectResume: ((error: Error) => void) | undefined;
  const pending = new Promise<void>((_, reject) => {
    rejectResume = reject;
  });
  const resume = vi.fn(() => pending);
  vi.stubGlobal('AudioContext', function () {
    return { ...audio(), state: 'suspended', resume };
  });
  const game = await render();
  await startRound(game);
  expect(resume).toHaveBeenCalledOnce();
  await game.get('.pause-button').trigger('click');
  vi.stubGlobal('AudioContext', audio);
  await game.get('[data-default-focus]').trigger('click');
  expect(audio).toHaveBeenCalledTimes(2);
  rejectResume?.(new Error('Old context closed'));
  await clock.settle();
  await openPauseSettings(game);
  expectAvailable(game);
});

test('a cleanup rejection does not count as a playback failure', async () => {
  const game = await render();
  await startRound(game);
  close.mockRejectedValueOnce(new Error('Device already released'));
  await openPauseSettings(game);
  expect(close).toHaveBeenCalledOnce();
  expectAvailable(game);
});

test('children see icons with readable labels and one native language picker', async () => {
  const game = await render();
  expect(game.get('.start-button').text()).toBe('Tap to start');
  expect(game.get('.start-button svg[data-icon="play"]').attributes('aria-hidden')).toBe('true');
  expect(
    game.find('.app-status-button[data-status="install"] svg[aria-hidden="true"] > path').exists(),
  ).toBe(true);
  await game.get('[data-settings]').trigger('click');
  const picker = game.get<HTMLSelectElement>('select[name="language"]');
  expect(picker.element.labels?.[0]?.textContent).toContain('Language');
  expect(picker.element.value).toBe('auto');
  expect([...picker.element.options].map((option) => option.value).sort()).toEqual([
    'auto',
    'de',
    'en',
    'zh',
  ]);
  expect(game.get('.app-settings svg[data-icon="language"]').attributes('aria-hidden')).toBe(
    'true',
  );
  expect(game.get('[data-save] svg').attributes('data-icon')).toBe('check');
  await game.get('.actions .secondary').trigger('click');
  await game.get('.start-button').trigger('click');
  expect(game.get('.setup-actions .green svg').attributes('data-icon')).toBe('play');
  expect(game.get('.setup-actions .secondary svg').attributes('data-icon')).toBe('cancel');
  await game.get('.setup-actions .green').trigger('click');
  await game.get('.pause-button').trigger('click');
  expect(game.get('.game-dialog .green svg').attributes('data-icon')).toBe('play');
  expect(game.get('.game-dialog .yellow svg').attributes('data-icon')).toBe('restart');
  expect(game.get('.game-dialog [data-settings] svg').attributes('data-icon')).toBe('settings');
});

test('settings save language, speed and mute across remounts without starting a round', async () => {
  const game = await render();
  expect(audio).not.toHaveBeenCalled();
  await game.get('[data-settings]').trigger('click');
  await game.get('input[value="hard"]').setValue(true);
  await game.get('select[name="language"]').setValue('de');
  await game.get('[role="switch"]').trigger('click');
  await game.get('[data-save]').trigger('click');
  expect(document.documentElement.lang).toBe('de');
  expect(document.title).toContain('Mathe');
  expect(game.get('[data-settings]').attributes('aria-label')).toBe('Einstellungen');
  expect(clock.frames.size).toBe(0);
  game.unmount();
  const next = await render();
  await next.get('[data-settings]').trigger('click');
  expect(next.find('input[value="hard"]:checked').exists()).toBe(true);
  expect(next.find('select[name="language"] option[value="de"]:checked').exists()).toBe(true);
  expect(next.get('[role="switch"]').attributes('aria-checked')).toBe('false');
  expectAvailable(next);
  await next.get('[data-save]').trigger('click');
  await next.get('.start-button').trigger('click');
  await next.get('.setup-actions .green').trigger('click');
  expect(audio).not.toHaveBeenCalled();
});
test('automatic selection can change catalogs without changing the first requested tag', async () => {
  const preferences = 'math-pop.preferences.v1';
  localStorage.setItem(
    preferences,
    JSON.stringify({
      language: 'auto',
      numberQueueDifficulty: 'hard',
      sound: false,
      otherGame: 12,
    }),
  );
  const languages = vi.spyOn(navigator, 'languages', 'get');
  const game = await render();
  for (const [choice, fallback, expected] of [
    ['auto', 'de-AT', 'de'],
    ['auto', 'zh-DE', 'zh'],
    ['en', 'de-AT', 'en'],
    ['auto', 'de-AT', 'de'],
  ] as const) {
    languages.mockReturnValue(['fr-CA', fallback]);
    await game.get('[data-settings]').trigger('click');
    await game.get('select[name="language"]').setValue(choice);
    await game.get('[data-save]').trigger('click');
    await clock.settle();
    expect(document.documentElement.lang).toBe(expected === 'zh' ? 'zh-Hans' : expected);
    expect(game.get('.start-button').text()).toBe(settingsCatalog(expected).game.start);
    await game.get('[data-settings]').trigger('click');
    expect(game.get('#settings-title').text()).toBe(settingsCopy[expected].title);
    expect(game.get('legend').text()).toBe(settingsCopy[expected].difficulty);
    expect(game.find('input[value="hard"]:checked').exists()).toBe(true);
    expect(game.get('[role="switch"]').attributes('aria-checked')).toBe('false');
    await game.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
    expect(JSON.parse(localStorage.getItem(preferences) ?? '{}')).toMatchObject({
      language: choice,
      difficulty: 'hard',
      numberQueueDifficulty: 'hard',
      sound: false,
      otherGame: 12,
    });
  }
});
test.each([
  ['easy', 'hard', 'easy'],
  ['invalid', 'hard', 'hard'],
  ['invalid', 'invalid', 'medium'],
] as const)(
  'global speed %s with legacy speed %s selects %s without writing on open or cancel',
  async (difficulty, numberQueueDifficulty, expected) => {
    const key = 'math-pop.preferences.v1';
    const original = JSON.stringify({ difficulty, numberQueueDifficulty, otherGame: 12 });
    localStorage.setItem(key, original);
    const game = await render();
    const opener = game.get('[data-settings]');
    await opener.trigger('click');
    await clock.settle();
    expect(game.get('.app-settings input:checked').attributes('value')).toBe(expected);
    expect(game.find('.game-frame .app-settings').exists()).toBe(false);
    expect(localStorage.getItem(key)).toBe(original);
    await game.get('input[value="easy"]').setValue(true);
    await game.get('.app-settings .secondary').trigger('click');
    await clock.settle();
    expect(document.activeElement).toBe(opener.element);
    expect(localStorage.getItem(key)).toBe(original);
  },
);

test('settings preserve the inert start button appearance while PWA panels disable it', async () => {
  const game = await render();
  const start = game.get<HTMLButtonElement>('.start-button');
  await game.get('[data-settings]').trigger('click');
  const world = game.get('.game-world');
  expect(world.attributes()).toHaveProperty('inert');
  expect(world.attributes('aria-hidden')).toBe('true');
  expect(start.classes()).toContain('green');
  expect(start.element.disabled).toBe(false);
  await start.trigger('click');
  expect(game.findAll('[role="dialog"]')).toHaveLength(1);
  expect(game.find('.app-settings').exists()).toBe(true);
  await game.get('.app-settings .secondary').trigger('click');
  await clock.settle();
  expect(game.find('[role="dialog"]').exists()).toBe(false);
  await game.get('.app-status-button').trigger('click');
  expect(game.find('.app-status-dialog').exists()).toBe(true);
  expect(start.element.disabled).toBe(true);
  expect(world.attributes()).toHaveProperty('inert');
});

test('a cancelled draft does not change preferences, and pause settings do not resume play', async () => {
  const game = await render();
  await game.get('[data-settings]').trigger('click');
  await game.get('select[name="language"]').setValue('zh');
  await game.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  expect(game.get('.start-button').text()).toBe('Tap to start');
  await game.get('.start-button').trigger('click');
  await game.get('.setup-actions .green').trigger('click');
  expect(tones).toHaveBeenCalled();
  const initial = tones.mock.calls.length;
  await clock.tick(100);
  expect(tones).toHaveBeenCalledTimes(initial);
  await game.get('.pause-button').trigger('click');
  await game.get('[role="dialog"] [data-settings]').trigger('click');
  await game.get('input[value="easy"]').setValue(true);
  await game.get('[data-save]').trigger('click');
  await clock.settle();
  expect(game.get('[role="dialog"]').text()).toContain('Keep playing');
  expect(clock.frames.size).toBe(0);
  await game.get('[data-default-focus]').trigger('click');
  expect(clock.frames.size).toBe(1);
  expect(tones).toHaveBeenCalledTimes(initial);
});

test('storage failure keeps the selection active and indicates that it is temporary', async () => {
  localStorage.setItem('math-pop.preferences.v1', '{');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage disabled');
  });
  const game = await render();
  await game.get('[data-settings]').trigger('click');
  expect(game.find('input[value="medium"]:checked').exists()).toBe(true);
  await game.get('select[name="language"]').setValue('zh');
  await game.get('[data-save]').trigger('click');
  expect(document.documentElement.lang).toBe('zh-Hans');
  expect(game.get('[role="alert"]').text()).toContain('本地存储');
  await game.get('[role="dialog"]').trigger('keydown', { key: 'Escape' });
  await game.get('[data-settings]').trigger('click');
  expect(game.find('select[name="language"] option[value="zh"]:checked').exists()).toBe(true);
});

test('each theme has its own entry cue, including a longer round after a short one', () => {
  const game = createEngine({ trackLength: 960, random: () => 0 });
  const state = shallowRef(game.getSnapshot());
  wrapper = mount({
    setup() {
      useAudio(state, () => true);
      return () => null;
    },
  });
  const notes = new Set<number>();
  for (const theme of ['forest', 'ocean', 'energy', 'station', 'orchard', 'workshop'] as const) {
    game.restart();
    state.value = game.getSnapshot();
    pitches.mockClear();
    game.start({ operation: 'add', target: theme === 'forest' ? 1 : 10 }, 960, theme);
    state.value = game.getSnapshot();
    expect(pitches).toHaveBeenCalledTimes(2);
    notes.add(pitches.mock.calls[0]?.[0]);
  }
  expect(notes.size).toBe(6);
  wrapper.unmount();
  wrapper = undefined;
  expect(close).toHaveBeenCalledTimes(6);
});

test('entry, correct, refill, error and endpoint play once per event without repeating on frames', () => {
  const game = createEngine({ trackLength: 960, random: () => 0 });
  const state = shallowRef(game.getSnapshot());
  wrapper = mount({
    setup() {
      useAudio(state, () => true);
      return () => null;
    },
  });
  function publish() {
    state.value = game.getSnapshot();
    state.value = game.getSnapshot();
  }
  game.start({ operation: 'add', target: 1 });
  publish();
  game.advance(300);
  publish();
  expect(tones).toHaveBeenCalledTimes(2);
  for (const ball of game.getSnapshot().balls) {
    game.select(ball.id);
    publish();
  }
  expect(state.value.feedback.kind).toBe('correct');
  expect(tones).toHaveBeenCalledTimes(6);
  game.restart();
  publish();
  game.start({ operation: 'add', target: 10 });
  publish();
  game.advance(600);
  publish();
  const [first, ...rest] = state.value.balls;
  if (!first) {
    throw new Error('Missing opening batch');
  }
  const wrong = rest.find((ball) => first.value + ball.value !== 10);
  if (!wrong) {
    throw new Error('Missing incorrect pair');
  }
  tones.mockClear();
  game.select(first.id);
  publish();
  expect(tones).not.toHaveBeenCalled();
  game.select(wrong.id);
  publish();
  expect(state.value.feedback.kind).toBe('incorrect');
  expect(tones).toHaveBeenCalledTimes(1);
  game.advance(100000);
  publish();
  expect(state.value.status).toBe('gameOver');
  expect(tones).toHaveBeenCalledTimes(2);
  expect(pitches).toHaveBeenLastCalledWith(392, 0);
});

test('blocked audio is optional and ordinary single births sound exactly once', () => {
  const game = createEngine({ trackLength: 960, random: () => 0 });
  const state = shallowRef(game.getSnapshot());
  wrapper = mount({
    setup() {
      useAudio(state, () => true);
      return () => null;
    },
  });
  game.start();
  state.value = game.getSnapshot();
  const stock = state.value.remainingToSpawn;
  // Allow the 600 ms batch entry and enough transport for one ordinary birth.
  game.advance(3000);
  state.value = game.getSnapshot();
  expect(state.value.remainingToSpawn).toBe(stock - 1);
  expect(tones).toHaveBeenCalledTimes(3);
  game.pause();
  state.value = game.getSnapshot();
  expect(close).toHaveBeenCalledTimes(1);
  vi.stubGlobal('AudioContext', undefined);
  game.resume();
  state.value = game.getSnapshot();
  game.advance(3000);
  state.value = game.getSnapshot();
  expect(state.value.status).toBe('running');
  expect(tones).toHaveBeenCalledTimes(3);
});
