import { modelOptions } from '../../../../fixtures/games/number-queue/model-options';
import { canClear } from '../../../../fixtures/games/number-queue/rule-combination-balance-model';
import { expectedProfile } from '../../../../fixtures/games/number-queue/rule-track-model';
import { afterEach, expect, test, vi } from 'vitest';
import { resolve } from 'node:path';
import ts from 'typescript';
import {
  ALL_RULES,
  DEFAULT_RULE,
  classes,
  domain,
  examples,
  generate,
  generationDraws,
  inputCases,
  legal,
  matches,
  query,
  range,
  ruleRoundInput,
  type RoundRule,
} from '../../../../fixtures/games/number-queue/round-setup-model';

afterEach(() => vi.restoreAllMocks());

test.each(ALL_RULES)(
  'pure $operation target $target exhausts ordered domain and boundary pairs',
  (rule) => {
    expect(range(rule)).toEqual(domain(rule));
    const [lo, hi] = domain(rule);
    for (let a = lo - 1; a <= hi + 1; a += 1) {
      for (let b = lo - 1; b <= hi + 1; b += 1) {
        expect(matches(a, b, rule), `${rule.operation}${rule.target}: ${a},${b}`).toBe(
          legal(a, b, rule),
        );
      }
    }
  },
);

test.each(ALL_RULES)(
  '$operation target $target rejects noninteger/nonnumber operands without coercion',
  (rule) => {
    for (const value of [
      -1.5,
      0.5,
      NaN,
      Infinity,
      -Infinity,
      '0',
      '1',
      null,
      undefined,
      true,
      {},
    ]) {
      expect(matches(value, rule.target, rule)).toBe(false);
      expect(matches(rule.target, value, rule)).toBe(false);
    }
  },
);

test('omitted pure rule means inclusive10/add, including 0+10 in both orders', () => {
  expect(range()).toEqual([0, 10]);
  expect(matches(0, 10)).toBe(true);
  expect(matches(10, 0)).toBe(true);
  expect(matches(0, 0)).toBe(false);
});

test('query preserves IDs and rejects one ID paired with itself while distinct 1+1 works at 2', () => {
  const rule: RoundRule = { target: 2, operation: 'add' };
  const balls = Object.freeze([
    Object.freeze({ id: 0, value: 1, s: 32 }),
    Object.freeze({ id: 8, value: 1, s: 88 }),
  ]);
  const before = JSON.stringify(balls);
  const random = vi.spyOn(Math, 'random').mockReturnValue(0);
  // The frozen two-ball fixture contains distinct IDs with values 1 + 1 at target 2, so the returned pair and both indexes exist.
  expect(new Set(query(balls, rule)!)).toEqual(new Set([0, 8]));
  expect(query([balls[0]!, { ...balls[1]!, id: 0 }], rule)).toBeNull();
  expect(JSON.stringify(balls)).toBe(before);
  expect(random).not.toHaveBeenCalled();
});

test.each(ALL_RULES)(
  '$operation target $target produces balanced 50-ball bags across 259 inputs with exact draw counts',
  (rule) => {
    const failures: { input: string; reasons: string[] }[] = [];
    const inputs = inputCases(256);
    for (const input of inputs) {
      const random = vi.fn(input.random),
        values = generate(random, rule);
      const [lo, hi] = domain(rule),
        reasons: string[] = [];
      if (values.length !== 50) {
        reasons.push('finite50');
      }
      if (random.mock.calls.length !== generationDraws(rule)) {
        reasons.push('exact-generation-draws');
      }
      if (!values.every((v) => Number.isInteger(v) && v >= lo && v <= hi)) {
        reasons.push('domain');
      }
      if (!canClear(values, rule)) {
        reasons.push('no-perfect-matching');
      }
      for (const [a, b] of classes(rule)) {
        const count = values.filter((v) => v === a).length;
        if (count < (a === b ? 2 : 1) || !values.includes(b)) {
          reasons.push(`missing-class${a}`);
        }
        if (
          rule.operation === 'add' &&
          (a === b ? count % 2 !== 0 : count !== values.filter((v) => v === b).length)
        ) {
          reasons.push(`unbalanced-class${a}`);
        }
      }
      const first = values.slice(0, 6);
      if (!first.some((a, i) => first.slice(i + 1).some((b) => legal(a, b, rule)))) {
        reasons.push('initial-six-unplayable');
      }
      if (reasons.length) {
        failures.push({ input: input.name, reasons });
      }
    }
    expect({
      executed: inputs.length,
      failed: failures.length,
      examples: failures.slice(0, 3),
    }).toEqual({ executed: 259, failed: 0, examples: [] });
  },
);

