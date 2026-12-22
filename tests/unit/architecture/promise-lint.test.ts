// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import manifest from '../../../package.json';

test('the type-aware lint command rejects dropped async assertions and void callback misuse', () => {
  const command = manifest.scripts.lint
    .split('&&')
    .map((part) => part.trim().split(/\s+/))
    .find((args) => args.includes('--type-aware'));
  expect(command?.[0]).toBe('oxlint');
  if (!command) {
    throw new Error('Missing type-aware lint command');
  }
  const cwd = mkdtempSync(join(tmpdir(), 'math-pop-promise-lint-'));
  try {
    for (const dir of ['src', 'tests']) {
      mkdirSync(join(cwd, dir));
    }
    for (const file of ['tsconfig.json', '.oxlintrc.json', '.oxlint-promises.json']) {
      copyFileSync(file, join(cwd, file));
    }
    symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction');
    const lint = () =>
      spawnSync('oxlint', [...command.slice(1), '--format=json'], {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${resolve('node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
        },
      });
    const app = join(cwd, 'src/retry.ts');
    const spec = join(cwd, 'tests/assertions.ts');
    // These are static analysis inputs. No test server or browser is started.
    writeFileSync(
      app,
      `
      import { createServer } from 'node:http';
      createServer(async () => {});
    `,
    );
    writeFileSync(
      spec,
      `
      import { test, expect as playwright } from '@playwright/test';
      import { expect as vitest } from 'vitest';
      test('assertions', async ({ page }) => {
        playwright(page.locator('button')).toBeVisible();
        vitest(Promise.resolve(1)).resolves.toBe(1);
      });
    `,
    );
    const invalid = lint();
    expect(invalid.status, invalid.stderr).toBe(1);
    expect(invalid.stdout.match(/typescript\(no-floating-promises\)/g)).toHaveLength(2);
    expect(invalid.stdout.match(/typescript\(no-misused-promises\)/g)).toHaveLength(1);
    writeFileSync(
      app,
      `
      import { createServer } from 'node:http';
      createServer(() => {});
    `,
    );
    writeFileSync(
      spec,
      `
      import { test, expect as playwright } from '@playwright/test';
      import { expect as vitest } from 'vitest';
      test('assertions', async ({ page }) => {
        await playwright(page.locator('button')).toBeVisible();
        await vitest(Promise.resolve(1)).resolves.toBe(1);
      });
    `,
    );
    const valid = lint();
    expect(valid.status, valid.stderr + valid.stdout).toBe(0);
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}, 20000);

test('the Vue lint step catches both script and template promise violations', () => {
  const script = 'scripts/lint-vue-promises.mjs';
  const cwd = mkdtempSync(join(tmpdir(), 'math-pop-vue-probe-'));
  try {
    for (const dir of ['src', 'tests']) {
      mkdirSync(join(cwd, dir));
    }
    for (const file of ['tsconfig.json', '.oxlintrc.json', '.oxlint-promises.json']) {
      copyFileSync(file, join(cwd, file));
    }
    symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction');
    function lint(body: string, handler: string) {
      writeFileSync(
        join(cwd, 'src/Example.vue'),
        `<script setup lang="ts">
        let count = 0;
        async function retry() {}
        ${body}
        </script>
        <template><button @click="${handler}">{{ count }}</button></template>`,
      );
      return spawnSync(process.execPath, [resolve(script)], {
        cwd,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${resolve('node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
        },
      });
    }
    const invalid = lint('Promise.resolve(1); [1].forEach(async () => {});', 'retry(); count += 1');
    const messages = invalid.stderr + invalid.stdout;
    expect(invalid.status, messages).toBe(1);
    expect(messages.match(/typescript\(no-floating-promises\)/g), messages).toHaveLength(2);
    expect(messages.match(/typescript\(no-misused-promises\)/g), messages).toHaveLength(1);
    const valid = lint(
      'void Promise.resolve(1).catch(console.error); [1].forEach(() => {});',
      'void retry().catch(() => {}); count += 1',
    );
    expect(valid.status, valid.stderr + valid.stdout).toBe(0);
    expect(manifest.scripts.lint.split('&&').map((part) => part.trim())).toContain(
      `node ${script}`,
    );
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}, 20000);
