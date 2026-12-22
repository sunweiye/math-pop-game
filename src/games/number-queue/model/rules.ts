import { DEFAULT_RULE, INITIAL_BALL_COUNT, OPERATIONS, TARGETS, THEME_IDS } from './config';
import type { Ball, RoundRule, RuleTrackProfile, ThemeId, ValuePair, ValueRange } from './types';

/**
 * Accepts only scenes offered by the round chooser.
 *
 * @param value - Untrusted theme identifier; no coercion is performed.
 * @returns Whether the value is one of the configured theme identifiers.
 */
export function isValidTheme(value: unknown): value is ThemeId {
  return THEME_IDS.some((id) => id === value);
}

/**
 * Checks the supported target and operation without generating or changing a round.
 *
 * @param value - Candidate object; extra properties are ignored.
 * @returns Whether both choices are supported by the round chooser.
 */
export function isValidRoundRule(value: unknown): value is RoundRule {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'target' in value &&
    TARGETS.some((target) => target === value.target) &&
    'operation' in value &&
    OPERATIONS.some((operation) => operation === value.operation)
  );
}

/**
 * Rejects unsupported rules before direct helpers perform arithmetic or allocate arrays.
 *
 * @param value - Candidate rule to check with the shared runtime predicate.
 * @throws RangeError when the target or operation is unsupported.
 */
function assertValidRoundRule(value: unknown): asserts value is RoundRule {
  if (!isValidRoundRule(value)) {
    throw new RangeError(
      `Invalid round rule: target must be an integer from ${TARGETS[0]} to ${TARGETS.at(-1)} and operation must be ${OPERATIONS.join(' or ')}`,
    );
  }
}

/**
 * Returns inclusive operand bounds, including zero, for a validated rule.
 *
 * @param rule - Supported rule; omitted values use the configured default.
 * @returns The inclusive minimum and maximum; subtraction always uses 0 through 10.
 * @throws RangeError when the rule is unsupported.
 */
export function getBallValueRange(rule: RoundRule = DEFAULT_RULE): ValueRange {
  assertValidRoundRule(rule);
  return rule.operation === 'add' ? [0, rule.target] : [0, 10];
}

/**
 * Derives route turns, batch size and the finite budget from legal pair-class count.
 *
 * @param rule - Supported rule whose unordered arithmetic combinations define the profile.
 * @returns The canonical profile, independent of difficulty, RNG and current live values.
 * @throws RangeError when the rule is unsupported.
 */
export function getRuleTrackProfile(rule: RoundRule): RuleTrackProfile {
  // Count each unordered value pair once, including a same-value addition pair.
  const pairClassCount = pairClasses(rule).length;
  let turns: RuleTrackProfile['turns'];
  if (pairClassCount <= 2) {
    turns = 0;
  } else if (pairClassCount === 3) {
    turns = 1;
  } else if (pairClassCount <= 5) {
    turns = 2;
  } else {
    turns = 3;
  }
  return {
    turns,
    batchSize: turns === 0 ? 2 : 6,
    totalBalls: Math.max(10, Math.min(50, 10 * (pairClassCount - 1))),
  };
}

/**
 * Tests integer operands against both the rule's value domain and its equation.
 *
 * @param firstValue - First operand; this helper does not distinguish ball identities.
 * @param secondValue - Second operand; subtraction accepts either operand order.
 * @param rule - Supported rule; omitted values use the configured default.
 * @returns Whether the sum or absolute difference equals the target within the allowed domain.
 * @throws RangeError when the rule is unsupported, even if an operand is invalid.
 */
export function isMatch(
  firstValue: number,
  secondValue: number,
  rule: RoundRule = DEFAULT_RULE,
): boolean {
  const [min, max] = getBallValueRange(rule);
  return (
    Number.isInteger(firstValue) &&
    Number.isInteger(secondValue) &&
    firstValue >= min &&
    firstValue <= max &&
    secondValue >= min &&
    secondValue <= max &&
    (rule.operation === 'add'
      ? firstValue + secondValue === rule.target
      : Math.abs(firstValue - secondValue) === rule.target)
  );
}

