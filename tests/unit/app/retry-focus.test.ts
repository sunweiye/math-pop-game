import { mount } from '@vue/test-utils';
import { expect, expectTypeOf, test, vi } from 'vitest';
import { nextTick, shallowRef } from 'vue';
import { usePwaFocus } from '@/app/composables/usePwaFocus';
import type { Ball } from '@/games/number-queue/model/types';
import type { UseFocusOptions } from '@/games/number-queue/types';
import type { UsePwaApi, PwaState } from '@/pwa/types';

test('focus always receives a read-only list of balls', () => {
  expectTypeOf<ReturnType<UseFocusOptions['balls']>>().toEqualTypeOf<readonly Ball[]>();
});

test('the cache retry contract exposes the asynchronous command and completion', () => {
  expectTypeOf<UsePwaApi['retry']>().toEqualTypeOf<() => Promise<void>>();
});

function mountFocus(isPaused = false) {
  const target = document.createElement('button');
  const focus = vi.spyOn(target, 'focus');
  const state = { hasModal: false, isRunning: false };
  let game = {
    get ready() {
      return !isPaused && !state.isRunning;
    },
    get obscured() {
      return state.hasModal;
    },
    pauseReason: isPaused ? 'pwa' : null,
    pauseForStatus: () => false,
  };
  function replaceGame() {
    game = { ...game };
  }
  const cache = shallowRef<PwaState['cache']>('error');
  const panel = shallowRef<PwaState['panel']>('status');
  const updating = shallowRef(false);
  const wrapper = mount({
    setup() {
      usePwaFocus({
        game: () => game,
        state: () => ({ panel: panel.value, cache: cache.value, updating: updating.value }),
        dialog: () => null,
        statusButton: () => null,
        cacheStatus: () => target,
      });
    },
    render: () => null,
  });
  return { wrapper, focus, state, cache, panel, updating, replaceGame };
}

test('focus moves once on the next render while retry is pending', async () => {
  const { wrapper, focus, cache } = mountFocus();
  try {
    cache.value = 'preparing';
    expect(focus).not.toHaveBeenCalled();
    await nextTick();
    expect(focus).toHaveBeenCalledOnce();
    cache.value = 'ready';
    await nextTick();
    expect(focus).toHaveBeenCalledOnce();
  } finally {
    wrapper.unmount();
  }
});

test('a retry from a PWA-paused game moves focus to the status line', async () => {
  const { wrapper, focus, cache } = mountFocus(true);
  try {
    cache.value = 'preparing';
    await nextTick();
    expect(focus).toHaveBeenCalledOnce();
  } finally {
    wrapper.unmount();
  }
});

test.each(['modal', 'status', 'unmount', 'replacement', 'closed', 'updating'])(
  'retry cannot steal focus after %s',
  async (change) => {
    const { wrapper, focus, state, cache, panel, updating, replaceGame } = mountFocus();
    cache.value = 'preparing';
    if (change === 'unmount') {
      wrapper.unmount();
    } else if (change === 'replacement') {
      replaceGame();
    } else if (change === 'closed') {
      panel.value = 'none';
    } else if (change === 'updating') {
      updating.value = true;
    } else {
      state.hasModal = change === 'modal';
      state.isRunning = change === 'status';
    }
    await nextTick();
    expect(focus).not.toHaveBeenCalled();
    if (change !== 'unmount') {
      wrapper.unmount();
    }
  },
);
