// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { build, resolveConfig } from 'vite';
import { parse } from 'vue/compiler-sfc';
import ts from 'typescript';
import { assert, expect, test } from 'vitest';
import viteConfig from '../../../vite.config';

const src = resolve('src');
async function configured() {
  return resolveConfig({ ...viteConfig, configFile: false }, 'build');
}
function sourceTarget(file: string, specifier: string) {
  const path = specifier.replace(/\?.*$/s, '');
  if (path.startsWith('@/')) {
    return resolve(src, path.slice(2));
  }
  return path.startsWith('.') ? resolve(dirname(file), path) : undefined;
}
function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return files(path);
    }
    if (/\.(ts|vue|css)$/.test(path)) {
      return [path];
    }
    return [];
  });
}
function script(file: string) {
  const text = readFileSync(file, 'utf8');
  if (!file.endsWith('.vue')) {
    return text;
  }
  const { descriptor } = parse(text);
  return [descriptor.script?.content, descriptor.scriptSetup?.content].filter(Boolean).join('\n');
}
function visit(file: string, callback: (node: ts.Node) => void) {
  const ast = ts.createSourceFile(file + '.ts', script(file), ts.ScriptTarget.Latest, true);
  const walk = (node: ts.Node) => {
    callback(node);
    ts.forEachChild(node, walk);
  };
  walk(ast);
}

test('TypeScript maps the single @ namespace to the actual src directory', () => {
  const config = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
  expect(config.compilerOptions.paths).toEqual({ '@/*': ['./src/*'] });
  expect(config.compilerOptions).not.toHaveProperty('baseUrl');
});

test('main and isolated recovery builds share the actual absolute source resolver', async () => {
  const config = await configured();
  expect(config.resolve.alias.find((alias) => alias.find === '@')?.replacement).toBe(src);
  const shared: string[] = [];
  visit('vite.config.ts', (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === 'resolve' &&
      ts.isIdentifier(node.initializer) &&
      node.initializer.text === 'sourceResolve'
    ) {
      shared.push(node.initializer.text);
    }
  });
  expect(shared, 'main and configFile:false recovery use the same object').toEqual([
    'sourceResolve',
    'sourceResolve',
  ]);
});

