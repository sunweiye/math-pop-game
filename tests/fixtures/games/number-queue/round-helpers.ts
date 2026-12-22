import { createRoundPools, getBallValueRange, isMatch } from '@/games/number-queue/model/rules';
import type { Ball, RoundRule } from '@/games/number-queue/model/types';

/** Find the first matching pair of distinct IDs in encounter order. */
export function findPair(
  balls: readonly Ball[],
  rule?: RoundRule,
): readonly [firstId: number, secondId: number] | null {
  // Validate the rule even when no two candidates can be compared.
  getBallValueRange(rule);
  for (let i = 0; i < balls.length; i += 1) {
    for (let j = i + 1; j < balls.length; j += 1) {
      // Both loop indices are within the read-only array.
      const first = balls[i]!;
      const second = balls[j]!;
      if (first.id !== second.id && isMatch(first.value, second.value, rule)) {
        return [first.id, second.id];
      }
    }
  }
  return null;
}

/** Flatten generated pools for inventory checks without simulating admission to the board. */
export function createRoundValues(
  random?: () => number,
  rule?: RoundRule,
  totalBalls?: number,
): number[] {
  return createRoundPools(random, rule, totalBalls).flat();
}
