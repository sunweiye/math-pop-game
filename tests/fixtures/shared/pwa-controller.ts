import { vi } from 'vitest';
import { shallowRef } from 'vue';
import type { PwaState } from '@/pwa/types';

/** Observe dialog commands without mutating state until the test supplies a new snapshot. */
export function controller(values: PwaState) {
  const state = shallowRef(values);
  return {
    state,
    canUpdate: vi.fn(() => !state.value.updating),
    openStatus: vi.fn(),
    openInstall: vi.fn(),
    install: vi.fn(async () => {}),
    closePanel: vi.fn(),
    requestUpdate: vi.fn(),
    confirmUpdate: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
  };
}
