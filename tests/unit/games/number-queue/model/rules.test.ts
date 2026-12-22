import { describe, expect, test, vi } from 'vitest';
import { isMatch } from '@/games/number-queue/model/rules';
import { findPair } from '../../../../fixtures/games/number-queue/round-helpers';
import * as rules from '@/games/number-queue/model/rules';
import type { Ball } from '@/games/number-queue/model/types';

function balls(values: readonly number[]): readonly Ball[] {
  return Object.freeze(values.map((value, i) => Object.freeze({ id: 100 + i, value, s: i * 56 })));
}

describe('fixed-10 mathematics', () => {
  test('all 400 ordered inputs accept exactly the five legal addition classes', () => {
    const legal = new Set(['1:9', '2:8', '3:7', '4:6', '5:5']);
    for (let a = 1; a <= 20; a += 1) {
      for (let b = 1; b <= 20; b += 1) {
        expect(isMatch(a, b), `values ${a}, ${b}`).toBe(
          legal.has(`${Math.min(a, b)}:${Math.max(a, b)}`),
        );
      }
    }
  });

  test('findPair returns non-adjacent ball IDs rather than values or array indices', () => {
    const pair = findPair(balls([4, 9, 6]));
    expect(pair).not.toBeNull();
    // The asserted pair comes from the explicit 4/6 operands on distinct IDs 100 and 102.
    expect(new Set(pair!)).toEqual(new Set([100, 102]));
  });

  test('different IDs with equal value 5 form a legal addition pair', () => {
    // The fixture explicitly supplies two value 5 balls with different IDs, so a valid pair exists.
    expect(new Set(findPair(balls([5, 5]))!)).toEqual(new Set([100, 101]));
  });

  test.each([{ values: [] }, { values: [5] }, { values: [9, 9, 9] }])(
    'reports no pair for $values',
    ({ values }) => {
      expect(findPair(balls(values))).toBeNull();
    },
  );
});

describe('pure query without repair', () => {
  test('does not expose a value-rewriting repair operation', () => {
    expect(rules).not.toHaveProperty('repairPair');
  });

  test.each([{ values: [] }, { values: [20] }, { values: [4, 9, 6] }, { values: [9, 9, 9, 9] }])(
    'queries $values without changing values, IDs, positions or drawing randomness',
    ({ values }) => {
      const input = balls(values);
      const before = input.map((ball) => ({ ...ball }));
      const random = vi.spyOn(Math, 'random').mockImplementation(() => {
        throw new Error('A pair query must not draw randomness');
      });
      try {
        const pair = findPair(input);
        expect(pair === null).toBe(values.length !== 3);
        expect(input).toEqual(before);
        expect(random).not.toHaveBeenCalled();
      } finally {
        random.mockRestore();
      }
    },
  );
});
