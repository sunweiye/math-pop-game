// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vitest';

const WORKER_MODULES = ['validation', 'cache', 'shell', 'update', 'network'] as const;

function imports(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  return ts.preProcessFile(source).importedFiles.map(({ fileName }) => fileName);
}

function projectFiles(file: string): string[] {
  const config = ts.readConfigFile(file, ts.sys.readFile);
  expect(config.error).toBeUndefined();
  const project = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  expect(project.errors).toEqual([]);
  return project.fileNames.map((name) => resolve(name));
}

test('the worker entry delegates to independent modules that share resource validation', () => {
  const entry = imports('src/sw.ts');
  for (const name of WORKER_MODULES) {
    expect(entry).toContain(`@/pwa/worker/${name}`);
    const dependencies = imports(`src/pwa/worker/${name}.ts`);
    expect(dependencies).not.toContain('@/sw');
    expect(dependencies).not.toContain('../../sw');
    if (name === 'cache' || name === 'shell') {
      expect(dependencies).toContain('@/pwa/worker/validation');
    }
  }
});

test('the worker project owns the entry and its modules instead of the DOM project', () => {
  const worker = projectFiles('tsconfig.sw.json');
  const app = projectFiles('tsconfig.json');
  const modules = WORKER_MODULES.map((name) => resolve(`src/pwa/worker/${name}.ts`));
  for (const file of [resolve('src/sw.ts'), ...modules]) {
    expect(worker).toContain(file);
    expect(app).not.toContain(file);
  }
});
