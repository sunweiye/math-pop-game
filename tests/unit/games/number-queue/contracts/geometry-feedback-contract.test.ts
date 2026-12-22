// @vitest-environment node
import { resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import { modelOptions } from '../../../../fixtures/games/number-queue/model-options';

// Read public types directly without loading the engine at runtime.
const typesPath = resolve('src/games/number-queue/model/types.ts');
const program = ts.createProgram([typesPath], modelOptions());
const checker = program.getTypeChecker();
// This program is created with the checked-in types module as its root; the source and module symbol are required inputs to this contract test.
const source = program.getSourceFile(typesPath)!;
const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!);

function publicType(name: string) {
  const symbol = exports.find((entry) => entry.name === name);
  return symbol ? checker.getDeclaredTypeOfSymbol(symbol) : undefined;
}

function propertyType(type: ts.Type, name: string) {
  const symbol = checker.getPropertyOfType(type, name);
  return symbol ? checker.getTypeOfSymbolAtLocation(symbol, source) : undefined;
}

describe('public geometry and feedback contract', () => {
  test('TrackGeometry exposes a string path and numeric start/end coordinates', () => {
    const geometry = publicType('TrackGeometry');
    expect(geometry, 'exported TrackGeometry contract').toBeDefined();
    if (!geometry) {
      return;
    }
    const path = propertyType(geometry, 'path');
    expect(path && checker.typeToString(path)).toBe('string');
    for (const name of ['start', 'end']) {
      const point = propertyType(geometry, name);
      expect(point, name).toBeDefined();
      if (!point) {
        continue;
      }
      for (const coordinate of ['x', 'y']) {
        const type = propertyType(point, coordinate);
        expect(type && checker.typeToString(type), `${name}.${coordinate}`).toBe('number');
      }
    }
  });

  test('Feedback kind has only idle, selected, correct and incorrect states', () => {
    // Feedback and its kind property are required checked-in contracts; absence intentionally fails this contract probe rather than supplying a fallback.
    const feedback = publicType('Feedback')!;
    const kind = propertyType(feedback, 'kind')!;
    const members = kind.isUnion() ? kind.types : [kind];
    expect(members.map((type) => checker.typeToString(type)).sort()).toEqual(
      ['idle', 'selected', 'correct', 'incorrect'].map((value) => JSON.stringify(value)).sort(),
    );
  });
});