test.each(ALL_RULES)(
  '$operation target $target pure rule-sized examples are deterministic and independent of real RNG/IDs',
  (rule) => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const first = examples(Object.freeze({ ...rule }));
    const batch = expectedProfile(rule).batchSize;
    // Each valid rule has a nonempty independently enumerated class list, so this modulo index is in range.
    const expected = Array.from({ length: batch / 2 }, (_, i) => [
      ...classes(rule)[i % classes(rule).length]!,
    ]).flat();
    expect(first).toEqual(expected);
    expect(first).toHaveLength(batch);
    expect(first.every((v) => typeof v === 'number')).toBe(true);
    expect(examples({ ...rule })).toEqual(first);
    for (let i = 0; i < first.length; i += 2) {
      expect(legal(first[i], first[i + 1], rule)).toBe(true);
    }
    expect(random).not.toHaveBeenCalled();
  },
);

// These are explicitly declared valid rule literals used by the frozen example cases.
test.each([
  { rule: { target: 1, operation: 'add' } as RoundRule, expected: [0, 1] },
  { rule: DEFAULT_RULE, expected: [0, 10, 1, 9, 2, 8] },
  { rule: { target: 1, operation: 'subtract' } as RoundRule, expected: [0, 1, 1, 2, 2, 3] },
  { rule: { target: 10, operation: 'subtract' } as RoundRule, expected: [0, 10] },
])('frozen example anchor $rule.operation/$rule.target', ({ rule, expected }) => {
  expect(examples(rule)).toEqual(expected);
});

test.each([
  { target: 2, total: 6, budget: 6 },
  { target: 8, total: 12, budget: 12 },
  { target: 10, total: 14, budget: 14 },
  { target: 10, total: 54, budget: 74 },
])(
  'pure positive target $target and internal total$total retain exact bounded math',
  ({ target, total, budget }) => {
    const rule: RoundRule = { target, operation: 'add' };
    const random = vi.fn(() => 0),
      actual = generate(random, rule, total);
    expect(actual).toHaveLength(total);
    expect(random).toHaveBeenCalledTimes(budget);
    expect(range(rule)).toEqual([0, target]);
    for (const [a, b] of classes(rule)) {
      const count = actual.filter((v) => v === a).length;
      expect(count).toBeGreaterThan(0);
      if (a === b) {
        expect(count % 2).toBe(0);
      } else {
        expect(actual.filter((v) => v === b)).toHaveLength(count);
      }
    }
  },
);

test('independent tape refuses a full50 declaration that hides the mandatory 0/10 class', () => {
  const impossible = Array.from({ length: 25 }, (_, i) => [1 + (i % 5), 9 - (i % 5)]).flat();
  expect(() => ruleRoundInput(DEFAULT_RULE, impossible)).toThrow(/mandatory|balance/);
});

