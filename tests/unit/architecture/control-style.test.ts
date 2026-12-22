// @vitest-environment node
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';
import packageManifest from '../../../package.json';

const CHECKER = resolve('scripts/lint-embedded-control.mjs');
const ROOT = process.cwd();
const ENV = {
  ...process.env,
  PATH: `${join(ROOT, 'node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
};

// Counterexamples below are analyzer inputs, never programs executed by the test.
function withFixture<T>(files: Readonly<Record<string, string>>, inspect: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'math-pop-control-style-test-'));
  try {
    for (const directory of ['src', 'tests', 'scripts']) {
      mkdirSync(join(root, directory), { recursive: true });
    }
    for (const file of ['.oxlintrc.json', '.oxlint-promises.json']) {
      copyFileSync(join(ROOT, file), join(root, file));
    }
    writeFileSync(join(root, 'index.html'), '');
    for (const [file, text] of Object.entries(files)) {
      const target = join(root, file);
      mkdirSync(resolve(target, '..'), { recursive: true });
      writeFileSync(target, text);
    }
    return inspect(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function runChecker(files: Readonly<Record<string, string>>) {
  return withFixture(files, (cwd) =>
    spawnSync(process.execPath, [CHECKER], { cwd, env: ENV, encoding: 'utf8' }),
  );
}
function count(text: string, token: string): number {
  return text.split(token).length - 1;
}

test('current lint discovers JS variants and Vue scripts and keeps maintained command coverage', () => {
  const extensions = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'vue'];
  const files = Object.fromEntries(
    extensions.map((extension) => [
      `src/control.${extension}`,
      extension === 'vue'
        ? '<script setup lang="ts">if (flag) act();</script>'
        : 'if (flag) act();',
    ]),
  );
  withFixture(files, (cwd) => {
    const args = [
      '-c',
      join(ROOT, '.oxlintrc.json'),
      '-A',
      'all',
      '-D',
      'curly',
      '-D',
      'no-nested-ternary',
    ];
    const listed = spawnSync('oxlint', [...args, '--debug=files', 'src'], {
      cwd,
      env: ENV,
      encoding: 'utf8',
    });
    expect(listed.status, listed.stderr).toBe(0);
    for (const extension of extensions) {
      expect(listed.stdout).toContain(`src/control.${extension}`);
    }
    const rejected = spawnSync('oxlint', [...args, '--format=json', 'src'], {
      cwd,
      env: ENV,
      encoding: 'utf8',
    });
    expect(rejected.status, rejected.stderr).toBe(1);
    expect(count(rejected.stdout, 'eslint(curly)')).toBe(extensions.length);
  });
  const outerArgs = packageManifest.scripts.lint.replace(/&&.*$/s, '').trim().split(/\s+/);
  for (const path of ['src', 'tests', 'scripts', '*.config.*']) {
    expect(outerArgs).toContain(path);
  }
  expect(packageManifest.scripts.lint).not.toMatch(/\b(?:design|Handoff)\//);
  expect(packageManifest.scripts.lint).toContain('node scripts/lint-embedded-control.mjs');
  const formatArgs = packageManifest.scripts['format:check'].split(/\s+/);
  for (const path of [
    'src',
    'tests',
    'scripts',
    '*.config.ts',
    'package.json',
    'tsconfig.json',
    'tsconfig.sw.json',
    'index.html',
    '.prettierrc.json',
  ]) {
    expect(formatArgs).toContain(path);
  }
  expect(packageManifest.scripts['format:check']).not.toMatch(/\b(?:design|Handoff)\//);
});

test('executable HTML and JavaScript payloads reject all brace forms and nested ternaries', () => {
  const negative =
    'if(flag) act(); if(flag) {act();} else act(); for(let i=0;i<1;i+=1) act(); for(const v of xs) act(); for(const k in xs) act(); while(flag) act(); do act(); while(flag); const v=flag?a:other?b:c;';
  // Start one checker for negative fixtures, retaining separate diagnostics for every source.
  const rejected = runChecker({
    'index.html':
      '<script>if(flag) act();</script><button onclick="if(flag) act()">x</button><script type="application/json">if(flag) act();</script>',
    'src/control.html':
      '<!doctype html>\n<SCRIPT TYPE="MODULE">if(flag) act();</SCRIPT>\n<button onclick="if(a &lt; b) act()">x</button>',
    'tests/control.mjs': `app.evaluate(${JSON.stringify(negative)});`,
  });
  expect(rejected.status, rejected.stderr).toBe(1);
  expect(count(rejected.stderr, 'tests/control.mjs:1: eslint(curly)')).toBe(7);
  expect(count(rejected.stderr, 'tests/control.mjs:1: eslint(no-nested-ternary)')).toBe(1);
  expect(count(rejected.stderr, 'index.html:1: eslint(curly)')).toBe(2);
  expect(count(rejected.stderr, 'src/control.html:2: eslint(curly)')).toBe(1);
  expect(count(rejected.stderr, 'src/control.html:3: eslint(curly)')).toBe(1);
  expect(count(rejected.stderr, 'eslint(curly)')).toBe(11);
  expect(count(rejected.stderr, 'eslint(no-nested-ternary)')).toBe(1);
  const positive =
    'if(flag) {act();} else {act();} for(let i=0;i<1;i+=1) {act();} for(const v of xs) {act();} for(const k in xs) {act();} while(flag) {act();} do {act();} while(flag); let v; if(flag) {v=a;} else if(other) {v=b;} else {v=c;}';
  const accepted = runChecker({
    'index.html':
      '<script src="/file.js">if(flag) act();</script><script type="application/json">if(flag) act();</script><button onclick="if(flag) {return;}">x</button>',
    'tests/control.mjs': `app.evaluate(${JSON.stringify(positive)});`,
  });
  expect(accepted.status, accepted.stderr).toBe(0);
});

test('classified source and serialized data pass while unknown and same-name payloads fail closed', () => {
  const accepted = runChecker({
    'tests/control.mjs':
      'function observe() { if(flag) { return 1; } return 0; } app.evaluate(observe); app.evaluate(`(${observe.toString()})()`); app.evaluate(`(() => { const data=${JSON.stringify("if(flag) bad();")}; return data; })()`); const opaque="if(flag) bad();";',
  });
  expect(accepted.status, accepted.stderr).toBe(0);
  const unknown = runChecker({ 'tests/control.mjs': 'app.evaluate(payload);' });
  expect(unknown.status, unknown.stderr).toBe(1);
  expect(unknown.stderr).toContain('Unclassified executable expression');
  const collision = runChecker({
    'scripts/manual/install-check.mjs':
      'const expression="if(flag) act();"; app.evaluate(expression);',
  });
  expect(collision.status, collision.stderr).toBe(1);
  expect(collision.stderr).toContain('Unclassified executable expression');
  const compiledSource = runChecker({
    'tests/control.ts':
      "const entry=join(directory,'entry.ts');writeFileSync(entry,'if(flag) act();'+ 'export const x=1;');",
  });
  expect(compiledSource.status, compiledSource.stderr).toBe(1);
  expect(count(compiledSource.stderr, 'eslint(curly)')).toBe(1);
}, 30_000);
