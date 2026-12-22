// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { modelOptions } from '../../../../fixtures/games/number-queue/model-options';

test('the public geometry rejects writes to path, endpoints and their coordinates', () => {
  const directory = mkdtempSync(join(tmpdir(), 'math-pop-qa-readonly-'));
  const filename = join(directory, 'probe.ts');
  const modulePath = '@/games/number-queue/model/types';
  const assignments = [
    'geometry.path = "changed"',
    'geometry.start = { x: 0, y: 0 }',
    'geometry.end = { x: 0, y: 0 }',
    'geometry.start.x = 0',
    'geometry.start.y = 0',
    'geometry.end.x = 0',
    'geometry.end.y = 0',
  ];
  try {
    writeFileSync(
      filename,
      `import type { TrackGeometry } from ${JSON.stringify(modulePath)}\n` +
        'declare const geometry: TrackGeometry\n' +
        assignments.join('\n'),
    );
    const program = ts.createProgram([filename], modelOptions());
    const diagnostics = ts.getPreEmitDiagnostics(program);
    expect(diagnostics.map(({ code }) => code)).toEqual(Array(7).fill(2540));
    expect(diagnostics.every(({ file }) => file?.fileName === filename)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