test('glob, raw and JSON imports preserve catalog IDs and include extra resources', async () => {
  const config = await configured();
  // Fail as a configuration assertion before constructing any future-alias module.
  expect(config.resolve.alias.find((alias) => alias.find === '@')?.replacement).toBe(src);
  const directory = mkdtempSync(join(tmpdir(), 'math-pop-alias-glob-'));
  try {
    for (const file of [
      'i18n/catalogs.ts',
      'i18n/locales/en.json',
      'i18n/locales/de.json',
      'i18n/locales/zh.json',
      'pwa/recovery/recovery.html',
    ]) {
      const target = join(directory, 'src', file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(join(src, file)));
    }
    const english = JSON.parse(readFileSync(join(src, 'i18n/locales/en.json'), 'utf8'));
    writeFileSync(
      join(directory, 'src/i18n/locales/qaa.json'),
      JSON.stringify({ ...english, lang: 'qaa' }),
    );
    const entry = join(directory, 'entry.ts');
    writeFileSync(
      entry,
      "import { catalogs } from '@/i18n/catalogs';\n" +
        "import raw from '@/pwa/recovery/recovery.html?raw';\n" +
        'export const snapshot = { ids: Object.keys(catalogs).sort(), ' +
        'languages: Object.fromEntries(Object.entries(catalogs).map(([id, value]) => [id, value.lang])), raw };\n',
    );
    const result = await build({
      configFile: false,
      root: directory,
      publicDir: false,
      logLevel: 'silent',
      resolve: { alias: { '@': join(directory, 'src') } },
      build: { write: false, minify: false, lib: { entry, formats: ['cjs'], fileName: 'alias' } },
    });
    const output = (Array.isArray(result) ? result : [result]).flatMap((item) =>
      'output' in item ? item.output : [],
    );
    expect(output).toHaveLength(1);
    const chunk = output[0];
    assert.isDefined(chunk);
    expect(chunk.type).toBe('chunk');
    if (chunk.type !== 'chunk') {
      throw new Error('Expected the guarded self-contained alias chunk');
    }
    expect(chunk.imports).toEqual([]);
    // This fixture owns the initially empty CommonJS export dictionary; the guarded chunk has no imports and populates that same dictionary.
    const module = { exports: {} as Record<string, unknown> };
    runInNewContext(chunk.code, { module, exports: module.exports });
    const actual = JSON.parse(JSON.stringify(module.exports.snapshot));
    expect(actual.ids).toEqual(['de', 'en', 'qaa', 'zh']);
    expect(actual.languages).toEqual({ de: 'de', en: 'en', qaa: 'qaa', zh: 'zh-Hans' });
    expect(actual.raw).toBe(readFileSync(join(src, 'pwa/recovery/recovery.html'), 'utf8'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('game self-references use relative paths while external src references keep @', () => {
  const stale: { file: string; specifier: string }[] = [];
  const game = join(src, 'games/number-queue');
  function isGameModule(path: string) {
    return path === game || path.startsWith(game + sep);
  }
  function isImportViolation(file: string, specifier: string) {
    const target = sourceTarget(file, specifier);
    if (!target?.startsWith(src + sep)) {
      return false;
    }
    return isGameModule(resolve(file)) && isGameModule(target)
      ? !specifier.startsWith('./') && !specifier.startsWith('../')
      : !specifier.startsWith('@/');
  }
  for (const [file, specifier, isRejected] of [
    ['src/games/number-queue/model/engine.ts', './types', false],
    ['src/games/number-queue/model/engine.ts', '@/games/number-queue/model/types', true],
    ['src/games/number-queue/GameBoard.vue', './model/types?raw', false],
    ['src/games/number-queue/GameBoard.vue', '../../components/ui/UiModal.vue', true],
    ['src/games/number-queue/GameBoard.vue', '@/components/ui/UiModal.vue', false],
    ['src/app/App.vue', '@/games/number-queue/NumberQueueGame.vue', false],
    ['tests/fixtures/games/number-queue/model.ts', '@/games/number-queue/model/types', false],
    [
      'tests/fixtures/games/number-queue/model.ts',
      '../../../../src/games/number-queue/model/types',
      true,
    ],
    ['src/games/number-queue-other/mock.ts', '../number-queue/model/types', true],
    ['tests/unit/app/game.test.ts', '../../fixtures/games/number-queue/model', false],
    ['src/games/number-queue/GameBoard.vue', 'vue', false],
  ] as const) {
    expect(isImportViolation(file, specifier), `${file}: ${specifier}`).toBe(isRejected);
  }
  function check(file: string, specifier: string) {
    if (isImportViolation(file, specifier)) {
      stale.push({ file, specifier });
    }
  }
  for (const file of [...files('src'), ...files('tests')]) {
    if (file.endsWith('.css')) {
      for (const match of readFileSync(file, 'utf8').matchAll(/@import\s+['"]([^'"]+)['"]/g)) {
        assert.isDefined(match[1]);
        check(file, match[1]);
      }
      continue;
    }
    visit(file, (node) => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        check(file, node.moduleSpecifier.text);
      }
      if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        check(file, node.argument.literal.text);
      }
      if (!ts.isCallExpression(node) || !node.arguments[0]) {
        return;
      }
      const name = node.expression.getText();
      if (
        ![
          'import',
          'import.meta.glob',
          'vi.mock',
          'vi.doMock',
          'vi.unmock',
          'vi.doUnmock',
          'vi.importActual',
          'vi.importMock',
        ].includes(name)
      ) {
        return;
      }
      const argument = node.arguments[0];
      for (const item of ts.isArrayLiteralExpression(argument) ? argument.elements : [argument]) {
        if (ts.isStringLiteral(item)) {
          check(file, item.text);
        }
      }
    });
  }
  expect(stale).toEqual([]);
});
