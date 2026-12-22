// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { modelOptions } from '../../../../fixtures/games/number-queue/model-options';

const typesPath = resolve('src/games/number-queue/model/types.ts');
const program = ts.createProgram([typesPath], modelOptions());
const checker = program.getTypeChecker();
// This program is created with the checked-in types module as its root; the source and exported module symbol are required by the probe.
const source = program.getSourceFile(typesPath)!;
const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!);
function type(name: string) {
  // Callers request required checked-in public types; a missing export must fail the contract probe rather than be silently skipped.
  return checker.getDeclaredTypeOfSymbol(exports.find((entry) => entry.name === name)!);
}

test('ball limits are rule-derived without a separate MAX_BALL_VALUE configuration', () => {
  expect(readFileSync('src/games/number-queue/model/config.ts', 'utf8')).not.toMatch(
    /\bMAX_BALL_VALUE\b/,
  );
  expect(readFileSync('src/games/number-queue/model/engine.ts', 'utf8')).not.toMatch(
    /\bMAX_BALL_VALUE\b/,
  );
});

test('winning and losing are distinct terminal states', () => {
  const status = type('GameStatus');
  const members = status.isUnion() ? status.types : [status];
  expect(members.map((entry) => checker.typeToString(entry)).sort()).toEqual(
    ['ready', 'running', 'paused', 'gameOver', 'won'].map((value) => JSON.stringify(value)).sort(),
  );
});

test('stock counts are readonly numbers and danger is numeric without a spawn timer', () => {
  const snapshot = type('GameSnapshot');
  for (const name of ['totalBalls', 'remainingToSpawn', 'dangerIntensity']) {
    const property = checker.getPropertyOfType(snapshot, name);
    expect(property, name).toBeDefined();
    if (!property) {
      continue;
    }
    expect(checker.typeToString(checker.getTypeOfSymbolAtLocation(property, source))).toBe(
      'number',
    );
    const declaration = property.declarations?.[0];
    expect(
      declaration &&
        ts.isPropertySignature(declaration) &&
        declaration.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword),
    ).toBe(true);
  }
  expect(checker.getPropertyOfType(snapshot, 'nextSpawnInMs')).toBeUndefined();
  expect(checker.getPropertyOfType(snapshot, 'danger')).toBeUndefined();
});
