// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { modelOptions } from '../../../../fixtures/games/number-queue/model-options';

const path = resolve('src/games/number-queue/model/types.ts');
const program = ts.createProgram([path], modelOptions());
const checker = program.getTypeChecker();
// This program explicitly includes the checked-in exported types module, so this contract probe requires its source and module symbol.
const source = program.getSourceFile(path)!;
const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!);

function publicType(name: string) {
  const symbol = exported.find((entry) => entry.name === name);
  return symbol ? checker.getDeclaredTypeOfSymbol(symbol) : undefined;
}

function property(type: ts.Type, name: string) {
  const symbol = checker.getPropertyOfType(type, name);
  return symbol ? checker.getTypeOfSymbolAtLocation(symbol, source) : undefined;
}

test('DifficultyProfile has only readonly baseSpeed and no geometry or budget fields', () => {
  const profile = publicType('DifficultyProfile');
  expect(profile, 'exported readonly DifficultyProfile').toBeDefined();
  if (!profile) {
    return;
  }
  for (const name of ['baseSpeed']) {
    const value = property(profile, name);
    expect(value && checker.typeToString(value), name).toBe('number');
  }
  expect(checker.getPropertyOfType(profile, 'totalBalls')).toBeUndefined();
  expect(checker.getPropertyOfType(profile, 'trackLength')).toBeUndefined();
  const directory = mkdtempSync(join(tmpdir(), 'math-pop-readonly-'));
  const filename = join(directory, 'probe.ts');
  try {
    writeFileSync(
      filename,
      `import type { DifficultyProfile } from ${JSON.stringify('@/games/number-queue/model/types')}\n` +
        'declare const profile: DifficultyProfile\nprofile.baseSpeed = 1\nprofile.totalBalls = 54\nprofile.trackLength = 1020\n',
    );
    const probe = ts.createProgram([filename], modelOptions());
    const diagnostics = ts.getPreEmitDiagnostics(probe);
    expect(diagnostics.map(({ code }) => code)).toEqual([2540, 2339, 2339]);
    expect(diagnostics.every(({ file }) => file?.fileName === filename)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test('Feedback is the sole structured equation/event with no text field', () => {
  // Feedback and its kind property are required public declarations; a missing declaration intentionally fails the contract probe.
  const feedback = publicType('Feedback')!;
  for (const name of ['left', 'right']) {
    const value = property(feedback, name);
    expect(value && checker.typeToString(value), name).toBe('number | null');
  }
  expect(checker.getPropertyOfType(feedback, 'scoreDelta')).toBeUndefined();
  expect(checker.getPropertyOfType(feedback, 'text')).toBeUndefined();
  const kind = property(feedback, 'kind')!;
  expect((kind.isUnion() ? kind.types : [kind]).map((t) => checker.typeToString(t)).sort()).toEqual(
    ['idle', 'selected', 'correct', 'incorrect'].map((value) => JSON.stringify(value)).sort(),
  );
});

test('the snapshot exposes counts, progress and danger intensity without a spawn timer', () => {
  // GameSnapshot is a required public declaration in the checked-in module; absence intentionally fails this contract probe.
  const snapshot = publicType('GameSnapshot')!;
  for (const name of [
    'clearedBalls',
    'totalBalls',
    'remainingToSpawn',
    'simulationMs',
    'dangerIntensity',
  ]) {
    const value = property(snapshot, name);
    expect(value && checker.typeToString(value), name).toBe('number');
  }
  expect(checker.getPropertyOfType(snapshot, 'score')).toBeUndefined();
  expect(checker.getPropertyOfType(snapshot, 'danger')).toBeUndefined();
  expect(checker.getPropertyOfType(snapshot, 'nextSpawnInMs')).toBeUndefined();
});

test('createRoundPools exposes random, rule and total positional parameters', () => {
  const filename = resolve('src/games/number-queue/model/rules.ts');
  const rulesProgram = ts.createProgram([filename], modelOptions());
  const rulesChecker = rulesProgram.getTypeChecker();
  // The explicit rules root must export callable createRoundPools; the three-parameter assertion then guarantees the indexed second parameter.
  const rulesSource = rulesProgram.getSourceFile(filename)!;
  const symbols = rulesChecker.getExportsOfModule(rulesChecker.getSymbolAtLocation(rulesSource)!);
  const symbol = symbols.find((entry) => entry.name === 'createRoundPools')!;
  const type = rulesChecker.getTypeOfSymbolAtLocation(symbol, rulesSource);
  const signature = type.getCallSignatures()[0]!;
  expect(signature.parameters).toHaveLength(3);
  expect(
    rulesChecker.typeToString(
      rulesChecker.getTypeOfSymbolAtLocation(signature.parameters[1]!, rulesSource),
    ),
  ).toMatch(/^RoundRule(?: \| undefined)?$/);
  for (const parameter of signature.parameters.slice(2)) {
    expect(
      rulesChecker.typeToString(rulesChecker.getTypeOfSymbolAtLocation(parameter, rulesSource)),
    ).toMatch(/^number(?: \| undefined)?$/);
  }
});