/**
 * Enumerates each unordered legal operand pair exactly once in increasing first-operand order.
 *
 * @param rule - Rule to validate before deriving the array length and operand values.
 * @returns Addition pairs from zero through the midpoint, or subtraction edges [i, i + target].
 * @throws RangeError when the rule is unsupported.
 */
function pairClasses(rule: RoundRule): readonly ValuePair[] {
  assertValidRoundRule(rule);
  return rule.operation === 'add'
    ? Array.from(
        { length: Math.floor(rule.target / 2) + 1 },
        (_, i) => [i, rule.target - i] as const,
      )
    : Array.from({ length: 11 - rule.target }, (_, i) => [i, i + rule.target] as const);
}

/**
 * Builds a deterministic ready-state example without drawing RNG or allocating live ball IDs.
 *
 * @param rule - Supported rule whose profile sets the example batch size.
 * @returns Flattened legal pairs, cycling through classes when the example needs repeats.
 * @throws RangeError when the rule is unsupported.
 */
export function getExampleValues(rule: RoundRule): readonly number[] {
  const pairs = pairClasses(rule);
  const { batchSize } = getRuleTrackProfile(rule);
  // Validated rules have a nonempty pair set, so the modulo index is in range.
  return Array.from({ length: batchSize / 2 }, (_, i) => pairs[i % pairs.length]!).flat();
}

/**
 * Builds and shuffles one balanced pool, then ensures its initial prefix contains a match.
 *
 * @remarks
 * Callers supply a validated rule, a nonempty class set and an even budget large enough
 * to include every class. The RNG must return values in [0, 1); it is not checked here.
 * Each supplied class is copied once, additional complete pairs are drawn, and Fisher-Yates
 * preserves multiplicities. Only a value swap is needed to repair a pairless prefix.
 *
 * @param random - RNG consumed for additional pair choices and each descending shuffle step.
 * @param rule - Arithmetic rule used to check and repair the opening prefix.
 * @param totalBalls - Complete pool budget, including two operands for every supplied class.
 * @param pairs - Unordered classes to cover; input pairs are not modified.
 * @returns A new shuffled value array with a match in its first up-to-six values.
 */
function createPool(
  random: () => number,
  rule: RoundRule,
  totalBalls: number,
  pairs: readonly ValuePair[],
): number[] {
  const values: number[] = [];
  for (const pair of pairs) {
    values.push(...pair);
  }
  for (let i = pairs.length; i < totalBalls / 2; i += 1) {
    // The pair set is nonempty and the random source returns values in [0, 1).
    values.push(...pairs[Math.floor(random() * pairs.length)]!);
  }
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    // A draw in [0, 1) gives a shuffle index between zero and i inclusive.
    const value = values[i]!;
    values[i] = values[j]!;
    values[j] = value;
  }
  // Check only the opening prefix; smaller complete pools already retain a balanced pair.
  const initial = values.slice(0, INITIAL_BALL_COUNT);
  if (!initial.some((a, i) => initial.slice(i + 1).some((b) => isMatch(a, b, rule)))) {
    // A smaller full balanced pool already has a pair; this branch has a full prefix.
    // Keep the prefix's head value and bring its stock mate to the opposite end of the prefix.
    const front = initial[INITIAL_BALL_COUNT - 1]!;
    const index = values.findIndex(
      (value, i) => i >= INITIAL_BALL_COUNT && isMatch(front, value, rule),
    );
    // The nonempty prefix has no pair, so the balanced remaining pool contains its front mate.
    const value = values[0]!;
    values[0] = values[index]!;
    values[index] = value;
  }
  return values;
}

