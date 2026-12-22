import { expect, test, vi } from 'vitest';
import { createRoundValues } from '../../../../fixtures/games/number-queue/round-helpers';
import { roundRandom } from '../../../../fixtures/games/number-queue/round-setup-model';

test('the random tapes reproduce every spatial fixture in a legal balanced round', () => {
  const prefixes = [
    [1, 9, 2, 8, 3, 7, 4, 6],
    [1, 9, 2, 3, 4, 5],
    [2, 3, 1, 9, 4, 5],
    [2, 3, 4, 5, 1, 9],
    [1, 2, 3, 9, 4, 5],
    [2, 1, 3, 4, 5, 9],
    [1, 2, 3, 4, 5, 9],
    [1, 9, 2, 8, 3, 7, 9, 9],
    [1, 9, 2, 8, 3, 7, 7, 9],
    [4, 3, 6, 7, 1, 9],
    [9, 9, 1, 2, 3, 7],
  ];
  for (const prefix of prefixes) {
    const random = vi.fn(roundRandom(prefix));
    const values = createRoundValues(random);
    expect(values.slice(0, prefix.length), `prefix ${prefix}`).toEqual(prefix);
    expect(values).toHaveLength(50);
    expect(random).toHaveBeenCalledTimes(68);
    expect(random.mock.results.every(({ value }) => value >= 0 && value < 1)).toBe(true);
    for (let a = 0; a < 5; a += 1) {
      const count = values.filter((value) => value === a).length;
      expect(count).toBeGreaterThan(0);
      expect(values.filter((value) => value === 10 - a)).toHaveLength(count);
    }
    const fives = values.filter((value) => value === 5).length;
    expect(fives).toBeGreaterThan(0);
    expect(fives % 2).toBe(0);
    const first = values.slice(0, 6);
    expect(first.some((a, i) => first.slice(i + 1).some((b) => a + b === 10))).toBe(true);
  }
});
