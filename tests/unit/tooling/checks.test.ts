// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import packageManifest from '../../../package.json';

function workspace(): string {
  const cwd = mkdtempSync(join(tmpdir(), 'math-pop-checks-'));
  onTestFinished(() => rmSync(cwd, { force: true, recursive: true }));
  return cwd;
}

function writeCatalog(cwd: string, scope: string, locale: string, catalog: object): void {
  const directory = join(cwd, 'src', scope, 'i18n/locales');
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, `${locale}.json`), JSON.stringify(catalog));
}

// Each fixture isolates a few inputs. Require specific diagnostics, not just a failed process.
function expectFailures(cwd: string, command: string, ids: readonly string[]): unknown {
  const result = spawnSync(process.execPath, [resolve('scripts/checks', command)], {
    cwd,
    env: { ...process.env, APP_BUILD_ID: '' },
    encoding: 'utf8',
  });
  expect(result.status, result.stderr).not.toBeNull();
  expect(result.status, result.stderr).not.toBe(0);
  expect(result.stdout, result.stderr).toContain('"checks"');
  const report: unknown = JSON.parse(result.stdout);
  for (const id of ids) {
    expect(report).toMatchObject({
      checks: expect.arrayContaining([
        expect.objectContaining({
          id,
          passed: false,
          expected: expect.anything(),
          actual: expect.anything(),
        }),
      ]),
    });
  }
  return report;
}

test('project checks run directly with Node and CI verifies the freshly built application', () => {
  expect(packageManifest.scripts).toMatchObject({
    'test:foundation': 'node scripts/checks/foundation.mjs',
    'test:build': 'node scripts/checks/build.mjs',
  });
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  expect(workflow).toMatch(/^\s*- run: npm run build\s+- run: npm run test:build\s*$/m);
});

test.each([false, true])(
  'foundation reports version drift and non-exact dependencies with incompatible Node: %s',
  (incompatible) => {
    const cwd = workspace();
    copyFileSync('package-lock.json', join(cwd, 'package-lock.json'));
    const manifest = structuredClone(packageManifest);
    if (incompatible) {
      manifest.engines.node = `${Number(process.versions.node.split('.')[0]) + 1}.x`;
    }
    manifest.version += '-changed';
    manifest.dependencies.vue = '^' + manifest.dependencies.vue;
    writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
    expectFailures(cwd, 'foundation.mjs', [
      'lock.version',
      'lock.root.version',
      'package.dependencies.exact',
      ...(incompatible ? ['environment.node'] : []),
    ]);
  },
);

test('build checks reject missing icons, partial ID matches and game copy in standalone scripts', () => {
  const cwd = workspace();
  writeCatalog(cwd, 'games/maze', 'en', { maze: { renamedGoal: 'Finish' } });
  writeCatalog(cwd, 'games/cards', 'de', { cards: { flipCard: 'Aufdecken' } });
  const dist = join(cwd, 'dist');
  mkdirSync(join(dist, 'recovery'), { recursive: true });
  writeFileSync(
    join(dist, 'index.html'),
    [
      '<meta name="math-pop-build" content="current">',
      '<link rel="manifest" crossorigin="use-credentials" href="/manifest.webmanifest">',
      '<script type="module" src="/app.js"></script>',
    ].join('\n'),
  );
  writeFileSync(
    join(dist, 'manifest.webmanifest'),
    JSON.stringify({
      icons: [{ sizes: '192x192', purpose: 'any', src: '/missing.png' }],
    }),
  );
  writeFileSync(join(dist, 'app.js'), 'const id = "current-other";');
  writeFileSync(
    join(dist, 'sw.js'),
    'const values = ["current-other", "CACHE_STATUS", "PREPARE_OFFLINE", "APPLY_UPDATE", "renamedGoal"];',
  );
  writeFileSync(join(dist, 'recovery/recovery.js'), 'const messages = { flipCard: "Aufdecken" };');
  const report = expectFailures(cwd, 'build.mjs', [
    'icons.192.any',
    'html.current-build',
    'worker.production-protocol',
    'worker.no-game-catalog',
    'recovery.no-game-catalog',
  ]);
  expect(report).toMatchObject({
    checks: expect.arrayContaining([
      expect.objectContaining({
        id: 'worker.no-game-catalog',
        actual: { length: expect.any(Number), leaks: ['renamedGoal'] },
      }),
      expect.objectContaining({
        id: 'recovery.no-game-catalog',
        actual: { length: expect.any(Number), leaks: ['flipCard'] },
      }),
    ]),
  });
});

test('build checks distinguish public copy and normal code from a shared key inside a game group', () => {
  const cwd = workspace();
  writeCatalog(cwd, '.', 'en', { lang: 'en', messages: { app: { title: 'Math' } } });
  writeCatalog(cwd, 'games/maze', 'en', {
    maze: { title: 'Maze', ready: 'Ready', target: 'Goal' },
  });
  const dist = join(cwd, 'dist');
  mkdirSync(join(dist, 'recovery'), { recursive: true });
  writeFileSync(
    join(dist, 'sw.js'),
    'const target = { title: "Math", ready: !1, target: null, targetName: "level" };',
  );
  writeFileSync(join(dist, 'recovery/recovery.js'), 'const copy = { maze: { title: "Maze" } };');
  const report = expectFailures(cwd, 'build.mjs', ['recovery.no-game-catalog']);
  expect(report).toMatchObject({
    checks: expect.arrayContaining([
      expect.objectContaining({ id: 'worker.no-game-catalog', passed: true }),
    ]),
  });
});

test('a file replacing the recovery directory produces a structured diagnostic', () => {
  const cwd = workspace();
  const dist = join(cwd, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'recovery'), 'not a directory');
  expectFailures(cwd, 'build.mjs', ['recovery.single-independent-asset', 'game.catalogs']);
});
