import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, matchesGlob, resolve, sep } from 'node:path';
import { assert, expect, test } from 'vitest';
import { parse } from 'vue/compiler-sfc';
import ts from 'typescript';

const game = 'src/games/number-queue';
const model = `${game}/model`;
const MODEL_MODULE_NAMES: string[] = ['config', 'engine', 'rules', 'track', 'types'] as const;
const hook = `${game}/composables/useGame.ts`;

function text(file: string) {
  expect(existsSync(file), `GM required real module: ${file}`).toBe(true);
  return readFileSync(file, 'utf8');
}
function ast(file: string) {
  let source = text(file);
  if (file.endsWith('.vue')) {
    const { descriptor } = parse(source);
    source = [descriptor.script?.content, descriptor.scriptSetup?.content]
      .filter(Boolean)
      .join('\n');
  }
  return ts.createSourceFile(file + '.ts', source, ts.ScriptTarget.Latest, true);
}
function files(directory: string): string[] {
  expect(existsSync(directory), `GM responsibility directory: ${directory}`).toBe(true);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      return files(file);
    }
    if (/\.(?:[cm]?[jt]sx?|vue)$/.test(file)) {
      return [file];
    }
    return [];
  });
}
function walk(file: string, visit: (node: ts.Node) => void) {
  const each = (node: ts.Node) => {
    visit(node);
    ts.forEachChild(node, each);
  };
  each(ast(file));
}
function imports(file: string) {
  const result: string[] = [];
  walk(file, (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      result.push(node.moduleSpecifier.text);
    }
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      result.push(node.argument.literal.text);
    }
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      result.push(node.arguments[0].text);
    }
  });
  return result;
}
function calls(file: string, name: string) {
  let count = 0;
  walk(file, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      count += 1;
    }
  });
  return count;
}
function declarations(file: string) {
  return ast(file).statements.flatMap((node) =>
    ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) ? [node.name.text] : [],
  );
}
function moduleTarget(file: string, specifier: string) {
  const path = specifier.replace(/[?#].*$/s, '');
  if (path.startsWith('/src/')) {
    return resolve(path.slice(1));
  }
  if (path.startsWith('@/')) {
    return resolve('src', path.slice(2));
  }
  if (path.startsWith('.')) {
    return resolve(dirname(file), path);
  }
  return resolve(path);
}
function isOldModule(file: string, specifier: string) {
  return moduleTarget(file, specifier).startsWith(resolve('src/game') + sep);
}

test('the six number-queue modules are available only in the game directory', () => {
  for (const file of [...MODEL_MODULE_NAMES.map((name) => `${model}/${name}.ts`), hook]) {
    expect(existsSync(file), file).toBe(true);
  }
  for (const name of [...MODEL_MODULE_NAMES, 'useGame']) {
    expect(
      existsSync(`src/game/${name}.ts`),
      `${name} must not be re-exported from a shared game directory`,
    ).toBe(false);
  }
  expect(existsSync('src/game'), 'game modules must not share a global game directory').toBe(false);
});

test('pure models have no framework, service, UI or global DOM/clock dependency', () => {
  for (const name of MODEL_MODULE_NAMES) {
    const file = `${model}/${name}.ts`;
    for (const specifier of imports(file)) {
      expect(
        specifier.startsWith('@/') || specifier.startsWith('.'),
        `${file}: local pure-model dependency`,
      ).toBe(true);
      expect(moduleTarget(file, specifier).startsWith(resolve(model) + sep)).toBe(true);
    }
    const forbidden: string[] = [];
    walk(file, (node) => {
      if (
        ts.isIdentifier(node) &&
        ['document', 'window', 'navigator', 'performance', 'requestAnimationFrame'].includes(
          node.text,
        )
      ) {
        forbidden.push(node.text);
      }
    });
    expect(forbidden, file).toEqual([]);
  }
});

test('model, UI and PWA types are separate and only the game entry owns its hook', () => {
  for (const name of ['PwaPanel', 'PwaState', 'UsePwaApi', 'UsePwaOptions']) {
    expect(declarations(`${model}/types.ts`)).not.toContain(name);
  }
  expect(declarations('src/pwa/types.ts').sort()).toEqual([
    'PwaPanel',
    'PwaState',
    'UsePwaApi',
    'UsePwaOptions',
  ]);
  expect(declarations(`${game}/types.ts`).sort()).toEqual([
    'ActiveModal',
    'GameModal',
    'UseFeedbackApi',
    'UseFeedbackOptions',
    'UseFocusApi',
    'UseFocusOptions',
    'UseGameApi',
  ]);
  const projectImports = imports(hook).filter(
    (entry) => entry.startsWith('@/') || entry.startsWith('.'),
  );
  // moduleTarget preserves the extensionless source specifier used by this exact UI type import.
  const uiTypePath = resolve(game, 'types');
  const uiTypeSpecifiers = projectImports.filter(
    (entry) => moduleTarget(hook, entry) === uiTypePath,
  );
  expect(uiTypeSpecifiers).toHaveLength(1);
  const uiTypeDeclarations = ast(hook)
    .statements.filter(ts.isImportDeclaration)
    .filter(
      (node) =>
        ts.isStringLiteral(node.moduleSpecifier) &&
        moduleTarget(hook, node.moduleSpecifier.text) === uiTypePath,
    );
  expect(uiTypeDeclarations).toHaveLength(1);
  const uiTypeClause = uiTypeDeclarations[0]?.importClause;
  expect(uiTypeClause?.isTypeOnly).toBe(true);
  expect(uiTypeClause?.name).toBeUndefined();
  const namedBindings = uiTypeClause?.namedBindings;
  expect(
    namedBindings && ts.isNamedImports(namedBindings)
      ? namedBindings.elements.map((binding) => binding.propertyName?.text ?? binding.name.text)
      : [],
  ).toEqual(['UseGameApi']);
  expect(
    projectImports.every((entry) => {
      const target = moduleTarget(hook, entry);
      return target.startsWith(resolve(model) + sep) || target === uiTypePath;
    }),
  ).toBe(true);
  const owned = files(game);
  expect(owned.filter((file) => calls(file, 'createEngine') > 0)).toEqual([hook]);
  expect(owned.filter((file) => calls(file, 'useGame') > 0)).toEqual([
    `${game}/NumberQueueGame.vue`,
  ]);
  expect(calls(`${game}/NumberQueueGame.vue`, 'useGame')).toBe(1);
});

test('the game, board and feedback consume a single animation timing module', () => {
  for (const [file, names] of [
    ['NumberQueueGame.vue', ['ANIMATION_DURATION_STYLE', 'FALL_FALLBACK_MS']],
    ['GameBoard.vue', ['FALL_PULL_MAX_MS']],
    ['composables/useFeedback.ts', ['PROGRESS_PULSE_MS', 'ERROR_SHAKE_MS', 'REDUCED_SUCCESS_MS']],
  ] as const) {
    const path = `${game}/${file}`;
    const bindings = ast(path).statements.flatMap((statement) => {
      if (
        !ts.isImportDeclaration(statement) ||
        !ts.isStringLiteral(statement.moduleSpecifier) ||
        moduleTarget(path, statement.moduleSpecifier.text) !== resolve(game, 'animation-durations')
      ) {
        return [];
      }
      const imported = statement.importClause?.namedBindings;
      if (!imported || !ts.isNamedImports(imported)) {
        return [];
      }
      return imported.elements.map((binding) => (binding.propertyName ?? binding.name).text);
    });
    expect.soft(bindings, file).toEqual(expect.arrayContaining([...names]));
  }
  expect(existsSync(`${game}/fall-durations.ts`)).toBe(false);
});

test('the game delegates board measurement to the scale hook', () => {
  const entry = `${game}/NumberQueueGame.vue`;
  expect.soft(imports(entry)).toContain('./composables/useBoardScale');
  expect.soft(calls(entry, 'useBoardScale')).toBe(1);
  const identifiers = new Set<string>();
  walk(`${game}/composables/useFeedback.ts`, (node) => {
    if (ts.isIdentifier(node)) {
      identifiers.add(node.text);
    }
  });
  for (const name of ['ResizeObserver', 'getBoundingClientRect', 'frame']) {
    expect.soft(identifiers).not.toContain(name);
  }
});

test('shared code can only reach the game through its public entry, including glob imports', () => {
  const gameFiles = globSync('src/games/**/*').map((file) => resolve(file));
  for (const file of files('src').filter((path) => !path.startsWith('src/games/'))) {
    const sources = imports(file);
    walk(file, (node) => {
      if (ts.isCallExpression(node) && node.expression.getText() === 'import.meta.glob') {
        const [pattern] = node.arguments;
        assert.isDefined(pattern, 'import.meta.glob requires an argument');
        for (const item of ts.isArrayLiteralExpression(pattern) ? pattern.elements : [pattern]) {
          if (ts.isStringLiteralLike(item)) {
            sources.push(item.text);
          }
        }
      }
    });
    for (const source of sources) {
      const target = moduleTarget(file, source);
      if (file === 'src/app/App.vue' && target === resolve(game, 'NumberQueueGame.vue')) {
        continue;
      }
      expect(target.startsWith(resolve('src/games') + sep), file).toBe(false);
      expect(
        gameFiles.some((path) => matchesGlob(path, target)),
        file,
      ).toBe(false);
    }
  }
});

test('games have no direct imports of PWA services, components, types or host focus', () => {
  const forbidden = ['src/services/pwa', 'src/components/pwa', 'src/pwa', 'src/app'].map((path) =>
    resolve(path),
  );
  for (const file of files('src/games')) {
    const violations = imports(file).filter((entry) => {
      const target = moduleTarget(file, entry).replace(/\.(?:[cm]?[jt]sx?|vue)$/, '');
      return forbidden.some((path) => target === path || target.startsWith(path + sep));
    });
    // A barrel may re-export the service from outside the forbidden directories.
    walk(file, (node) => {
      if (
        (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) &&
        (node.propertyName ?? node.name).text === 'usePwa'
      ) {
        violations.push(node.getText());
      }
    });
    expect(violations, file).toEqual([]);
  }
});

test('the PWA service delegates to client modules without importing worker code or cycling back', () => {
  const service = resolve('src/services/pwa');
  const client = resolve('src/pwa/client');
  const reachable = new Set([service]);
  // Follow client dependencies from the entry, including indirect collaborators.
  for (const source of reachable) {
    const file = `${source}.ts`;
    for (const entry of imports(file)) {
      const target = moduleTarget(file, entry).replace(/\.ts$/, '');
      expect(target, file).not.toBe(service);
      expect(target, file).not.toBe(resolve('src/sw'));
      expect(target.startsWith(resolve('src/pwa/worker') + sep), file).toBe(false);
      if (target.startsWith(client + sep)) {
        reachable.add(target);
      }
    }
  }
  for (const name of ['install', 'messaging', 'registration', 'activation']) {
    expect.soft(reachable).toContain(resolve(client, name));
  }
});

test('shared PWA service and components do not import a game or GameStatus', () => {
  for (const file of [
    'src/services/pwa.ts',
    ...files('src/components/pwa'),
    ...files('src/pwa/client'),
  ]) {
    expect(
      imports(file).filter((entry) => {
        const target = moduleTarget(file, entry);
        return isOldModule(file, entry) || target.startsWith(resolve('src/games') + sep);
      }),
      file,
    ).toEqual([]);
    const gameStatus: string[] = [];
    walk(file, (node) => {
      if (ts.isIdentifier(node) && node.text === 'GameStatus') {
        gameStatus.push(node.text);
      }
    });
    expect(gameStatus, file).toEqual([]);
  }
});

test('coverage, mocks and source readers use the game module paths', () => {
  const coverage: string[] = [];
  walk('vitest.config.ts', (node) => {
    if (ts.isStringLiteral(node) && /\/model\/(rules|engine)\.ts$/.test(node.text)) {
      coverage.push(node.text);
    }
  });
  expect(coverage.sort()).toEqual([`${model}/engine.ts`, `${model}/rules.ts`]);
  const stale: { file: string; specifier: string }[] = [];
  for (const file of [...files('src'), ...files('tests')]) {
    for (const specifier of imports(file)) {
      if (isOldModule(file, specifier)) {
        stale.push({ file, specifier });
      }
    }
    walk(file, (node) => {
      if (!ts.isCallExpression(node) || !ts.isStringLiteral(node.arguments[0] ?? node)) {
        return;
      }
      const name = ts.isIdentifier(node.expression)
        ? node.expression.text
        : node.expression.getText();
      if (!['resolve', 'readFileSync', 'vi.mock'].includes(name)) {
        return;
      }
      // The preceding call and string-literal checks narrow this exact first argument before its text is read.
      const specifier = (node.arguments[0] as ts.StringLiteral).text;
      if (isOldModule(file, specifier)) {
        stale.push({ file, specifier });
      }
    });
  }
  expect(stale).toEqual([]);
  const checks = files('scripts/checks').map(text).join('\n');
  expect(checks).toContain(`${model}/types.ts`);
  expect(checks).not.toContain('src/game/types.ts');
  expect(text('tests/unit/app/shell-and-modal.test.ts')).not.toContain('game\\/useGame');
  expect(text('tests/unit/app/shell-and-modal.test.ts')).not.toContain('game\\/track');
});
