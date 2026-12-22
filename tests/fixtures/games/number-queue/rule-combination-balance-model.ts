import { expect, vi } from 'vitest';
import { nextTick } from 'vue';
import * as actualRules from '@/games/number-queue/model/rules';
import type { Ball, RoundRule } from '@/games/number-queue/model/types';

// Test-owned arithmetic enumeration; no production result defines an expected row.
export function pairClasses(
  rule: RoundRule,
): readonly (readonly [firstValue: number, secondValue: number])[] {
  const limit = rule.operation === 'add' ? rule.target : 10;
  const pairs: [firstValue: number, secondValue: number][] = [];
  for (let a = 0; a <= limit; a += 1) {
    for (let b = a; b <= limit; b += 1) {
      if (rule.operation === 'add' ? a + b === rule.target : b - a === rule.target) {
        pairs.push([a, b]);
      }
    }
  }
  return pairs;
}
export function canonical(rule: RoundRule) {
  const k = pairClasses(rule).length;
  let turns = 3;
  if (k <= 2) {
    turns = 0;
  } else if (k === 3) {
    turns = 1;
  } else if (k <= 5) {
    turns = 2;
  }
  // The branches above assign only turns 0 through 3, and the batch expression yields only 2 or 6.
  return {
    turns: turns as 0 | 1 | 2 | 3,
    batchSize: (k <= 2 ? 2 : 6) as 2 | 6,
    totalBalls: Math.max(10, Math.min(50, 10 * (k - 1))),
  };
}
export const ROWS = (['add', 'subtract'] as const).flatMap((operation) =>
  Array.from({ length: 10 }, (_, i) => ({ operation, target: i + 1 })),
);
export function legal(a: number, b: number, rule: RoundRule) {
  return (
    Number.isInteger(a) &&
    Number.isInteger(b) &&
    a >= 0 &&
    b >= 0 &&
    a <= (rule.operation === 'add' ? rule.target : 10) &&
    b <= (rule.operation === 'add' ? rule.target : 10) &&
    (rule.operation === 'add' ? a + b === rule.target : Math.abs(a - b) === rule.target)
  );
}
export function groups(rule: RoundRule) {
  const pairs = pairClasses(rule);
  return rule.operation === 'subtract' && rule.target <= 3
    ? [
        pairs.filter(([a]) => Math.floor(a / rule.target) % 4 < 2),
        pairs.filter(([a]) => Math.floor(a / rule.target) % 4 >= 2),
      ]
    : [pairs];
}
export function poolSizes(rule: RoundRule, total = 50) {
  const parts = groups(rule);
  if (parts.length === 1) {
    return [total];
  }
  // The single-pool case returned above, so this branch has both cohort edge lists.
  const first =
    2 * Math.max(parts[0]!.length, Math.min(Math.floor(total / 4), total / 2 - parts[1]!.length));
  return [first, total - first];
}
export function drawBudget(rule: RoundRule, total = 50) {
  return (3 * total) / 2 - pairClasses(rule).length - groups(rule).length;
}
export function actualPools(random: () => number, rule: RoundRule, total = 50): number[][] {
  const entry: unknown = Reflect.get(actualRules, 'createRoundPools');
  expect(entry, 'the rules module must export createRoundPools').toBeTypeOf('function');
  // The callable export is checked above; pool tests independently verify its returned cohort arrays and budgets.
  return Reflect.apply(entry as (...args: unknown[]) => number[][], undefined, [
    random,
    rule,
    total,
  ]);
}
export function possiblePairs(balls: readonly Ball[], rule: RoundRule) {
  const result: [firstId: number, secondId: number][] = [];
  for (let i = 0; i < balls.length; i += 1) {
    for (let j = i + 1; j < balls.length; j += 1) {
      // The nested bounds protect both candidate balls and their ID/value reads.
      if (balls[i]!.id !== balls[j]!.id && legal(balls[i]!.value, balls[j]!.value, rule)) {
        result.push([balls[i]!.id, balls[j]!.id]);
      }
    }
  }
  return result;
}
export function canClear(values: readonly number[], rule: RoundRule): boolean {
  const memo = new Map<string, boolean>();
  function canClearRemaining(rest: readonly number[]): boolean {
    if (!rest.length) {
      return true;
    }
    const key = rest.join(',');
    if (memo.has(key)) {
      // The cache read follows has(key); the empty case returned above and the partner loop bounds both remaining-value indexes.
      return memo.get(key)!;
    }
    for (let i = 1; i < rest.length; i += 1) {
      if (
        legal(rest[0]!, rest[i]!, rule) &&
        canClearRemaining([...rest.slice(1, i), ...rest.slice(i + 1)])
      ) {
        memo.set(key, true);
        return true;
      }
    }
    memo.set(key, false);
    return false;
  }
  return canClearRemaining([...values].sort((a, b) => a - b));
}

// Declare legal pool inventories, then invert each Fisher-Yates shuffle. Never inject stock.
export function poolInput(rule: RoundRule, prefix: readonly number[], later = () => 0, total = 50) {
  const parts = groups(rule),
    sizes = poolSizes(rule, total),
    tape: number[] = [];
  if (!Number.isInteger(total) || total % 2 || total < 2 * pairClasses(rule).length) {
    throw new Error('Invalid independent pool budget');
  }
  for (let part = 0; part < parts.length; part += 1) {
    // Cohort sizes share the edge-list order; the checked prefix and reverse-shuffle bounds keep each desired/deck access inside this cohort.
    const edges = parts[part]!,
      size = sizes[part]!,
      wanted = part === 0 ? prefix : [];
    const selected = edges.map((_, i) => i);
    function values() {
      return selected.flatMap((i) => [...edges[i]!]);
    }
    for (const value of wanted) {
      const need = wanted.filter((v) => v === value).length;
      while (values().filter((v) => v === value).length < need) {
        const index = edges.findIndex((edge) => edge.includes(value));
        if (index < 0 || selected.length >= size / 2) {
          throw new Error('Impossible cohort prefix');
        }
        selected.push(index);
      }
    }
    while (selected.length < size / 2) {
      selected.push(0);
    }
    if (selected.length > size / 2 || wanted.length > size) {
      throw new Error('Cohort prefix exceeds budget');
    }
    const deck = values(),
      rest = [...deck];
    for (const value of wanted) {
      const i = rest.indexOf(value);
      if (i < 0) {
        throw new Error('Prefix is not in this cohort');
      }
      rest.splice(i, 1);
    }
    const desired = [...wanted, ...rest];
    tape.push(...selected.slice(edges.length).map((i) => (i + 0.5) / edges.length));
    for (let i = size - 1; i > 0; i -= 1) {
      const j = deck.indexOf(desired[i]!);
      if (j < 0 || j > i) {
        throw new Error('Invalid pool inverse shuffle');
      }
      tape.push((j + 0.5) / (i + 1));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
  }
  if (tape.length !== drawBudget(rule, total)) {
    throw new Error('Pool input draw budget');
  }
  let cursor = 0;
  // Only the checked in-range cursor is read from this cohort tape; later draws use the supplied fallback.
  return () => (cursor < tape.length ? tape[cursor++]! : later());
}

// Unit-only host inputs; production App/useGame/engine stay real, one public RAF owner.
export function installClock() {
  let now = 0,
    serial = 0;
  const frames = new Map<number, FrameRequestCallback>();
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++serial, callback);
    return serial;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  async function settle() {
    await nextTick();
    await nextTick();
  }
  return {
    frames,
    settle,
    async tick(ms: number) {
      now += ms;
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((f) => f(now));
      await settle();
    },
  };
}
