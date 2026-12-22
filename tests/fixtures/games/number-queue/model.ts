import type { Ball } from '@/games/number-queue/model/types';

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

// Compute expected pairs without using the game matching functions.
export function validPairIds(
  balls: readonly Ball[],
): readonly [firstId: number, secondId: number] | null {
  for (let i = 0; i < balls.length; i += 1) {
    for (let j = i + 1; j < balls.length; j += 1) {
      // Both candidate indexes are within the current balls array.
      const a = balls[i]!;
      const b = balls[j]!;
      if (a.id !== b.id && a.value + b.value === 10) {
        return [a.id, b.id];
      }
    }
  }
  return null;
}