test('public rule and optional boolean confirmation retain readonly typed fields without duplicate rule state', () => {
  const path = resolve('src/games/number-queue/model/types.ts');
  const program = ts.createProgram([path], modelOptions());
  // This test explicitly loads the project types module and requires its named exports and members; the parameter loop is bounded by the asserted signature length.
  const checker = program.getTypeChecker(),
    source = program.getSourceFile(path)!;
  const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!);
  const ruleSymbol = exports.find((symbol) => symbol.name === 'RoundRule');
  expect(ruleSymbol, 'actual exported RoundRule').toBeDefined();
  if (!ruleSymbol) {
    return;
  }
  const rule = checker.getDeclaredTypeOfSymbol(ruleSymbol);
  for (const name of ['target', 'operation']) {
    const property = checker.getPropertyOfType(rule, name)!;
    expect(property).toBeDefined();
    const declaration = property.declarations?.[0];
    expect(
      declaration &&
        ts.isPropertySignature(declaration) &&
        declaration.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword),
    ).toBe(true);
  }
  const snapshot = checker.getDeclaredTypeOfSymbol(exports.find((s) => s.name === 'GameSnapshot')!);
  const target = checker.getPropertyOfType(snapshot, 'target')!;
  expect(checker.typeToString(checker.getTypeOfSymbolAtLocation(target, source))).toBe('number');
  expect(checker.getPropertyOfType(snapshot, 'operation')).toBeDefined();
  expect(checker.getPropertyOfType(snapshot, 'rule')).toBeUndefined();
  const engine = checker.getDeclaredTypeOfSymbol(exports.find((s) => s.name === 'GameEngine')!);
  const start = checker.getPropertyOfType(engine, 'start')!;
  const signature = checker.getTypeOfSymbolAtLocation(start, source).getCallSignatures()[0]!;
  expect(signature.parameters).toHaveLength(4);
  const expectedParameters = [
    ['RoundRule', 'undefined'],
    ['number', 'undefined'],
    ['energy', 'forest', 'ocean', 'orchard', 'station', 'undefined', 'workshop'],
    ['DifficultyProfile', 'undefined'],
  ];
  for (let i = 0; i < signature.parameters.length; i += 1) {
    const parameter = signature.parameters[i]!;
    const declaration = parameter.declarations?.[0];
    expect(declaration && ts.isParameter(declaration) && !!declaration.questionToken).toBe(true);
    const type = checker.getTypeOfSymbolAtLocation(parameter, source);
    const members = type.isUnion() ? type.types : [type];
    expect(
      members
        .map((entry) =>
          i === 2 && entry.isStringLiteral() ? entry.value : checker.typeToString(entry),
        )
        .sort(),
    ).toEqual(expectedParameters[i]);
  }
  expect(checker.typeToString(checker.getReturnTypeOfSignature(signature))).toBe('boolean');
  const profileSymbol = exports.find((symbol) => symbol.name === 'RuleTrackProfile');
  expect(profileSymbol, 'actual readonly route/batch profile').toBeDefined();
  if (!profileSymbol) {
    return;
  }
  const profile = checker.getDeclaredTypeOfSymbol(profileSymbol);
  expect(
    checker
      .getPropertiesOfType(profile)
      .map((property) => property.name)
      .sort(),
  ).toEqual(['batchSize', 'totalBalls', 'turns']);
  const total = checker.getPropertyOfType(profile, 'totalBalls');
  expect(total).toBeDefined();
  if (!total) {
    return;
  }
  const totalDeclaration = total.declarations?.[0];
  expect(
    totalDeclaration &&
      ts.isPropertySignature(totalDeclaration) &&
      totalDeclaration.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword),
  ).toBe(true);
  expect(checker.typeToString(checker.getTypeOfSymbolAtLocation(total, source))).toBe('number');
  for (const [name, literals] of [
    ['turns', ['0', '1', '2', '3']],
    ['batchSize', ['2', '6']],
  ] as const) {
    const property = checker.getPropertyOfType(profile, name)!;
    const declaration = property.declarations?.[0];
    expect(
      declaration &&
        ts.isPropertySignature(declaration) &&
        !declaration.questionToken &&
        declaration.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword),
    ).toBe(true);
    const type = checker.getTypeOfSymbolAtLocation(property, source);
    const members = type.isUnion() ? type.types : [type];
    expect(members.map((entry) => checker.typeToString(entry)).sort()).toEqual(literals);
  }
});
