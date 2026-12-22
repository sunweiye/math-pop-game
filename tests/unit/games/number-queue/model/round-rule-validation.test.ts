import { afterEach, expect, test, vi } from 'vitest';
import * as rules from '@/games/number-queue/model/rules';
import { createRoundValues, findPair } from '../../../../fixtures/games/number-queue/round-helpers';
import { generateRuleTrack } from '@/games/number-queue/model/track';
import { createEngine } from '@/games/number-queue/model/engine';
import {
  ALL_RULES,
  classes,
  domain,
} from '../../../../fixtures/games/number-queue/round-setup-model';
import { expectedProfile, ROUTES } from '../../../../fixtures/games/number-queue/rule-track-model';

const RULE_ERROR =
  'Invalid round rule: target must be an integer from 1 to 10 and operation must be add or subtract';
const pair = Object.freeze([
  Object.freeze({ id: 40, value: 0, s: 32 }),
  Object.freeze({ id: 41, value: 10, s: 88 }),
]);
// Every allocating route must reject this bounded first input before dangerous values run.
const invalid = [
  { target: -1, operation: 'add' },
  { target: 0, operation: 'add' },
  { target: 0.5, operation: 'add' },
  { target: 11, operation: 'add' },
  { target: 12, operation: 'add' },
  { target: NaN, operation: 'add' },
  { target: Infinity, operation: 'add' },
  { target: -Infinity, operation: 'subtract' },
  { target: Number.MAX_SAFE_INTEGER, operation: 'add' },
  { target: '2', operation: 'add' },
  { target: false, operation: 'subtract' },
  { target: null, operation: 'add' },
  { target: undefined, operation: 'add' },
  { target: {}, operation: 'add' },
  { target: [], operation: 'add' },
  { operation: 'add' },
  { target: 2, operation: 'both' },
  { target: 2, operation: 'ADD' },
  { target: 2, operation: null },
  { target: 2, operation: 0 },
  { target: 2 },
  null,
  [],
  false,
  2,
  '',
  {},
].map((value) => (value !== null && typeof value === 'object' ? Object.freeze(value) : value));

function rejectsRule(call: () => unknown) {
  let caught: unknown;
  try {
    call();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RangeError);
  // The non-soft RangeError assertion above establishes an Error before its message is read.
  expect((caught as Error).message).toBe(RULE_ERROR);
}

// The frozen pair fixture contains both explicitly declared balls, including index zero.
const routes: {
  name: string;
  required: boolean;
  invoke: (rule: unknown, random: () => number) => unknown;
}[] = [
  {
    name: 'range',
    required: false,
    invoke: (rule) => Reflect.apply(rules.getBallValueRange, undefined, [rule]),
  },
  {
    name: 'isMatch valid operands',
    required: false,
    invoke: (rule) => Reflect.apply(rules.isMatch, undefined, [0, 10, rule]),
  },
  {
    name: 'isMatch invalid operands',
    required: false,
    invoke: (rule) => Reflect.apply(rules.isMatch, undefined, [NaN, Infinity, rule]),
  },
  {
    name: 'profile',
    required: true,
    invoke: (rule) => Reflect.apply(rules.getRuleTrackProfile, undefined, [rule]),
  },
  {
    name: 'examples',
    required: true,
    invoke: (rule) => Reflect.apply(rules.getExampleValues, undefined, [rule]),
  },
  {
    name: 'track',
    required: true,
    invoke: (rule) => Reflect.apply(generateRuleTrack, undefined, [rule]),
  },
  {
    name: 'findPair empty',
    required: false,
    invoke: (rule) => Reflect.apply(findPair, undefined, [Object.freeze([]), rule]),
  },
  {
    name: 'findPair singleton',
    required: false,
    invoke: (rule) => Reflect.apply(findPair, undefined, [Object.freeze([pair[0]!]), rule]),
  },
  {
    name: 'pools default stock',
    required: false,
    invoke: (rule, random) => Reflect.apply(rules.createRoundPools, undefined, [random, rule]),
  },
  {
    name: 'pools explicit stock',
    required: false,
    invoke: (rule, random) => Reflect.apply(rules.createRoundPools, undefined, [random, rule, 50]),
  },
  {
    name: 'values default stock',
    required: false,
    invoke: (rule, random) => Reflect.apply(createRoundValues, undefined, [random, rule]),
  },
  {
    name: 'values explicit stock',
    required: false,
    invoke: (rule, random) => Reflect.apply(createRoundValues, undefined, [random, rule, 50]),
  },
];

afterEach(() => vi.restoreAllMocks());

test.each(routes)(
  '$name rejects the entire invalid rule before computation or early return',
  ({ invoke, required: isRequired }) => {
    const random = vi.fn(() => 0);
    const before = JSON.stringify(pair);
    // Check a bounded negative value before testing Infinity to avoid unbounded allocation on a validation regression.
    for (const rule of invalid) {
      rejectsRule(() => invoke(rule, random));
      expect(random).not.toHaveBeenCalled();
      expect(JSON.stringify(pair)).toBe(before);
    }
    if (isRequired) {
      rejectsRule(() => invoke(undefined, random));
    }
  },
);