/**
 * Generates finite balanced inventory, retaining admission boundaries for low-target subtraction.
 *
 * @remarks
 * Targets 1 through 3 have longer chains of overlapping subtraction edges. Alternating
 * two-edge runs split those chains into balanced edges/stars within each pool, so any
 * accepted match preserves that pool's ability to pair its remaining values. The engine
 * checks compatibility with surviving balls before feeding from the next pool.
 *
 * @param random - RNG returning [0, 1); defaults to Math.random and is not validated here.
 * @param rule - Supported rule; omitted values use the configured default.
 * @param totalBalls - Even budget covering every class; defaults to the rule's canonical budget.
 * @returns One pool, or two ordered pools for staged admission for subtraction 1..3.
 * @throws RangeError for an unsupported rule or a nonpositive, odd or insufficient budget.
 */
export function createRoundPools(
  random = Math.random,
  rule: RoundRule = DEFAULT_RULE,
  totalBalls = getRuleTrackProfile(rule).totalBalls,
): number[][] {
  const pairs = pairClasses(rule);
  if (
    !Number.isInteger(totalBalls) ||
    totalBalls <= 0 ||
    totalBalls % 2 ||
    totalBalls < 2 * pairs.length
  ) {
    throw new RangeError('The round needs an even number of balls covering every pair class');
  }
  if (rule.operation === 'subtract' && rule.target <= 3) {
    // Group by chain depth modulo four: two consecutive edges per admitted star at most.
    const firstPairClasses = pairs.filter(([a]) => Math.floor(a / rule.target) % 4 < 2);
    const secondPairClasses = pairs.filter(([a]) => Math.floor(a / rule.target) % 4 >= 2);
    // Aim for half the pairs, clamped so both pools still cover all of their classes.
    const firstPoolPairCount = Math.min(
      totalBalls / 2 - secondPairClasses.length,
      Math.max(firstPairClasses.length, Math.floor(totalBalls / 4)),
    );
    // Each admitted pool is a union of balanced edges/stars, even after any legal match.
    return [
      createPool(random, rule, 2 * firstPoolPairCount, firstPairClasses),
      createPool(random, rule, totalBalls - 2 * firstPoolPairCount, secondPairClasses),
    ];
  }
  return [createPool(random, rule, totalBalls, pairs)];
}

/**
 * Splits the next low-target subtraction pool into playable and deferred pairs.
 *
 * Four consecutive values a, a+d, a+2d, a+3d would let a middle match strand both ends.
 * Keeping shorter chains ensures every component is a balanced pair or a two-edge star.
 * Both the live remainder and the pending pool are separately balanced at this boundary.
 *
 * @param live - Survivors after the last admitted ball has spawned.
 * @param pending - Shuffled balanced pairs waiting for admission.
 * @param step - Positive subtraction target.
 * @returns A nonempty supply and any pairs to retry at its next boundary.
 */
export function admitSubtractionPairs(
  live: readonly Ball[],
  pending: readonly number[],
  step: number,
) {
  const support = new Set(live.map((ball) => ball.value));
  const stock: number[] = [];
  const deferred: number[] = [];
  const rest = [...pending];
  while (rest.length) {
    // Removing a complete pair preserves the pending pool's balance.
    const first = rest.shift()!;
    const index = rest.findIndex((value) => Math.abs(value - first) === step);
    const second = rest.splice(index, 1)[0]!;
    const combined = new Set([...support, first, second]);
    const createsChain = [...combined].some(
      (value) =>
        combined.has(value + step) &&
        combined.has(value + 2 * step) &&
        combined.has(value + 3 * step),
    );
    if (createsChain) {
      deferred.push(first, second);
    } else {
      stock.push(first, second);
      support.add(first);
      support.add(second);
    }
  }
  if (!stock.length) {
    // Every pending pair conflicts. Spend two unseen slots on a known safe live edge.
    // The nonempty balanced remainder guarantees a partner for its first value.
    const first = live[0]!.value;
    const second = live.find((ball) => Math.abs(ball.value - first) === step)!.value;
    deferred.splice(0, 2);
    stock.push(first, second);
  }
  return { stock, deferred };
}