test('omitting a rule or passing undefined uses the default generation profile', () => {
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  expect(rules.getBallValueRange()).toEqual([0, 10]);
  expect(rules.getBallValueRange(undefined)).toEqual([0, 10]);
  expect(rules.isMatch(0, 10)).toBe(true);
  expect(rules.isMatch(0, 10, undefined)).toBe(true);
  expect(rules.isMatch(NaN, 10, undefined)).toBe(false);
  expect(findPair(pair)).toEqual([40, 41]);
  expect(findPair(pair, undefined)).toEqual([40, 41]);
  expect(random).not.toHaveBeenCalled();
  const pools = rules.createRoundPools();
  expect(pools.flat()).toHaveLength(50);
  expect(random).toHaveBeenCalledTimes(68);
  random.mockClear();
  expect(rules.createRoundPools(undefined, undefined, undefined)).toEqual(pools);
  expect(random).toHaveBeenCalledTimes(68);
  random.mockClear();
  expect(createRoundValues()).toEqual(pools.flat());
  expect(random).toHaveBeenCalledTimes(68);
  random.mockClear();
  expect(createRoundValues(undefined, undefined, undefined)).toEqual(pools.flat());
  expect(random).toHaveBeenCalledTimes(68);
});

test('all 20 legal rules retain profiles, geometry, examples and default finite pools; explicit 54 remains legal', () => {
  for (const source of ALL_RULES) {
    const rule = Object.freeze({ ...source });
    const expected = expectedProfile(rule);
    expect(rules.isValidRoundRule(rule)).toBe(true);
    expect(rules.getBallValueRange(rule)).toEqual(domain(rule));
    expect(rules.getRuleTrackProfile(rule)).toEqual(expected);
    const geometry = generateRuleTrack(rule);
    expect(geometry.path).toBe(ROUTES[expected.turns].path);
    expect(geometry.end).toEqual(ROUTES[expected.turns].end);
    expect(rules.getExampleValues(rule)).toEqual(
      classes(rule)
        .slice(0, expected.batchSize / 2)
        .flat(),
    );
    expect(rules.isMatch(0, rule.target, rule)).toBe(true);
    const random = vi.fn(() => 0);
    const pools = rules.createRoundPools(random, rule);
    expect(pools.flat()).toHaveLength(expected.totalBalls);
    const [lo, hi] = domain(rule);
    expect(
      pools.flat().every((value) => Number.isInteger(value) && value >= lo && value <= hi),
    ).toBe(true);
    expect(rule).toEqual(source);
  }
  const random = vi.fn(() => 0);
  expect(createRoundValues(random, { target: 10, operation: 'add' }, 54)).toHaveLength(54);
  expect(random).toHaveBeenCalledTimes(74);
});

test('malformed nonfinite rules reject even empty queries and invalid operands while predicate stays boolean', () => {
  for (const target of [NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER]) {
    const rule = Object.freeze({ target, operation: 'add' });
    expect(rules.isValidRoundRule(rule)).toBe(false);
    rejectsRule(() => Reflect.apply(rules.getBallValueRange, undefined, [rule]));
    rejectsRule(() => Reflect.apply(rules.isMatch, undefined, [NaN, Infinity, rule]));
    rejectsRule(() => Reflect.apply(findPair, undefined, [Object.freeze([]), rule]));
  }
  for (const rule of [undefined, ...invalid]) {
    expect(rules.isValidRoundRule(rule)).toBe(false);
  }
  const random = vi.fn(() => 0);
  for (const generate of [rules.createRoundPools, createRoundValues]) {
    rejectsRule(() =>
      Reflect.apply(generate, undefined, [random, { target: -1, operation: 'add' }, 0]),
    );
    expect(random).not.toHaveBeenCalled();
    expect(() =>
      Reflect.apply(generate, undefined, [random, { target: 10, operation: 'add' }, 0]),
    ).toThrow('The round needs an even number of balls covering every pair class');
  }
});

test('engine start keeps false atomic rejection before RNG and preserves accepted default IDs', () => {
  const random = vi.fn(() => 0);
  const engine = createEngine({ trackLength: ROUTES[3].length, random });
  const before = engine.getSnapshot();
  for (const rule of invalid) {
    expect(Reflect.apply(engine.start, engine, [rule])).toBe(false);
    expect(engine.getSnapshot()).toEqual(before);
    expect(random).not.toHaveBeenCalled();
  }
  expect(engine.start()).toBe(true);
  expect(random).toHaveBeenCalledTimes(68);
  expect(engine.getSnapshot().balls.map((ball) => ball.id)).toEqual([0, 1, 2, 3, 4, 5]);
  const accepted = engine.getSnapshot();
  expect(engine.start({ target: -1, operation: 'add' })).toBe(false);
  expect(engine.getSnapshot()).toEqual(accepted);
  expect(random).toHaveBeenCalledTimes(68);
});
